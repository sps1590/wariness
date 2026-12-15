"use client";

import { useState } from "react";
import { Bot, CheckCircle2, Clock, FileSearch, Loader2, Satellite, ScrollText, Undo2, XCircle } from "lucide-react";
import { CATEGORY_META } from "@/lib/threats";
import { fmtBST } from "@/lib/geo";
import type { Decision, Prescription } from "@/lib/command/types";

const PRIORITY_STYLE: Record<Prescription["priority"], { bg: string; label: string }> = {
  P1: { bg: "#f87171", label: "P1 · Immediate" },
  P2: { bg: "#fbbf24", label: "P2 · Soon" },
  P3: { bg: "#38bdf8", label: "P3 · Routine" },
};

const DECISION_META = {
  approved: { label: "Approved", verb: "Approve", icon: CheckCircle2, color: "#4ade80" },
  deferred: { label: "Deferred", verb: "Defer", icon: Clock, color: "#fbbf24" },
  rejected: { label: "Rejected", verb: "Reject", icon: XCircle, color: "#f87171" },
} as const;

type Choice = keyof typeof DECISION_META;

interface CardProps {
  p: Prescription;
  decision: Decision | undefined;
  /** When true (exercise data) the decision is kept in this browser only. */
  localOnly: boolean;
  onDecide: (p: Prescription, choice: Choice, note: string) => Promise<void>;
  onOpenEvidence: (captureId: string) => void;
  /** Present only when the place can be located and the data is real. */
  onSatellite?: (p: Prescription) => void;
}

function Card({ p, decision, localOnly, onDecide, onOpenEvidence, onSatellite }: CardProps) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const st = PRIORITY_STYLE[p.priority];

  async function submit() {
    if (!choice) return;
    setBusy(true);
    setErr(null);
    try {
      await onDecide(p, choice, note.trim());
      setChoice(null);
      setNote("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not record the decision");
    } finally {
      setBusy(false);
    }
  }

  const dm = decision ? DECISION_META[decision.decision] : null;

  return (
    <li className="rounded-xl border border-line/60 bg-black/30 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded px-1.5 py-0.5 font-mono text-[10px] font-bold text-black" style={{ background: st.bg }}>
          {st.label}
        </span>
        {p.category !== "coverage" && p.category !== "other" && (
          <span className="font-mono text-[10px]" style={{ color: CATEGORY_META[p.category].color }}>
            ● {CATEGORY_META[p.category].label}
          </span>
        )}
        <span className="ml-auto inline-flex items-center gap-1 font-mono text-[10px] text-foreground/50" title={p.source === "ai" ? "Written by the AI from the data" : "Standard rule-based advice"}>
          {p.source === "ai" ? <Bot className="h-3 w-3" /> : <ScrollText className="h-3 w-3" />} {p.source === "ai" ? "AI" : "rules"} · {p.confidence}% sure
        </span>
      </div>

      <h3 className="mt-1.5 text-sm font-semibold leading-snug">{p.title}</h3>
      <p className="mt-0.5 text-[11px] text-accent">{p.timeframe}</p>
      <p className="mt-1.5 text-xs leading-snug text-foreground/75">{p.rationale}</p>

      <ol className="mt-2 space-y-1 text-xs">
        {p.actions.map((a, i) => (
          <li key={i} className="flex gap-2">
            <span className="mt-px shrink-0 font-mono text-accent">{i + 1}.</span>
            <span className="leading-snug">{a}</span>
          </li>
        ))}
      </ol>

      {p.relatedCaptureIds.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] text-foreground/50">Evidence:</span>
          {p.relatedCaptureIds.slice(0, 5).map((id, i) => (
            <button key={id} onClick={() => onOpenEvidence(id)} className="inline-flex items-center gap-1 rounded border border-line px-1.5 py-0.5 text-[11px] text-accent">
              <FileSearch className="h-3 w-3" /> #{i + 1}
            </button>
          ))}
        </div>
      )}

      {onSatellite && (
        <button
          onClick={() => onSatellite(p)}
          className={`mt-2 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold ${p.priority === "P1" ? "bg-accent text-black" : "border border-line text-accent"}`}
          title="Fetch the newest satellite images of this location"
        >
          <Satellite className="h-3.5 w-3.5" /> Satellite view of this location
        </button>
      )}

      <div className="mt-3 border-t border-line/40 pt-2">
        {dm && decision && (
          <p className="mb-2 flex flex-wrap items-center gap-1.5 text-xs" style={{ color: dm.color }}>
            <dm.icon className="h-4 w-4" />
            <b>{dm.label}</b>
            <span className="text-foreground/60">
              by {decision.decidedBy} · {fmtBST(new Date(decision.createdAt)).slice(0, 16)}
            </span>
            {decision.note && <span className="w-full text-foreground/70">“{decision.note}”</span>}
          </p>
        )}

        {!choice ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[10px] text-foreground/50">{decision ? "Change decision:" : "Your decision:"}</span>
            {(Object.keys(DECISION_META) as Choice[]).map((k) => {
              const M = DECISION_META[k];
              return (
                <button key={k} onClick={() => setChoice(k)} className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs" style={{ borderColor: M.color, color: M.color }}>
                  <M.icon className="h-3.5 w-3.5" /> {M.verb}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-xs" style={{ color: DECISION_META[choice].color }}>
              {DECISION_META[choice].label}: add a note (optional)
            </p>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              maxLength={1000}
              placeholder="Reason, who is tasked, conditions…"
              className="w-full rounded-lg border border-line bg-black/40 px-2.5 py-1.5 text-xs outline-none focus:border-accent"
            />
            <div className="flex items-center gap-2">
              <button onClick={submit} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1 text-xs font-semibold text-black disabled:opacity-50">
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Record decision
              </button>
              <button onClick={() => setChoice(null)} className="inline-flex items-center gap-1 text-xs text-foreground/60">
                <Undo2 className="h-3.5 w-3.5" /> Cancel
              </button>
              {localOnly && <span className="text-[10px] text-foreground/40">exercise: kept in this browser only</span>}
            </div>
            {err && <p className="text-xs text-danger">{err}</p>}
          </div>
        )}
        <p className="mt-2 text-[10px] leading-snug text-foreground/40">Recording a decision keeps a log. It does not dispatch, notify or control anything.</p>
      </div>
    </li>
  );
}

export default function Prescriptions(props: {
  items: Prescription[];
  decisions: Map<string, Decision>;
  localOnly: boolean;
  onDecide: CardProps["onDecide"];
  onOpenEvidence: CardProps["onOpenEvidence"];
  /** Returns a handler when this recommendation can be located, else undefined. */
  satelliteFor?: (p: Prescription) => (() => void) | undefined;
}) {
  if (!props.items.length) {
    return <p className="rounded-xl border border-line/50 p-4 text-center text-sm text-foreground/60">No action is recommended right now. Nothing in the data calls for a decision.</p>;
  }
  return (
    <ul className="space-y-2.5">
      {props.items.map((p) => (
        <Card key={p.key} p={p} decision={props.decisions.get(p.key)} localOnly={props.localOnly} onDecide={props.onDecide} onOpenEvidence={props.onOpenEvidence} onSatellite={props.satelliteFor?.(p) ? () => props.satelliteFor?.(p)?.() : undefined} />
      ))}
    </ul>
  );
}
