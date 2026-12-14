import { requireOperator } from "@/lib/auth/server";
import { createHash } from "node:crypto";
import { after } from "next/server";
import { analyzeCapture } from "@/lib/analysis/analyze";
import { broadcast } from "@/lib/realtime";
import { cardinal8 } from "@/lib/geo";
import { BUCKET, supabaseAdmin } from "@/lib/supabase/server";
import type { CaptureSummary, SubmitMeta, SubmitResult } from "@/lib/types";

// Automatic AI analysis runs after the response, within this limit.
export const maxDuration = 60;

const PATH_RE = /^\d{4}\/\d{2}\/[0-9a-f-]{36}\.(jpg|png|webp)$/;
const SOURCES = ["mobile_cam", "drone", "satellite"];
const LOC_SOURCES = ["live_gps", "exif", "device_fallback"];
const MIMES = ["image/jpeg", "image/png", "image/webp"];
const CLUSTER_RADIUS_M = 50;

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const nullableNum = (v: unknown): number | null => (finite(v) ? v : null);

function validate(b: Partial<SubmitMeta> | null): { ok: true; meta: SubmitMeta } | { ok: false; error: string } {
  if (!b) return { ok: false, error: "Invalid JSON body" };
  if (typeof b.path !== "string" || !PATH_RE.test(b.path)) return { ok: false, error: "Invalid storage path" };
  if (typeof b.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(b.sha256)) return { ok: false, error: "Invalid SHA-256" };
  if (!b.mime || !MIMES.includes(b.mime)) return { ok: false, error: "Unsupported image type" };
  if (!finite(b.latitude) || b.latitude < -90 || b.latitude > 90) return { ok: false, error: "Invalid latitude" };
  if (!finite(b.longitude) || b.longitude < -180 || b.longitude > 180) return { ok: false, error: "Invalid longitude" };
  if (typeof b.captured_at !== "string" || Number.isNaN(Date.parse(b.captured_at))) return { ok: false, error: "Invalid timestamp" };
  if (!b.source_type || !SOURCES.includes(b.source_type)) return { ok: false, error: "Invalid source type" };
  if (!b.location_source || !LOC_SOURCES.includes(b.location_source)) return { ok: false, error: "Invalid location source" };
  if (b.heading_degrees != null && (!finite(b.heading_degrees) || b.heading_degrees < 0 || b.heading_degrees >= 360)) {
    return { ok: false, error: "Invalid heading" };
  }
  return { ok: true, meta: b as SubmitMeta };
}

/** Records an image that is already in storage, after re-hashing it to prove it is untampered. */
export async function POST(request: Request) {
  const auth = await requireOperator(request);
  if (!auth.ok) return auth.response;
  const parsed = validate(await request.json().catch(() => null));
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
  const m = parsed.meta;
  const sb = supabaseAdmin();

  const { data: file, error: dlErr } = await sb.storage.from(BUCKET).download(m.path);
  if (dlErr || !file) return Response.json({ error: "Uploaded image was not found in storage" }, { status: 400 });

  const bytes = Buffer.from(await file.arrayBuffer());
  const serverHash = createHash("sha256").update(bytes).digest("hex");
  if (serverHash !== m.sha256) {
    await sb.storage.from(BUCKET).remove([m.path]);
    return Response.json({ error: "Integrity check failed: image hash does not match" }, { status: 422 });
  }

  // Where does this image sit in the GPS cluster sequence (Img 1 -> Img 2 -> ...)?
  const { data: nearby, error: nearErr } = await sb.rpc("nearby_captures", {
    p_lat: m.latitude,
    p_lng: m.longitude,
    p_radius_m: CLUSTER_RADIUS_M,
    p_limit: 1000,
  });
  if (nearErr) return Response.json({ error: nearErr.message }, { status: 500 });
  const previous = (nearby ?? []) as { id: string }[];
  const role = previous.length === 0 ? "baseline" : "current";

  const { data: row, error: insErr } = await sb
    .from("surveillance_captures")
    .insert({
      location: `SRID=4326;POINT(${m.longitude} ${m.latitude})`,
      latitude: m.latitude,
      longitude: m.longitude,
      gps_accuracy_m: nullableNum(m.gps_accuracy_m),
      heading_degrees: nullableNum(m.heading_degrees),
      heading_cardinal: finite(m.heading_degrees) ? `${Math.round(m.heading_degrees)}° ${cardinal8(m.heading_degrees)}` : null,
      pitch_degrees: nullableNum(m.pitch_degrees),
      captured_at: new Date(m.captured_at).toISOString(),
      sha256: serverHash,
      source_type: m.source_type,
      sequence_role: role,
      location_source: m.location_source,
      exif_embedded: m.exif_embedded === true,
      storage_path: m.path,
      image_width: nullableNum(m.image_width),
      image_height: nullableNum(m.image_height),
      size_bytes: bytes.length,
      mime_type: m.mime,
      device_info: m.device_info && typeof m.device_info === "object" ? m.device_info : {},
    })
    .select("id")
    .single();

  if (insErr || !row) {
    await sb.storage.from(BUCKET).remove([m.path]);
    if (insErr?.code === "23505") return Response.json({ error: "This exact image was already submitted" }, { status: 409 });
    return Response.json({ error: insErr?.message ?? "Could not record capture" }, { status: 500 });
  }

  // Compare with the previous image(s) at this location as soon as the response is sent.
  after(async () => {
    await broadcast("capture", { capture_id: row.id });
    try {
      await analyzeCapture(row.id);
    } catch (e) {
      console.error("analyzeCapture failed", row.id, e instanceof Error ? e.message : e);
    }
  });

  const result: SubmitResult = {
    id: row.id,
    sequence_role: role,
    sequence_index: previous.length + 1,
    previous_id: previous[0]?.id ?? null,
  };
  return Response.json(result, { status: 201 });
}

/** Latest captures (with short-lived signed image URLs) for the map. */
export async function GET(request: Request) {
  const auth = await requireOperator(request);
  if (!auth.ok) return auth.response;
  const limit = Math.min(Math.max(Number(new URL(request.url).searchParams.get("limit")) || 200, 1), 500);
  const sb = supabaseAdmin();

  const { data, error } = await sb
    .from("surveillance_captures")
    .select(
      "id, latitude, longitude, gps_accuracy_m, heading_degrees, heading_cardinal, pitch_degrees, captured_at, source_type, sequence_role, location_source, sha256, storage_path",
    )
    .order("captured_at", { ascending: false })
    .limit(limit);
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const rows = data ?? [];
  const urls = new Map<string, string>();
  if (rows.length) {
    const { data: signed } = await sb.storage.from(BUCKET).createSignedUrls(
      rows.map((r) => r.storage_path),
      3600,
    );
    for (const s of signed ?? []) if (s.path && s.signedUrl) urls.set(s.path, s.signedUrl);
  }

  const out: CaptureSummary[] = rows.map(({ storage_path, ...r }) => ({
    ...(r as Omit<CaptureSummary, "image_url">),
    image_url: urls.get(storage_path) ?? null,
  }));
  return Response.json({ captures: out });
}
