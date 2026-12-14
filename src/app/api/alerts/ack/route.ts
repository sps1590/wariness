import { requireOperator } from "@/lib/auth/server";
import { broadcast } from "@/lib/realtime";
import { supabaseAdmin } from "@/lib/supabase/server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Acknowledge an alert so its map marker stops pulsing. Body: { detection_id } */
export async function POST(request: Request) {
  const auth = await requireOperator(request);
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => null)) as { detection_id?: unknown } | null;
  if (typeof body?.detection_id !== "string" || !UUID_RE.test(body.detection_id)) {
    return Response.json({ error: "detection_id (uuid) is required" }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin()
    .from("change_detections")
    .update({ acknowledged_at: new Date().toISOString(), acknowledged_by: auth.operator.email ?? auth.operator.id })
    .eq("id", body.detection_id)
    .is("acknowledged_at", null)
    .select("id, capture_id, alert_level, status")
    .maybeSingle();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  if (data) await broadcast("detection", { detection_id: data.id, capture_id: data.capture_id, alert_level: data.alert_level, status: data.status, ack: true });
  return Response.json({ ok: true });
}
