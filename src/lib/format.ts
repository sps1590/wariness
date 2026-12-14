import type { AlertItem, AlertLevel } from "@/lib/alerts";

export const LEVEL_COLOR: Record<AlertLevel | "PENDING" | "BASELINE", string> = {
  CRITICAL: "#f87171",
  WARNING: "#fbbf24",
  NORMAL: "#4ade80",
  PENDING: "#a1a1aa",
  BASELINE: "#38bdf8",
};

/** The state a capture is in, for colouring and labels. */
export function levelOf(item: AlertItem): AlertLevel | "PENDING" | "BASELINE" {
  const d = item.detection;
  if (!d) return "PENDING";
  if (d.status === "baseline") return "BASELINE";
  if (d.status === "failed") return "PENDING";
  return d.alert_level ?? "NORMAL";
}

export function areaLabel(item: AlertItem): string {
  const d = item.detection;
  const parts = [d?.upazila, d?.district].filter(Boolean);
  if (parts.length) return parts.join(", ");
  return `${item.capture.latitude.toFixed(4)}, ${item.capture.longitude.toFixed(4)}`;
}

export function fullArea(item: AlertItem): string {
  const d = item.detection;
  return [d?.division, d?.district, d?.upazila].filter(Boolean).join(" › ") || "Outside mapped Bangladesh area";
}

export function headline(item: AlertItem): string {
  const d = item.detection;
  if (!d) return "Analysing…";
  if (d.status === "baseline") return "Baseline established";
  if (d.status === "failed") return "Analysis failed";
  const names = d.detected_presets.map((p) => p.name);
  if (names.length) return names.slice(0, 3).join(" · ");
  return d.change_detected ? "Change detected" : "No significant change";
}

export function timeAgo(iso: string, now: number): string {
  if (!now) return "";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}
