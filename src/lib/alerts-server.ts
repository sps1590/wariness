import { BUCKET, supabaseAdmin } from "@/lib/supabase/server";
import type { AlertImage, AlertItem, DetectionDetail } from "@/lib/alerts";

const CAPTURE_COLS =
  "id, latitude, longitude, heading_degrees, heading_cardinal, pitch_degrees, gps_accuracy_m, captured_at, sha256, storage_path, image_width, image_height, source_type, sequence_role, location_source";
const DETECTION_COLS =
  "id, capture_id, previous_capture_id, baseline_capture_id, status, alert_level, threat_severity, change_detected, change_percentage, detected_presets, bounding_boxes, detailed_findings, division, district, upazila, boundary_distance_m, keywords, model, sequence_index, error, comparison_meta, acknowledged_at, acknowledged_by, created_at";

type CaptureRow = AlertImage & {
  storage_path: string;
  heading_cardinal: string | null;
  pitch_degrees: number | null;
  gps_accuracy_m: number | null;
  source_type: AlertItem["capture"]["source_type"];
  sequence_role: AlertItem["capture"]["sequence_role"];
  location_source: string;
};
type DetectionRow = DetectionDetail & { capture_id: string; previous_capture_id: string | null; baseline_capture_id: string | null };

/**
 * Captures with their latest AI result plus the previous/baseline image, ready for the dashboard.
 * Images come with short-lived signed URLs. One row per capture (a re-scan replaces the older result).
 */
export async function loadAlertItems(opts: { limit?: number; captureId?: string }): Promise<AlertItem[]> {
  const sb = supabaseAdmin();
  const limit = Math.min(Math.max(opts.limit ?? 200, 1), 500);

  let q = sb.from("surveillance_captures").select(CAPTURE_COLS).order("captured_at", { ascending: false }).limit(limit);
  if (opts.captureId) q = sb.from("surveillance_captures").select(CAPTURE_COLS).eq("id", opts.captureId).limit(1);
  const { data: caps, error } = await q;
  if (error) throw new Error(error.message);
  const captures = (caps ?? []) as unknown as CaptureRow[];
  if (!captures.length) return [];

  const ids = captures.map((c) => c.id);
  const { data: dets, error: dErr } = await sb
    .from("change_detections")
    .select(DETECTION_COLS)
    .in("capture_id", ids)
    .order("created_at", { ascending: false });
  if (dErr) throw new Error(dErr.message);

  const latest = new Map<string, DetectionRow>();
  for (const d of (dets ?? []) as unknown as DetectionRow[]) if (!latest.has(d.capture_id)) latest.set(d.capture_id, d);

  // Previous / baseline images that are not already in the list.
  const known = new Map(captures.map((c) => [c.id, c]));
  const missing = new Set<string>();
  for (const d of latest.values()) for (const id of [d.previous_capture_id, d.baseline_capture_id]) if (id && !known.has(id)) missing.add(id);
  if (missing.size) {
    const { data: extra } = await sb.from("surveillance_captures").select(CAPTURE_COLS).in("id", [...missing]);
    for (const c of (extra ?? []) as unknown as CaptureRow[]) known.set(c.id, c);
  }

  const paths = [...new Set([...known.values()].map((c) => c.storage_path))];
  const urls = new Map<string, string>();
  if (paths.length) {
    const { data: signed } = await sb.storage.from(BUCKET).createSignedUrls(paths, 3600);
    for (const s of signed ?? []) if (s.path && s.signedUrl) urls.set(s.path, s.signedUrl);
  }

  const img = (c: CaptureRow | undefined): AlertImage | null =>
    c
      ? {
          id: c.id,
          latitude: c.latitude,
          longitude: c.longitude,
          heading_degrees: c.heading_degrees,
          captured_at: c.captured_at,
          sha256: c.sha256,
          image_width: c.image_width,
          image_height: c.image_height,
          image_url: urls.get(c.storage_path) ?? null,
        }
      : null;

  return captures.map((c) => {
    const d = latest.get(c.id);
    const { capture_id, previous_capture_id, baseline_capture_id, ...detection } = d ?? ({} as DetectionRow);
    void capture_id;
    return {
      capture: {
        ...img(c)!,
        heading_cardinal: c.heading_cardinal,
        pitch_degrees: c.pitch_degrees,
        gps_accuracy_m: c.gps_accuracy_m,
        source_type: c.source_type,
        sequence_role: c.sequence_role,
        location_source: c.location_source,
      },
      detection: d ? (detection as DetectionDetail) : null,
      previous: previous_capture_id ? img(known.get(previous_capture_id)) : null,
      baseline: baseline_capture_id ? img(known.get(baseline_capture_id)) : null,
    };
  });
}
