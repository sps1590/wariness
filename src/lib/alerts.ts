import type { SequenceRole, SourceType } from "@/lib/types";

export type AlertLevel = "CRITICAL" | "WARNING" | "NORMAL";

export interface AlertImage {
  id: string;
  latitude: number;
  longitude: number;
  heading_degrees: number | null;
  captured_at: string;
  sha256: string;
  image_url: string | null;
  image_width: number | null;
  image_height: number | null;
}

export interface DetectionDetail {
  id: string;
  status: "completed" | "failed" | "baseline";
  alert_level: AlertLevel | null;
  threat_severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | null;
  change_detected: boolean;
  change_percentage: number | null;
  detected_presets: { kind: "preset" | "keyword"; name: string; confidence: number; evidence: string }[];
  bounding_boxes: { label: string; x: number; y: number; w: number; h: number; confidence: number }[];
  detailed_findings: string | null;
  division: string | null;
  district: string | null;
  upazila: string | null;
  boundary_distance_m: number | null;
  keywords: string[];
  model: string | null;
  sequence_index: number | null;
  error: string | null;
  comparison_meta: { viewpoint_reliability?: "high" | "medium" | "low"; viewpoint_note?: string; time_gap_hours?: number; heading_delta_deg?: number | null } | null;
  acknowledged_at: string | null;
  acknowledged_by: string | null;
  created_at: string;
}

export interface AlertItem {
  capture: AlertImage & {
    heading_cardinal: string | null;
    pitch_degrees: number | null;
    gps_accuracy_m: number | null;
    source_type: SourceType;
    sequence_role: SequenceRole;
    location_source: string;
  };
  /** Latest AI result for this capture; null while analysis is still running. */
  detection: DetectionDetail | null;
  previous: AlertImage | null;
  baseline: AlertImage | null;
}

/** A marker pulses while a WARNING/CRITICAL result has not been acknowledged. */
export function isActiveAlert(item: AlertItem): boolean {
  const d = item.detection;
  return !!d && (d.alert_level === "CRITICAL" || d.alert_level === "WARNING") && !d.acknowledged_at;
}
