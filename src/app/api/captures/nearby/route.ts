import { requireOperator } from "@/lib/auth/server";
import { BUCKET, supabaseAdmin } from "@/lib/supabase/server";
import type { NearbyCapture } from "@/lib/types";

/** Captures within a radius of a GPS point, newest first. Powers the ghost overlay. */
export async function GET(request: Request) {
  const auth = await requireOperator(request);
  if (!auth.ok) return auth.response;
  const q = new URL(request.url).searchParams;
  const lat = Number(q.get("lat"));
  const lng = Number(q.get("lng"));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return Response.json({ error: "lat and lng are required" }, { status: 400 });
  }
  const radius = Math.min(Math.max(Number(q.get("radius")) || 50, 1), 500);
  const limit = Math.min(Math.max(Number(q.get("limit")) || 1, 1), 20);

  const sb = supabaseAdmin();
  const { data, error } = await sb.rpc("nearby_captures", { p_lat: lat, p_lng: lng, p_radius_m: radius, p_limit: limit });
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const rows = (data ?? []) as (Omit<NearbyCapture, "image_url"> & { storage_path: string })[];
  const urls = new Map<string, string>();
  if (rows.length) {
    const { data: signed } = await sb.storage.from(BUCKET).createSignedUrls(
      rows.map((r) => r.storage_path),
      1800,
    );
    for (const s of signed ?? []) if (s.path && s.signedUrl) urls.set(s.path, s.signedUrl);
  }

  const captures: NearbyCapture[] = rows.map(({ storage_path, ...r }) => ({ ...r, image_url: urls.get(storage_path) ?? null }));
  return Response.json({ captures });
}
