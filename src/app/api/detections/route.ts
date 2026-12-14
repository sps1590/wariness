import { requireOperator } from "@/lib/auth/server";
import { supabaseAdmin } from "@/lib/supabase/server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** AI analysis results, newest first. Optional filters: capture_id, alert (CRITICAL | WARNING | NORMAL), limit. */
export async function GET(request: Request) {
  const auth = await requireOperator(request);
  if (!auth.ok) return auth.response;
  const q = new URL(request.url).searchParams;
  const captureId = q.get("capture_id");
  const alert = q.get("alert");
  const limit = Math.min(Math.max(Number(q.get("limit")) || 50, 1), 200);

  if (captureId && !UUID_RE.test(captureId)) return Response.json({ error: "Invalid capture_id" }, { status: 400 });
  if (alert && !["CRITICAL", "WARNING", "NORMAL"].includes(alert)) return Response.json({ error: "Invalid alert" }, { status: 400 });

  let query = supabaseAdmin()
    .from("change_detections")
    .select(
      "id, capture_id, baseline_capture_id, previous_capture_id, sequence_index, status, error, change_detected, change_percentage, detected_presets, bounding_boxes, detailed_findings, threat_severity, alert_level, division, district, upazila, union_area, boundary_distance_m, latitude, longitude, heading_degrees, keywords, model, comparison_meta, created_at",
    )
    .order("created_at", { ascending: false })
    .limit(limit);
  if (captureId) query = query.eq("capture_id", captureId);
  if (alert) query = query.eq("alert_level", alert);

  const { data, error } = await query;
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ detections: data ?? [] });
}
