"use client";

import { useCallback, useRef, useState } from "react";
import { ChevronsLeftRight } from "lucide-react";
import type { AlertImage, DetectionDetail } from "@/lib/alerts";
import { fmtBST, fmtHeading } from "@/lib/geo";

interface Props {
  before: AlertImage | null;
  after: AlertImage & { gps_accuracy_m?: number | null };
  boxes: DetectionDetail["bounding_boxes"];
  showZones: boolean;
  /** Label for the right-hand side, e.g. "AFTER #3". */
  afterLabel: string;
}

const hud = "pointer-events-none absolute z-10 rounded bg-black/60 px-1.5 py-0.5 font-mono text-[10px] leading-tight text-accent";

/**
 * Swipe comparison. Left of the handle shows the previous image, right shows the newest one.
 * AI change zones are drawn only over the newest image, and a telemetry HUD sits on top of both.
 */
export default function CompareSlider({ before, after, boxes, showZones, afterLabel }: Props) {
  const [pos, setPos] = useState(50);
  const frame = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  const setFromX = useCallback((clientX: number) => {
    const r = frame.current?.getBoundingClientRect();
    if (!r || r.width === 0) return;
    setPos(Math.min(100, Math.max(0, ((clientX - r.left) / r.width) * 100)));
  }, []);

  const ratio = after.image_width && after.image_height ? after.image_width / after.image_height : 16 / 9;

  return (
    <div
      ref={frame}
      className="relative w-full touch-none select-none overflow-hidden rounded-lg border border-line bg-black"
      style={{ aspectRatio: ratio }}
      onPointerDown={(e) => {
        dragging.current = true;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        setFromX(e.clientX);
      }}
      onPointerMove={(e) => dragging.current && setFromX(e.clientX)}
      onPointerUp={() => (dragging.current = false)}
      onPointerCancel={() => (dragging.current = false)}
      role="slider"
      aria-label="Before and after comparison"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pos)}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") setPos((p) => Math.max(0, p - 5));
        if (e.key === "ArrowRight") setPos((p) => Math.min(100, p + 5));
      }}
    >
      {/* BEFORE (full frame underneath) */}
      {before?.image_url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={before.image_url} alt="Previous image" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
      )}

      {/* AFTER (revealed from the handle to the right edge) */}
      <div className="absolute inset-0" style={{ clipPath: before ? `inset(0 0 0 ${pos}%)` : undefined }}>
        {after.image_url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={after.image_url} alt="Newest image" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
        )}
        {showZones &&
          boxes.map((b, i) => (
            <div
              key={i}
              className="pointer-events-none absolute border-2 border-danger"
              style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%`, background: "rgba(248,113,113,0.14)" }}
            >
              <span className="absolute -top-px left-0 max-w-full -translate-y-full truncate rounded-sm bg-danger px-1 font-mono text-[9px] font-semibold text-black">
                {b.label} {Math.round(b.confidence)}%
              </span>
            </div>
          ))}
      </div>

      {/* Handle */}
      {before && (
        <div className="pointer-events-none absolute inset-y-0 z-20" style={{ left: `${pos}%` }}>
          <div className="absolute inset-y-0 -translate-x-1/2 border-l-2 border-white/90" />
          <div className="absolute top-1/2 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-black/70 text-white">
            <ChevronsLeftRight className="h-4 w-4" />
          </div>
        </div>
      )}

      {/* Telemetry HUD */}
      {before && (
        <div className={`${hud} left-1.5 top-1.5`}>
          BEFORE · {fmtBST(new Date(before.captured_at)).slice(5, 16)} · {fmtHeading(before.heading_degrees)}
        </div>
      )}
      <div className={`${hud} right-1.5 top-1.5`}>{afterLabel}</div>
      <div className={`${hud} bottom-1.5 left-1.5 right-1.5 flex flex-wrap justify-between gap-x-3`}>
        <span>
          {after.latitude.toFixed(5)}, {after.longitude.toFixed(5)}
          {after.gps_accuracy_m != null ? ` ±${Math.round(after.gps_accuracy_m)}m` : ""}
        </span>
        <span>
          {fmtHeading(after.heading_degrees)} · {fmtBST(new Date(after.captured_at)).slice(0, 19)} · #{after.sha256.slice(0, 8)}
        </span>
      </div>
    </div>
  );
}
