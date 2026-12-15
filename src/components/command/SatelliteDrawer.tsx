"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import SatCard, { SatLimits } from "@/components/command/SatCard";
import { apiFetch } from "@/lib/auth/client";
import type { SatCaptureView } from "@/lib/satellite/types";

export interface SatRequest {
  lat: number;
  lng: number;
  label: string;
  context?: string;
  captureId?: string | null;
  radiusKm?: number;
}

interface Props {
  title: string;
  /** Capture the newest images now. */
  request?: SatRequest;
  /** Or just show images already captured. */
  views?: SatCaptureView[];
  now: number;
  onClose: () => void;
  onDone: () => void;
}

/** Slide-over that fetches (or shows) satellite images for one place. */
export default function SatelliteDrawer({ title, request, views, now, onClose, onDone }: Props) {
  const [items, setItems] = useState<SatCaptureView[] | null>(views ?? null);
  const [notes, setNotes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (!request || started.current) return;
    started.current = true;
    (async () => {
      try {
        const res = await apiFetch("/api/command/satellite/capture", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lat: request.lat, lng: request.lng, radius_km: request.radiusKm ?? 2.5, capture_id: request.captureId ?? undefined, label: request.label, context: request.context }),
        });
        const body = (await res.json()) as { captures?: SatCaptureView[]; notes?: string[]; error?: string };
        setNotes(body.notes ?? []);
        if (!res.ok && !body.captures?.length) throw new Error(body.error ?? "Could not capture satellite images");
        setItems(body.captures ?? []);
        onDone();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not capture satellite images");
      }
    })();
  }, [request, onDone]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60" role="dialog" aria-modal="true" aria-label="Satellite images" onClick={onClose}>
      <div className="relative h-full w-full max-w-[520px] overflow-y-auto border-l border-line bg-[#070d09] p-4" onClick={(e) => e.stopPropagation()}>
        <button onClick={onClose} aria-label="Close satellite view" className="absolute right-2 top-2 rounded-full border border-line bg-black/60 p-1.5">
          <X className="h-4 w-4" />
        </button>
        <h2 className="pr-10 font-mono text-xs tracking-widest text-accent">SATELLITE VIEW</h2>
        <p className="mt-0.5 pr-10 text-sm font-semibold">{title}</p>
        {request && <p className="font-mono text-[11px] text-foreground/55">{request.lat.toFixed(4)}, {request.lng.toFixed(4)}</p>}

        <div className="mt-3 space-y-3">
          <SatLimits />
          {!items && !error && (
            <div className="flex items-center gap-2 py-6 text-sm text-foreground/70" role="status">
              <Loader2 className="h-5 w-5 animate-spin text-accent" /> Finding the newest satellite passes and reading them. This takes 10 to 30 seconds…
            </div>
          )}
          {error && <p className="rounded border border-danger/50 bg-danger/10 p-2 text-sm text-danger">{error}</p>}
          {items?.map((c) => <SatCard key={c.id} c={c} now={now} />)}
          {notes.map((n, i) => (
            <p key={i} className="rounded border border-line/50 p-2 text-xs text-foreground/70">{n}</p>
          ))}
        </div>
      </div>
    </div>
  );
}
