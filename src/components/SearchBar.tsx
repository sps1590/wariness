"use client";

import { BookmarkPlus, Loader2, ScanSearch, Search, X } from "lucide-react";
import type { AlertLevel } from "@/lib/alerts";
import { isFiltering, NO_FILTERS, type Filters } from "@/lib/filter";
import { LEVEL_COLOR } from "@/lib/format";

export interface PresetChip {
  id: string;
  name: string;
  is_custom: boolean;
}

interface Props {
  filters: Filters;
  onChange: (f: Filters) => void;
  presets: PresetChip[];
  shown: number;
  total: number;
  scanTarget: "selected" | "visible" | null;
  scanProgress: { done: number; total: number } | null;
  canScanSelected: boolean;
  visibleScannable: number;
  onScanSelected: () => void;
  onScanVisible: () => void;
  onSaveTrigger: () => void;
  onDeletePreset: (id: string) => void;
}

const LEVELS: AlertLevel[] = ["CRITICAL", "WARNING", "NORMAL"];

/**
 * Typing filters the map and the feed instantly. "Scan" then asks the AI to look for that keyword in the
 * actual images (live re-scan), and "Save" keeps it as a standing trigger for every future capture.
 */
export default function SearchBar(p: Props) {
  const q = p.filters.query.trim();
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const scanning = p.scanTarget !== null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-w-[220px] flex-1 items-center gap-2 rounded-lg border border-line bg-black/40 px-3 py-1.5 focus-within:border-accent">
          <Search className="h-4 w-4 shrink-0 text-accent" />
          <input
            value={p.filters.query}
            onChange={(e) => p.onChange({ ...p.filters, query: e.target.value })}
            placeholder='Filter or scan: "boat movement", "bunker", "fence cut", Teknaf…'
            className="w-full bg-transparent text-sm outline-none placeholder:text-foreground/40"
            aria-label="Search keyword"
          />
          {p.filters.query && (
            <button onClick={() => p.onChange({ ...p.filters, query: "" })} aria-label="Clear search">
              <X className="h-4 w-4 text-foreground/60" />
            </button>
          )}
        </label>

        <button
          onClick={p.onScanSelected}
          disabled={scanning || !p.canScanSelected}
          title="Ask the AI to look for this keyword in the selected incident's images"
          className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs text-accent disabled:opacity-40"
        >
          {p.scanTarget === "selected" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ScanSearch className="h-3.5 w-3.5" />} Scan selected
        </button>
        <button
          onClick={p.onScanVisible}
          disabled={scanning || p.visibleScannable === 0 || !q}
          title="Re-scan the images currently shown (up to 10) for this keyword"
          className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs text-accent disabled:opacity-40"
        >
          {p.scanTarget === "visible" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ScanSearch className="h-3.5 w-3.5" />}
          {p.scanProgress ? `Scanning ${p.scanProgress.done}/${p.scanProgress.total}` : `Scan visible (${Math.min(p.visibleScannable, 10)})`}
        </button>
        <button
          onClick={p.onSaveTrigger}
          disabled={!q || scanning}
          title="Keep this keyword as a standing trigger for all future captures"
          className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs text-accent disabled:opacity-40"
        >
          <BookmarkPlus className="h-3.5 w-3.5" /> Save trigger
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        {LEVELS.map((l) => {
          const on = p.filters.levels.includes(l);
          return (
            <button
              key={l}
              onClick={() => p.onChange({ ...p.filters, levels: toggle(p.filters.levels, l) })}
              aria-pressed={on}
              className="rounded-full border px-2.5 py-0.5 font-mono"
              style={{ borderColor: on ? LEVEL_COLOR[l] : "var(--line)", color: on ? LEVEL_COLOR[l] : "rgba(215,229,218,.7)", background: on ? `${LEVEL_COLOR[l]}22` : "transparent" }}
            >
              {l}
            </button>
          );
        })}
        <span className="mx-1 h-4 w-px bg-line" />
        {p.presets.map((pr) => {
          const on = p.filters.presets.includes(pr.name);
          return (
            <span key={pr.id} className={`inline-flex items-center overflow-hidden rounded-full border ${on ? "border-accent bg-accent/15 text-accent" : "border-line text-foreground/70"}`}>
              <button onClick={() => p.onChange({ ...p.filters, presets: toggle(p.filters.presets, pr.name) })} aria-pressed={on} className="px-2.5 py-0.5">
                {pr.name}
              </button>
              {pr.is_custom && (
                <button onClick={() => p.onDeletePreset(pr.id)} aria-label={`Remove trigger ${pr.name}`} className="pr-1.5 text-foreground/50 hover:text-danger">
                  <X className="h-3 w-3" />
                </button>
              )}
            </span>
          );
        })}
        {isFiltering(p.filters) && (
          <button onClick={() => p.onChange(NO_FILTERS)} className="ml-1 text-foreground/60 underline">
            clear ({p.shown}/{p.total})
          </button>
        )}
      </div>
    </div>
  );
}
