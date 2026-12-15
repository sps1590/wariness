"use client";

import { useState } from "react";
import { AlertTriangle, Layers, Satellite, Timer } from "lucide-react";
import { fmtUTC } from "@/lib/geo";
import type { SatCaptureView } from "@/lib/satellite/types";

export function ageText(iso: string, now: number): string {
  if (!now) return "";
  const h = Math.max(0, (now - new Date(iso).getTime()) / 3_600_000);
  if (h < 1) return "less than an hour ago";
  if (h < 48) return `${Math.round(h)} hours ago`;
  return `${Math.round(h / 24)} days ago`;
}

export const missionName = (m: "s1" | "s2") => (m === "s2" ? "Sentinel-2 optical" : "Sentinel-1 radar");

/** One satellite image with its true age, the AI reading and, when available, the earlier image to compare. */
export default function SatCard({ c, now }: { c: SatCaptureView; now: number }) {
  const [showPrev, setShowPrev] = useState(false);
  const a = c.analysis;
  const shown = showPrev && c.previousUrl ? c.previousUrl : c.url;
  const stale = now > 0 && now - new Date(c.sceneAt).getTime() > 4 * 86_400_000;

  return (
    <article className="rounded-xl border border-line/60 bg-black/30 p-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-accent">
          <Satellite className="h-3.5 w-3.5" /> {missionName(c.mission)}
        </span>
        <span className="font-mono text-[11px] text-foreground/70" title={fmtUTC(new Date(c.sceneAt))}>
          imaged {ageText(c.sceneAt, now)}
        </span>
        {c.cloud != null && <span className="font-mono text-[11px] text-foreground/50">cloud {Math.round(c.cloud)}%</span>}
        {c.significant && <span className="rounded bg-danger px-1.5 py-0.5 font-mono text-[10px] font-bold text-black">CHANGE FOUND</span>}
        {stale && <span className="inline-flex items-center gap-1 font-mono text-[10px] text-warn"><Timer className="h-3 w-3" /> older than 4 days</span>}
      </div>
      <p className="mt-0.5 font-mono text-[10px] text-foreground/45">{fmtUTC(new Date(c.sceneAt))}</p>

      {shown ? (
        <div className="relative mt-2 overflow-hidden rounded-lg border border-line/50 bg-black">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={shown} alt={`${missionName(c.mission)} view of the area${showPrev ? " (earlier)" : ""}`} className="block aspect-square w-full object-cover" />
          {!showPrev && (
            <span aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 h-8 w-8 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white/80 shadow-[0_0_0_1px_rgba(0,0,0,.6)]" />
          )}
          <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[10px] text-accent">
            {showPrev && c.previousAt ? `EARLIER · ${fmtUTC(new Date(c.previousAt)).slice(0, 16)}` : `NEWEST · circle = requested spot · ${c.radiusKm * 2} km wide`}
          </span>
        </div>
      ) : (
        <p className="mt-2 rounded border border-warn/40 bg-warn/10 p-2 text-xs text-warn">The image link expired. Reload to see it again.</p>
      )}

      {c.previousUrl && (
        <button onClick={() => setShowPrev((v) => !v)} className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1 text-xs text-accent">
          <Layers className="h-3.5 w-3.5" /> {showPrev ? "Show newest" : `Compare with earlier image (${c.previousAt ? fmtUTC(new Date(c.previousAt)).slice(0, 10) : ""})`}
        </button>
      )}

      {a ? (
        <div className="mt-2 space-y-1.5 text-xs">
          <p className="leading-snug text-foreground/85">{a.summary}</p>
          {a.observations.filter((o) => o.kind !== "no_change").length > 0 && (
            <ul className="space-y-1">
              {a.observations
                .filter((o) => o.kind !== "no_change")
                .map((o, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="mt-px shrink-0 font-mono text-accent">{o.confidence}%</span>
                    <span className="leading-snug">
                      <b className="font-medium">{o.kind.replace(/_/g, " ")}:</b> {o.description}
                    </span>
                  </li>
                ))}
            </ul>
          )}
          <p className="text-[11px] text-foreground/50">
            {a.comparedWith ? `Compared with the ${fmtUTC(new Date(a.comparedWith)).slice(0, 10)} image.` : "No earlier image of this spot yet, so nothing to compare. This becomes the baseline."} Image quality: {a.quality}
            {a.qualityNote ? `, ${a.qualityNote}` : ""}.
          </p>
        </div>
      ) : (
        <p className="mt-2 text-[11px] text-foreground/50">{c.trigger === "auto" ? "Stored as a baseline for later comparison." : "The AI reading was not available for this image."}</p>
      )}
    </article>
  );
}

export function SatLimits() {
  return (
    <p className="flex gap-2 rounded-lg border border-warn/40 bg-warn/10 p-2.5 text-[11px] leading-snug text-warn">
      <AlertTriangle className="mt-px h-4 w-4 shrink-0" />
      <span>
        <b>This is not a live view.</b> Free Sentinel satellites pass over each place every few days, so the image shows the place at the time stated, not now. Detail is 10 m per pixel:
        you can see new clearings, tracks, camps, buildings, boats and ships, but not people, weapons or single vehicles. Ground photos remain the way to see the moment.
      </span>
    </p>
  );
}
