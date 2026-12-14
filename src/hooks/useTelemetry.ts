"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { normDeg } from "@/lib/geo";

export interface GpsFix {
  latitude: number;
  longitude: number;
  accuracy: number;
  altitude: number | null;
  speed: number | null;
  timestamp: number;
}

export type SensorState = "pending" | "needs-permission" | "active" | "denied" | "unsupported";

export interface TelemetrySnapshot {
  fix: GpsFix | null;
  heading: number | null;
  pitch: number | null;
}

type OrientationEventEx = DeviceOrientationEvent & { webkitCompassHeading?: number };
type IOSOrientationCtor = typeof DeviceOrientationEvent & { requestPermission?: () => Promise<"granted" | "denied"> };

const D2R = Math.PI / 180;

/**
 * Compass bearing of the direction the REAR CAMERA points (the device -Z axis projected on the
 * horizontal plane), from W3C alpha/beta/gamma. Works with the phone held upright, unlike raw alpha.
 */
function cameraHeading(alpha: number, beta: number, gamma: number): number {
  const x = beta * D2R;
  const y = gamma * D2R;
  const z = alpha * D2R;
  const vx = -Math.cos(z) * Math.sin(y) - Math.sin(z) * Math.sin(x) * Math.cos(y);
  const vy = -Math.sin(z) * Math.sin(y) + Math.cos(z) * Math.sin(x) * Math.cos(y);
  return normDeg((Math.atan2(vx, vy) * 180) / Math.PI);
}

/** Camera elevation: 0 = level with the horizon, +90 = straight up, -90 = straight down. */
function cameraPitch(beta: number, gamma: number): number {
  const v = Math.cos(beta * D2R) * Math.cos(gamma * D2R);
  return (-Math.asin(Math.max(-1, Math.min(1, v))) * 180) / Math.PI;
}

/** Circular low-pass filter so the compass does not jitter. */
function smoothAngle(prev: number | null, next: number, k = 0.3): number {
  if (prev == null) return next;
  const diff = ((next - prev + 540) % 360) - 180;
  return normDeg(prev + diff * k);
}

/**
 * Starts GPS and compass/tilt sensing as soon as the component mounts, so a high-accuracy
 * lock is ready before the shutter is pressed. The operator never types coordinates.
 */
export function useTelemetry() {
  const [fix, setFix] = useState<GpsFix | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [heading, setHeading] = useState<number | null>(null);
  const [pitch, setPitch] = useState<number | null>(null);
  const [sensorState, setSensorState] = useState<SensorState>("pending");

  const snap = useRef<TelemetrySnapshot>({ fix: null, heading: null, pitch: null });
  const lastUi = useRef(0);
  const detach = useRef<(() => void) | null>(null);

  // --- GPS ---------------------------------------------------------------
  useEffect(() => {
    if (!("geolocation" in navigator)) {
      setGpsError("Geolocation is not supported on this device");
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        const f: GpsFix = {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          altitude: pos.coords.altitude,
          speed: pos.coords.speed,
          timestamp: pos.timestamp,
        };
        snap.current.fix = f;
        setFix(f);
        setGpsError(null);
      },
      (err) => {
        setGpsError(err.code === err.PERMISSION_DENIED ? "Location permission denied" : err.message || "GPS unavailable");
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  // --- Compass + tilt ----------------------------------------------------
  const attach = useCallback(() => {
    detach.current?.();
    let smoothed: number | null = null;

    const onOrient = (e: Event) => {
      const ev = e as OrientationEventEx;
      let h: number | null = null;
      if (typeof ev.webkitCompassHeading === "number") {
        h = ev.webkitCompassHeading; // iOS: already relative to north
      } else if ((ev.absolute || e.type === "deviceorientationabsolute") && ev.alpha != null && ev.beta != null && ev.gamma != null) {
        h = cameraHeading(ev.alpha, ev.beta, ev.gamma);
      }
      const p = ev.beta != null && ev.gamma != null ? cameraPitch(ev.beta, ev.gamma) : null;
      if (h == null && p == null) return;

      if (h != null) smoothed = smoothAngle(smoothed, h);
      snap.current.heading = smoothed;
      snap.current.pitch = p;
      setSensorState("active");

      const now = performance.now();
      if (now - lastUi.current > 100) {
        lastUi.current = now;
        setHeading(smoothed);
        setPitch(p);
      }
    };

    window.addEventListener("deviceorientationabsolute", onOrient as EventListener, true);
    window.addEventListener("deviceorientation", onOrient as EventListener, true);
    detach.current = () => {
      window.removeEventListener("deviceorientationabsolute", onOrient as EventListener, true);
      window.removeEventListener("deviceorientation", onOrient as EventListener, true);
    };
  }, []);

  /** iOS only allows sensor access from a user gesture. Called on the first touch. */
  const requestSensors = useCallback(async () => {
    const Ctor = (typeof DeviceOrientationEvent !== "undefined" ? DeviceOrientationEvent : null) as IOSOrientationCtor | null;
    if (!Ctor?.requestPermission) return;
    try {
      const res = await Ctor.requestPermission();
      if (res === "granted") {
        setSensorState("pending");
        attach();
      } else {
        setSensorState("denied");
      }
    } catch {
      setSensorState("denied");
    }
  }, [attach]);

  useEffect(() => {
    if (typeof DeviceOrientationEvent === "undefined") {
      setSensorState("unsupported");
      return;
    }
    const needsGesture = typeof (DeviceOrientationEvent as IOSOrientationCtor).requestPermission === "function";
    if (needsGesture) {
      setSensorState("needs-permission");
      return () => detach.current?.();
    }
    attach();
    // Desktop browsers expose the API but never fire events.
    const t = setTimeout(() => setSensorState((s) => (s === "pending" ? "unsupported" : s)), 3000);
    return () => {
      clearTimeout(t);
      detach.current?.();
    };
  }, [attach]);

  /** Freshest values, read at the moment of capture (not subject to React render lag). */
  const snapshot = useCallback((): TelemetrySnapshot => ({ ...snap.current }), []);

  return { fix, gpsError, heading, pitch, sensorState, requestSensors, snapshot };
}
