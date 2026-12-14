import type { AlertItem, AlertLevel } from "@/lib/alerts";
import { levelOf } from "@/lib/format";

export interface Filters {
  /** Free text. Every word must appear somewhere in the incident (findings, presets, area, keywords...). */
  query: string;
  /** Preset or keyword names; an incident must match at least one when any are selected. */
  presets: string[];
  levels: AlertLevel[];
}

export const NO_FILTERS: Filters = { query: "", presets: [], levels: [] };

function haystack(item: AlertItem): string {
  const d = item.detection;
  return [
    d?.detailed_findings,
    d?.division,
    d?.district,
    d?.upazila,
    ...(d?.keywords ?? []),
    ...(d?.detected_presets.flatMap((p) => [p.name, p.evidence]) ?? []),
    item.capture.source_type,
    item.capture.sequence_role,
    d?.alert_level,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

export function matches(item: AlertItem, f: Filters): boolean {
  if (f.levels.length) {
    const lvl = levelOf(item);
    if (lvl === "PENDING" || lvl === "BASELINE" || !f.levels.includes(lvl)) return false;
  }
  if (f.presets.length) {
    const names = item.detection?.detected_presets.map((p) => p.name.toLowerCase()) ?? [];
    if (!f.presets.some((p) => names.includes(p.toLowerCase()))) return false;
  }
  const words = f.query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) {
    const hay = haystack(item);
    if (!words.every((w) => hay.includes(w))) return false;
  }
  return true;
}

export const isFiltering = (f: Filters) => !!f.query.trim() || f.presets.length > 0 || f.levels.length > 0;
