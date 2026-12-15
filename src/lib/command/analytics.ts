import { CATEGORIES, CATEGORY_META, CROWD_LARGE_PEOPLE, CROWD_MIN_PEOPLE, PRIORITY_CATEGORIES, type Category } from "@/lib/threats";
import type { Analytics, Anomaly, AreaRisk, IncidentFact, Level, Prescription, TimelineBucket } from "./types";

/**
 * Transparent risk engine. No AI involved: every number can be explained from the incident list.
 *
 * incident score = alert points x category weight x confidence x recency x border proximity x handled factor
 * area score     = sum of its incident scores
 */
const H = 3_600_000;
const ALERT_POINTS = { CRITICAL: 10, WARNING: 4, NORMAL: 0 } as const;
const HALF_LIFE_H = 36;
const LEVELS: { min: number; level: Level }[] = [
  { min: 35, level: "SEVERE" },
  { min: 15, level: "HIGH" },
  { min: 6, level: "ELEVATED" },
  { min: 0, level: "LOW" },
];
export const levelOf = (score: number): Level => LEVELS.find((l) => score >= l.min)!.level;
export const LEVEL_RANK: Record<Level, number> = { LOW: 0, ELEVATED: 1, HIGH: 2, SEVERE: 3 };

export const areaName = (f: Pick<IncidentFact, "upazila" | "district" | "lat" | "lng">) =>
  [f.upazila, f.district].filter(Boolean).join(", ") || `${f.lat.toFixed(2)}, ${f.lng.toFixed(2)}`;
const areaKey = (f: IncidentFact) => (f.upazila || f.district ? `${f.district ?? "-"}|${f.upazila ?? "-"}` : `grid|${f.lat.toFixed(1)}|${f.lng.toFixed(1)}`);

function proximityFactor(m: number | null) {
  if (m == null) return 1;
  if (m < 1000) return 1.5;
  if (m < 3000) return 1.3;
  if (m < 10_000) return 1.1;
  return 1;
}

export function primaryCategory(f: IncidentFact): Category {
  return f.categories[0] ?? "other";
}

export function topConfidence(f: IncidentFact): number {
  return f.presets.reduce((m, p) => Math.max(m, p.confidence), 0);
}

export function incidentScore(f: IncidentFact, now: number): number {
  const points = ALERT_POINTS[f.alert];
  if (!points) return 0;
  const weight = Math.max(...(f.categories.length ? f.categories : (["other"] as Category[])).map((c) => CATEGORY_META[c].weight));
  const conf = Math.max(0.5, (topConfidence(f) || 80) / 100);
  const ageH = Math.max(0, (now - new Date(f.at).getTime()) / H);
  const decay = Math.pow(0.5, ageH / HALF_LIFE_H);
  const handled = f.acknowledged ? 0.6 : 1;
  const weak = f.reliability === "low" ? 0.7 : 1;
  return points * weight * conf * decay * proximityFactor(f.boundaryM) * handled * weak;
}

const emptyCounts = (): Record<Category, number> => Object.fromEntries(CATEGORIES.map((c) => [c, 0])) as Record<Category, number>;
const isAlert = (f: IncidentFact) => f.alert !== "NORMAL";

function km(m: number | null) {
  return m == null ? "unknown distance" : m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
}

export function analyse(facts: IncidentFact[], now: number, opts: { pendingReanalysis?: number; windowDays?: number } = {}): Analytics {
  const windowDays = opts.windowDays ?? 14;
  const in24 = (f: IncidentFact) => now - new Date(f.at).getTime() <= 24 * H;
  const in72 = (f: IncidentFact) => now - new Date(f.at).getTime() <= 72 * H;
  const in7d = (f: IncidentFact) => now - new Date(f.at).getTime() <= 7 * 24 * H;

  // ---- Group by area
  const groups = new Map<string, IncidentFact[]>();
  for (const f of facts) {
    const k = areaKey(f);
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(f);
  }

  const areas: AreaRisk[] = [];
  for (const [key, list] of groups) {
    const alerts = list.filter(isAlert);
    const score = alerts.reduce((s, f) => s + incidentScore(f, now), 0);
    const cats: Partial<Record<Category, number>> = {};
    for (const f of alerts.filter(in7d)) for (const c of f.categories.length ? f.categories : (["other"] as Category[])) cats[c] = (cats[c] ?? 0) + 1;
    const sorted = [...alerts].sort((a, b) => +new Date(b.at) - +new Date(a.at));
    const dists = list.map((f) => f.boundaryM).filter((n): n is number => n != null);
    const drivers: string[] = [];
    for (const c of PRIORITY_CATEGORIES) if (cats[c]) drivers.push(`${cats[c]} ${CATEGORY_META[c].label.toLowerCase()} sighting${cats[c]! > 1 ? "s" : ""} in 7 days`);
    const crit = alerts.filter((f) => f.alert === "CRITICAL" && in72(f)).length;
    if (crit) drivers.push(`${crit} critical alert${crit > 1 ? "s" : ""} in 72 h`);
    const minD = dists.length ? Math.min(...dists) : null;
    if (minD != null && minD < 3000 && alerts.length) drivers.push(`${km(minD)} from the national boundary`);
    const un = alerts.filter((f) => !f.acknowledged).length;
    if (un) drivers.push(`${un} not yet acknowledged`);
    const ref = list[0];
    areas.push({
      key,
      name: areaName(ref),
      district: ref.district,
      division: ref.division,
      lat: list.reduce((s, f) => s + f.lat, 0) / list.length,
      lng: list.reduce((s, f) => s + f.lng, 0) / list.length,
      score: Math.round(score * 10) / 10,
      level: levelOf(score),
      incidents24h: alerts.filter(in24).length,
      incidents7d: alerts.filter(in7d).length,
      categories: cats,
      drivers,
      minBoundaryM: minD,
      lastIncidentAt: sorted[0]?.at ?? null,
      lastCaptureAt: [...list].sort((a, b) => +new Date(b.at) - +new Date(a.at))[0]?.at ?? null,
    });
  }
  areas.sort((a, b) => b.score - a.score);

  // ---- Summary counts (an incident counts once per category it shows)
  const counts24h = emptyCounts();
  const counts7d = emptyCounts();
  for (const f of facts.filter(isAlert)) {
    for (const c of f.categories.length ? f.categories : (["other"] as Category[])) {
      if (in24(f)) counts24h[c]++;
      if (in7d(f)) counts7d[c]++;
    }
  }
  const peakScore = areas[0]?.score ?? 0;

  // ---- Timeline: 3-hour buckets over the last 72 h
  const BUCKET = 3 * H;
  const t0 = Math.floor((now - 72 * H) / BUCKET) * BUCKET;
  const timeline: TimelineBucket[] = Array.from({ length: 25 }, (_, i) => ({ t: new Date(t0 + i * BUCKET).toISOString(), counts: {} }));
  for (const f of facts.filter(isAlert)) {
    const idx = Math.floor((new Date(f.at).getTime() - t0) / BUCKET);
    if (idx < 0 || idx >= timeline.length) continue;
    const c = primaryCategory(f);
    timeline[idx].counts[c] = (timeline[idx].counts[c] ?? 0) + 1;
  }

  // ---- Anomalies
  const anomalies: Anomaly[] = [];
  for (const [key, list] of groups) {
    const name = areaName(list[0]);
    const alerts = list.filter(isAlert);
    const people = (f: IncidentFact) => f.categories.includes("crowd") || f.categories.includes("human");

    const recent = alerts.filter((f) => in24(f) && people(f));
    const prior = alerts.filter((f) => !in24(f) && in7d(f) && now - new Date(f.at).getTime() <= 8 * 24 * H && people(f));
    const dailyBase = prior.length / 7;
    const bigCrowd = alerts.filter((f) => in24(f) && f.categories.includes("crowd"));
    if (bigCrowd.length || (recent.length >= 2 && recent.length >= 2 * Math.max(dailyBase, 0.5))) {
      const peak = Math.max(0, ...bigCrowd.map((f) => f.counts?.people ?? 0));
      anomalies.push({
        key: `crowd|${key}`,
        kind: "crowd_surge",
        area: name,
        title: bigCrowd.length ? `Unexpected crowd activity near ${name}` : `Unusual people movement near ${name}`,
        detail: bigCrowd.length
          ? `${bigCrowd.length} crowd sighting${bigCrowd.length > 1 ? "s" : ""} in 24 h${peak ? `, up to about ${peak} people` : ""}. Usual level here: about ${dailyBase.toFixed(1)} people-related alerts a day.`
          : `${recent.length} people-movement alerts in 24 h against a usual ${dailyBase.toFixed(1)} a day.`,
        severity: peak >= CROWD_LARGE_PEOPLE || bigCrowd.some((f) => (f.boundaryM ?? 1e9) < 1000) ? "high" : "warn",
        captureIds: [...bigCrowd, ...recent].map((f) => f.captureId).slice(0, 8),
      });
    }

    const w48 = alerts.filter((f) => now - new Date(f.at).getTime() <= 48 * H);
    if (w48.length >= 3 && !anomalies.some((a) => a.key === `crowd|${key}`)) {
      anomalies.push({ key: `repeat|${key}`, kind: "repeat_activity", area: name, title: `Repeated activity at ${name}`, detail: `${w48.length} alerts in 48 hours at the same place. A pattern, not a one-off.`, severity: "warn", captureIds: w48.map((f) => f.captureId).slice(0, 8) });
    }

    const s24 = alerts.filter(in24).reduce((s, f) => s + incidentScore(f, now), 0);
    const sPrev = alerts.filter((f) => now - new Date(f.at).getTime() > 24 * H && now - new Date(f.at).getTime() <= 48 * H).reduce((s, f) => s + incidentScore(f, now), 0);
    if (s24 >= 6 && s24 > 2 * sPrev) {
      anomalies.push({ key: `esc|${key}`, kind: "escalation", area: name, title: `Escalation at ${name}`, detail: `Risk in the last 24 h is ${sPrev > 0 ? `${(s24 / sPrev).toFixed(1)}x` : "new compared with"} the previous 24 h.`, severity: "high", captureIds: alerts.filter(in24).map((f) => f.captureId).slice(0, 8) });
    }

    const borderCrit = alerts.filter((f) => f.alert === "CRITICAL" && in24(f) && !f.acknowledged && (f.boundaryM ?? 1e9) < 1000);
    if (borderCrit.length) {
      anomalies.push({ key: `border|${key}`, kind: "border_critical", area: name, title: `Critical alert on the boundary at ${name}`, detail: `${borderCrit.length} unacknowledged critical alert${borderCrit.length > 1 ? "s" : ""} within 1 km of the national boundary.`, severity: "high", captureIds: borderCrit.map((f) => f.captureId).slice(0, 8) });
    }

    const last = list.reduce((m, f) => Math.max(m, new Date(f.at).getTime()), 0);
    if (alerts.some(in7d) && now - last > 48 * H) {
      anomalies.push({ key: `gap|${key}`, kind: "coverage_gap", area: name, title: `No fresh imagery at ${name}`, detail: `Alerts this week but nothing captured for ${Math.round((now - last) / H)} hours. The picture may be out of date.`, severity: "info", captureIds: [] });
    }
  }
  const sevRank = { high: 0, warn: 1, info: 2 };
  anomalies.sort((a, b) => sevRank[a.severity] - sevRank[b.severity]);

  const analytics: Analytics = {
    generatedAt: new Date(now).toISOString(),
    windowDays,
    summary: {
      level: levelOf(peakScore),
      peakScore,
      counts24h,
      counts7d,
      activeCritical: facts.filter((f) => f.alert === "CRITICAL" && !f.acknowledged && in72(f)).length,
      unacknowledged: facts.filter((f) => isAlert(f) && !f.acknowledged).length,
      areasAtRisk: areas.filter((a) => LEVEL_RANK[a.level] >= LEVEL_RANK.HIGH).length,
      analysedCaptures: facts.length,
    },
    areas,
    timeline,
    anomalies,
    rulePrescriptions: [],
    pendingReanalysis: opts.pendingReanalysis ?? 0,
  };
  analytics.rulePrescriptions = rulePrescriptions(facts, analytics, now);
  return analytics;
}

// ---------------------------------------------------------------------------------------------
// Rule-based prescriptions: the safety net that works even when the AI is unavailable.
// ---------------------------------------------------------------------------------------------

const VERIFY = "Human verification is required before any action: these are automated image findings and can be wrong.";

const ACTIONS: Record<"armed" | "armor" | "crowd" | "other", string[]> = {
  armed: [
    "Send the nearest patrol or observation post to visually confirm the sighting (target: within 30 minutes).",
    "Confirm identity and intent before anyone approaches; follow the rules of engagement and brief the sector commander.",
    "Take a new photo from the same monitoring point to add to the sequence and confirm movement.",
    "Check approach routes for follow-on groups with a Sentinel-1 radar pass (Satellite tab).",
  ],
  armor: [
    "Confirm the vehicles and their markings with a second source: patrol, drone or higher-resolution imagery.",
    "Brief the sector commander and neighbouring units; check whether this is a known or notified movement on either side.",
    "Look along the roads and tracks behind the sighting for a convoy (radar sees through cloud).",
    "Keep reserves and reporting channels ready while the sighting is being verified.",
  ],
  crowd: [
    "Establish size and make-up of the crowd (trade, festival, displaced civilians, organised group) through the local patrol or administration.",
    "Prepare crowd-management and de-escalation resources and a clear communication channel; prefer non-lethal measures.",
    "Repeat photos every 15 to 30 minutes from the same point to track growth and direction.",
  ],
  other: [
    "Task a patrol or a repeat photo to confirm the change on the ground.",
    "Compare with the previous images in the Incidents tab and acknowledge once reviewed.",
    "Add this location to the next routine patrol if it persists.",
  ],
};

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function rulePrescriptions(facts: IncidentFact[], a: Analytics, now: number): Prescription[] {
  const out: Prescription[] = [];
  const in72 = (f: IncidentFact) => now - new Date(f.at).getTime() <= 72 * H;
  const byArea = new Map<string, IncidentFact[]>();
  for (const f of facts.filter((f) => f.alert !== "NORMAL" && in72(f))) (byArea.get(areaKey(f)) ?? byArea.set(areaKey(f), []).get(areaKey(f))!).push(f);

  for (const [key, list] of byArea) {
    const area = areaName(list[0]);
    const risk = a.areas.find((r) => r.key === key);

    for (const cat of PRIORITY_CATEGORIES) {
      const hits = list.filter((f) => f.categories.includes(cat)).sort((x, y) => +new Date(y.at) - +new Date(x.at));
      if (!hits.length) continue;
      const latest = hits[0];
      const conf = Math.round(Math.max(...hits.map(topConfidence), 60));
      const people = Math.max(0, ...hits.map((f) => f.counts?.people ?? 0));
      const nearBorder = hits.some((f) => (f.boundaryM ?? 1e9) < 1000);
      const immediate = cat !== "crowd" || people >= CROWD_LARGE_PEOPLE || nearBorder;
      const ageH = Math.round((now - new Date(latest.at).getTime()) / H);
      const label = CATEGORY_META[cat].label;
      const detail =
        cat === "armed" ? `up to ${Math.max(1, ...hits.map((f) => f.counts?.armed_people ?? 0))} armed person(s)` : cat === "armor" ? `${Math.max(1, ...hits.map((f) => f.counts?.armored_vehicles ?? 0))} armoured vehicle(s)` : `about ${people || "an unusual number of"} people`;
      out.push({
        key: `${slug(area)}:${cat}`,
        priority: immediate ? "P1" : "P2",
        title: cat === "armed" ? `Verify armed-person sighting at ${area}` : cat === "armor" ? `Verify heavy-armor sighting at ${area}` : `Assess unexpected crowd at ${area}`,
        area,
        category: cat,
        rationale: `${hits.length} ${label.toLowerCase()} sighting${hits.length > 1 ? "s" : ""} in 72 h (${detail}), latest ${ageH <= 1 ? "within the last hour" : `${ageH} h ago`}, ${km(latest.boundaryM)} from the national boundary${risk ? `; area risk ${risk.level.toLowerCase()} (${risk.score})` : ""}. ${VERIFY}`,
        actions: ACTIONS[cat as "armed" | "armor" | "crowd"],
        timeframe: immediate ? "Immediate, within 30 minutes" : "Within 2 hours",
        confidence: conf,
        relatedCaptureIds: hits.map((f) => f.captureId).slice(0, 6),
        source: "rules",
      });
    }

    const covered = out.some((p) => p.area === area);
    if (!covered && risk && LEVEL_RANK[risk.level] >= LEVEL_RANK.ELEVATED) {
      const top = [...list].sort((x, y) => incidentScore(y, now) - incidentScore(x, now))[0];
      out.push({
        key: `${slug(area)}:other`,
        priority: "P3",
        title: `Review activity at ${area}`,
        area,
        category: "other",
        rationale: `Area risk ${risk.level.toLowerCase()} (${risk.score}): ${risk.drivers.join("; ") || "repeated changes"}. ${VERIFY}`,
        actions: ACTIONS.other,
        timeframe: "Within 24 hours",
        confidence: Math.round(Math.max(topConfidence(top), 50)),
        relatedCaptureIds: list.map((f) => f.captureId).slice(0, 6),
        source: "rules",
      });
    }
  }

  for (const g of a.anomalies.filter((x) => x.kind === "coverage_gap")) {
    out.push({
      key: `${slug(g.area)}:coverage`,
      priority: "P3",
      title: `Restore imagery coverage at ${g.area}`,
      area: g.area,
      category: "coverage",
      rationale: g.detail,
      actions: ["Schedule a patrol photo run at the monitoring points here.", "Use a Sentinel-1 radar pass to check the wider area meanwhile (Satellite tab)."],
      timeframe: "Within 24 hours",
      confidence: 60,
      relatedCaptureIds: [],
      source: "rules",
    });
  }

  const rank = { P1: 0, P2: 1, P3: 2 };
  return out.sort((x, y) => rank[x.priority] - rank[y.priority] || y.confidence - x.confidence);
}

export { CROWD_MIN_PEOPLE };
