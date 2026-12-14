"use client";

import { useEffect, useState } from "react";
import { Cloud, Loader2, Orbit, Satellite, Search, X } from "lucide-react";
import type { Bbox } from "@/components/DashboardMap";
import { apiFetch } from "@/lib/auth/client";
import { MISSIONS, SAMPLE_AOIS, STYLES, type Mission, type SatScene } from "@/lib/satellite";

export interface SatSelection {
  scene: SatScene;
  style: string;
  opacity: number;
}

interface Props {
  /** Bounds of the map as the operator last left it. */
  viewBbox: Bbox | null;
  selection: SatSelection | null;
  onChange: (s: SatSelection | null) => void;
  onFit: (bbox: Bbox) => void;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const CURRENT_VIEW = "view";

function fmtScene(dt: string) {
  const d = new Date(dt);
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC`;
}

export default function SatellitePanel({ viewBbox, selection, onChange, onFit }: Props) {
  const [mission, setMission] = useState<Mission>("s2");
  const [aoi, setAoi] = useState<string>(SAMPLE_AOIS[0].id);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [cloud, setCloud] = useState(30);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scenes, setScenes] = useState<SatScene[] | null>(null);

  // Default window: the last 45 days. Set after mount because the clock must not be read during prerender.
  useEffect(() => {
    const now = new Date();
    setTo(iso(now));
    setFrom(iso(new Date(now.getTime() - 45 * 86_400_000)));
  }, []);

  const sample = SAMPLE_AOIS.find((a) => a.id === aoi);
  const bbox: Bbox | null = aoi === CURRENT_VIEW ? viewBbox : (sample?.bbox ?? null);
  const meta = MISSIONS[mission];

  async function search() {
    if (!bbox) return;
    setBusy(true);
    setError(null);
    onChange(null);
    if (aoi !== CURRENT_VIEW) onFit(bbox);
    try {
      const qs = new URLSearchParams({ mission, bbox: bbox.map((n) => n.toFixed(4)).join(","), from, to, cloud: String(cloud), limit: "30" });
      const res = await apiFetch(`/api/satellite/scenes?${qs}`, { cache: "no-store" });
      const body = (await res.json()) as { scenes?: SatScene[]; error?: string };
      if (!res.ok) throw new Error(body.error ?? "Search failed");
      setScenes(body.scenes ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Search failed");
      setScenes(null);
    } finally {
      setBusy(false);
    }
  }

  function pick(scene: SatScene) {
    if (selection?.scene.id === scene.id) return onChange(null);
    const style = STYLES[scene.mission][0].id;
    onChange({ scene, style, opacity: selection?.opacity ?? 0.9 });
    onFit([Math.max(scene.bbox[0], bbox?.[0] ?? scene.bbox[0]), Math.max(scene.bbox[1], bbox?.[1] ?? scene.bbox[1]), Math.min(scene.bbox[2], bbox?.[2] ?? scene.bbox[2]), Math.min(scene.bbox[3], bbox?.[3] ?? scene.bbox[3])]);
  }

  const field = "w-full rounded-lg border border-line bg-black/40 px-2.5 py-1.5 text-sm text-foreground outline-none focus:border-accent";

  return (
    <div className="space-y-3 p-3">
      <div className="grid grid-cols-2 gap-1.5">
        {(["s2", "s1"] as Mission[]).map((m) => (
          <button
            key={m}
            onClick={() => {
              setMission(m);
              setScenes(null);
              onChange(null);
            }}
            aria-pressed={mission === m}
            className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-xs ${mission === m ? "border-accent bg-accent/15 text-accent" : "border-line text-foreground/70"}`}
          >
            {m === "s2" ? <Satellite className="h-4 w-4" /> : <Orbit className="h-4 w-4" />} {MISSIONS[m].short}
          </button>
        ))}
      </div>
      <p className="text-[11px] leading-snug text-foreground/55">{meta.blurb}</p>

      <label className="block space-y-1 text-xs text-foreground/70">
        Area
        <select value={aoi} onChange={(e) => setAoi(e.target.value)} className={field}>
          {SAMPLE_AOIS.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
          <option value={CURRENT_VIEW}>Current map view</option>
        </select>
        {sample && aoi !== CURRENT_VIEW && <span className="block text-[11px] text-foreground/45">{sample.why}</span>}
      </label>

      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1 text-xs text-foreground/70">
          From
          <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className={field} />
        </label>
        <label className="space-y-1 text-xs text-foreground/70">
          To
          <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={field} />
        </label>
      </div>

      {mission === "s2" && (
        <label className="block space-y-1 text-xs text-foreground/70">
          Max cloud cover: {cloud}%
          <input type="range" min={0} max={100} step={5} value={cloud} onChange={(e) => setCloud(Number(e.target.value))} className="w-full accent-green-400" />
        </label>
      )}

      <button
        onClick={search}
        disabled={busy || !bbox || !from || !to}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-accent py-2 text-sm font-semibold text-black disabled:opacity-40"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} Find scenes
      </button>
      {error && <p className="rounded border border-danger/50 bg-danger/10 p-2 text-xs text-danger">{error}</p>}

      {selection && (
        <div className="space-y-2 rounded-lg border border-accent/50 bg-accent/5 p-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="text-xs">
              <div className="font-mono text-accent">{MISSIONS[selection.scene.mission].label}</div>
              <div className="text-foreground/70">{fmtScene(selection.scene.datetime)}</div>
            </div>
            <button onClick={() => onChange(null)} className="inline-flex items-center gap-1 rounded border border-line px-2 py-0.5 text-[11px] text-foreground/70">
              <X className="h-3 w-3" /> Remove
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {STYLES[selection.scene.mission].map((st) => (
              <button
                key={st.id}
                onClick={() => onChange({ ...selection, style: st.id })}
                aria-pressed={selection.style === st.id}
                className={`rounded-md border px-2 py-1 text-[11px] ${selection.style === st.id ? "border-accent bg-accent/15 text-accent" : "border-line text-foreground/70"}`}
              >
                {st.label}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-foreground/50">{STYLES[selection.scene.mission].find((x) => x.id === selection.style)?.note}</p>
          <label className="block text-xs text-foreground/70">
            Opacity {Math.round(selection.opacity * 100)}%
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={selection.opacity}
              onChange={(e) => onChange({ ...selection, opacity: Number(e.target.value) })}
              className="w-full accent-green-400"
              aria-label="Satellite layer opacity"
            />
          </label>
        </div>
      )}

      {scenes && (
        <div>
          <h3 className="mb-1.5 font-mono text-[10px] tracking-widest text-foreground/50">
            {scenes.length} SCENE{scenes.length === 1 ? "" : "S"} · NEWEST FIRST
          </h3>
          {scenes.length === 0 && (
            <p className="text-xs text-foreground/60">
              {mission === "s2" ? "Nothing in that window. Raise the cloud limit, widen the dates, or try Sentinel-1 radar, which sees through cloud." : "Nothing in that window. Widen the dates."}
            </p>
          )}
          <ul className="space-y-1.5">
            {scenes.map((s) => {
              const on = selection?.scene.id === s.id;
              return (
                <li key={s.id}>
                  <button
                    onClick={() => pick(s)}
                    aria-pressed={on}
                    className={`w-full rounded-lg border px-2.5 py-2 text-left text-xs transition hover:bg-white/5 ${on ? "border-accent bg-accent/10" : "border-line/60"}`}
                  >
                    <div className="flex items-center justify-between gap-2 font-mono">
                      <span>{fmtScene(s.datetime)}</span>
                      <span className="text-foreground/50">{s.platform?.replace("sentinel-", "S").toUpperCase()}</span>
                    </div>
                    <div className="mt-1 flex items-center gap-3 text-foreground/60">
                      {s.cloud != null && (
                        <span className="inline-flex items-center gap-1.5">
                          <Cloud className="h-3 w-3" />
                          <span className="inline-block h-1 w-14 overflow-hidden rounded bg-white/10">
                            <span className="block h-1 bg-sky-300" style={{ width: `${Math.min(100, s.cloud)}%` }} />
                          </span>
                          {s.cloud < 1 ? "<1" : Math.round(s.cloud)}%
                        </span>
                      )}
                      {s.orbit && <span>{s.orbit}</span>}
                      {s.gridTile && <span className="font-mono">{s.gridTile}</span>}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-[10px] leading-snug text-foreground/40">Contains modified Copernicus Sentinel data, served by Microsoft Planetary Computer. Tiles load directly from that service.</p>
        </div>
      )}
    </div>
  );
}
