"use client";

import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { BD_BBOX } from "@/lib/geo";
import { CATEGORY_META, CATEGORIES } from "@/lib/threats";
import type { AreaRisk, IncidentFact, Level } from "@/lib/command/types";
import { primaryCategory } from "@/lib/command/analytics";

maplibregl.setWorkerUrl("/maplibre-gl-worker.mjs");

export const LEVEL_COLOR: Record<Level, string> = { LOW: "#4ade80", ELEVATED: "#fbbf24", HIGH: "#fb923c", SEVERE: "#f87171" };

const STYLE: StyleSpecification = {
  version: 8,
  sources: {
    esri: {
      type: "raster",
      tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
      tileSize: 256,
      maxzoom: 19,
      attribution: "Imagery © Esri, Maxar, Earthstar Geographics",
    },
  },
  layers: [{ id: "esri", type: "raster", source: "esri", paint: { "raster-brightness-max": 0.75 } }],
};

interface Props {
  incidents: IncidentFact[];
  areas: AreaRisk[];
  selectedId: string | null;
  onSelect: (captureId: string | null) => void;
  focus: { lat: number; lng: number; nonce: number } | null;
}

function geo(incidents: IncidentFact[], areas: AreaRisk[], selectedId: string | null) {
  return {
    areas: {
      type: "FeatureCollection" as const,
      features: areas
        .filter((a) => a.score > 0)
        .map((a) => ({
          type: "Feature" as const,
          properties: { color: LEVEL_COLOR[a.level], r: Math.min(60, 16 + Math.sqrt(a.score) * 5) },
          geometry: { type: "Point" as const, coordinates: [a.lng, a.lat] },
        })),
    },
    incidents: {
      type: "FeatureCollection" as const,
      features: incidents.map((f) => {
        const c = primaryCategory(f);
        return {
          type: "Feature" as const,
          properties: {
            id: f.captureId,
            color: CATEGORY_META[c].color,
            r: CATEGORY_META[c].priority ? 9 : 6,
            sel: f.captureId === selectedId ? 1 : 0,
            dim: f.alert === "NORMAL" ? 0.45 : 1,
          },
          geometry: { type: "Point" as const, coordinates: [f.lng, f.lat] },
        };
      }),
    },
  };
}

export default function CommandMap({ incidents, areas, selectedId, onSelect, focus }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const onSelectRef = useRef(onSelect);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    onSelectRef.current = onSelect;
  });

  useEffect(() => {
    if (!container.current) return;
    const map = new maplibregl.Map({
      container: container.current,
      style: STYLE,
      bounds: [BD_BBOX.west, BD_BBOX.south, BD_BBOX.east, BD_BBOX.north],
      fitBoundsOptions: { padding: 20 },
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");

    map.on("load", () => {
      const empty = { type: "FeatureCollection" as const, features: [] };
      map.addSource("country", { type: "geojson", data: "/data/bd-country.geojson" });
      map.addSource("districts", { type: "geojson", data: "/data/bd-districts.geojson" });
      map.addSource("areas", { type: "geojson", data: empty });
      map.addSource("incidents", { type: "geojson", data: empty });
      map.addLayer({ id: "districts-line", type: "line", source: "districts", paint: { "line-color": "#86efac", "line-opacity": 0.25, "line-width": 0.5 } });
      map.addLayer({ id: "country-line", type: "line", source: "country", paint: { "line-color": "#fbbf24", "line-width": 2.4 } });
      map.addLayer({ id: "areas-glow", type: "circle", source: "areas", paint: { "circle-radius": ["get", "r"], "circle-color": ["get", "color"], "circle-opacity": 0.28, "circle-blur": 0.8 } });
      map.addLayer({ id: "inc-sel", type: "circle", source: "incidents", filter: ["==", ["get", "sel"], 1], paint: { "circle-radius": 15, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
      map.addLayer({
        id: "inc-dot",
        type: "circle",
        source: "incidents",
        paint: { "circle-radius": ["get", "r"], "circle-color": ["get", "color"], "circle-opacity": ["get", "dim"], "circle-stroke-color": "#000", "circle-stroke-width": 1.5 },
      });
      map.on("click", "inc-dot", (e) => {
        const id = e.features?.[0]?.properties?.id as string | undefined;
        if (id) onSelectRef.current(id);
      });
      map.on("mouseenter", "inc-dot", () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", "inc-dot", () => (map.getCanvas().style.cursor = ""));
      setReady(true);
    });

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const g = geo(incidents, areas, selectedId);
    (map.getSource("areas") as GeoJSONSource).setData(g.areas);
    (map.getSource("incidents") as GeoJSONSource).setData(g.incidents);
  }, [incidents, areas, selectedId, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !focus) return;
    map.flyTo({ center: [focus.lng, focus.lat], zoom: Math.max(map.getZoom(), 10), duration: 900 });
  }, [focus, ready]);

  return (
    <div className="relative h-full w-full">
      {/* MapLibre's unlayered CSS forces position:relative on its container, so size it via a wrapper. */}
      <div className="absolute inset-0">
        <div ref={container} className="h-full w-full" />
      </div>
      <div className="hud-panel absolute bottom-2 left-2 max-w-[calc(100%-4rem)] rounded-lg px-2.5 py-1.5 text-[10px]">
        <div className="flex flex-wrap gap-x-3 gap-y-0.5">
          {CATEGORIES.filter((c) => c !== "other").map((c) => (
            <span key={c} className="inline-flex items-center gap-1" style={{ color: CATEGORY_META[c].color }}>
              ● {CATEGORY_META[c].label}
            </span>
          ))}
        </div>
        <div className="mt-0.5 text-foreground/50">Glow = area risk. Larger dots are the three priority classes.</div>
      </div>
    </div>
  );
}
