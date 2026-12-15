import { requireAdmin } from "@/lib/auth/server";
import { BD_BBOX } from "@/lib/geo";
import { captureArea, toViews } from "@/lib/satellite/capture";
import type { Mission } from "@/lib/satellite";

export const maxDuration = 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MARGIN = 0.25; // degrees: the border itself sits at the edge of the national box
let lastAt = 0;

/**
 * Manual capture: the newest Sentinel-2 (optical) and Sentinel-1 (radar) image of one spot.
 * Body: { lat, lng, radius_km?, capture_id?, label?, context? }
 * This is NOT live imagery. Sentinel passes each place every few days, and the response says how old each image is.
 */
export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;

  const b = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const lat = Number(b?.lat);
  const lng = Number(b?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < BD_BBOX.south - MARGIN || lat > BD_BBOX.north + MARGIN || lng < BD_BBOX.west - MARGIN || lng > BD_BBOX.east + MARGIN) {
    return Response.json({ error: "Give a latitude and longitude inside or next to Bangladesh" }, { status: 400 });
  }
  const radiusKm = Math.min(10, Math.max(0.5, Number(b?.radius_km) || 2.5));
  const captureId = typeof b?.capture_id === "string" && UUID_RE.test(b.capture_id) ? b.capture_id : null;
  const label = typeof b?.label === "string" ? b.label.trim().slice(0, 160) || null : null;
  const context = typeof b?.context === "string" ? b.context.trim().slice(0, 300) || null : null;

  const now = Date.now();
  if (now - lastAt < 4000) return Response.json({ error: "Please wait a few seconds between captures" }, { status: 429, headers: { "Retry-After": "4" } });
  lastAt = now;

  const base = { lat, lng, radiusKm, trigger: "manual" as const, requestedBy: auth.operator.email ?? auth.operator.id, captureId, label, context };
  const missions: Mission[] = ["s2", "s1"];
  const outcomes = await Promise.all(missions.map((mission) => captureArea({ ...base, mission })));

  const rows = outcomes.flatMap((o) => (o.ok ? [o.row] : []));
  const notes = outcomes.flatMap((o) => (o.ok ? [] : [`${o.mission === "s2" ? "Optical" : "Radar"}: ${o.reason}`]));
  if (!rows.length) return Response.json({ error: notes.join(" ") || "No satellite image could be captured", captures: [], notes }, { status: 502 });
  return Response.json({ captures: await toViews(rows), notes });
}
