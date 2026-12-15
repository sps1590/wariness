"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Camera, LogOut, Radio, Satellite, Shield, Siren, Volume2, VolumeX, X } from "lucide-react";
import AlertFeed from "@/components/AlertFeed";
import ComparePanel from "@/components/ComparePanel";
import DashboardMap, { type Bbox, type SatelliteOverlay } from "@/components/DashboardMap";
import SatellitePanel, { type SatSelection } from "@/components/SatellitePanel";
import InstallButton from "@/components/InstallButton";
import SearchBar, { type PresetChip } from "@/components/SearchBar";
import { useAlertFeed, type IncomingAlert } from "@/hooks/useAlertFeed";
import { useAlertSound } from "@/hooks/useAlertSound";
import { useIsAdmin } from "@/hooks/useIsAdmin";
import { isActiveAlert, type AlertItem } from "@/lib/alerts";
import { apiFetch, signOut } from "@/lib/auth/client";
import { isFiltering, matches, NO_FILTERS, type Filters } from "@/lib/filter";
import { fullArea, headline, LEVEL_COLOR } from "@/lib/format";
import { fmtBST } from "@/lib/geo";

const MAX_BATCH = 10;

export default function Dashboard() {
  const sound = useAlertSound();
  const isAdminUser = useIsAdmin();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [banner, setBanner] = useState<IncomingAlert | null>(null);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [presets, setPresets] = useState<PresetChip[]>([]);
  const [now, setNow] = useState(0); // set after mount: reading the clock during prerender is not allowed
  const [scanTarget, setScanTarget] = useState<"selected" | "visible" | null>(null);
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const baseTitle = useRef("");
  const [tab, setTab] = useState<"incidents" | "satellite">("incidents");
  const [viewBbox, setViewBbox] = useState<Bbox | null>(null);
  const [sat, setSat] = useState<SatSelection | null>(null);
  const [fitRequest, setFitRequest] = useState<{ bbox: Bbox; nonce: number } | null>(null);

  const onAlert = useCallback(
    (a: IncomingAlert) => {
      sound.alert(a.level);
      setBanner(a);
      setFocusId(a.captureId);
    },
    [sound],
  );
  const { items, loading, error, link, reload } = useAlertFeed(onAlert);

  // Relative times refresh every 30 s
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const loadPresets = useCallback(async () => {
    const res = await apiFetch("/api/presets", { cache: "no-store" });
    if (res.ok) setPresets(((await res.json()) as { presets: PresetChip[] }).presets);
  }, []);
  useEffect(() => {
    void loadPresets();
  }, [loadPresets]);

  const visible = useMemo(() => items.filter((i) => matches(i, filters)), [items, filters]);
  const selected = useMemo(() => items.find((i) => i.capture.id === selectedId) ?? null, [items, selectedId]);
  const activeCount = useMemo(() => items.filter(isActiveAlert).length, [items]);
  const criticalCount = useMemo(() => items.filter((i) => isActiveAlert(i) && i.detection?.alert_level === "CRITICAL").length, [items]);

  // Flash the tab title while unacknowledged alerts exist (visible when the tab is in the background)
  useEffect(() => {
    if (!baseTitle.current) baseTitle.current = document.title;
    if (activeCount === 0) {
      document.title = baseTitle.current;
      return;
    }
    let on = false;
    const t = setInterval(() => {
      on = !on;
      document.title = on ? `(${activeCount}) ALERT · BD-Sentinel` : baseTitle.current;
    }, 1200);
    return () => {
      clearInterval(t);
      document.title = baseTitle.current;
    };
  }, [activeCount]);

  const select = useCallback((id: string) => {
    setSelectedId(id);
    setFocusId(id);
    setTab("incidents");
  }, []);

  const fit = useCallback((bbox: Bbox) => setFitRequest((f) => ({ bbox, nonce: (f?.nonce ?? 0) + 1 })), []);
  const overlay: SatelliteOverlay | null = useMemo(
    () => (sat ? { key: `${sat.scene.id}:${sat.style}`, tiles: sat.scene.tiles[sat.style], bounds: sat.scene.bbox, opacity: sat.opacity } : null),
    [sat],
  );

  async function ack(detectionId: string) {
    await apiFetch("/api/alerts/ack", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ detection_id: detectionId }) });
    setBanner(null);
    await reload();
  }

  /** Runs one AI re-scan; returns an error message or null. */
  async function scanOne(captureId: string, keyword: string): Promise<string | null> {
    const res = await apiFetch("/api/analyze-change", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ capture_id: captureId, keywords: keyword ? [keyword] : [], force: true }),
    });
    if (res.ok) return null;
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (res.status === 429) return `Cooling down. Try again in ${res.headers.get("Retry-After") ?? "a few"} s.`;
    return body.error ?? `Scan failed (${res.status})`;
  }

  async function scanSelected() {
    if (!selected) return;
    setScanTarget("selected");
    setNotice(null);
    const err = await scanOne(selected.capture.id, filters.query.trim());
    setNotice(err ?? (filters.query.trim() ? `Scanned for “${filters.query.trim()}”.` : "Re-scan complete."));
    setScanTarget(null);
    await reload();
  }

  async function scanVisible() {
    const q = filters.query.trim();
    const targets = visible.filter((i) => i.previous || i.detection?.status === "completed").slice(0, MAX_BATCH);
    if (!q || !targets.length) return;
    setScanTarget("visible");
    setNotice(null);
    let failed = 0;
    for (let n = 0; n < targets.length; n++) {
      setScanProgress({ done: n, total: targets.length });
      if (await scanOne(targets[n].capture.id, q)) failed++;
    }
    setScanProgress(null);
    setScanTarget(null);
    setNotice(`Scanned ${targets.length - failed} of ${targets.length} for “${q}”.`);
    await reload();
  }

  async function saveTrigger() {
    const name = filters.query.trim();
    if (!name) return;
    const res = await apiFetch("/api/presets", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, keywords: [name] }) });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    setNotice(res.ok ? `Saved “${name}” as a standing trigger. Every future capture is scanned for it.` : (body.error ?? "Could not save trigger"));
    if (res.ok) await loadPresets();
  }

  async function deletePreset(id: string) {
    const res = await apiFetch(`/api/presets?id=${id}`, { method: "DELETE" });
    if (res.ok) {
      const gone = presets.find((p) => p.id === id)?.name;
      setFilters((f) => ({ ...f, presets: f.presets.filter((n) => n !== gone) }));
      await loadPresets();
    }
  }

  const bannerItem: AlertItem | undefined = banner ? items.find((i) => i.capture.id === banner.captureId) : undefined;

  return (
    <div className="flex h-dvh flex-col">
      <header className="safe-top flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-black/50 px-3 py-2">
        <div className="flex items-center gap-2 text-accent">
          <Shield className="h-5 w-5" />
          <span className="font-mono text-sm font-semibold tracking-widest">BD-SENTINEL AI</span>
        </div>
        <div className="flex items-center gap-3 font-mono text-[11px]">
          <span className="inline-flex items-center gap-1" style={{ color: link === "live" ? LEVEL_COLOR.NORMAL : link === "offline" ? LEVEL_COLOR.CRITICAL : LEVEL_COLOR.WARNING }}>
            <Radio className="h-3.5 w-3.5" /> {link === "live" ? "LIVE" : link === "offline" ? "OFFLINE (polling)" : "CONNECTING"}
          </span>
          <span className="text-foreground/60">{items.length} captures</span>
          {activeCount > 0 && (
            <span className="rounded px-1.5 py-0.5 font-semibold text-black" style={{ background: criticalCount ? LEVEL_COLOR.CRITICAL : LEVEL_COLOR.WARNING }}>
              {activeCount} ACTIVE
            </span>
          )}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <button
            onClick={sound.toggle}
            aria-pressed={sound.enabled}
            title={sound.enabled ? "Alert sound on" : "Turn alert sound on"}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs ${sound.enabled ? "border-accent text-accent" : "border-line text-foreground/60"}`}
          >
            {sound.enabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />} Sound
          </button>
          <InstallButton />
          {isAdminUser && (
            <Link href="/command" className="inline-flex items-center gap-1.5 rounded-full border border-accent px-3 py-1 text-xs font-semibold text-accent">
              <Shield className="h-4 w-4" /> Command
            </Link>
          )}
          <Link href="/" className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs text-accent">
            <Camera className="h-4 w-4" /> Camera
          </Link>
          <button onClick={signOut} title="Sign out" aria-label="Sign out" className="rounded-full border border-line p-1.5 text-foreground/60">
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      <div className="border-b border-line bg-black/30 px-3 py-2">
        <SearchBar
          filters={filters}
          onChange={setFilters}
          presets={presets}
          shown={visible.length}
          total={items.length}
          scanTarget={scanTarget}
          scanProgress={scanProgress}
          canScanSelected={!!selected}
          visibleScannable={visible.length}
          onScanSelected={scanSelected}
          onScanVisible={scanVisible}
          onSaveTrigger={saveTrigger}
          onDeletePreset={deletePreset}
        />
        {notice && (
          <p className="mt-1.5 flex items-center gap-2 text-xs text-accent" role="status">
            {notice}
            <button onClick={() => setNotice(null)} aria-label="Dismiss">
              <X className="h-3 w-3" />
            </button>
          </p>
        )}
        {isFiltering(filters) && <p className="mt-1 text-[11px] text-foreground/50">Showing {visible.length} of {items.length} captures.</p>}
      </div>

      <main className="relative grid min-h-0 flex-1 grid-rows-[minmax(0,45%)_minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_minmax(340px,430px)] md:grid-rows-1">
        <section className="relative min-h-0">
          <DashboardMap items={visible} selectedId={selectedId} focusId={focusId} onSelect={select} overlay={overlay} fitRequest={fitRequest} onViewChange={setViewBbox} />

          {banner && (
            <div
              role="alert"
              className="hud-panel absolute left-1/2 top-3 z-30 w-[min(92%,460px)] -translate-x-1/2 rounded-xl border-2 p-3"
              style={{ borderColor: LEVEL_COLOR[banner.level] }}
            >
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-xs font-bold tracking-widest" style={{ color: LEVEL_COLOR[banner.level] }}>
                    {banner.level} ALERT
                  </div>
                  {bannerItem ? (
                    <>
                      <div className="truncate text-sm font-semibold">{headline(bannerItem)}</div>
                      <div className="truncate text-xs text-foreground/80">{fullArea(bannerItem)}</div>
                      <div className="font-mono text-[11px] text-foreground/60">
                        {bannerItem.capture.latitude.toFixed(5)}, {bannerItem.capture.longitude.toFixed(5)} · {fmtBST(new Date(bannerItem.capture.captured_at))}
                      </div>
                    </>
                  ) : (
                    <div className="text-xs text-foreground/60">Loading details…</div>
                  )}
                </div>
                <div className="flex shrink-0 flex-col gap-1.5">
                  <button
                    onClick={() => {
                      select(banner.captureId);
                      setBanner(null);
                    }}
                    className="rounded bg-accent px-2.5 py-1 text-xs font-semibold text-black"
                  >
                    Open
                  </button>
                  <button onClick={() => setBanner(null)} className="rounded border border-line px-2.5 py-1 text-xs text-foreground/70">
                    Dismiss
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>

        <aside className="flex min-h-0 flex-col border-t border-line bg-black/40 md:border-l md:border-t-0">
          <div role="tablist" className="grid shrink-0 grid-cols-2 border-b border-line text-xs">
            <button
              role="tab"
              aria-selected={tab === "incidents"}
              onClick={() => setTab("incidents")}
              className={`flex items-center justify-center gap-1.5 py-2 ${tab === "incidents" ? "border-b-2 border-accent text-accent" : "text-foreground/60"}`}
            >
              <Siren className="h-4 w-4" /> Incidents
              {activeCount > 0 && <span className="rounded bg-danger px-1 font-mono text-[10px] font-bold text-black">{activeCount}</span>}
            </button>
            <button
              role="tab"
              aria-selected={tab === "satellite"}
              onClick={() => setTab("satellite")}
              className={`flex items-center justify-center gap-1.5 py-2 ${tab === "satellite" ? "border-b-2 border-accent text-accent" : "text-foreground/60"}`}
            >
              <Satellite className="h-4 w-4" /> Satellite
              {sat && <span className="h-1.5 w-1.5 rounded-full bg-accent" />}
            </button>
          </div>

          {tab === "incidents" && (
            <div className="min-h-0 flex-1 overflow-y-auto">
              {error && <p className="m-3 rounded border border-danger/50 bg-danger/10 p-2 text-xs text-danger">{error}</p>}
              {loading ? (
                <p className="p-6 text-center text-sm text-foreground/60">Loading…</p>
              ) : selected ? (
                <ComparePanel
                  key={selected.capture.id}
                  item={selected}
                  query={filters.query}
                  busy={scanTarget !== null}
                  onBack={() => setSelectedId(null)}
                  onAck={ack}
                  onRescan={scanSelected}
                />
              ) : (
                <AlertFeed items={visible} total={items.length} selectedId={selectedId} onSelect={select} now={now} />
              )}
            </div>
          )}

          {/* Kept mounted (just hidden) so the search results survive switching tabs. */}
          <div className="min-h-0 flex-1 overflow-y-auto" hidden={tab !== "satellite"}>
            <SatellitePanel viewBbox={viewBbox} selection={sat} onChange={setSat} onFit={fit} />
          </div>
        </aside>
      </main>
    </div>
  );
}

