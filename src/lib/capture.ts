import { apiFetch } from "@/lib/auth/client";
import { BUCKET } from "@/lib/bucket";
import { blobToDataUrl, dataUrlToBlob, embedTelemetry, readFileExif } from "@/lib/exif";
import { fmtBST, fmtHeading } from "@/lib/geo";
import { sha256Hex } from "@/lib/hash";
import { supabaseBrowser } from "@/lib/supabase/browser";
import type { TelemetrySnapshot } from "@/hooks/useTelemetry";
import type { LocationSource, SourceType, SubmitMeta, SubmitResult } from "@/lib/types";

export interface PreparedImage {
  blob: Blob;
  meta: Omit<SubmitMeta, "path" | "sha256" | "mime" | "size_bytes">;
  sha256: string;
}

function deviceInfo(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    language: navigator.language,
    screen: `${screen.width}x${screen.height}@${window.devicePixelRatio}`,
    ...extra,
  };
}

function burnInStrip(ctx: CanvasRenderingContext2D, w: number, h: number, lines: string[]) {
  const fontPx = Math.max(14, Math.round(w / 70));
  const pad = Math.round(fontPx * 0.6);
  const boxH = lines.length * (fontPx + 4) + pad * 2;
  ctx.fillStyle = "rgba(0,0,0,0.6)";
  ctx.fillRect(0, h - boxH, w, boxH);
  ctx.fillStyle = "#4ade80";
  ctx.font = `${fontPx}px ui-monospace, Menlo, Consolas, monospace`;
  ctx.textBaseline = "top";
  lines.forEach((t, i) => ctx.fillText(t, pad, h - boxH + pad + i * (fontPx + 4)));
}

/** Grabs the current viewfinder frame, burns in (optional) and embeds telemetry into the JPEG. */
export async function captureFromVideo(
  video: HTMLVideoElement,
  snap: TelemetrySnapshot,
  opts: { burnIn: boolean; cameraLabel?: string },
): Promise<PreparedImage> {
  if (!snap.fix) throw new Error("No GPS lock yet");
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) throw new Error("Camera is not ready");

  const when = new Date();
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available");
  ctx.drawImage(video, 0, 0, w, h);

  if (opts.burnIn) {
    burnInStrip(ctx, w, h, [
      `LAT ${snap.fix.latitude.toFixed(6)}  LON ${snap.fix.longitude.toFixed(6)}  ±${Math.round(snap.fix.accuracy)}m`,
      `HDG ${fmtHeading(snap.heading)}  PITCH ${snap.pitch == null ? "--" : snap.pitch.toFixed(0)}°`,
      fmtBST(when),
    ]);
  }

  const raw = canvas.toDataURL("image/jpeg", 0.9);
  const withExif = embedTelemetry(raw, {
    latitude: snap.fix.latitude,
    longitude: snap.fix.longitude,
    altitude: snap.fix.altitude,
    accuracy: snap.fix.accuracy,
    heading: snap.heading,
    pitch: snap.pitch,
    capturedAt: when,
    source: "mobile_cam",
    device: navigator.userAgent,
  });
  const blob = dataUrlToBlob(withExif);

  return {
    blob,
    sha256: await sha256Hex(blob),
    meta: {
      image_width: w,
      image_height: h,
      latitude: snap.fix.latitude,
      longitude: snap.fix.longitude,
      gps_accuracy_m: snap.fix.accuracy,
      altitude_m: snap.fix.altitude,
      heading_degrees: snap.heading,
      pitch_degrees: snap.pitch,
      captured_at: when.toISOString(),
      source_type: "mobile_cam",
      location_source: "live_gps",
      exif_embedded: true,
      device_info: deviceInfo({ camera: opts.cameraLabel ?? null }),
    },
  };
}

async function imageSize(file: Blob): Promise<{ w: number; h: number } | null> {
  try {
    const bmp = await createImageBitmap(file);
    const size = { w: bmp.width, h: bmp.height };
    bmp.close();
    return size;
  } catch {
    return null;
  }
}

async function isJpeg(file: Blob): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  return head[0] === 0xff && head[1] === 0xd8;
}

/**
 * Gallery / drone upload. Embedded EXIF GPS + timestamp are used when present (file stays
 * byte-for-byte untouched). Only if the tags were stripped do we fall back to the device's
 * current GPS, and then write that into the JPEG headers.
 */
export async function prepareGalleryFile(file: File, snap: TelemetrySnapshot, source: SourceType): Promise<PreparedImage> {
  const exif = await readFileExif(file);
  const size = await imageSize(file);
  const hasGps = exif.latitude != null && exif.longitude != null;

  if (!hasGps && !snap.fix) {
    throw new Error("This file has no GPS data and the device has no GPS lock yet. Wait for a lock and try again.");
  }

  const locationSource: LocationSource = hasGps ? "exif" : "device_fallback";
  const lat = hasGps ? exif.latitude! : snap.fix!.latitude;
  const lng = hasGps ? exif.longitude! : snap.fix!.longitude;
  const capturedAt = exif.capturedAt ?? new Date(file.lastModified || Date.now());
  const heading = exif.heading ?? (hasGps ? null : snap.heading);

  let blob: Blob = file;
  let embedded = hasGps;
  if (!hasGps && (await isJpeg(file))) {
    const dataUrl = await blobToDataUrl(file);
    blob = dataUrlToBlob(
      embedTelemetry(dataUrl, {
        latitude: lat,
        longitude: lng,
        altitude: snap.fix?.altitude ?? null,
        accuracy: snap.fix?.accuracy ?? null,
        heading,
        pitch: snap.pitch,
        capturedAt,
        source,
        device: navigator.userAgent,
      }),
    );
    embedded = true;
  }

  return {
    blob,
    sha256: await sha256Hex(blob),
    meta: {
      image_width: size?.w ?? null,
      image_height: size?.h ?? null,
      latitude: lat,
      longitude: lng,
      gps_accuracy_m: hasGps ? null : (snap.fix?.accuracy ?? null),
      altitude_m: hasGps ? exif.altitude : (snap.fix?.altitude ?? null),
      heading_degrees: heading,
      pitch_degrees: hasGps ? null : snap.pitch,
      captured_at: capturedAt.toISOString(),
      source_type: source,
      location_source: locationSource,
      exif_embedded: embedded,
      device_info: deviceInfo({ file_name: file.name, file_device: exif.device }),
    },
  };
}

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `Request failed (${res.status})`);
  return body as T;
}

/** 1) signed upload slot -> 2) direct upload to storage -> 3) server verifies SHA-256 and records it. */
export async function submitImage(img: PreparedImage): Promise<SubmitResult> {
  const mime = img.blob.type || "image/jpeg";

  const slot = await json<{ path: string; token: string }>(
    await apiFetch("/api/captures/prepare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mime }),
    }),
  );

  const { error } = await supabaseBrowser().storage.from(BUCKET).uploadToSignedUrl(slot.path, slot.token, img.blob, {
    contentType: mime,
  });
  if (error) throw new Error(`Upload failed: ${error.message}`);

  const meta: SubmitMeta = { ...img.meta, path: slot.path, sha256: img.sha256, mime, size_bytes: img.blob.size };
  return json<SubmitResult>(
    await apiFetch("/api/captures", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(meta),
    }),
  );
}
