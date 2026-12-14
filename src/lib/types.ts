export type SourceType = "mobile_cam" | "drone" | "satellite";
export type LocationSource = "live_gps" | "exif" | "device_fallback";
export type SequenceRole = "baseline" | "current";

/** Metadata the client sends once the image bytes are in storage. */
export interface SubmitMeta {
  path: string;
  sha256: string;
  mime: string;
  size_bytes: number;
  image_width: number | null;
  image_height: number | null;
  latitude: number;
  longitude: number;
  gps_accuracy_m: number | null;
  altitude_m: number | null;
  heading_degrees: number | null;
  pitch_degrees: number | null;
  captured_at: string; // ISO 8601 UTC
  source_type: SourceType;
  location_source: LocationSource;
  exif_embedded: boolean;
  device_info: Record<string, unknown>;
}

export interface SubmitResult {
  id: string;
  sequence_role: SequenceRole;
  /** 1-based position of this image in the GPS cluster sequence (Img 1 -> Img 2 ...). */
  sequence_index: number;
  previous_id: string | null;
}

export interface NearbyCapture {
  id: string;
  latitude: number;
  longitude: number;
  heading_degrees: number | null;
  captured_at: string;
  sequence_role: SequenceRole;
  source_type: SourceType;
  distance_m: number;
  image_url: string | null;
}

export interface CaptureSummary {
  id: string;
  latitude: number;
  longitude: number;
  gps_accuracy_m: number | null;
  heading_degrees: number | null;
  heading_cardinal: string | null;
  pitch_degrees: number | null;
  captured_at: string;
  source_type: SourceType;
  sequence_role: SequenceRole;
  location_source: LocationSource;
  sha256: string;
  image_url: string | null;
}
