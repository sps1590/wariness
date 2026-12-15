import type { AlertLevel } from "@/lib/alerts";
import type { Category, SceneCounts } from "@/lib/threats";

export type Level = "LOW" | "ELEVATED" | "HIGH" | "SEVERE";
export type Priority = "P1" | "P2" | "P3";

/** One analysed capture, reduced to what the command dashboard needs. */
export interface IncidentFact {
  id: string;
  captureId: string;
  /** When the photo was taken (ISO). */
  at: string;
  /** When the AI result was stored (ISO). */
  analyzedAt: string;
  lat: number;
  lng: number;
  division: string | null;
  district: string | null;
  upazila: string | null;
  /** Distance to the national boundary, metres. */
  boundaryM: number | null;
  alert: AlertLevel;
  severity: string | null;
  presets: { kind: "preset" | "keyword"; name: string; confidence: number; evidence: string }[];
  categories: Category[];
  counts: SceneCounts | null;
  findings: string;
  acknowledged: boolean;
  changePct: number;
  reliability: "high" | "medium" | "low" | null;
  /** True when the AI saw viewpoint differences and the comparison is weak evidence. */
  simulated?: boolean;
}

export interface AreaRisk {
  key: string;
  name: string;
  district: string | null;
  division: string | null;
  lat: number;
  lng: number;
  score: number;
  level: Level;
  incidents24h: number;
  incidents7d: number;
  categories: Partial<Record<Category, number>>;
  /** Plain-language reasons for the score. */
  drivers: string[];
  minBoundaryM: number | null;
  lastIncidentAt: string | null;
  lastCaptureAt: string | null;
}

export interface Anomaly {
  key: string;
  kind: "crowd_surge" | "repeat_activity" | "escalation" | "border_critical" | "coverage_gap";
  area: string;
  title: string;
  detail: string;
  severity: "info" | "warn" | "high";
  captureIds: string[];
}

export interface Prescription {
  /** Stable across regenerations so a decision stays attached to the same recommendation. */
  key: string;
  priority: Priority;
  title: string;
  area: string;
  category: Category | "coverage";
  rationale: string;
  actions: string[];
  timeframe: string;
  /** 0 to 100, how sure the system is that the underlying sighting is real. */
  confidence: number;
  relatedCaptureIds: string[];
  source: "rules" | "ai";
}

export interface TimelineBucket {
  /** Bucket start, ISO. */
  t: string;
  counts: Partial<Record<Category, number>>;
}

export interface Analytics {
  generatedAt: string;
  windowDays: number;
  summary: {
    level: Level;
    /** Highest single-area score. */
    peakScore: number;
    counts24h: Record<Category, number>;
    counts7d: Record<Category, number>;
    activeCritical: number;
    unacknowledged: number;
    areasAtRisk: number;
    analysedCaptures: number;
  };
  areas: AreaRisk[];
  timeline: TimelineBucket[];
  anomalies: Anomaly[];
  rulePrescriptions: Prescription[];
  /** Older results that predate the armor / armed / crowd classes. */
  pendingReanalysis: number;
}

export interface AssessmentContent {
  threat_level: Level;
  situation_summary: string;
  key_judgements: { statement: string; confidence: number; basis: string }[];
  prescriptions: Prescription[];
  watch_items: string[];
  data_gaps: string[];
}

export interface StoredAssessment {
  id: string | null;
  createdAt: string;
  createdBy: string | null;
  model: string | null;
  content: AssessmentContent;
  /** True when the AI was unavailable and only rule-based advice is shown. */
  fallback: boolean;
  fallbackReason?: string;
  simulated?: boolean;
}

export interface Decision {
  id: string;
  createdAt: string;
  recommendationKey: string;
  recommendationTitle: string;
  area: string | null;
  decision: "approved" | "deferred" | "rejected";
  note: string | null;
  decidedBy: string;
}
