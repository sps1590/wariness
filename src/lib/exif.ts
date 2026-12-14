import piexif from "piexifjs";
import * as exifr from "exifr";
import { dhakaParts, normDeg } from "./geo";

export interface EmbedData {
  latitude: number;
  longitude: number;
  altitude: number | null;
  accuracy: number | null;
  heading: number | null;
  pitch: number | null;
  capturedAt: Date;
  source: string;
  device: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Writes GPS position, camera heading, timestamps and a telemetry JSON block into the
 * EXIF headers of a JPEG data URL, so the image carries its own geospatial metadata.
 * Existing EXIF in the file is kept and only these fields are overwritten.
 */
export function embedTelemetry(jpegDataUrl: string, d: EmbedData): string {
  let exifObj: ReturnType<typeof piexif.load>;
  try {
    exifObj = piexif.load(jpegDataUrl);
  } catch {
    exifObj = { "0th": {}, Exif: {}, GPS: {}, Interop: {}, "1st": {} };
  }

  const zeroth = (exifObj["0th"] ??= {});
  const exif = (exifObj.Exif ??= {});
  const gps = (exifObj.GPS ??= {});

  const local = dhakaParts(d.capturedAt);
  const stamp = `${local.y}:${local.mo}:${local.d} ${local.h}:${local.mi}:${local.s}`;

  zeroth[piexif.ImageIFD.Make] = "BD-Sentinel AI";
  zeroth[piexif.ImageIFD.Software] = "BD-Sentinel AI field camera";
  zeroth[piexif.ImageIFD.DateTime] = stamp;
  zeroth[piexif.ImageIFD.ImageDescription] = JSON.stringify({
    app: "bd-sentinel-ai",
    v: 1,
    lat: +d.latitude.toFixed(7),
    lng: +d.longitude.toFixed(7),
    acc_m: d.accuracy == null ? null : +d.accuracy.toFixed(1),
    hdg: d.heading == null ? null : +normDeg(d.heading).toFixed(1),
    pitch: d.pitch == null ? null : +d.pitch.toFixed(1),
    utc: d.capturedAt.toISOString(),
    src: d.source,
  });
  exif[piexif.ExifIFD.DateTimeOriginal] = stamp;
  exif[piexif.ExifIFD.DateTimeDigitized] = stamp;

  const lat = Math.abs(d.latitude);
  const lng = Math.abs(d.longitude);
  gps[piexif.GPSIFD.GPSVersionID] = [2, 3, 0, 0];
  gps[piexif.GPSIFD.GPSLatitudeRef] = d.latitude >= 0 ? "N" : "S";
  gps[piexif.GPSIFD.GPSLatitude] = piexif.GPSHelper.degToDmsRational(lat);
  gps[piexif.GPSIFD.GPSLongitudeRef] = d.longitude >= 0 ? "E" : "W";
  gps[piexif.GPSIFD.GPSLongitude] = piexif.GPSHelper.degToDmsRational(lng);
  gps[piexif.GPSIFD.GPSMapDatum] = "WGS-84";
  if (d.altitude != null) {
    gps[piexif.GPSIFD.GPSAltitudeRef] = d.altitude < 0 ? 1 : 0;
    gps[piexif.GPSIFD.GPSAltitude] = [Math.round(Math.abs(d.altitude) * 100), 100];
  }
  if (d.heading != null) {
    gps[piexif.GPSIFD.GPSImgDirectionRef] = "M"; // magnetometer based
    gps[piexif.GPSIFD.GPSImgDirection] = [Math.round(normDeg(d.heading) * 100), 100];
  }
  const u = d.capturedAt;
  gps[piexif.GPSIFD.GPSDateStamp] = `${u.getUTCFullYear()}:${pad(u.getUTCMonth() + 1)}:${pad(u.getUTCDate())}`;
  gps[piexif.GPSIFD.GPSTimeStamp] = [
    [u.getUTCHours(), 1],
    [u.getUTCMinutes(), 1],
    [u.getUTCSeconds() * 100, 100],
  ];

  return piexif.insert(piexif.dump(exifObj), jpegDataUrl);
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [head, b64] = dataUrl.split(",");
  const mime = /data:([^;]+)/.exec(head)?.[1] ?? "image/jpeg";
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export interface FileExif {
  latitude: number | null;
  longitude: number | null;
  altitude: number | null;
  heading: number | null;
  capturedAt: Date | null;
  device: string | null;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? parseFloat(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};

/**
 * Reads embedded GPS, heading and timestamp from an existing photo or drone frame.
 * Drone files often keep heading in XMP (gimbal / flight yaw) instead of EXIF.
 */
export async function readFileExif(file: Blob): Promise<FileExif> {
  const empty: FileExif = { latitude: null, longitude: null, altitude: null, heading: null, capturedAt: null, device: null };
  try {
    const p = (await exifr.parse(file, {
      tiff: true,
      exif: true,
      gps: true,
      xmp: true,
      mergeOutput: true,
    })) as Record<string, unknown> | undefined;
    if (!p) return empty;

    const lat = num(p.latitude);
    const lng = num(p.longitude);
    const hasGps = lat != null && lng != null && !(lat === 0 && lng === 0);

    const rawHeading = num(p.GPSImgDirection) ?? num(p.GimbalYawDegree) ?? num(p.FlightYawDegree);
    const when = p.DateTimeOriginal ?? p.CreateDate ?? p.DateTime;
    const capturedAt = when instanceof Date && !Number.isNaN(when.getTime()) ? when : null;
    const device = [p.Make, p.Model].filter((x) => typeof x === "string" && x).join(" ") || null;

    return {
      latitude: hasGps ? lat : null,
      longitude: hasGps ? lng : null,
      altitude: num(p.GPSAltitude) ?? num(p.AbsoluteAltitude),
      heading: rawHeading == null ? null : normDeg(rawHeading),
      capturedAt,
      device,
    };
  } catch {
    return empty;
  }
}
