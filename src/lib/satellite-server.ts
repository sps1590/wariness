import { BD_BBOX } from "@/lib/geo";
import type { Mission, SatScene } from "@/lib/satellite";

/**
 * Satellite connector. The only provider today is Microsoft Planetary Computer, which publishes the
 * Copernicus Sentinel-1 RTC and Sentinel-2 L2A archives through a free STAC catalogue and a tile API,
 * with no account or key. Another provider (Copernicus Data Space / Sentinel Hub) can be added by
 * returning the same SatScene shape from a new function and choosing it in searchScenes().
 */
const STAC = "https://planetarycomputer.microsoft.com/api/stac/v1/search";
const TILES = "https://planetarycomputer.microsoft.com/api/data/v1/collections";

const COLLECTION: Record<Mission, string> = { s2: "sentinel-2-l2a", s1: "sentinel-1-rtc" };

export interface SceneQuery {
  mission: Mission;
  /** [west, south, east, north], already clamped to Bangladesh. */
  bbox: [number, number, number, number];
  /** Inclusive dates, YYYY-MM-DD. */
  from: string;
  to: string;
  /** Maximum cloud cover percent (optical only). */
  cloud: number;
  limit: number;
}

/** Clamp a box to the Bangladesh extent; null if nothing is left. */
export function clampToBangladesh(b: [number, number, number, number]): [number, number, number, number] | null {
  const west = Math.max(b[0], BD_BBOX.west);
  const south = Math.max(b[1], BD_BBOX.south);
  const east = Math.min(b[2], BD_BBOX.east);
  const north = Math.min(b[3], BD_BBOX.north);
  return west < east && south < north ? [west, south, east, north] : null;
}

function tileTemplate(mission: Mission, id: string, style: string): string {
  const base = `${TILES}/${COLLECTION[mission]}/items/${encodeURIComponent(id)}/tiles/WebMercatorQuad/{z}/{x}/{y}@1x`;
  switch (`${mission}:${style}`) {
    case "s2:truecolor":
      return `${base}?assets=visual&asset_bidx=visual%7C1,2,3&format=png`;
    case "s2:nir":
      return `${base}?assets=B08&assets=B04&assets=B03&asset_bidx=B08%7C1&asset_bidx=B04%7C1&asset_bidx=B03%7C1&rescale=0,4500&format=png`;
    case "s1:vv":
      return `${base}?assets=vv&asset_bidx=vv%7C1&rescale=0,0.3&format=png`;
    default: // s1:vh
      return `${base}?assets=vh&asset_bidx=vh%7C1&rescale=0,0.08&format=png`;
  }
}

interface StacItem {
  id: string;
  bbox: [number, number, number, number];
  properties: Record<string, unknown>;
}

const str = (v: unknown) => (typeof v === "string" ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export async function searchScenes(q: SceneQuery): Promise<SatScene[]> {
  const body: Record<string, unknown> = {
    collections: [COLLECTION[q.mission]],
    bbox: q.bbox,
    datetime: `${q.from}T00:00:00Z/${q.to}T23:59:59Z`,
    limit: q.limit,
    sortby: [{ field: "datetime", direction: "desc" }],
    fields: {
      include: ["id", "bbox", "properties.datetime", "properties.platform", "properties.eo:cloud_cover", "properties.sat:orbit_state"],
    },
  };
  if (q.mission === "s2") body.query = { "eo:cloud_cover": { lte: q.cloud } };

  const res = await fetch(STAC, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/geo+json" },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Satellite catalogue returned HTTP ${res.status}`);
  const json = (await res.json()) as { features?: StacItem[] };

  return (json.features ?? []).map((f): SatScene => {
    const styles = q.mission === "s2" ? ["truecolor", "nir"] : ["vv", "vh"];
    const p = f.properties;
    return {
      id: f.id,
      mission: q.mission,
      datetime: str(p.datetime) ?? "",
      platform: str(p.platform),
      cloud: num(p["eo:cloud_cover"]),
      orbit: str(p["sat:orbit_state"]),
      bbox: f.bbox,
      gridTile: q.mission === "s2" ? (/_(T\d{2}[A-Z]{3})_/.exec(f.id)?.[1] ?? null) : null,
      tiles: Object.fromEntries(styles.map((s) => [s, tileTemplate(q.mission, f.id, s)])),
    };
  });
}
