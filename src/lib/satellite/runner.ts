import { supabaseAdmin } from "@/lib/supabase/server";
import type { Mission } from "@/lib/satellite";
import { captureArea, type CaptureOutcome } from "./capture";
import type { RunSummary, WatchView } from "./types";

export interface WatchRow {
  id: string;
  name: string;
  zone: "border" | "internal";
  latitude: number;
  longitude: number;
  radius_km: number;
  interval_hours: 24 | 72 | 168;
  enabled: boolean;
  last_run_at: string | null;
  last_scene_s2: string | null;
  last_scene_s1: string | null;
}

export const WATCH_COLS = "id, name, zone, latitude, longitude, radius_km, interval_hours, enabled, last_run_at, last_scene_s2, last_scene_s1";

/** Due when the interval has passed. Two hours of slack so a daily schedule is never skipped by drift. */
export function isDue(w: Pick<WatchRow, "enabled" | "interval_hours" | "last_run_at">, now: number): boolean {
  if (!w.enabled) return false;
  if (!w.last_run_at) return true;
  return now - new Date(w.last_run_at).getTime() >= w.interval_hours * 3_600_000 - 2 * 3_600_000;
}

export const toWatchView = (w: WatchRow, now: number): WatchView => ({
  id: w.id,
  name: w.name,
  zone: w.zone,
  lat: w.latitude,
  lng: w.longitude,
  radiusKm: w.radius_km,
  intervalHours: w.interval_hours,
  enabled: w.enabled,
  lastRunAt: w.last_run_at,
  due: isDue(w, now),
});

const CONCURRENCY = 5;

/**
 * Check every due area (or one chosen area) for a new Sentinel pass, store a crop of each new pass and
 * let the AI compare it with the previous one. Stops starting new areas once the time budget is used;
 * the rest stay due and are picked up by the next scheduled run.
 */
export async function runWatches(opts: { requestedBy: string | null; budgetMs?: number; watchId?: string; force?: boolean }): Promise<RunSummary> {
  const sb = supabaseAdmin();
  const started = Date.now();
  const budget = opts.budgetMs ?? 45_000;

  let q = sb.from("satellite_watches").select(WATCH_COLS);
  q = opts.watchId ? q.eq("id", opts.watchId) : q.eq("enabled", true);
  const { data, error } = await q;
  if (error) throw new Error(error.message);

  const all = (data ?? []) as WatchRow[];
  const todo = all
    .filter((w) => opts.force || isDue(w, started))
    .sort((a, b) => (a.last_run_at ? new Date(a.last_run_at).getTime() : 0) - (b.last_run_at ? new Date(b.last_run_at).getTime() : 0));

  const summary: RunSummary = { checked: 0, captured: 0, noNewScene: 0, significant: 0, failed: 0, remainingDue: 0, notes: [] };
  let next = 0;

  async function runOne(w: WatchRow) {
    const mk = (mission: Mission): Promise<CaptureOutcome> =>
      captureArea({
        lat: w.latitude,
        lng: w.longitude,
        radiusKm: w.radius_km,
        mission,
        trigger: "auto",
        requestedBy: opts.requestedBy,
        watchId: w.id,
        label: `${w.name} (${w.zone})`,
        analyseOnlyWithPrevious: true,
        skipSceneId: opts.force ? null : mission === "s2" ? w.last_scene_s2 : w.last_scene_s1,
      });
    const [s2, s1] = await Promise.all([mk("s2"), mk("s1")]);
    summary.checked++;

    const patch: Record<string, unknown> = {};
    let errors = 0;
    for (const [mission, o] of [["s2", s2], ["s1", s1]] as [Mission, CaptureOutcome][]) {
      if (o.ok) {
        summary.captured++;
        if (o.row.significant) summary.significant++;
        patch[mission === "s2" ? "last_scene_s2" : "last_scene_s1"] = o.sceneId;
      } else if (o.kind === "no_new_scene") {
        summary.noNewScene++;
        if (o.sceneId) patch[mission === "s2" ? "last_scene_s2" : "last_scene_s1"] = o.sceneId;
      } else if (o.kind === "error") {
        errors++;
        summary.failed++;
        summary.notes.push(`${w.name} ${mission === "s2" ? "optical" : "radar"}: ${o.reason}`);
      }
    }
    // Both failed: leave it due so the next scheduled run retries.
    if (errors < 2) await sb.from("satellite_watches").update({ ...patch, last_run_at: new Date().toISOString() }).eq("id", w.id);
  }

  async function worker() {
    while (next < todo.length && Date.now() - started < budget) {
      const w = todo[next++];
      await runOne(w).catch((e) => {
        summary.failed++;
        summary.notes.push(`${w.name}: ${e instanceof Error ? e.message : "failed"}`);
      });
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, todo.length) }, worker));

  summary.remainingDue = Math.max(0, todo.length - next);
  summary.notes = summary.notes.slice(0, 8);
  return summary;
}
