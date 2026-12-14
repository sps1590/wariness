"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Camera, Layers, RefreshCw } from "lucide-react";
import { BD_BBOX, fmtBST, fmtHeading, viewCone } from "@/lib/geo";
import type { CaptureSummary } from "@/lib/types";

type Basemap = "satellite" | "osm";

// The worker is copied into /public by scripts/copy-maplibre-worker.mjs (Turbopack cannot bundle it).
maplibregl.setWorkerUrl("/maplibre-gl-worker.mjs");

const STYLE: StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 19,
      attribution: "© OpenStreetMap contributors",
    },
    esri: {
      type: "raster",
      tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
      tileSize: 256,
      maxzoom: 19,
      attribution: "Imagery © Esri, Maxar, Earthstar Geographics",
    },
  },
  layers: [
    { id: "esri", type: "raster", source: "esri" },
    { id: "osm", type: "raster", source: "osm", layout: { visibility: "none" } },
  ],
};

/** Ground metres covered by one screen pixel at a given latitude and zoom (256px tiles). */
function metresPerPixel(lat: number, zoom: number): number {
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
}

const CONE_PIXELS = 70;

function capturesToGeoJSON(captures: CaptureSummary[], zoom: number) {
  return {
    points: {
      type: "FeatureCollection" as const,
      features: captures.map((c) => ({
        type: "Feature" as const,
        properties: { id: c.id, role: c.sequence_role },
        geometry: { type: "Point" as const, coordinates: [c.longitude, c.latitude] },
      })),
    },
    cones: {
      type: "FeatureCollection" as const,
      features: captures
        .filter((c) => c.heading_degrees != null)
        .map((c) => ({
          type: "Feature" as const,
          properties: { id: c.id },
          geometry: {
            type: "Polygon" as const,
            // Constant on-screen size, so the facing direction is readable at every zoom level.
            coordinates: [viewCone(c.latitude, c.longitude, c.heading_degrees!, CONE_PIXELS * metresPerPixel(c.latitude, zoom))],
          },
        })),
    },
  };
}

function popupHtml(c: CaptureSummary): string {
  const img = c.image_url
    ? `<img src="${c.image_url}" alt="" style="width:220px;border-radius:6px;display:block;margin-bottom:6px" />`
    : "";
  const row = (k: string, v: string) =>
    `<div style="display:flex;justify-content:space-between;gap:12px"><span style="opacity:.55">${k}</span><span>${v}</span></div>`;
  return `<div style="font:11px ui-monospace,Consolas,monospace;min-width:220px">
    ${img}
    ${row("ROLE", c.sequence_role.toUpperCase())}
    ${row("SOURCE", c.source_type)}
    ${row("LAT/LNG", `${c.latitude.toFixed(6)}, ${c.longitude.toFixed(6)}`)}
    ${row("HEADING", fmtHeading(c.heading_degrees))}
    ${row("TIME", fmtBST(new Date(c.captured_at)))}
    ${row("SHA-256", c.sha256.slice(0, 12) + "…")}
  </div>`;
}

export default function MapView() {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const capturesRef = useRef<CaptureSummary[]>([]);
  const [ready, setReady] = useState(false);
  const [basemap, setBasemap] = useState<Basemap>("satellite");
  const [districts, setDistricts] = useState(true);
  const [count, setCount] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Map setup (once)
  useEffect(() => {
    if (!container.current) return;
    const map = new maplibregl.Map({
      container: container.current,
      style: STYLE,
      bounds: [BD_BBOX.west, BD_BBOX.south, BD_BBOX.east, BD_BBOX.north],
      fitBoundsOptions: { padding: 24 },
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), "bottom-right");
    map.addControl(
      new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: false }),
      "bottom-right",
    );

    map.on("load", () => {
      map.addSource("districts", { type: "geojson", data: "/data/bd-districts.geojson" });
      map.addSource("divisions", { type: "geojson", data: "/data/bd-divisions.geojson" });
      map.addSource("country", { type: "geojson", data: "/data/bd-country.geojson" });
      map.addSource("cones", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addSource("captures", { type: "geojson", data: { type: "FeatureCollection", features: [] } });

      map.addLayer({
        id: "districts-line",
        type: "line",
        source: "districts",
        paint: { "line-color": "#86efac", "line-opacity": 0.4, "line-width": 0.6 },
      });
      map.addLayer({
        id: "districts-label",
        type: "symbol",
        source: "districts",
        minzoom: 7.5,
        layout: { "text-field": ["get", "name"], "text-size": 11 },
        paint: { "text-color": "#d7e5da", "text-halo-color": "#000", "text-halo-width": 1.2 },
      });
      map.addLayer({
        id: "divisions-line",
        type: "line",
        source: "divisions",
        paint: { "line-color": "#4ade80", "line-opacity": 0.65, "line-width": 1.2, "line-dasharray": [3, 2] },
      });
      map.addLayer({
        id: "country-line",
        type: "line",
        source: "country",
        paint: { "line-color": "#fbbf24", "line-width": 2.2 },
      });
      map.addLayer({
        id: "cones-fill",
        type: "fill",
        source: "cones",
        paint: { "fill-color": "#4ade80", "fill-opacity": 0.28 },
      });
      map.addLayer({
        id: "cones-line",
        type: "line",
        source: "cones",
        paint: { "line-color": "#4ade80", "line-width": 1 },
      });
      map.addLayer({
        id: "captures-dot",
        type: "circle",
        source: "captures",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 5, 5, 14, 9],
          "circle-color": ["match", ["get", "role"], "baseline", "#38bdf8", "#4ade80"],
          "circle-stroke-color": "#000",
          "circle-stroke-width": 1.5,
        },
      });

      map.on("click", "captures-dot", (e) => {
        const id = e.features?.[0]?.properties?.id as string | undefined;
        const c = capturesRef.current.find((x) => x.id === id);
        if (!c) return;
        new maplibregl.Popup({ maxWidth: "260px", offset: 10 }).setLngLat([c.longitude, c.latitude]).setHTML(popupHtml(c)).addTo(map);
      });
      map.on("mouseenter", "captures-dot", () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", "captures-dot", () => (map.getCanvas().style.cursor = ""));

      setReady(true);
    });

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Basemap + district toggles
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    map.setLayoutProperty("esri", "visibility", basemap === "satellite" ? "visible" : "none");
    map.setLayoutProperty("osm", "visibility", basemap === "osm" ? "visible" : "none");
  }, [basemap, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const v = districts ? "visible" : "none";
    map.setLayoutProperty("districts-line", "visibility", v);
    map.setLayoutProperty("districts-label", "visibility", v);
  }, [districts, ready]);

  const drawCaptures = () => {
    const map = mapRef.current;
    if (!map?.getSource("captures")) return;
    const gj = capturesToGeoJSON(capturesRef.current, map.getZoom());
    (map.getSource("captures") as GeoJSONSource).setData(gj.points);
    (map.getSource("cones") as GeoJSONSource).setData(gj.cones);
  };

  // Keep cones a constant on-screen size while zooming
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    map.on("zoomend", drawCaptures);
    return () => {
      map.off("zoomend", drawCaptures);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  // Capture pins
  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/captures?limit=300", { cache: "no-store" });
      const body = (await res.json()) as { captures?: CaptureSummary[]; error?: string };
      if (!res.ok) throw new Error(body.error ?? "Could not load captures");
      const caps = body.captures ?? [];
      capturesRef.current = caps;
      setCount(caps.length);
      drawCaptures();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load captures");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (ready) void load();
  }, [ready]);

  return (
    <main className="relative h-dvh w-full">
      {/* MapLibre's unlayered CSS forces position:relative on its container, so size it via a wrapper. */}
      <div className="absolute inset-0">
        <div ref={container} className="h-full w-full" />
      </div>

      <header className="safe-top pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between px-3">
        <Link
          href="/"
          className="hud-panel pointer-events-auto flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs text-accent"
        >
          <Camera className="h-4 w-4" /> Camera
        </Link>

        <div className="hud-panel pointer-events-auto space-y-2 rounded-xl p-2 text-xs">
          <div className="flex items-center gap-1 font-mono tracking-widest text-accent">
            <Layers className="h-3.5 w-3.5" /> LAYERS
          </div>
          <div className="grid grid-cols-2 gap-1">
            {(["satellite", "osm"] as Basemap[]).map((b) => (
              <button
                key={b}
                onClick={() => setBasemap(b)}
                className={`rounded-md border px-2 py-1 ${
                  basemap === b ? "border-accent bg-accent/15 text-accent" : "border-line text-foreground/70"
                }`}
              >
                {b === "satellite" ? "Satellite" : "Streets"}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-foreground/80">
            <input type="checkbox" checked={districts} onChange={(e) => setDistricts(e.target.checked)} className="accent-green-400" />
            64 districts
          </label>
        </div>
      </header>

      <div className="safe-bottom pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between px-3">
        <div className="hud-panel pointer-events-auto flex items-center gap-2 rounded-full px-3 py-1.5 font-mono text-xs">
          <span className="text-accent">{count == null ? "…" : count} captures</span>
          <span className="text-foreground/40">·</span>
          <span className="inline-flex items-center gap-1 text-[#38bdf8]">● baseline</span>
          <span className="inline-flex items-center gap-1 text-accent">● current</span>
          <button onClick={() => void load()} aria-label="Refresh" className="ml-1 text-accent">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {error && (
        <div className="hud-panel absolute left-1/2 top-16 -translate-x-1/2 rounded-lg border-danger/60 px-3 py-2 text-xs text-danger">
          {error}
        </div>
      )}
    </main>
  );
}
