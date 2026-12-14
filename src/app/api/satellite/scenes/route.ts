import { requireOperator } from "@/lib/auth/server";
import { clampToBangladesh, searchScenes } from "@/lib/satellite-server";
import type { Mission } from "@/lib/satellite";

export const maxDuration = 30;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 400;

/**
 * Sentinel-1 / Sentinel-2 scenes over an area of Bangladesh.
 * Query: mission=s1|s2, bbox=west,south,east,north, from=YYYY-MM-DD, to=YYYY-MM-DD, cloud=0-100, limit=1-40
 */
export async function GET(request: Request) {
  const auth = await requireOperator(request);
  if (!auth.ok) return auth.response;

  const q = new URL(request.url).searchParams;
  const mission = q.get("mission");
  if (mission !== "s1" && mission !== "s2") return Response.json({ error: "mission must be s1 or s2" }, { status: 400 });

  const parts = (q.get("bbox") ?? "").split(",").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return Response.json({ error: "bbox must be west,south,east,north" }, { status: 400 });
  const bbox = clampToBangladesh(parts as [number, number, number, number]);
  if (!bbox) return Response.json({ error: "That area is outside Bangladesh" }, { status: 400 });

  const from = q.get("from") ?? "";
  const to = q.get("to") ?? "";
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) return Response.json({ error: "from and to must be YYYY-MM-DD" }, { status: 400 });
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (!Number.isFinite(days) || days < 0) return Response.json({ error: "The end date is before the start date" }, { status: 400 });
  if (days > MAX_DAYS) return Response.json({ error: `Search at most ${MAX_DAYS} days at a time` }, { status: 400 });

  const cloud = Math.min(Math.max(Number(q.get("cloud") ?? 30) || 0, 0), 100);
  const limit = Math.min(Math.max(Number(q.get("limit")) || 24, 1), 40);

  try {
    const scenes = await searchScenes({ mission: mission as Mission, bbox, from, to, cloud, limit });
    return Response.json({ scenes, searched: { bbox, from, to } });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Satellite search failed" }, { status: 502 });
  }
}
