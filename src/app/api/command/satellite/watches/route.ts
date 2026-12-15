import { requireAdmin } from "@/lib/auth/server";
import { BD_BBOX } from "@/lib/geo";
import { toWatchView, WATCH_COLS, type WatchRow } from "@/lib/satellite/runner";
import { supabaseAdmin } from "@/lib/supabase/server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INTERVALS = [24, 72, 168];
const MARGIN = 0.2;

type Body = Record<string, unknown>;

function parse(b: Body, partial: boolean): { patch: Record<string, unknown> } | { error: string } {
  const patch: Record<string, unknown> = {};
  if ("name" in b || !partial) {
    const name = typeof b.name === "string" ? b.name.trim().slice(0, 80) : "";
    if (!name) return { error: "A name is required" };
    patch.name = name;
  }
  if ("zone" in b || !partial) {
    if (b.zone !== "border" && b.zone !== "internal") return { error: "zone must be border or internal" };
    patch.zone = b.zone;
  }
  if ("lat" in b || "lng" in b || !partial) {
    const lat = Number(b.lat);
    const lng = Number(b.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < BD_BBOX.south - MARGIN || lat > BD_BBOX.north + MARGIN || lng < BD_BBOX.west - MARGIN || lng > BD_BBOX.east + MARGIN) return { error: "Latitude and longitude must be inside or next to Bangladesh" };
    patch.latitude = lat;
    patch.longitude = lng;
  }
  if ("radius_km" in b || !partial) {
    const r = Number(b.radius_km ?? 2.5);
    if (!Number.isFinite(r) || r < 0.5 || r > 10) return { error: "radius_km must be between 0.5 and 10" };
    patch.radius_km = r;
  }
  if ("interval_hours" in b || !partial) {
    const h = Number(b.interval_hours ?? 24);
    if (!INTERVALS.includes(h)) return { error: "interval_hours must be 24, 72 or 168" };
    patch.interval_hours = h;
  }
  if ("enabled" in b) {
    if (typeof b.enabled !== "boolean") return { error: "enabled must be true or false" };
    patch.enabled = b.enabled;
  }
  return { patch };
}

const respond = (row: unknown, status = 200) => Response.json({ watch: toWatchView(row as WatchRow, Date.now()) }, { status });

export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;
  const b = (await request.json().catch(() => null)) as Body | null;
  if (!b) return Response.json({ error: "Invalid request" }, { status: 400 });
  const p = parse(b, false);
  if ("error" in p) return Response.json({ error: p.error }, { status: 400 });
  const { data, error } = await supabaseAdmin()
    .from("satellite_watches")
    .insert({ ...p.patch, created_by: auth.operator.email ?? auth.operator.id })
    .select(WATCH_COLS)
    .single();
  if (error) return Response.json({ error: error.code === "23505" ? "A watch with that name already exists" : error.message }, { status: error.code === "23505" ? 409 : 500 });
  return respond(data, 201);
}

export async function PATCH(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;
  const b = (await request.json().catch(() => null)) as Body | null;
  if (!b || typeof b.id !== "string" || !UUID_RE.test(b.id)) return Response.json({ error: "id is required" }, { status: 400 });
  const p = parse(b, true);
  if ("error" in p) return Response.json({ error: p.error }, { status: 400 });
  if (!Object.keys(p.patch).length) return Response.json({ error: "Nothing to change" }, { status: 400 });
  const { data, error } = await supabaseAdmin().from("satellite_watches").update(p.patch).eq("id", b.id).select(WATCH_COLS).maybeSingle();
  if (error) return Response.json({ error: error.code === "23505" ? "A watch with that name already exists" : error.message }, { status: error.code === "23505" ? 409 : 500 });
  if (!data) return Response.json({ error: "Watch not found" }, { status: 404 });
  return respond(data);
}

/** Removes the monitored area. Images already captured are kept. */
export async function DELETE(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!UUID_RE.test(id)) return Response.json({ error: "id is required" }, { status: 400 });
  const { error } = await supabaseAdmin().from("satellite_watches").delete().eq("id", id);
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ ok: true });
}
