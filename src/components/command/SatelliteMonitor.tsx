"use client";

import { useCallback, useEffect, useState } from "react";
import { Camera, Loader2, Pause, Play, Plus, RefreshCw, Satellite, Trash2 } from "lucide-react";
import { ageText, missionName } from "@/components/command/SatCard";
import { apiFetch } from "@/lib/auth/client";
import type { RunSummary, SatCaptureView, WatchView } from "@/lib/satellite/types";
import type { SatRequest } from "@/components/command/SatelliteDrawer";

interface Props {
  now: number;
  /** Bumped when a capture finishes elsewhere so this list reloads. */
  nonce: number;
  onCapture: (r: SatRequest) => void;
  onOpenViews: (title: string, views: SatCaptureView[]) => void;
}

const INTERVAL_LABEL: Record<number, string> = { 24: "Daily", 72: "Every 3 days", 168: "Weekly" };

const input = "rounded-lg border border-line bg-black/40 px-2 py-1 text-xs outline-none focus:border-accent";

export default function SatelliteMonitor({ now, nonce, onCapture, onOpenViews }: Props) {
  const [watches, setWatches] = useState<WatchView[]>([]);
  const [captures, setCaptures] = useState<SatCaptureView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", zone: "border", lat: "", lng: "", interval: "24" });
  const [pt, setPt] = useState({ lat: "", lng: "", radius: "2.5", label: "" });

  const load = useCallback(async () => {
    try {
      const res = await apiFetch("/api/command/satellite", { cache: "no-store" });
      const body = (await res.json()) as { watches?: WatchView[]; captures?: SatCaptureView[]; error?: string };
      if (!res.ok) throw new Error(body.error ?? "Could not load satellite monitoring");
      setWatches(body.watches ?? []);
      setCaptures(body.captures ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load satellite monitoring");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, nonce]);

  async function call(key: string, fn: () => Promise<Response>, done?: (b: Record<string, unknown>) => string | null) {
    setBusy(key);
    setMsg(null);
    try {
      const res = await fn();
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) throw new Error((body.error as string) ?? "Request failed");
      if (done) setMsg(done(body));
      await load();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Request failed");
    } finally {
      setBusy(null);
    }
  }

  const json = (method: string, body: unknown) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const runText = (b: Record<string, unknown>) => {
    const s = b.summary as RunSummary;
    return `Checked ${s.checked} area${s.checked === 1 ? "" : "s"}: ${s.captured} new image${s.captured === 1 ? "" : "s"}, ${s.noNewScene} with no new pass, ${s.significant} with a change found${s.failed ? `, ${s.failed} failed` : ""}${s.remainingDue ? `. ${s.remainingDue} still due, they run next` : ""}.${s.notes[0] ? ` ${s.notes[0]}` : ""}`;
  };

  const dueCount = watches.filter((w) => w.due).length;
  const borderN = watches.filter((w) => w.zone === "border" && w.enabled).length;
  const internalN = watches.filter((w) => w.zone === "internal" && w.enabled).length;

  return (
    <section className="rounded-2xl border border-line/60 lg:col-span-12" aria-label="Satellite monitoring">
      <div className="flex flex-wrap items-center gap-2 border-b border-line/40 px-3 py-2">
        <h2 className="inline-flex items-center gap-1.5 font-mono text-xs tracking-widest text-accent">
          <Satellite className="h-4 w-4" /> SATELLITE MONITORING
        </h2>
        <span className="text-[11px] text-foreground/55">
          {borderN} border and {internalN} interior areas checked automatically · {dueCount} due now
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          <button
            onClick={() => call("run", () => apiFetch("/api/command/satellite/run", json("POST", {})), runText)}
            disabled={!!busy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1 text-xs text-accent disabled:opacity-50"
            title="Check every area that is due for a new satellite pass"
          >
            {busy === "run" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Run due checks now
          </button>
          <button onClick={() => setAdding((v) => !v)} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1 text-xs text-accent">
            <Plus className="h-3.5 w-3.5" /> Add area
          </button>
        </div>
      </div>

      <p className="px-3 pt-2 text-[11px] leading-snug text-foreground/55">
        Each area is checked automatically for a new Sentinel-1 radar or Sentinel-2 optical pass. A pass over any one place happens only every few days, so most checks find nothing new. When one arrives (a few hours after the flyover) a crop is stored and the AI compares it with the previous one; a change that matters is flagged here.
      </p>

      {error && <p className="m-3 rounded border border-danger/50 bg-danger/10 p-2 text-sm text-danger">{error}</p>}
      {msg && <p className="mx-3 mt-2 rounded border border-line/60 bg-black/30 p-2 text-xs text-foreground/80" role="status">{msg}</p>}

      {adding && (
        <form
          className="m-3 grid gap-2 rounded-xl border border-line/50 bg-black/30 p-3 sm:grid-cols-6"
          onSubmit={(e) => {
            e.preventDefault();
            void call(
              "add",
              () => apiFetch("/api/command/satellite/watches", json("POST", { name: form.name, zone: form.zone, lat: Number(form.lat), lng: Number(form.lng), interval_hours: Number(form.interval) })),
              () => {
                setAdding(false);
                setForm({ name: "", zone: "border", lat: "", lng: "", interval: "24" });
                return "Area added. It is checked at the next scheduled run, or press Capture now.";
              },
            );
          }}
        >
          <input required aria-label="Area name" placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={`${input} sm:col-span-2`} maxLength={80} />
          <select aria-label="Zone" value={form.zone} onChange={(e) => setForm({ ...form, zone: e.target.value })} className={input}>
            <option value="border">Border</option>
            <option value="internal">Interior</option>
          </select>
          <input required aria-label="Latitude" placeholder="Latitude" inputMode="decimal" value={form.lat} onChange={(e) => setForm({ ...form, lat: e.target.value })} className={input} />
          <input required aria-label="Longitude" placeholder="Longitude" inputMode="decimal" value={form.lng} onChange={(e) => setForm({ ...form, lng: e.target.value })} className={input} />
          <select aria-label="How often" value={form.interval} onChange={(e) => setForm({ ...form, interval: e.target.value })} className={input}>
            <option value="24">Daily</option>
            <option value="72">Every 3 days</option>
            <option value="168">Weekly</option>
          </select>
          <button type="submit" disabled={busy === "add"} className="rounded-lg bg-accent px-3 py-1 text-xs font-semibold text-black disabled:opacity-50 sm:col-span-6 sm:justify-self-start">
            {busy === "add" ? "Adding…" : "Add area"}
          </button>
        </form>
      )}

      {/* Manual capture anywhere */}
      <form
        className="mx-3 mt-3 flex flex-wrap items-end gap-2 rounded-xl border border-line/50 bg-black/30 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          const lat = Number(pt.lat);
          const lng = Number(pt.lng);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return setMsg("Enter a latitude and longitude, for example 20.8626 and 92.3058.");
          onCapture({ lat, lng, radiusKm: Math.min(10, Math.max(0.5, Number(pt.radius) || 2.5)), label: pt.label.trim() || `Manual capture ${lat.toFixed(4)}, ${lng.toFixed(4)}` });
        }}
      >
        <div className="w-full font-mono text-[10px] tracking-widest text-foreground/50">CAPTURE A SPOT NOW</div>
        <input aria-label="Latitude" placeholder="Latitude" inputMode="decimal" value={pt.lat} onChange={(e) => setPt({ ...pt, lat: e.target.value })} className={`${input} w-28`} />
        <input aria-label="Longitude" placeholder="Longitude" inputMode="decimal" value={pt.lng} onChange={(e) => setPt({ ...pt, lng: e.target.value })} className={`${input} w-28`} />
        <select aria-label="Image width" value={pt.radius} onChange={(e) => setPt({ ...pt, radius: e.target.value })} className={input}>
          <option value="1">2 km wide</option>
          <option value="2.5">5 km wide</option>
          <option value="5">10 km wide</option>
        </select>
        <input aria-label="Label" placeholder="Label (optional)" value={pt.label} onChange={(e) => setPt({ ...pt, label: e.target.value })} className={`${input} min-w-40 flex-1`} maxLength={160} />
        <button type="submit" className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1 text-xs font-semibold text-black">
          <Camera className="h-3.5 w-3.5" /> Capture
        </button>
      </form>

      {loading ? (
        <div className="flex items-center gap-2 p-4 text-sm text-foreground/60">
          <Loader2 className="h-4 w-4 animate-spin text-accent" /> Loading…
        </div>
      ) : (
        <div className="grid gap-3 p-3 lg:grid-cols-2">
          <div>
            <h3 className="mb-1 font-mono text-[10px] tracking-widest text-foreground/50">MONITORED AREAS</h3>
            <ul className="divide-y divide-line/30 rounded-xl border border-line/50">
              {watches.map((w) => (
                <li key={w.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 text-xs">
                  <span className={`w-14 shrink-0 rounded px-1.5 py-0.5 text-center font-mono text-[10px] font-bold ${w.zone === "border" ? "bg-warn text-black" : "bg-sky-400 text-black"}`}>{w.zone === "border" ? "BORDER" : "INTERIOR"}</span>
                  <span className={`min-w-0 flex-1 truncate ${w.enabled ? "" : "text-foreground/40 line-through"}`}>{w.name}</span>
                  <select
                    aria-label={`How often to check ${w.name}`}
                    value={w.intervalHours}
                    onChange={(e) => void call(`i${w.id}`, () => apiFetch("/api/command/satellite/watches", json("PATCH", { id: w.id, interval_hours: Number(e.target.value) })))}
                    className={input}
                  >
                    {Object.entries(INTERVAL_LABEL).map(([h, l]) => (
                      <option key={h} value={h}>{l}</option>
                    ))}
                  </select>
                  <span className="w-40 shrink-0 text-[11px] text-foreground/50">{w.lastRunAt ? `checked ${ageText(w.lastRunAt, now)}` : "never checked"}</span>
                  <button onClick={() => onCapture({ lat: w.lat, lng: w.lng, radiusKm: w.radiusKm, label: `${w.name} (${w.zone})` })} className="inline-flex items-center gap-1 rounded border border-line px-2 py-0.5 text-accent" title="Capture the newest images now">
                    <Camera className="h-3 w-3" /> Now
                  </button>
                  <button
                    onClick={() => void call(`e${w.id}`, () => apiFetch("/api/command/satellite/watches", json("PATCH", { id: w.id, enabled: !w.enabled })))}
                    aria-label={w.enabled ? `Pause ${w.name}` : `Resume ${w.name}`}
                    title={w.enabled ? "Pause automatic checks" : "Resume automatic checks"}
                    className="rounded border border-line p-1 text-foreground/70"
                  >
                    {w.enabled ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                  </button>
                  <button
                    onClick={() => {
                      if (window.confirm(`Remove "${w.name}" from automatic monitoring? Images already captured are kept.`)) void call(`d${w.id}`, () => apiFetch(`/api/command/satellite/watches?id=${w.id}`, { method: "DELETE" }));
                    }}
                    aria-label={`Remove ${w.name}`}
                    className="rounded border border-line p-1 text-foreground/50 hover:text-danger"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="mb-1 font-mono text-[10px] tracking-widest text-foreground/50">RECENT SATELLITE IMAGES</h3>
            {captures.length === 0 ? (
              <p className="rounded-xl border border-line/50 p-3 text-sm text-foreground/60">No satellite images yet. Press “Run due checks now”, or open an alert and choose “Satellite view”.</p>
            ) : (
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {captures.slice(0, 12).map((c) => (
                  <li key={c.id}>
                    <button onClick={() => onOpenViews(c.label ?? "Satellite image", [c])} className="group block w-full overflow-hidden rounded-lg border border-line/60 bg-black/30 text-left hover:border-accent">
                      <span className="relative block">
                        {c.url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={c.url} alt="" className="aspect-square w-full object-cover" loading="lazy" />
                        ) : (
                          <span className="flex aspect-square items-center justify-center text-[10px] text-foreground/40">expired</span>
                        )}
                        {c.significant && <span className="absolute left-1 top-1 rounded bg-danger px-1 py-0.5 font-mono text-[9px] font-bold text-black">CHANGE</span>}
                        <span className="absolute right-1 top-1 rounded bg-black/70 px-1 py-0.5 font-mono text-[9px] text-accent">{c.mission === "s2" ? "OPTICAL" : "RADAR"}</span>
                      </span>
                      <span className="block px-1.5 py-1">
                        <span className="block truncate text-[11px]">{c.label ?? `${c.lat.toFixed(3)}, ${c.lng.toFixed(3)}`}</span>
                        <span className="block font-mono text-[10px] text-foreground/50">
                          {missionName(c.mission).split(" ")[0]} · {ageText(c.sceneAt, now)} · {c.trigger === "auto" ? "auto" : "manual"}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
