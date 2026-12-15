import { requireAdmin } from "@/lib/auth/server";
import { loadDecisions } from "@/lib/command/server";
import { supabaseAdmin } from "@/lib/supabase/server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DECISIONS = ["approved", "deferred", "rejected"];

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;
  try {
    return Response.json({ decisions: await loadDecisions(100) });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Could not load decisions" }, { status: 500 });
  }
}

/**
 * Record a commander's decision on a recommendation. This is a log: the system does not dispatch,
 * notify or control anything. Body: { recommendation_key, recommendation_title, area?, capture_ids?, decision, note?, assessment_id? }
 */
export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;

  const b = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const key = typeof b?.recommendation_key === "string" ? b.recommendation_key.slice(0, 160) : "";
  const title = typeof b?.recommendation_title === "string" ? b.recommendation_title.slice(0, 200) : "";
  const decision = typeof b?.decision === "string" ? b.decision : "";
  if (!key || !title || !DECISIONS.includes(decision)) return Response.json({ error: "recommendation_key, recommendation_title and a valid decision are required" }, { status: 400 });

  const note = typeof b?.note === "string" ? b.note.trim().slice(0, 1000) : "";
  const area = typeof b?.area === "string" ? b.area.slice(0, 160) : null;
  const captureIds = Array.isArray(b?.capture_ids) ? (b.capture_ids as unknown[]).filter((x): x is string => typeof x === "string" && UUID_RE.test(x)).slice(0, 20) : [];
  const assessmentId = typeof b?.assessment_id === "string" && UUID_RE.test(b.assessment_id) ? b.assessment_id : null;

  const { data, error } = await supabaseAdmin()
    .from("command_decisions")
    .insert({ assessment_id: assessmentId, recommendation_key: key, recommendation_title: title, area, capture_ids: captureIds, decision, note: note || null, decided_by: auth.operator.email ?? auth.operator.id })
    .select("id, created_at, recommendation_key, recommendation_title, area, decision, note, decided_by")
    .single();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json(
    { decision: { id: data.id, createdAt: data.created_at, recommendationKey: data.recommendation_key, recommendationTitle: data.recommendation_title, area: data.area, decision: data.decision, note: data.note, decidedBy: data.decided_by } },
    { status: 201 },
  );
}
