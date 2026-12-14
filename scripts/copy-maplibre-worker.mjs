// MapLibre's web worker cannot be bundled by Turbopack, so serve it as a static file instead.
// Runs before `dev` and `build`, keeping the copy in sync with the installed maplibre-gl version.
import { copyFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "maplibre-gl", "dist", "maplibre-gl-worker.mjs");
const dest = join(root, "public", "maplibre-gl-worker.mjs");

if (!existsSync(src)) {
  console.error("maplibre-gl worker not found at", src);
  process.exit(1);
}
copyFileSync(src, dest);
console.log("Copied maplibre-gl worker to public/");
