"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AlertLevel } from "@/lib/alerts";

const KEY = "bd-sentinel-sound";

/**
 * Audible alerts through the Web Audio API (no audio files). Browsers only allow sound after a user
 * gesture, so the operator switches it on once; the choice is remembered on that device.
 */
export function useAlertSound() {
  const [enabled, setEnabled] = useState(false);
  const ctx = useRef<AudioContext | null>(null);

  const ensureCtx = useCallback(() => {
    if (!ctx.current) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx.current = new AC();
    }
    if (ctx.current.state === "suspended") void ctx.current.resume();
    return ctx.current;
  }, []);

  const tone = useCallback(
    (freq: number, start: number, dur: number, type: OscillatorType = "square") => {
      const c = ensureCtx();
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, c.currentTime + start);
      gain.gain.exponentialRampToValueAtTime(0.25, c.currentTime + start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + start + dur);
      osc.connect(gain).connect(c.destination);
      osc.start(c.currentTime + start);
      osc.stop(c.currentTime + start + dur + 0.05);
    },
    [ensureCtx],
  );

  const play = useCallback(
    (level: AlertLevel) => {
      if (level === "CRITICAL") {
        [0, 0.28, 0.56].forEach((t) => tone(980, t, 0.2));
      } else if (level === "WARNING") {
        tone(660, 0, 0.35, "triangle");
      }
    },
    [tone],
  );

  // Restore the saved choice. The audio context itself is only created after a click.
  useEffect(() => {
    setEnabled(localStorage.getItem(KEY) === "1");
  }, []);

  const toggle = useCallback(() => {
    setEnabled((on) => {
      const next = !on;
      localStorage.setItem(KEY, next ? "1" : "0");
      if (next) tone(520, 0, 0.12, "sine"); // confirmation blip, also unlocks audio
      return next;
    });
  }, [tone]);

  const alert = useCallback(
    (level: AlertLevel) => {
      if (!enabled) return;
      try {
        play(level);
      } catch {
        /* audio blocked until the next gesture */
      }
    },
    [enabled, play],
  );

  return { enabled, toggle, alert };
}
