export type Severity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type AlertLevel = "CRITICAL" | "WARNING" | "NORMAL";
export type Reliability = "high" | "medium" | "low";

export interface Verdict {
  change_detected: boolean;
  /** Share of the scene (0-100) that changed versus the previous image. */
  change_percentage: number;
  detected_presets: { name: string; confidence: number; evidence: string }[];
  keyword_matches: { keyword: string; matched: boolean; confidence: number; evidence: string }[];
  /** Gemini native format: [ymin, xmin, ymax, xmax], 0-1000, relative to the LATEST image. */
  bounding_boxes: { label: string; box_2d: number[]; confidence: number }[];
  scene_counts: { people: number; armed_people: number; armored_vehicles: number; other_vehicles: number };
  detailed_findings: string;
  threat_severity: Severity;
  viewpoint_reliability: Reliability;
  viewpoint_note: string;
}

/** Bounding box normalised to 0-1 from the top-left of the latest image. */
export interface NormBox {
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  confidence: number;
}

export interface PresetInput {
  name: string;
  description: string | null;
}

export interface ImageContext {
  /** e.g. "IMAGE 1 - BASELINE" */
  label: string;
  capturedAtBST: string;
  heading: string;
  source: string;
  distanceFromLatestM: number | null;
  mime: string;
  base64: string;
}

export interface DetectedItem {
  kind: "preset" | "keyword";
  name: string;
  confidence: number;
  evidence: string;
}
