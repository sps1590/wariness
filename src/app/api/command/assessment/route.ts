import { requireAdmin } from "@/lib/auth/server";
import { generateAssessment, type SatelliteFlag } from "@/lib/command/ai";
import { analyse } from "@/lib/command/analytics";
import { buildDemoFacts } from "@/lib/command/demo";
import { countPending, loadFacts, loadLatestAssessment } from "@/lib/command/server";
import type { StoredAssessment } from "@/lib/command/types";
import { supabaseAdmin } from "@/lib/supabase/server";

export const maxDuration = 60;

const MIN_GAP_MS = 20_000;
const REUSE_MS = 10 * 60_000;
let lastDemoAt = 0;

/**
 * Generate the AI prescriptive assessment from all analysed images and the risk analytics.
 * Body: { demo?: boolean, force?: boolean }. Real assessments are stored; simulated ones are not.
 */
export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => ({}))) as { demo?: unknown; force?: unknown };
  const demo = body.demo === true;
  const now = Date.now();

  try {
    if (demo) {
      if (now - lastDemoAt < MIN_GAP_MS) return Response.json({ error: "Please wait a few seconds before generating again" }, { status: 429, headers: { "Retry-After": "20" } });
      lastDemoAt = now;
    }
    const { facts, classesSince } = demo ? { facts: buildDemoFacts(now), classesSince: null } : await loadFacts(14);
    const analytics = analyse(facts, now, { pendingReanalysis: countPending(facts, classesSince) });

    if (!demo) {
      const last = await loadLatestAssessment();
      if (last) {
        const age = now - new Date(last.createdAt).getTime();
        if (age < MIN_GAP_MS) return Response.json({ error: "An assessment was just generated", assessment: last }, { status: 429, headers: { "Retry-After": "20" } });
      }
    }

    let satellite: SatelliteFlag[] = [];
    if (!demo) {
      const { data: flags } = await supabaseAdmin()
        .from("satellite_captures")
        .select("label, mission, scene_datetime, analysis")
        .eq("significant", true)
        .gte("created_at", new Date(now - 7 * 86_400_000).toISOString())
        .order("created_at", { ascending: false })
        .limit(8);
      satellite = (flags ?? []).map((f) => ({
        place: String(f.label ?? "unnamed area").slice(0, 120),
        sensor: f.mission === "s2" ? "Sentinel-2 optical" : "Sentinel-1 radar",
        imaged_utc: String(f.scene_datetime),
        summary: String((f.analysis as { summary?: string } | null)?.summary ?? "").slice(0, 240),
      }));
    }
    const gen = await generateAssessment(facts, analytics, now, demo, satellite);

    if (demo) {
      const stored: StoredAssessment = { id: null, createdAt: new Date(now).toISOString(), createdBy: auth.operator.email, model: gen.model, content: gen.content, fallback: gen.fallback, fallbackReason: gen.fallbackReason, simulated: true };
      return Response.json({ assessment: stored });
    }

    const { data, error } = await supabaseAdmin()
      .from("command_assessments")
      .insert({
        created_by: auth.operator.email ?? auth.operator.id,
        window_days: analytics.windowDays,
        input_digest: gen.digest,
        model: gen.model,
        threat_level: gen.content.threat_level,
        content: gen.content,
        stats: { fallback: gen.fallback, fallback_reason: gen.fallbackReason ?? null, analysed: analytics.summary.analysedCaptures, peak_score: analytics.summary.peakScore },
      })
      .select("id, created_at")
      .single();
    if (error) throw new Error(error.message);

    const stored: StoredAssessment = { id: data.id as string, createdAt: data.created_at as string, createdBy: auth.operator.email, model: gen.model, content: gen.content, fallback: gen.fallback, fallbackReason: gen.fallbackReason };
    return Response.json({ assessment: stored });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Could not generate the assessment" }, { status: 500 });
  }
}
