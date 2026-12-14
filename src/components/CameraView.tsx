"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Compass,
  Crosshair,
  Ghost,
  ImageUp,
  Loader2,
  Map as MapIcon,
  RefreshCw,
  Satellite,
  Type,
  X,
} from "lucide-react";
import InstallButton from "@/components/InstallButton";
import { useTelemetry } from "@/hooks/useTelemetry";
import { apiFetch } from "@/lib/auth/client";
import { captureFromVideo, prepareGalleryFile, submitImage, type PreparedImage } from "@/lib/capture";
import { fmtBST, fmtHeading, fmtUTC, haversineM } from "@/lib/geo";
import type { NearbyCapture, SourceType } from "@/lib/types";

type CamState = "starting" | "live" | "error";

interface Detection {
  status: "completed" | "failed" | "baseline";
  alert_level: "CRITICAL" | "WARNING" | "NORMAL" | null;
  threat_severity: string | null;
  detailed_findings: string | null;
  detected_presets: { name: string; confidence: number }[];
  comparison_meta: { viewpoint_reliability?: "high" | "medium" | "low" } | null;
  district: string | null;
  upazila: string | null;
  error: string | null;
}

interface Toast {
  id: number;
  kind: "busy" | "ok" | "error" | "warn" | "critical";
  text: string;
  retry?: () => void;
}

const GHOST_RADIUS_M = 50;
const GHOST_REFETCH_M = 15;

function useClock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export default function CameraView() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const toastId = useRef(0);
  const lastGhostFetch = useRef<{ lat: number; lng: number } | null>(null);

  const { fix, gpsError, heading, pitch, sensorState, requestSensors, snapshot } = useTelemetry();
  const now = useClock();

  const [cam, setCam] = useState<CamState>("starting");
  const [camError, setCamError] = useState<string | null>(null);
  const [ghostOn, setGhostOn] = useState(true);
  const [ghost, setGhost] = useState<NearbyCapture | null>(null);
  const [burnIn, setBurnIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadSource, setUploadSource] = useState<SourceType>("drone");

  // --- Camera: rear camera, started immediately ---------------------------
  const startCamera = useCallback(async () => {
    setCam("starting");
    setCamError(null);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Camera needs a secure (HTTPS) connection");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      streamRef.current = stream;
      const v = videoRef.current;
      if (v) {
        v.srcObject = stream;
        await v.play().catch(() => {});
      }
      setCam("live");
    } catch (e) {
      setCam("error");
      setCamError(e instanceof Error ? e.message : "Camera unavailable");
    }
  }, []);

  useEffect(() => {
    startCamera();
    return () => streamRef.current?.getTracks().forEach((t) => t.stop());
  }, [startCamera]);

  // iOS releases compass/tilt only after a touch, so use the first touch anywhere.
  useEffect(() => {
    if (sensorState !== "needs-permission") return;
    const once = () => requestSensors();
    window.addEventListener("pointerdown", once, { once: true });
    return () => window.removeEventListener("pointerdown", once);
  }, [sensorState, requestSensors]);

  // --- Ghost overlay: last image within 50 m of the current GPS lock -------
  const loadGhost = useCallback(async (lat: number, lng: number) => {
    lastGhostFetch.current = { lat, lng };
    try {
      const res = await apiFetch(`/api/captures/nearby?lat=${lat}&lng=${lng}&radius=${GHOST_RADIUS_M}&limit=1`);
      if (!res.ok) return;
      const data = (await res.json()) as { captures: NearbyCapture[] };
      setGhost(data.captures[0] ?? null);
    } catch {
      /* offline: keep the previous ghost */
    }
  }, []);

  useEffect(() => {
    if (!fix) return;
    const last = lastGhostFetch.current;
    if (!last || haversineM(last.lat, last.lng, fix.latitude, fix.longitude) > GHOST_REFETCH_M) {
      loadGhost(fix.latitude, fix.longitude);
    }
  }, [fix, loadGhost]);

  // --- Toasts ---------------------------------------------------------------
  const pushToast = useCallback((t: Omit<Toast, "id">, ttl?: number) => {
    const id = ++toastId.current;
    setToasts((all) => [...all.slice(-2), { ...t, id }]);
    if (ttl) setTimeout(() => setToasts((all) => all.filter((x) => x.id !== id)), ttl);
    return id;
  }, []);
  const dropToast = useCallback((id: number) => setToasts((all) => all.filter((x) => x.id !== id)), []);

  // --- AI result: poll until the server-side comparison finishes ----------------
  const watchAnalysis = useCallback(
    async (captureId: string) => {
      const busyId = pushToast({ kind: "busy", text: "AI comparing with previous images…" });
      const deadline = Date.now() + 70_000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 2000));
        try {
          const res = await apiFetch(`/api/detections?capture_id=${captureId}&limit=1`, { cache: "no-store" });
          if (!res.ok) continue;
          const d = ((await res.json()) as { detections: Detection[] }).detections[0];
          if (!d) continue;
          dropToast(busyId);
          const where = [d.upazila, d.district].filter(Boolean).join(", ");
          const hits = d.detected_presets.map((p) => p.name).join(", ");
          if (d.status === "baseline") {
            pushToast({ kind: "ok", text: `Baseline set${where ? ` · ${where}` : ""}` }, 5000);
          } else if (d.status === "failed") {
            pushToast({ kind: "error", text: "AI comparison failed. It will be retried from the dashboard." });
          } else if (d.comparison_meta?.viewpoint_reliability === "low") {
            // The model could not compare these frames: never report that as "no change".
            pushToast({
              kind: "warn",
              text: `Viewpoint does not match the earlier images, so this comparison is unreliable. Line up with the ghost overlay and retake.${hits ? ` Possible: ${hits}.` : ""}`,
            });
          } else if (d.alert_level === "CRITICAL" || d.alert_level === "WARNING") {
            pushToast({
              kind: d.alert_level === "CRITICAL" ? "critical" : "warn",
              text: `${d.alert_level}${hits ? ` · ${hits}` : ""}${where ? ` · ${where}` : ""}${d.detailed_findings ? ` — ${d.detailed_findings}` : ""}`,
            });
            if (d.alert_level === "CRITICAL") navigator.vibrate?.([200, 100, 200]);
          } else {
            pushToast({ kind: "ok", text: `NORMAL · no significant change${where ? ` · ${where}` : ""}` }, 6000);
          }
          return;
        } catch {
          /* keep polling */
        }
      }
      dropToast(busyId);
      pushToast({ kind: "warn", text: "AI result is taking longer than expected. Check the dashboard." }, 8000);
    },
    [dropToast, pushToast],
  );

  // --- Submit (shared by shutter and gallery) --------------------------------
  const submit = useCallback(
    async (img: PreparedImage, label: string) => {
      const busyId = pushToast({ kind: "busy", text: `Uploading ${label}…` });
      try {
        const r = await submitImage(img);
        dropToast(busyId);
        pushToast(
          {
            kind: "ok",
            text:
              r.sequence_role === "baseline"
                ? "Baseline stored for this location"
                : `Image #${r.sequence_index} stored at this location`,
          },
          6000,
        );
        loadGhost(img.meta.latitude, img.meta.longitude);
        void watchAnalysis(r.id);
      } catch (e) {
        dropToast(busyId);
        pushToast({
          kind: "error",
          text: e instanceof Error ? e.message : "Upload failed",
          retry: () => submit(img, label),
        });
      }
    },
    [dropToast, loadGhost, pushToast, watchAnalysis],
  );

  // --- Shutter: one tap captures, embeds telemetry and submits ---------------
  const shoot = useCallback(async () => {
    const v = videoRef.current;
    if (!v || busy) return;
    const snap = snapshot();
    if (!snap.fix) return;
    setBusy(true);
    setFlash((n) => n + 1);
    navigator.vibrate?.(30);
    try {
      const label = (streamRef.current?.getVideoTracks()[0]?.label as string | undefined) ?? "camera";
      const img = await captureFromVideo(v, snap, { burnIn, cameraLabel: label });
      void submit(img, "capture");
    } catch (e) {
      pushToast({ kind: "error", text: e instanceof Error ? e.message : "Capture failed" });
    } finally {
      setBusy(false);
    }
  }, [burnIn, busy, pushToast, snapshot, submit]);

  const onFile = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      setUploadOpen(false);
      const id = pushToast({ kind: "busy", text: "Reading file metadata…" });
      try {
        const img = await prepareGalleryFile(file, snapshot(), uploadSource);
        dropToast(id);
        const where = img.meta.location_source === "exif" ? "GPS read from file" : "GPS filled from device";
        pushToast({ kind: "ok", text: where }, 3000);
        void submit(img, file.name);
      } catch (e) {
        dropToast(id);
        pushToast({ kind: "error", text: e instanceof Error ? e.message : "Could not read file" });
      }
    },
    [dropToast, pushToast, snapshot, submit, uploadSource],
  );

  // --- Derived UI values -----------------------------------------------------
  const acc = fix?.accuracy ?? null;
  const gpsTone = acc == null ? "text-danger" : acc <= 10 ? "text-accent" : acc <= 30 ? "text-warn" : "text-danger";
  const canShoot = cam === "live" && !!fix && !busy;
  const ghostDist = ghost && fix ? haversineM(ghost.latitude, ghost.longitude, fix.latitude, fix.longitude) : null;

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-black">
      {/* Live viewfinder */}
      <video ref={videoRef} playsInline muted autoPlay className="absolute inset-0 h-full w-full object-cover" />

      {/* Ghost overlay: previous frame at 35% for one-tap alignment */}
      {ghostOn && ghost?.image_url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={ghost.image_url}
          alt=""
          className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-35"
        />
      )}

      {/* Reticle */}
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <Crosshair className="h-12 w-12 text-accent/50" strokeWidth={1} />
      </div>

      {flash > 0 && <div key={flash} className="shutter-flash pointer-events-none absolute inset-0 bg-white" />}

      {/* Top HUD */}
      <header className="safe-top absolute inset-x-0 top-0 space-y-2 px-3">
        <div className="flex items-center justify-between">
          <div className="hud-panel flex items-center gap-2 rounded-full px-3 py-1.5">
            <span className={`h-2 w-2 rounded-full ${cam === "live" ? "bg-accent" : "bg-danger"}`} />
            <span className="font-mono text-xs font-semibold tracking-widest text-accent">BD-SENTINEL AI</span>
          </div>
          <div className="flex items-center gap-2">
            <InstallButton className="hud-panel" />
            <Link href="/dashboard" className="hud-panel flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs text-accent">
              <MapIcon className="h-4 w-4" /> Dashboard
            </Link>
          </div>
        </div>

        <div className="hud-panel grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg p-2 font-mono text-[11px] leading-tight sm:grid-cols-4">
          <div>
            <div className="text-[9px] tracking-widest text-foreground/50">GPS</div>
            {fix ? (
              <div className={gpsTone}>
                {fix.latitude.toFixed(6)}, {fix.longitude.toFixed(6)}
                <span className="text-foreground/60"> ±{Math.round(fix.accuracy)}m</span>
              </div>
            ) : (
              <div className="text-warn">{gpsError ?? "Acquiring lock…"}</div>
            )}
          </div>
          <div>
            <div className="text-[9px] tracking-widest text-foreground/50">HEADING</div>
            <div className="flex items-center gap-1 text-accent">
              <Compass className="h-3.5 w-3.5 transition-transform" style={{ transform: `rotate(${(heading ?? 0) - 45}deg)` }} />
              {heading != null ? fmtHeading(heading) : sensorState === "needs-permission" ? "Tap to enable" : "No compass"}
            </div>
          </div>
          <div>
            <div className="text-[9px] tracking-widest text-foreground/50">PITCH</div>
            <div className="text-accent">{pitch != null ? `${pitch.toFixed(0)}°` : "--"}</div>
          </div>
          <div>
            <div className="text-[9px] tracking-widest text-foreground/50">TIME</div>
            <div className="text-accent">{now ? fmtBST(now) : "--"}</div>
            <div className="text-foreground/50">{now ? fmtUTC(now) : ""}</div>
          </div>
        </div>

        {ghostOn && ghost && (
          <div className="hud-panel inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-[10px] text-accent">
            <Ghost className="h-3.5 w-3.5" />
            GHOST · {ghost.sequence_role.toUpperCase()} · {new Date(ghost.captured_at).toLocaleDateString()}
            {ghostDist != null && ` · ${Math.round(ghostDist)}m away`}
          </div>
        )}
      </header>

      {/* Camera / permission problems */}
      {cam === "error" && (
        <div className="absolute inset-x-6 top-1/2 -translate-y-1/2 rounded-xl border border-danger/40 bg-black/80 p-4 text-center">
          <AlertTriangle className="mx-auto mb-2 h-6 w-6 text-danger" />
          <p className="text-sm">{camError}</p>
          <button onClick={startCamera} className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-line px-4 py-1.5 text-sm text-accent">
            <RefreshCw className="h-4 w-4" /> Retry camera
          </button>
        </div>
      )}

      {/* Toasts */}
      <div className="absolute inset-x-3 bottom-36 space-y-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`hud-panel flex items-center gap-2 rounded-lg px-3 py-2 text-sm ${
              t.kind === "error" || t.kind === "critical" ? "border-danger/70" : t.kind === "warn" ? "border-warn/70" : ""
            }`}
          >
            {t.kind === "busy" && <Loader2 className="h-4 w-4 animate-spin text-accent" />}
            {t.kind === "ok" && <Check className="h-4 w-4 text-accent" />}
            {(t.kind === "error" || t.kind === "critical") && <AlertTriangle className="h-4 w-4 shrink-0 text-danger" />}
            {t.kind === "warn" && <AlertTriangle className="h-4 w-4 shrink-0 text-warn" />}
            <span className="flex-1">{t.text}</span>
            {t.retry && (
              <button
                onClick={() => {
                  dropToast(t.id);
                  t.retry?.();
                }}
                className="rounded-full border border-line px-2 py-0.5 text-xs text-accent"
              >
                Retry
              </button>
            )}
            {(t.kind === "error" || t.kind === "critical" || t.kind === "warn") && (
              <button onClick={() => dropToast(t.id)} aria-label="Dismiss">
                <X className="h-4 w-4 text-foreground/60" />
              </button>
            )}
          </div>
        ))}
      </div>

      {/* Upload sheet */}
      {uploadOpen && (
        <div className="hud-panel absolute inset-x-3 bottom-32 rounded-xl p-3">
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="font-semibold text-accent">Upload photo or drone frame</span>
            <button onClick={() => setUploadOpen(false)} aria-label="Close">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mb-3 grid grid-cols-3 gap-1.5 text-xs">
            {(
              [
                ["drone", "Drone"],
                ["satellite", "Satellite"],
                ["mobile_cam", "Phone"],
              ] as [SourceType, string][]
            ).map(([val, label]) => (
              <button
                key={val}
                onClick={() => setUploadSource(val)}
                className={`rounded-md border px-2 py-1.5 ${
                  uploadSource === val ? "border-accent bg-accent/15 text-accent" : "border-line text-foreground/70"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            onClick={() => fileRef.current?.click()}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-accent py-2.5 text-sm font-semibold text-black"
          >
            <ImageUp className="h-4 w-4" /> Choose image
          </button>
          <p className="mt-2 text-[11px] leading-snug text-foreground/60">
            GPS and time are read from the file&apos;s EXIF. The device GPS is used only if the file has none.
          </p>
        </div>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          void onFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      {/* Bottom controls */}
      <footer className="safe-bottom absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/80 to-transparent px-6 pt-10">
        <button
          onClick={() => setUploadOpen((o) => !o)}
          className="hud-panel flex h-12 w-12 items-center justify-center rounded-full text-accent"
          aria-label="Upload from gallery or drone"
        >
          <ImageUp className="h-5 w-5" />
        </button>

        <button
          onClick={shoot}
          disabled={!canShoot}
          aria-label="Capture"
          className="flex h-[76px] w-[76px] items-center justify-center rounded-full border-4 border-white/90 transition active:scale-95 disabled:opacity-35"
        >
          <span className={`h-[58px] w-[58px] rounded-full ${canShoot ? "bg-accent" : "bg-foreground/40"}`}>
            {busy && <Loader2 className="m-auto mt-[17px] h-6 w-6 animate-spin text-black" />}
          </span>
        </button>

        <div className="flex gap-2">
          <button
            onClick={() => setGhostOn((g) => !g)}
            className={`hud-panel flex h-12 w-12 items-center justify-center rounded-full ${ghostOn ? "text-accent" : "text-foreground/40"}`}
            aria-label="Toggle ghost overlay"
            aria-pressed={ghostOn}
          >
            <Ghost className="h-5 w-5" />
          </button>
          <button
            onClick={() => setBurnIn((b) => !b)}
            className={`hud-panel flex h-12 w-12 items-center justify-center rounded-full ${burnIn ? "text-accent" : "text-foreground/40"}`}
            aria-label="Toggle burned-in telemetry text"
            aria-pressed={burnIn}
          >
            <Type className="h-5 w-5" />
          </button>
        </div>
      </footer>

      {cam === "live" && !fix && (
        <div className="pointer-events-none absolute inset-x-0 bottom-28 flex justify-center">
          <div className="hud-panel flex items-center gap-2 rounded-full px-3 py-1 text-xs text-warn">
            <Satellite className="h-3.5 w-3.5" /> Waiting for GPS lock…
          </div>
        </div>
      )}
    </main>
  );
}
