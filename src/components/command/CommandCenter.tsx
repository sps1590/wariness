"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Bot, Camera, Satellite, FlaskConical, Loader2, LogOut, Radio, RefreshCw, Shield, Volume2, VolumeX, X } from "lucide-react";
import { AreaTable, Timeline } from "@/components/command/Charts";
import CommandMap, { LEVEL_COLOR } from "@/components/command/CommandMap";
import EvidenceDrawer from "@/components/command/EvidenceDrawer";
import SatelliteDrawer, { type SatRequest } from "@/components/command/SatelliteDrawer";
import SatelliteMonitor from "@/components/command/SatelliteMonitor";
import Prescriptions from "@/components/command/Prescriptions";
import { useAlertSound } from "@/hooks/useAlertSound";
import { apiFetch, signOut } from "@/lib/auth/client";
import { areaName } from "@/lib/command/analytics";
import type { Analytics, Decision, IncidentFact, Prescription, StoredAssessment } from "@/lib/command/types";
import type { SatCaptureView } from "@/lib/satellite/types";
import { fmtBST } from "@/lib/geo";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { CATEGORY_META, PRIORITY_CATEGORIES } from "@/lib/threats";

type Mode = "live" | "demo";

interface Overview {
  mode: Mode;
  analytics: Analytics;
  incidents: IncidentFact[];
  assessment: StoredAssessment | null;
  newAlertsSince: number;
  newUrgentSince: number;
  decisions: Decision[];
}

const STALE_MS = 15 * 60_000;

function Kpi({ label, color, value, sub }: { label: string; color: string; value: number; sub: string }) {
  return (
    <div className="hud-panel rounded-xl p-3">
      <div className="font-mono text-[10px] tracking-wider text-foreground/60">{label}</div>
      <div className="mt-0.5 text-3xl font-semibold leading-none" style={{ color: value ? color : "rgba(215,229,218,.4)" }}>
        {value}
      </div>
      <div className="mt-1 text-[11px] text-foreground/50">{sub}</div>
    </div>
  );
}

const ago = (iso: string, now: number) => {
  if (!now) return "";
  const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (m < 2) return "just now";
  if (m < 90) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
};

export default function CommandCenter() {
  const sound = useAlertSound();
  const [mode, setMode] = useState<Mode>("live");
  const [data, setData] = useState<Overview | null>(null);
  const [assessment, setAssessment] = useState<StoredAssessment | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [genBusy, setGenBusy] = useState(false);
  const [genMsg, setGenMsg] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [evidenceId, setEvidenceId] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ lat: number; lng: number; nonce: number } | null>(null);
  const [localDecisions, setLocalDecisions] = useState<Decision[]>([]);
  const [link, setLink] = useState<"connecting" | "live" | "offline">("connecting");
  const [now, setNow] = useState(0);
  const [recheck, setRecheck] = useState<string | null>(null);
  const [alertToast, setAlertToast] = useState<string | null>(null);
  const [sat, setSat] = useState<{ title: string; request?: SatRequest; views?: SatCaptureView[]; key: number } | null>(null);
  const [satNonce, setSatNonce] = useState(0);
  const autoTried = useRef<string>("");
  const modeRef = useRef(mode);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const load = useCallback(async (m: Mode) => {
    try {
      const res = await apiFetch(`/api/command/overview${m === "demo" ? "?demo=1" : ""}`, { cache: "no-store" });
      const body = (await res.json()) as Overview & { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Could not load the command overview");
      if (modeRef.current !== m) return; // the operator switched mode while this was in flight
      setData(body);
      if (m === "live") setAssessment(body.assessment);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the command overview");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    setData(null);
    setAssessment(null);
    setSelectedId(null);
    setGenMsg(null);
    autoTried.current = "";
    void load(mode);
  }, [mode, load]);

  const generate = useCallback(
    async (m: Mode) => {
      setGenBusy(true);
      setGenMsg(null);
      try {
        const res = await apiFetch("/api/command/assessment", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ demo: m === "demo" }) });
        const body = (await res.json()) as { assessment?: StoredAssessment; error?: string };
        if (modeRef.current !== m) return;
        if (body.assessment) setAssessment(body.assessment);
        if (!res.ok && !body.assessment) throw new Error(body.error ?? "Could not generate the assessment");
        if (body.assessment?.fallback) setGenMsg(`The AI was unavailable, so standard rule-based advice is shown. ${body.assessment.fallbackReason ?? ""}`);
      } catch (e) {
        setGenMsg(e instanceof Error ? e.message : "Could not generate the assessment");
      } finally {
        setGenBusy(false);
      }
    },
    [],
  );

  // The dashboard "already analyses everything": generate on arrival when there is none or it is stale.
  useEffect(() => {
    if (!data || genBusy) return;
    const hasAlerts = data.analytics.summary.analysedCaptures > 0 && data.incidents.some((i) => i.alert !== "NORMAL");
    const stale = assessment && ((data.newAlertsSince > 0 && now > 0 && now - new Date(assessment.createdAt).getTime() > STALE_MS) || data.newUrgentSince > 0);
    const marker = `${mode}|${assessment?.id ?? "none"}|${data.newAlertsSince}|${data.newUrgentSince}`;
    if ((!assessment && hasAlerts) || stale) {
      if (autoTried.current === marker) return;
      autoTried.current = marker;
      void generate(mode);
    }
  }, [data, assessment, mode, genBusy, generate, now]);

  // Live updates: any new capture or result refreshes the picture within a second or two.
  useEffect(() => {
    if (mode !== "live") return;
    const sb = supabaseBrowser();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void load("live"), 600);
    };
    const channel = sb
      .channel("command-alerts")
      .on("broadcast", { event: "capture" }, refresh)
      .on("broadcast", { event: "detection" }, ({ payload }) => {
        refresh();
        const p = payload as { alert_level?: "CRITICAL" | "WARNING" | null; status?: string; ack?: boolean };
        if (!p.ack && p.status === "completed" && (p.alert_level === "CRITICAL" || p.alert_level === "WARNING")) {
          sound.alert(p.alert_level);
          setAlertToast(`New ${p.alert_level} alert received. Updating the picture…`);
          setTimeout(() => setAlertToast(null), 8000);
        }
      })
      .subscribe((s) => setLink(s === "SUBSCRIBED" ? "live" : "offline"));
    const poll = setInterval(() => void load("live"), 90_000);
    return () => {
      if (timer) clearTimeout(timer);
      clearInterval(poll);
      void sb.removeChannel(channel);
    };
  }, [mode, load, sound]);

  const decisionList = mode === "demo" ? localDecisions : (data?.decisions ?? []);
  const decisionMap = useMemo(() => {
    const m = new Map<string, Decision>();
    for (const d of [...decisionList].reverse()) m.set(d.recommendationKey, d);
    return m;
  }, [decisionList]);

  const decide = useCallback(
    async (p: Prescription, choice: Decision["decision"], note: string) => {
      if (mode === "demo") {
        setLocalDecisions((l) => [{ id: `local-${l.length}`, createdAt: new Date().toISOString(), recommendationKey: p.key, recommendationTitle: p.title, area: p.area, decision: choice, note: note || null, decidedBy: "you (exercise)" }, ...l]);
        return;
      }
      const res = await apiFetch("/api/command/decisions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recommendation_key: p.key, recommendation_title: p.title, area: p.area, capture_ids: p.relatedCaptureIds, decision: choice, note, assessment_id: assessment?.id }),
      });
      const body = (await res.json()) as { decision?: Decision; error?: string };
      if (!res.ok || !body.decision) throw new Error(body.error ?? "Could not record the decision");
      setData((d) => (d ? { ...d, decisions: [body.decision!, ...d.decisions] } : d));
    },
    [mode, assessment?.id],
  );

  async function runRecheck() {
    setRecheck("Re-checking older results…");
    let guard = 0;
    let total = 0;
    let failedTotal = 0;
    try {
      for (;;) {
        const res = await apiFetch("/api/command/reanalyze", { method: "POST" });
        const body = (await res.json()) as { done?: number; failed?: number; remaining?: number; error?: string };
        if (!res.ok) throw new Error(body.error ?? "Re-check failed");
        total += body.done ?? 0;
        failedTotal += body.failed ?? 0;
        setRecheck(`Re-checked ${total}, ${body.remaining ?? 0} to go…`);
        if (!body.remaining || !body.done || ++guard >= 12) break;
      }
      setRecheck(`Re-checked ${total} result${total === 1 ? "" : "s"}${failedTotal ? `, ${failedTotal} failed` : ""}.`);
      await load("live");
    } catch (e) {
      setRecheck(e instanceof Error ? e.message : "Re-check failed");
    }
  }

  const a = data?.analytics;
  const selected = data?.incidents.find((i) => i.captureId === selectedId) ?? null;
  // The AI text can lag behind new data. Never let an urgent rule-based item be hidden by an older assessment.
  const prescriptions = useMemo(() => {
    const ai = assessment?.content.prescriptions ?? [];
    const rules = a?.rulePrescriptions ?? [];
    if (!assessment) return rules;
    const have = new Set(ai.map((p) => p.key));
    const rank = { P1: 0, P2: 1, P3: 2 };
    return [...ai, ...rules.filter((p) => p.priority !== "P3" && !have.has(p.key))].sort((x, y) => rank[x.priority] - rank[y.priority] || y.confidence - x.confidence);
  }, [assessment, a]);
  const level = assessment ? (assessment.content.threat_level) : a?.summary.level;
  const simulated = mode === "demo";
  // Where a recommendation is: its first piece of evidence, else the centre of the area it names.
  const placeOf = (p: Prescription): { lat: number; lng: number } | null => {
    for (const id of p.relatedCaptureIds) {
      const f = data?.incidents.find((i) => i.captureId === id);
      if (f) return { lat: f.lat, lng: f.lng };
    }
    const area = a?.areas.find((x) => x.name === p.area);
    return area ? { lat: area.lat, lng: area.lng } : null;
  };
  const satelliteFor = (p: Prescription) => {
    if (simulated) return undefined;
    const at = placeOf(p);
    if (!at) return undefined;
    const evidence = p.relatedCaptureIds.find((id) => data?.incidents.some((i) => i.captureId === id));
    return () => setSat({ title: p.title, key: Date.now(), request: { ...at, label: p.title, context: `${p.title}. ${p.rationale}`, captureId: evidence ?? null } });
  };
  const onSatDone = useCallback(() => setSatNonce((n) => n + 1), []);
  const openEvidence = (id: string) => {
    setSelectedId(id);
    if (!simulated) setEvidenceId(id);
    const f = data?.incidents.find((i) => i.captureId === id);
    if (f) setFocus({ lat: f.lat, lng: f.lng, nonce: Date.now() });
  };

  return (
    <div className="h-dvh overflow-y-auto">
      <header className="safe-top sticky top-0 z-30 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-[#050806]/95 px-3 py-2 backdrop-blur">
        <div className="flex items-center gap-2 text-accent">
          <Shield className="h-5 w-5" />
          <span className="font-mono text-sm font-semibold tracking-widest">BD-SENTINEL · COMMAND</span>
          <span className="rounded border border-accent/60 px-1.5 font-mono text-[10px]">ADMIN</span>
        </div>
        <div className="flex overflow-hidden rounded-full border border-line text-xs" role="group" aria-label="Data source">
          {(["live", "demo"] as Mode[]).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              aria-pressed={mode === m}
              className={`inline-flex items-center gap-1.5 px-3 py-1 ${mode === m ? (m === "demo" ? "bg-warn/20 text-warn" : "bg-accent/15 text-accent") : "text-foreground/60"}`}
            >
              {m === "live" ? <Radio className="h-3.5 w-3.5" /> : <FlaskConical className="h-3.5 w-3.5" />} {m === "live" ? "Live data" : "Simulated exercise"}
            </button>
          ))}
        </div>
        {mode === "live" && (
          <span className="font-mono text-[11px]" style={{ color: link === "live" ? "#4ade80" : link === "offline" ? "#f87171" : "#fbbf24" }}>
            {link === "live" ? "● LIVE" : link === "offline" ? "● OFFLINE (polling)" : "● CONNECTING"}
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          <button onClick={sound.toggle} aria-pressed={sound.enabled} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs ${sound.enabled ? "border-accent text-accent" : "border-line text-foreground/60"}`}>
            {sound.enabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />} Sound
          </button>
          <Link href="/dashboard" className="rounded-full border border-line px-3 py-1 text-xs text-accent">
            Operations
          </Link>
          <Link href="/" className="inline-flex items-center gap-1 rounded-full border border-line px-3 py-1 text-xs text-accent">
            <Camera className="h-4 w-4" /> Camera
          </Link>
          <button onClick={signOut} aria-label="Sign out" title="Sign out" className="rounded-full border border-line p-1.5 text-foreground/60">
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {simulated && (
        <div role="status" className="border-b border-warn/50 bg-warn/15 px-3 py-1.5 text-center text-xs font-semibold text-warn">
          SIMULATED EXERCISE DATA. Nothing here is a real event, and nothing is stored.
        </div>
      )}
      {alertToast && (
        <div role="alert" className="border-b border-danger/50 bg-danger/15 px-3 py-1.5 text-center text-xs font-semibold text-danger">
          {alertToast}
        </div>
      )}

      {error && <p className="m-3 rounded border border-danger/50 bg-danger/10 p-2 text-sm text-danger">{error}</p>}
      {loading && !data && (
        <div className="flex h-60 items-center justify-center gap-2 text-sm text-foreground/60">
          <Loader2 className="h-5 w-5 animate-spin text-accent" /> Analysing all images and reports…
        </div>
      )}

      {a && data && (
        <div className="mx-auto grid max-w-[1500px] gap-3 p-3 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-5">
          {/* Overall picture */}
          <section className="hud-panel rounded-2xl p-4" aria-label="Overall situation">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="font-mono text-[10px] tracking-widest text-foreground/50">BORDER THREAT LEVEL</div>
                <div className="text-4xl font-bold leading-tight" style={{ color: level ? LEVEL_COLOR[level] : undefined }}>
                  {level}
                </div>
              </div>
              <button
                onClick={() => generate(mode)}
                disabled={genBusy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs text-accent disabled:opacity-50"
                title="Ask the AI to re-assess all current data"
              >
                {genBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} {genBusy ? "Assessing…" : "Re-assess"}
              </button>
            </div>

            {assessment ? (
              <>
                <p className="mt-2 text-sm leading-snug">{assessment.content.situation_summary}</p>
                <p className="mt-1.5 flex items-center gap-1.5 font-mono text-[10px] text-foreground/45">
                  <Bot className="h-3 w-3" />
                  {assessment.fallback ? "Rule-based (AI unavailable)" : `AI assessment · ${assessment.model ?? "model"}`} · {ago(assessment.createdAt, now)}
                  {data.newAlertsSince > 0 && !simulated && <span className="text-warn"> · {data.newAlertsSince} new alert{data.newAlertsSince > 1 ? "s" : ""} since</span>}
                </p>
              </>
            ) : (
              <p className="mt-2 flex items-center gap-2 text-sm text-foreground/60">
                {genBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-accent" /> The AI is assessing every analysed image and report…
                  </>
                ) : a.summary.analysedCaptures === 0 ? (
                  "No analysed captures yet. Photos taken with the field camera will be assessed here automatically."
                ) : (
                  "No alerts to assess."
                )}
              </p>
            )}
            {genMsg && <p className="mt-2 rounded border border-warn/40 bg-warn/10 p-2 text-xs text-warn">{genMsg}</p>}

            {assessment && assessment.content.key_judgements.length > 0 && (
              <div className="mt-3 space-y-1.5">
                <h3 className="font-mono text-[10px] tracking-widest text-foreground/50">KEY JUDGEMENTS</h3>
                {assessment.content.key_judgements.map((j, i) => (
                  <div key={i} className="rounded-lg border border-line/50 p-2 text-xs">
                    <div className="flex justify-between gap-2">
                      <span className="font-medium">{j.statement}</span>
                      <span className="shrink-0 font-mono text-accent">{j.confidence}%</span>
                    </div>
                    <p className="mt-0.5 text-foreground/55">{j.basis}</p>
                  </div>
                ))}
              </div>
            )}
            {assessment && (assessment.content.watch_items.length > 0 || assessment.content.data_gaps.length > 0) && (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {assessment.content.watch_items.length > 0 && (
                  <div>
                    <h3 className="font-mono text-[10px] tracking-widest text-foreground/50">WATCH</h3>
                    <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-foreground/80">{assessment.content.watch_items.map((w, i) => <li key={i}>{w}</li>)}</ul>
                  </div>
                )}
                {assessment.content.data_gaps.length > 0 && (
                  <div>
                    <h3 className="font-mono text-[10px] tracking-widest text-foreground/50">DATA GAPS</h3>
                    <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-foreground/80">{assessment.content.data_gaps.map((w, i) => <li key={i}>{w}</li>)}</ul>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Prescriptive actions */}
          <section className="space-y-2" aria-label="Recommended actions">
            <div className="flex items-baseline justify-between">
              <h2 className="font-mono text-xs tracking-widest text-accent">RECOMMENDED ACTIONS</h2>
              <span className="text-[11px] text-foreground/50">{prescriptions.length} for your decision</span>
            </div>
            <p className="rounded-lg border border-line/40 bg-black/30 p-2 text-[11px] leading-snug text-foreground/55">
              Advice from automated image analysis and AI. It can be wrong. A person must verify before any action, and you make the decision.
            </p>
            <Prescriptions items={prescriptions} decisions={decisionMap} localOnly={simulated} onDecide={decide} onOpenEvidence={openEvidence} satelliteFor={satelliteFor} />
          </section>

          </div>

          {/* The three priority classes + overall counts */}
          <div className="space-y-3 lg:col-span-7">
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" aria-label="Key indicators">
            {PRIORITY_CATEGORIES.map((c) => (
              <Kpi key={c} label={CATEGORY_META[c].label.toUpperCase()} color={CATEGORY_META[c].color} value={a.summary.counts24h[c]} sub={`last 24 h · ${a.summary.counts7d[c]} in 7 d`} />
            ))}
            <Kpi label="UNHANDLED CRITICAL" color="#f87171" value={a.summary.activeCritical} sub={`${a.summary.unacknowledged} alerts not acknowledged`} />
            <Kpi label="AREAS HIGH+" color="#fb923c" value={a.summary.areasAtRisk} sub={`of ${a.areas.filter((x) => x.score > 0).length} with activity`} />

            {a.pendingReanalysis > 0 && !simulated && (
              <div className="col-span-full rounded-xl border border-warn/50 bg-warn/10 p-3 text-xs">
                <p>
                  <AlertTriangle className="mr-1 inline h-4 w-4 text-warn" />
                  {a.pendingReanalysis} older result{a.pendingReanalysis > 1 ? "s were" : " was"} analysed before heavy-armor, armed-person and crowd detection existed. Re-check them so nothing is missed.
                </p>
                <button onClick={runRecheck} disabled={recheck?.includes("…")} className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-warn px-3 py-1 font-semibold text-black disabled:opacity-60">
                  {recheck?.includes("…") && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Re-check older results with AI
                </button>
                {recheck && <span className="ml-2 text-foreground/70">{recheck}</span>}
              </div>
            )}

            {/* Map */}
            <div className="relative col-span-full h-[360px] overflow-hidden rounded-2xl border border-line lg:h-[420px]">
              <CommandMap incidents={data.incidents} areas={a.areas} selectedId={selectedId} onSelect={setSelectedId} focus={focus} />
            </div>

            {selected && (
              <div className="hud-panel col-span-full rounded-xl p-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono text-[10px]" style={{ color: CATEGORY_META[selected.categories[0] ?? "other"].color }}>
                      ● {selected.categories.map((c) => CATEGORY_META[c].label).join(" · ") || "Change"} · {selected.alert}
                    </div>
                    <div className="mt-0.5 text-sm font-semibold">{areaName(selected)}</div>
                    <div className="font-mono text-[11px] text-foreground/60">
                      {selected.lat.toFixed(5)}, {selected.lng.toFixed(5)} · {fmtBST(new Date(selected.at)).slice(0, 16)} BST
                      {selected.boundaryM != null && ` · ${(selected.boundaryM / 1000).toFixed(1)} km from boundary`}
                    </div>
                    {selected.counts && (selected.counts.people > 0 || selected.counts.armored_vehicles > 0 || selected.counts.other_vehicles > 0) && (
                      <div className="mt-0.5 text-foreground/70">
                        Counted: {selected.counts.people} people{selected.counts.armed_people ? ` (${selected.counts.armed_people} armed)` : ""}, {selected.counts.armored_vehicles} armoured and {selected.counts.other_vehicles} other vehicles
                      </div>
                    )}
                    <p className="mt-1 text-foreground/80">{selected.findings}</p>
                  </div>
                  <div className="flex shrink-0 flex-col gap-1.5">
                    {!simulated && (
                      <button
                        onClick={() => setSat({ title: areaName(selected), key: Date.now(), request: { lat: selected.lat, lng: selected.lng, label: `${areaName(selected)}: ${selected.categories.map((c) => CATEGORY_META[c].label).join(", ") || "change"}`, context: selected.findings, captureId: selected.captureId } })}
                        className="inline-flex items-center justify-center gap-1 rounded border border-accent px-2.5 py-1 font-semibold text-accent"
                      >
                        <Satellite className="h-3 w-3" /> Satellite view
                      </button>
                    )}
                    {!simulated && (
                      <button onClick={() => setEvidenceId(selected.captureId)} className="rounded bg-accent px-2.5 py-1 font-semibold text-black">
                        View evidence
                      </button>
                    )}
                    <button onClick={() => setSelectedId(null)} className="inline-flex items-center justify-center gap-1 rounded border border-line px-2.5 py-1 text-foreground/70">
                      <X className="h-3 w-3" /> Close
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-line/60 " aria-label="Area risk">
            <h2 className="border-b border-line/40 px-3 py-2 font-mono text-xs tracking-widest text-accent">AREA RISK RANKING</h2>
            <AreaTable areas={a.areas} onFocus={(x) => setFocus({ lat: x.lat, lng: x.lng, nonce: Date.now() })} />
          </section>

          <section className="rounded-2xl border border-line/60 p-3" aria-label="Last 72 hours">
            <h2 className="mb-1 font-mono text-xs tracking-widest text-accent">ALERTS, LAST 72 HOURS</h2>
            <Timeline buckets={a.timeline} />
          </section>

          </div>

          <section className="rounded-2xl border border-line/60 lg:col-span-6" aria-label="Unusual patterns">
            <h2 className="border-b border-line/40 px-3 py-2 font-mono text-xs tracking-widest text-accent">UNUSUAL PATTERNS</h2>
            {a.anomalies.length === 0 ? (
              <p className="p-3 text-sm text-foreground/60">Nothing unusual compared with the normal pattern.</p>
            ) : (
              <ul className="divide-y divide-line/30">
                {a.anomalies.map((x) => (
                  <li key={x.key} className="flex gap-3 px-3 py-2 text-xs">
                    <span className="mt-0.5 h-2 w-2 shrink-0 rounded-full" style={{ background: x.severity === "high" ? "#f87171" : x.severity === "warn" ? "#fbbf24" : "#38bdf8" }} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{x.title}</span>
                      <span className="text-foreground/65">{x.detail}</span>
                      {x.captureIds.length > 0 && (
                        <button onClick={() => openEvidence(x.captureIds[0])} className="ml-2 text-accent underline">
                          show
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-2xl border border-line/60 lg:col-span-6" aria-label="Decision log">
            <h2 className="border-b border-line/40 px-3 py-2 font-mono text-xs tracking-widest text-accent">DECISION LOG</h2>
            {decisionList.length === 0 ? (
              <p className="p-3 text-sm text-foreground/60">No decisions recorded yet.</p>
            ) : (
              <ul className="divide-y divide-line/30">
                {decisionList.slice(0, 15).map((d) => (
                  <li key={d.id} className="px-3 py-2 text-xs">
                    <div className="flex justify-between gap-2">
                      <span className="font-medium" style={{ color: d.decision === "approved" ? "#4ade80" : d.decision === "rejected" ? "#f87171" : "#fbbf24" }}>
                        {d.decision.toUpperCase()}
                      </span>
                      <span className="font-mono text-foreground/50">{fmtBST(new Date(d.createdAt)).slice(0, 16)}</span>
                    </div>
                    <div>{d.recommendationTitle}</div>
                    <div className="text-foreground/55">
                      {d.decidedBy}
                      {d.note ? ` · “${d.note}”` : ""}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {simulated ? (
            <p className="rounded-2xl border border-line/60 p-3 text-xs text-foreground/55 lg:col-span-12">Satellite capture and monitoring work on real data only. Switch to Live data to use them.</p>
          ) : (
            <SatelliteMonitor now={now} nonce={satNonce} onCapture={(r) => setSat({ title: r.label, request: r, key: Date.now() })} onOpenViews={(title, views) => setSat({ title, views, key: Date.now() })} />
          )}

        </div>
      )}

      {sat && !simulated && (
        <SatelliteDrawer key={sat.key} title={sat.title} request={sat.request} views={sat.views} now={now} onClose={() => setSat(null)} onDone={onSatDone} />
      )}
      {evidenceId && !simulated && <EvidenceDrawer captureId={evidenceId} onClose={() => setEvidenceId(null)} onChanged={() => void load("live")} />}
    </div>
  );
}
