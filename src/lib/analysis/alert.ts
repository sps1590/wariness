import { categoryOfName } from "@/lib/threats";
import type { AlertLevel, DetectedItem, NormBox, Severity, Verdict } from "./types";

/** A preset or keyword hit at or above this confidence is never silent. */
const MIN_CONFIDENT_HIT = 60;

/** Gemini box_2d [ymin, xmin, ymax, xmax] (0-1000) to normalised x/y/w/h (0-1). */
export function toNormBoxes(boxes: Verdict["bounding_boxes"]): NormBox[] {
  const out: NormBox[] = [];
  for (const b of boxes) {
    const [ymin, xmin, ymax, xmax] = b.box_2d;
    const w = (xmax - xmin) / 1000;
    const h = (ymax - ymin) / 1000;
    if (w <= 0 || h <= 0) continue;
    out.push({ label: b.label, x: xmin / 1000, y: ymin / 1000, w, h, confidence: b.confidence });
  }
  return out;
}

/** Merge preset hits and matched custom keywords into one list, dropping presets the app does not know. */
export function collectDetections(v: Verdict, knownPresets: string[]): DetectedItem[] {
  const known = new Map(knownPresets.map((n) => [n.toLowerCase(), n]));
  const items: DetectedItem[] = [];
  for (const p of v.detected_presets) {
    const canonical = known.get(p.name.toLowerCase());
    if (canonical) items.push({ kind: "preset", name: canonical, confidence: p.confidence, evidence: p.evidence });
  }
  for (const k of v.keyword_matches) {
    if (k.matched) items.push({ kind: "keyword", name: k.keyword, confidence: k.confidence, evidence: k.evidence });
  }
  return items;
}

/**
 * Deterministic alert level, so the app (not the model) decides what raises an alarm.
 *  - no change                     -> NORMAL
 *  - HIGH / CRITICAL severity      -> CRITICAL
 *  - MEDIUM, or any confident hit  -> WARNING
 *  - otherwise                     -> NORMAL
 *  - a "low" viewpoint reliability caps the result at WARNING (misaligned shots must not cry wolf)
 */
export function deriveAlert(v: Verdict, items: DetectedItem[]): { severity: Severity; alert: AlertLevel } {
  if (!v.change_detected) return { severity: "LOW", alert: "NORMAL" };

  let alert: AlertLevel = "NORMAL";
  if (v.threat_severity === "CRITICAL" || v.threat_severity === "HIGH") alert = "CRITICAL";
  else if (v.threat_severity === "MEDIUM") alert = "WARNING";
  if (alert === "NORMAL" && items.some((i) => i.confidence >= MIN_CONFIDENT_HIT)) alert = "WARNING";

  // Heavy armor or armed persons are never below CRITICAL; an unexpected crowd is never silent.
  let severity: Severity = v.threat_severity;
  const hits = new Set(items.filter((i) => i.confidence >= MIN_CONFIDENT_HIT).map((i) => categoryOfName(i.name)));
  if (hits.has("armor") || hits.has("armed")) {
    alert = "CRITICAL";
    if (severity === "LOW" || severity === "MEDIUM") severity = "HIGH";
  } else if (hits.has("crowd") && alert === "NORMAL") alert = "WARNING";

  if (v.viewpoint_reliability === "low" && alert === "CRITICAL") alert = "WARNING";
  return { severity, alert };
}
