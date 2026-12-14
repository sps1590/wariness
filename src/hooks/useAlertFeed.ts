"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/auth/client";
import type { AlertItem, AlertLevel } from "@/lib/alerts";
import { supabaseBrowser } from "@/lib/supabase/browser";

export type LinkState = "connecting" | "live" | "offline";

export interface IncomingAlert {
  captureId: string;
  level: AlertLevel;
}

/**
 * Loads the incident feed and keeps it live through a Supabase Realtime broadcast channel.
 * The channel only carries ids and the alert level; the data itself is refetched from the API.
 * A slow poll runs as a safety net in case the socket drops.
 */
export function useAlertFeed(onAlert: (a: IncomingAlert) => void) {
  const [items, setItems] = useState<AlertItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<LinkState>("connecting");

  const onAlertRef = useRef(onAlert);
  useEffect(() => {
    onAlertRef.current = onAlert;
  }, [onAlert]);

  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch("/api/alerts?limit=300", { cache: "no-store" });
      const body = (await res.json()) as { items?: AlertItem[]; error?: string };
      if (!res.ok) throw new Error(body.error ?? "Could not load alerts");
      setItems(body.items ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load alerts");
    } finally {
      setLoading(false);
    }
  }, []);

  /** Coalesce bursts of events into one refetch. */
  const scheduleReload = useCallback(() => {
    if (reloadTimer.current) clearTimeout(reloadTimer.current);
    reloadTimer.current = setTimeout(() => void load(), 350);
  }, [load]);

  useEffect(() => {
    void load();

    const sb = supabaseBrowser();
    const channel = sb
      .channel("alerts")
      .on("broadcast", { event: "capture" }, () => scheduleReload())
      .on("broadcast", { event: "detection" }, ({ payload }) => {
        scheduleReload();
        const p = payload as { capture_id?: string; alert_level?: AlertLevel | null; status?: string; ack?: boolean };
        if (!p.ack && p.status === "completed" && p.capture_id && (p.alert_level === "CRITICAL" || p.alert_level === "WARNING")) {
          onAlertRef.current({ captureId: p.capture_id, level: p.alert_level });
        }
      })
      .subscribe((status) => {
        setLink(status === "SUBSCRIBED" ? "live" : status === "CLOSED" || status === "CHANNEL_ERROR" || status === "TIMED_OUT" ? "offline" : "connecting");
      });

    const poll = setInterval(() => void load(), 60_000);
    return () => {
      clearInterval(poll);
      if (reloadTimer.current) clearTimeout(reloadTimer.current);
      void sb.removeChannel(channel);
    };
  }, [load, scheduleReload]);

  return { items, loading, error, link, reload: load };
}
