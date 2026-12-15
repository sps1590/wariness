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

// ---------------------------------------------------------------------------------------------
// On-demand capture: newest scene over a point, and a cropped image of it.
// ---------------------------------------------------------------------------------------------

const DATA = "https://planetarycomputer.microsoft.com/api/data/v1/item/bbox";

export interface SceneHit {
  id: string;
  datetime: string;
  cloud: number | null;
  platform: string | null;
}

export interface LatestSceneResult {
  scene: SceneHit | null;
  /** Why there is no scene (only when scene is null). */
  reason?: string;
}

/**
 * The newest usable scene covering a point. For optical, "usable" means at most `cloud` percent cloud;
 * radar is never blocked by cloud. Looks back `days` days.
 */
export async function latestSceneAt(mission: Mission, lat: number, lng: number, opts: { days?: number; cloud?: number } = {}): Promise<LatestSceneResult> {
  const days = opts.days ?? 30;
  const maxCloud = opts.cloud ?? 40;
  const to = new Date();
  const from = new Date(to.getTime() - days * 86_400_000);
  const res = await fetch(STAC, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/geo+json" },
    body: JSON.stringify({
      collections: [COLLECTION[mission]],
      intersects: { type: "Point", coordinates: [lng, lat] },
      datetime: `${from.toISOString()}/${to.toISOString()}`,
      limit: 12,
      sortby: [{ field: "datetime", direction: "desc" }],
      fields: { include: ["id", "properties.datetime", "properties.platform", "properties.eo:cloud_cover"] },
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Satellite catalogue returned HTTP ${res.status}`);
  const items = ((await res.json()) as { features?: StacItem[] }).features ?? [];
  const hits: SceneHit[] = items.map((f) => ({ id: f.id, datetime: str(f.properties.datetime) ?? "", cloud: num(f.properties["eo:cloud_cover"]), platform: str(f.properties.platform) }));

  if (!hits.length) return { scene: null, reason: `No ${mission === "s2" ? "optical" : "radar"} pass over this spot in the last ${days} days.` };
  if (mission === "s1") return { scene: hits[0] };
  const clear = hits.find((h) => (h.cloud ?? 100) <= maxCloud);
  if (clear) return { scene: clear };
  return { scene: null, reason: `Every optical pass in the last ${days} days was cloudy (newest: ${Math.round(hits[0].cloud ?? 100)}% cloud). Use the radar image.` };
}

/** Square-ish box of +/- radius km around a point. */
export function chipBbox(lat: number, lng: number, radiusKm: number): [number, number, number, number] {
  const dLat = radiusKm / 110.574;
  const dLng = radiusKm / (111.32 * Math.cos((lat * Math.PI) / 180));
  return [lng - dLng, lat - dLat, lng + dLng, lat + dLat];
}

/** Render a JPEG crop of one scene. Sentinel-2 true colour, or Sentinel-1 VV radar. */
export async function renderChip(mission: Mission, sceneId: string, bbox: [number, number, number, number], size = 768): Promise<Buffer> {
  const style = mission === "s2" ? "assets=visual&asset_bidx=visual%7C1,2,3" : "assets=vv&asset_bidx=vv%7C1&rescale=0,0.3";
  const url = `${DATA}/${bbox.join(",")}/${size}x${size}.jpg?collection=${COLLECTION[mission]}&item=${encodeURIComponent(sceneId)}&${style}&format=jpg`;
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(40_000) });
  if (!res.ok) throw new Error(`Image service returned HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 2000) throw new Error("Image service returned an empty image");
  return buf;
}
