"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, X } from "lucide-react";
import ComparePanel from "@/components/ComparePanel";
import type { AlertItem } from "@/lib/alerts";
import { apiFetch } from "@/lib/auth/client";

/** Slide-over with the actual before/after imagery and AI findings behind a recommendation. */
export default function EvidenceDrawer({ captureId, onClose, onChanged }: { captureId: string; onClose: () => void; onChanged: () => void }) {
  const [item, setItem] = useState<AlertItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch(`/api/alerts?capture_id=${captureId}`, { cache: "no-store" });
      const body = (await res.json()) as { items?: AlertItem[]; error?: string };
      if (!res.ok) throw new Error(body.error ?? "Could not load the evidence");
      setItem(body.items?.[0] ?? null);
      if (!body.items?.length) setError("This capture no longer exists.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the evidence");
    }
  }, [captureId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function ack(detectionId: string) {
    await apiFetch("/api/alerts/ack", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ detection_id: detectionId }) });
    await load();
    onChanged();
  }

  async function rescan() {
    setBusy(true);
    await apiFetch("/api/analyze-change", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ capture_id: captureId, keywords: [], force: true }) });
    setBusy(false);
    await load();
    onChanged();
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60" role="dialog" aria-modal="true" aria-label="Evidence" onClick={onClose}>
      <div className="relative h-full w-full max-w-[460px] overflow-y-auto border-l border-line bg-[#070d09]" onClick={(e) => e.stopPropagation()}>
        <button onClick={onClose} aria-label="Close evidence" className="absolute right-2 top-2 z-10 rounded-full border border-line bg-black/60 p-1.5">
          <X className="h-4 w-4" />
        </button>
        {error && <p className="m-4 rounded border border-danger/50 bg-danger/10 p-2 text-sm text-danger">{error}</p>}
        {!item && !error && (
          <div className="flex h-40 items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-accent" />
          </div>
        )}
        {item && <ComparePanel item={item} query="" busy={busy} onBack={onClose} onAck={ack} onRescan={rescan} />}
      </div>
    </div>
  );
}
