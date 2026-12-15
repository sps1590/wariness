import sharp from "sharp";
import { cardinal8, fmtBST, haversineM, normDeg } from "@/lib/geo";
import { broadcast } from "@/lib/realtime";
import { BUCKET, supabaseAdmin } from "@/lib/supabase/server";
import { collectDetections, deriveAlert, toNormBoxes } from "./alert";
import { compareImages, MODEL_CHAIN } from "./gemini";
import type { ImageContext, PresetInput } from "./types";

const CLUSTER_RADIUS_M = 50;
const MAX_EDGE_PX = 1600;
const RESCAN_COOLDOWN_MS = 30_000;
const MAX_KEYWORDS = 10;

interface CaptureRow {
  id: string;
  latitude: number;
  longitude: number;
  heading_degrees: number | null;
  captured_at: string;
  created_at: string;
  storage_path: string;
  source_type: string;
}

interface NeighbourRow {
  id: string;
  latitude: number;
  longitude: number;
  heading_degrees: number | null;
  captured_at: string;
  storage_path: string;
  source_type: string;
  distance_m: number;
}

export interface AnalyzeOptions {
  /**
   * Re-analysis of an old capture with newer threat classes. Does not ring alarms again unless the new
   * result is more severe than the old one, and keeps an existing acknowledgement otherwise.
   */
  reanalysis?: boolean;
  /** Extra ad-hoc keywords for this scan only (e.g. "boat movement", "bunker", "fence cut"). */
  keywords?: string[];
  /** Re-run even if this capture already has a result. */
  force?: boolean;
}

/** Thrown when a re-scan is requested too soon after the last analysis of the same capture. */
export class CooldownError extends Error {
  constructor(public retryAfterSec: number) {
    super(`This capture was analysed moments ago. Try again in ${retryAfterSec}s.`);
  }
}

const headingLabel = (h: number | null) => (h == null ? "unknown" : `${Math.round(normDeg(h))}° ${cardinal8(h)}`);

/** Downscale and normalise orientation so large drone frames stay within model limits. */
async function prepareImage(bytes: Buffer): Promise<{ mime: string; base64: string }> {
  const out = await sharp(bytes)
    .rotate()
    .resize({ width: MAX_EDGE_PX, height: MAX_EDGE_PX, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 80 })
    .toBuffer();
  return { mime: "image/jpeg", base64: out.toString("base64") };
}

export function cleanKeywords(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  for (const k of input) {
    if (typeof k !== "string") continue;
    const t = k.replace(/[\r\n"]+/g, " ").trim().slice(0, 60);
    if (t) seen.add(t);
  }
  return [...seen].slice(0, MAX_KEYWORDS);
}

/**
 * Compare a capture with the earlier images at the same GPS cluster (Img 1 -> Img 2 -> Img 3 ...),
 * run the AI vision check against the active presets and custom keywords, resolve the Bangladesh
 * administrative location, and store the result in change_detections.
 */
export async function analyzeCapture(captureId: string, opts: AnalyzeOptions = {}) {
  const sb = supabaseAdmin();
  const keywords = cleanKeywords(opts.keywords);

  const { data: cap, error: capErr } = await sb
    .from("surveillance_captures")
    .select("id, latitude, longitude, heading_degrees, captured_at, created_at, storage_path, source_type")
    .eq("id", captureId)
    .single<CaptureRow>();
  if (capErr || !cap) throw new Error("Capture not found");

  // Idempotency / cost guard.
  const { data: last } = await sb
    .from("change_detections")
    .select("*")
    .eq("capture_id", captureId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (last) {
    const age = Date.now() - new Date(last.created_at).getTime();
    // Automatic run for a capture that already has a result: nothing to do.
    if (!opts.force && keywords.length === 0 && last.status !== "failed") return last;
    // Explicit re-scan: refuse rather than silently returning the old result.
    if (age < RESCAN_COOLDOWN_MS) throw new CooldownError(Math.ceil((RESCAN_COOLDOWN_MS - age) / 1000));
  }

  // Where is this? Offline PostGIS lookup, coordinates never leave the database.
  const { data: locRows } = await sb.rpc("locate_admin", { p_lat: cap.latitude, p_lng: cap.longitude });
  const loc = (locRows as { division: string | null; district: string | null; upazila: string | null; inside_bangladesh: boolean; boundary_distance_m: number | null }[] | null)?.[0];

  const base = {
    capture_id: cap.id,
    latitude: cap.latitude,
    longitude: cap.longitude,
    heading_degrees: cap.heading_degrees,
    division: loc?.division ?? null,
    district: loc?.district ?? null,
    upazila: loc?.upazila ?? null,
    union_area: null as string | null, // no open union-level boundaries; see boundary_distance_m for border context
    boundary_distance_m: loc?.boundary_distance_m ?? null,
    keywords,
    model: MODEL_CHAIN[0],
  };

  // Earlier images at this location, oldest first.
  const { data: near, error: nearErr } = await sb.rpc("nearby_captures", {
    p_lat: cap.latitude,
    p_lng: cap.longitude,
    p_radius_m: CLUSTER_RADIUS_M,
    p_limit: 200,
    p_exclude: cap.id,
  });
  if (nearErr) throw new Error(nearErr.message);
  const earlier = ((near ?? []) as NeighbourRow[])
    .filter((n) => new Date(n.captured_at).getTime() < new Date(cap.captured_at).getTime())
    .sort((a, b) => new Date(a.captured_at).getTime() - new Date(b.captured_at).getTime());

  const sequenceIndex = earlier.length + 1;

  if (earlier.length === 0) {
    return insertRow({
      ...base,
      status: "baseline",
      change_detected: false,
      change_percentage: 0,
      detected_presets: [],
      bounding_boxes: [],
      detailed_findings: "Baseline established for this location. Future images within 50 m will be compared against it.",
      threat_severity: "LOW",
      alert_level: "NORMAL",
      sequence_index: 1,
    });
  }

  const baseline = earlier[0];
  const previous = earlier[earlier.length - 1];

  try {
    // Which images to send: baseline (if different from previous), previous, latest.
    const chosen: { row: Pick<NeighbourRow, "id" | "storage_path" | "captured_at" | "heading_degrees" | "source_type" | "latitude" | "longitude">; label: string }[] = [];
    if (baseline.id !== previous.id) chosen.push({ row: baseline, label: `IMAGE 1 - BASELINE (#1 at this location)` });
    chosen.push({ row: previous, label: `IMAGE ${chosen.length + 1} - PREVIOUS (#${sequenceIndex - 1})` });
    chosen.push({ row: cap, label: `IMAGE ${chosen.length + 1} - NEWEST (#${sequenceIndex})` });

    const images: ImageContext[] = await Promise.all(
      chosen.map(async ({ row, label }) => {
        const { data: blob, error } = await sb.storage.from(BUCKET).download(row.storage_path);
        if (error || !blob) throw new Error(`Could not load image ${row.id}`);
        const prepared = await prepareImage(Buffer.from(await blob.arrayBuffer()));
        return {
          label,
          capturedAtBST: fmtBST(new Date(row.captured_at)),
          heading: headingLabel(row.heading_degrees),
          source: row.source_type,
          distanceFromLatestM: row.id === cap.id ? null : haversineM(row.latitude, row.longitude, cap.latitude, cap.longitude),
          ...prepared,
        };
      }),
    );

    const { data: presetRows } = await sb.from("alert_presets").select("name, description").eq("is_active", true);
    const presets = (presetRows ?? []) as PresetInput[];

    const headingDelta =
      cap.heading_degrees != null && previous.heading_degrees != null
        ? Math.abs(((cap.heading_degrees - previous.heading_degrees + 540) % 360) - 180)
        : null;
    const timeGapHours = (new Date(cap.captured_at).getTime() - new Date(previous.captured_at).getTime()) / 3_600_000;

    const { verdict, model, usage, latencyMs } = await compareImages({ images, presets, keywords, headingDeltaDeg: headingDelta, timeGapHours });

    const items = collectDetections(verdict, presets.map((p) => p.name));
    const { severity, alert } = deriveAlert(verdict, items);

    return insertRow({
      ...base,
      status: "completed",
      model,
      baseline_capture_id: baseline.id,
      previous_capture_id: previous.id,
      sequence_index: sequenceIndex,
      change_detected: verdict.change_detected,
      change_percentage: verdict.change_percentage,
      detected_presets: items,
      bounding_boxes: toNormBoxes(verdict.bounding_boxes),
      detailed_findings: verdict.detailed_findings,
      threat_severity: severity,
      alert_level: alert,
      raw_response: { verdict, usage, latency_ms: latencyMs },
      comparison_meta: {
        images_sent: images.length,
        heading_delta_deg: headingDelta,
        time_gap_hours: timeGapHours,
        viewpoint_reliability: verdict.viewpoint_reliability,
        viewpoint_note: verdict.viewpoint_note,
        counts: verdict.scene_counts,
      },
    }, last ?? null, opts.reanalysis === true);
  } catch (e) {
    // A failed re-analysis must not replace an older good result with an error row.
    if (opts.reanalysis) throw e;
    return insertRow({
      ...base,
      status: "failed",
      baseline_capture_id: baseline.id,
      previous_capture_id: previous.id,
      sequence_index: sequenceIndex,
      change_detected: false,
      detected_presets: [],
      bounding_boxes: [],
      detailed_findings: null,
      threat_severity: null,
      alert_level: null,
      error: (e instanceof Error ? e.message : String(e)).slice(0, 500),
    });
  }
}

const LEVEL_RANK: Record<string, number> = { NORMAL: 0, WARNING: 1, CRITICAL: 2 };

async function insertRow(row: Record<string, unknown>, previous: { alert_level: string | null; acknowledged_at: string | null; acknowledged_by: string | null } | null = null, reanalysis = false) {
  const worse = (LEVEL_RANK[String(row.alert_level)] ?? 0) > (LEVEL_RANK[previous?.alert_level ?? "NORMAL"] ?? 0);
  const quiet = reanalysis && !worse;
  // A quiet re-analysis keeps the operator's earlier acknowledgement.
  const toInsert = quiet && previous?.acknowledged_at ? { ...row, acknowledged_at: previous.acknowledged_at, acknowledged_by: previous.acknowledged_by } : row;
  const { data, error } = await supabaseAdmin().from("change_detections").insert(toInsert).select("*").single();
  if (error) throw new Error(`Could not store analysis: ${error.message}`);
  // Tell open dashboards (ids and level only; they fetch details through the authenticated API).
  if (!quiet) await broadcast("detection", { detection_id: data.id, capture_id: data.capture_id, alert_level: data.alert_level, status: data.status });
  return data;
}
