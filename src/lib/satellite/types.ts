import type { Mission } from "@/lib/satellite";

export interface SatObservation {
  kind: string;
  description: string;
  confidence: number;
}

export interface SatAnalysis {
  /** True only when compared with an earlier image and a border-relevant change is clearly visible. */
  significant: boolean;
  summary: string;
  observations: SatObservation[];
  quality: "good" | "limited" | "poor";
  qualityNote: string;
  /** Acquisition time of the earlier image it was compared with, if any. */
  comparedWith: string | null;
  model: string | null;
}

export interface SatCaptureView {
  id: string;
  createdAt: string;
  trigger: "manual" | "auto";
  mission: Mission;
  label: string | null;
  lat: number;
  lng: number;
  radiusKm: number;
  sceneId: string;
  /** When the satellite actually imaged the place (UTC). This is the true age of the picture. */
  sceneAt: string;
  cloud: number | null;
  url: string | null;
  previousUrl: string | null;
  previousAt: string | null;
  analysis: SatAnalysis | null;
  significant: boolean;
  watchId: string | null;
  requestedBy: string | null;
}

export interface WatchView {
  id: string;
  name: string;
  zone: "border" | "internal";
  lat: number;
  lng: number;
  radiusKm: number;
  intervalHours: 24 | 72 | 168;
  enabled: boolean;
  lastRunAt: string | null;
  due: boolean;
}

export interface RunSummary {
  checked: number;
  captured: number;
  noNewScene: number;
  significant: number;
  failed: number;
  remainingDue: number;
  notes: string[];
}
