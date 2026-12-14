"use client";

import { useState } from "react";
import { ArrowLeft, BellOff, Download, Loader2, MapPin, ScanSearch } from "lucide-react";
import CompareSlider from "@/components/CompareSlider";
import { isActiveAlert, type AlertItem } from "@/lib/alerts";
import { apiFetch } from "@/lib/auth/client";
import { fmtBST, fmtHeading, fmtUTC } from "@/lib/geo";
import { fullArea, headline, LEVEL_COLOR, levelOf } from "@/lib/format";

interface Props {
  item: AlertItem;
  /** Keyword typed in the search bar; used for the re-scan button. */
  query: string;
  busy: boolean;
  onBack: () => void;
  onAck: (detectionId: string) => void;
  onRescan: () => void;
}

const Row = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <div className="flex justify-between gap-3 py-0.5">
    <span className="text-foreground/50">{k}</span>
    <span className="text-right">{v}</span>
  </div>
);

export default function ComparePanel({ item, query, busy, onBack, onAck, onRescan }: Props) {
  const [zones, setZones] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const c = item.capture;
  const d = item.detection;
  const lvl = levelOf(item);
  const color = LEVEL_COLOR[lvl];
  const afterLabel = d?.sequence_index ? `AFTER · IMG #${d.sequence_index}` : "NEWEST";

  async function exportBrief() {
    setExporting(true);
    setExportError(null);
    try {
      const res = await apiFetch(`/api/briefs/${c.id}`);
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Could not build the brief");
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "intel-brief.html";
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) {
      setExportError(e instanceof Error ? e.message : "Export failed");
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-3 p-3">
      <button onClick={onBack} className="inline-flex items-center gap-1 text-xs text-accent">
        <ArrowLeft className="h-3.5 w-3.5" /> Back to feed
      </button>

      <div className="flex items-start gap-3">
        <span className="rounded px-2 py-0.5 font-mono text-xs font-bold text-black" style={{ background: color }}>
          {lvl}
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold leading-tight">{headline(item)}</h2>
          <p className="flex items-center gap-1 text-xs text-foreground/70">
            <MapPin className="h-3 w-3 shrink-0" /> {fullArea(item)}
          </p>
        </div>
      </div>

      <CompareSlider before={item.previous} after={{ ...c }} boxes={d?.bounding_boxes ?? []} showZones={zones} afterLabel={afterLabel} />

      <div className="flex flex-wrap items-center gap-3 text-xs">
        <label className="flex items-center gap-1.5 text-foreground/80">
          <input type="checkbox" checked={zones} onChange={(e) => setZones(e.target.checked)} className="accent-green-400" /> Change zones
        </label>
        {!item.previous && <span className="text-foreground/50">First image here, nothing to compare yet.</span>}
        {item.previous && <span className="text-foreground/50">Drag to compare</span>}
      </div>

      {d?.status === "failed" && <p className="rounded border border-danger/50 bg-danger/10 p-2 text-xs text-danger">AI analysis failed: {d.error}. Use Re-scan to retry.</p>}
      {!d && <p className="flex items-center gap-2 text-xs text-foreground/60"><Loader2 className="h-3.5 w-3.5 animate-spin" /> AI analysis in progress…</p>}

      {d?.detailed_findings && <p className="rounded-lg border border-line bg-black/30 p-2.5 text-sm leading-snug">{d.detailed_findings}</p>}

      {d && d.detected_presets.length > 0 && (
        <div className="space-y-1.5">
          <h3 className="font-mono text-[10px] tracking-widest text-foreground/50">DETECTED</h3>
          {d.detected_presets.map((p, i) => (
            <div key={i} className="rounded-lg border border-line/60 p-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">
                  {p.name} <span className="text-foreground/40">{p.kind === "keyword" ? "keyword" : ""}</span>
                </span>
                <span className="font-mono text-accent">{Math.round(p.confidence)}%</span>
              </div>
              <div className="mt-1 h-1 rounded bg-white/10">
                <div className="h-1 rounded" style={{ width: `${Math.min(100, p.confidence)}%`, background: color }} />
              </div>
              {p.evidence && <p className="mt-1 text-foreground/60">{p.evidence}</p>}
            </div>
          ))}
        </div>
      )}

      <div className="rounded-lg border border-line/60 p-2 font-mono text-[11px]">
        <Row k="Coordinates" v={`${c.latitude.toFixed(6)}, ${c.longitude.toFixed(6)}`} />
        <Row k="Heading / tilt" v={`${fmtHeading(c.heading_degrees)} / ${c.pitch_degrees != null ? `${c.pitch_degrees.toFixed(0)}°` : "n/a"}`} />
        <Row k="Captured (BST)" v={fmtBST(new Date(c.captured_at))} />
        <Row k="Captured (UTC)" v={fmtUTC(new Date(c.captured_at))} />
        {d?.boundary_distance_m != null && <Row k="To national boundary" v={`${(d.boundary_distance_m / 1000).toFixed(2)} km`} />}
        {d && d.change_percentage != null && d.status === "completed" && <Row k="Scene change" v={`${Number(d.change_percentage).toFixed(0)}%`} />}
        {d?.comparison_meta?.viewpoint_reliability && <Row k="Viewpoint match" v={d.comparison_meta.viewpoint_reliability} />}
        {d?.keywords && d.keywords.length > 0 && <Row k="Keywords scanned" v={d.keywords.join(", ")} />}
        {d?.model && <Row k="Model" v={d.model} />}
        <Row k="Source" v={`${c.source_type} · ${c.location_source}`} />
        <Row k="SHA-256" v={`${c.sha256.slice(0, 16)}…`} />
      </div>

      {d?.comparison_meta?.viewpoint_reliability === "low" && d.comparison_meta.viewpoint_note && (
        <p className="rounded border border-warn/50 bg-warn/10 p-2 text-xs text-warn">Low comparison reliability: {d.comparison_meta.viewpoint_note}</p>
      )}

      <div className="flex flex-wrap gap-2 pb-2">
        {isActiveAlert(item) && d && (
          <button onClick={() => onAck(d.id)} className="inline-flex items-center gap-1.5 rounded-lg border border-warn/70 px-3 py-1.5 text-xs text-warn">
            <BellOff className="h-3.5 w-3.5" /> Acknowledge
          </button>
        )}
        <button onClick={onRescan} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs text-accent disabled:opacity-50">
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ScanSearch className="h-3.5 w-3.5" />}
          Re-scan{query.trim() ? ` for “${query.trim().slice(0, 24)}”` : ""}
        </button>
        <button
          onClick={exportBrief}
          disabled={exporting || !d || d.status === "failed"}
          className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-black disabled:opacity-40"
        >
          {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />} Export brief
        </button>
      </div>
      {exportError && <p className="text-xs text-danger">{exportError}</p>}
      {d?.acknowledged_at && (
        <p className="text-[11px] text-foreground/50">
          Acknowledged by {d.acknowledged_by ?? "operator"} · {fmtBST(new Date(d.acknowledged_at))}
        </p>
      )}
    </div>
  );
}
