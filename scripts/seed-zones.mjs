// Loads Bangladesh country / division / district / upazila polygons into monitoring_zones.
// Idempotent: replaces the rows of each level. Usage: node scripts/seed-zones.mjs
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (reads .env.local).
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function loadEnv() {
  try {
    for (const line of readFileSync(join(root, ".env.local"), "utf8").split(/\r?\n/)) {
      const i = line.indexOf("=");
      if (i > 0 && !(line.slice(0, i) in process.env)) process.env[line.slice(0, i)] = line.slice(i + 1);
    }
  } catch {
    /* rely on the real environment */
  }
}
loadEnv();

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const ring = (r) => "(" + r.map(([x, y]) => `${x} ${y}`).join(",") + ")";
const poly = (p) => "(" + p.map(ring).join(",") + ")";
function toMultiPolygonEwkt(geom) {
  const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates;
  return `SRID=4326;MULTIPOLYGON(${polys.map(poly).join(",")})`;
}

const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
const levels = [
  { level: "country", file: "public/data/bd-country.geojson" },
  { level: "division", file: "public/data/bd-divisions.geojson" },
  { level: "district", file: "public/data/bd-districts.geojson" },
  { level: "upazila", file: "supabase/seed/bd-upazilas.geojson" },
];

for (const { level, file } of levels) {
  const fc = read(file);
  const { error: delErr } = await sb.from("monitoring_zones").delete().eq("level", level);
  if (delErr) throw delErr;

  const rows = fc.features.map((f) => ({
    name: f.properties.name,
    level,
    source: "geoBoundaries gbOpen BGD",
    boundary: toMultiPolygonEwkt(f.geometry),
    ...(level === "division" ? { division: f.properties.name } : {}),
    ...(level === "district" ? { district: f.properties.name } : {}),
    ...(level === "upazila" ? { upazila: f.properties.name } : {}),
  }));

  for (let i = 0; i < rows.length; i += 25) {
    const { error } = await sb.from("monitoring_zones").insert(rows.slice(i, i + 25));
    if (error) throw new Error(`${level} batch ${i}: ${error.message}`);
  }
  console.log(`${level}: ${rows.length} loaded`);
}
console.log("Done.");
