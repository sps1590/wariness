/** Bangladesh bounding box: 88.01°E–92.67°E, 20.74°N–26.63°N. */
export const BD_BBOX = { west: 88.01, south: 20.74, east: 92.67, north: 26.63 } as const;

export function inBangladeshBBox(lat: number, lng: number): boolean {
  return lat >= BD_BBOX.south && lat <= BD_BBOX.north && lng >= BD_BBOX.west && lng <= BD_BBOX.east;
}

export function normDeg(d: number): number {
  return ((d % 360) + 360) % 360;
}

const CARDINALS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

export function cardinal8(deg: number): string {
  return CARDINALS[Math.round(normDeg(deg) / 45) % 8];
}

/** e.g. 245 -> "245° SW" */
export function fmtHeading(deg: number | null | undefined): string {
  if (deg == null || Number.isNaN(deg)) return "--°";
  return `${Math.round(normDeg(deg))}° ${cardinal8(deg)}`;
}

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export function haversineM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Point reached from (lat,lng) travelling `distM` metres on `bearing` degrees. [lng, lat] */
export function destinationPoint(lat: number, lng: number, bearing: number, distM: number): [number, number] {
  const d = distM / R;
  const b = rad(bearing);
  const φ1 = rad(lat);
  const λ1 = rad(lng);
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(d) + Math.cos(φ1) * Math.sin(d) * Math.cos(b));
  const λ2 = λ1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(φ1), Math.cos(d) - Math.sin(φ1) * Math.sin(φ2));
  return [deg(λ2), deg(φ2)];
}

/** Wedge polygon (view cone) showing which way a camera faced. GeoJSON ring of [lng, lat]. */
export function viewCone(lat: number, lng: number, heading: number, lengthM = 250, fovDeg = 62): [number, number][] {
  const ring: [number, number][] = [[lng, lat]];
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const b = heading - fovDeg / 2 + (fovDeg * i) / steps;
    ring.push(destinationPoint(lat, lng, b, lengthM));
  }
  ring.push([lng, lat]);
  return ring;
}

const dhakaFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dhaka",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export function dhakaParts(date: Date) {
  const o: Record<string, string> = {};
  for (const p of dhakaFmt.formatToParts(date)) o[p.type] = p.value;
  return { y: o.year, mo: o.month, d: o.day, h: o.hour, mi: o.minute, s: o.second };
}

/** "2026-12-14 22:50:11 BST" (Bangladesh Standard Time, UTC+6) */
export function fmtBST(date: Date): string {
  const p = dhakaParts(date);
  return `${p.y}-${p.mo}-${p.d} ${p.h}:${p.mi}:${p.s} BST`;
}

/** "2026-12-14 16:50:11 UTC" */
export function fmtUTC(date: Date): string {
  return date.toISOString().replace("T", " ").slice(0, 19) + " UTC";
}
