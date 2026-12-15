import { supabaseAdmin } from "@/lib/supabase/server";
import { deriveCategories, THREAT_PRESET_NAMES, type SceneCounts } from "@/lib/threats";
import type { Decision, IncidentFact } from "./types";

const DETECTION_COLS =
  "id, capture_id, created_at, alert_level, threat_severity, detected_presets, detailed_findings, division, district, upazila, latitude, longitude, boundary_distance_m, change_percentage, comparison_meta, acknowledged_at";

interface DetectionRow {
  id: string;
  capture_id: string;
  created_at: string;
  alert_level: "CRITICAL" | "WARNING" | "NORMAL" | null;
  threat_severity: string | null;
  detected_presets: IncidentFact["presets"] | null;
  detailed_findings: string | null;
  division: string | null;
  district: string | null;
  upazila: string | null;
  latitude: number | null;
  longitude: number | null;
  boundary_distance_m: number | null;
  change_percentage: number | null;
  comparison_meta: { counts?: Partial<SceneCounts>; viewpoint_reliability?: IncidentFact["reliability"] } | null;
  acknowledged_at: string | null;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/**
 * Every completed analysis in the window, one per capture (the newest result wins), reduced to facts.
 * Also returns when the armor / armed / crowd classes were switched on, so older results can be re-run.
 */
export async function loadFacts(windowDays = 14): Promise<{ facts: IncidentFact[]; classesSince: string | null }> {
  const sb = supabaseAdmin();
  const since = new Date(Date.now() - windowDays * 86_400_000).toISOString();

  const { data: dets, error } = await sb
    .from("change_detections")
    .select(DETECTION_COLS)
    .eq("status", "completed")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(1000);
  if (error) throw new Error(error.message);

  const latest = new Map<string, DetectionRow>();
  for (const d of (dets ?? []) as unknown as DetectionRow[]) if (!latest.has(d.capture_id)) latest.set(d.capture_id, d);

  const ids = [...latest.keys()];
  const capturedAt = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data: caps, error: cErr } = await sb.from("surveillance_captures").select("id, captured_at").in("id", ids.slice(i, i + 100));
    if (cErr) throw new Error(cErr.message);
    for (const c of caps ?? []) capturedAt.set(c.id as string, c.captured_at as string);
  }

  const facts: IncidentFact[] = [];
  for (const d of latest.values()) {
    if (d.latitude == null || d.longitude == null) continue;
    const c = d.comparison_meta?.counts;
    const counts: SceneCounts | null = c ? { people: num(c.people), armed_people: num(c.armed_people), armored_vehicles: num(c.armored_vehicles), other_vehicles: num(c.other_vehicles) } : null;
    const presets = d.detected_presets ?? [];
    facts.push({
      id: d.id,
      captureId: d.capture_id,
      at: capturedAt.get(d.capture_id) ?? d.created_at,
      analyzedAt: d.created_at,
      lat: d.latitude,
      lng: d.longitude,
      division: d.division,
      district: d.district,
      upazila: d.upazila,
      boundaryM: d.boundary_distance_m,
      alert: d.alert_level ?? "NORMAL",
      severity: d.threat_severity,
      presets,
      categories: deriveCategories(presets, counts),
      counts,
      findings: d.detailed_findings ?? "",
      acknowledged: !!d.acknowledged_at,
      changePct: num(d.change_percentage),
      reliability: d.comparison_meta?.viewpoint_reliability ?? null,
    });
  }

  const { data: pre } = await sb.from("alert_presets").select("created_at").in("name", [...THREAT_PRESET_NAMES]).order("created_at", { ascending: true }).limit(1);
  return { facts, classesSince: (pre?.[0]?.created_at as string | undefined) ?? null };
}

/** Number of stored results created before the armor / armed / crowd classes existed. */
export function countPending(facts: IncidentFact[], classesSince: string | null): number {
  if (!classesSince) return 0;
  return facts.filter((f) => f.analyzedAt < classesSince).length;
}

export async function loadDecisions(limit = 100): Promise<Decision[]> {
  const { data, error } = await supabaseAdmin()
    .from("command_decisions")
    .select("id, created_at, recommendation_key, recommendation_title, area, decision, note, decided_by")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    id: r.id as string,
    createdAt: r.created_at as string,
    recommendationKey: r.recommendation_key as string,
    recommendationTitle: r.recommendation_title as string,
    area: r.area as string | null,
    decision: r.decision as Decision["decision"],
    note: r.note as string | null,
    decidedBy: r.decided_by as string,
  }));
}

import type { StoredAssessment } from "./types";

/** The most recent stored AI assessment, if any. */
export async function loadLatestAssessment(): Promise<StoredAssessment | null> {
  const { data, error } = await supabaseAdmin()
    .from("command_assessments")
    .select("id, created_at, created_by, model, content, stats, input_digest")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const stats = (data.stats ?? {}) as { fallback?: boolean; fallback_reason?: string };
  return {
    id: data.id as string,
    createdAt: data.created_at as string,
    createdBy: data.created_by as string | null,
    model: data.model as string | null,
    content: data.content as StoredAssessment["content"],
    fallback: stats.fallback === true,
    fallbackReason: stats.fallback_reason,
  };
}
