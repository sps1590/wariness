"use client";

import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Layers } from "lucide-react";
import { BD_BBOX, viewCone } from "@/lib/geo";
import { isActiveAlert, type AlertItem } from "@/lib/alerts";
import { LEVEL_COLOR, levelOf } from "@/lib/format";

// The worker is copied into /public by scripts/copy-maplibre-worker.mjs (Turbopack cannot bundle it).
maplibregl.setWorkerUrl("/maplibre-gl-worker.mjs");

type Basemap = "satellite" | "osm";

const STYLE: StyleSpecification = {
  version: 8,
  sources: {
    osm: { type: "raster", tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"], tileSize: 256, maxzoom: 19, attribution: "© OpenStreetMap contributors" },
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

const CONE_PIXELS = 70;
const metresPerPixel = (lat: number, zoom: number) => (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;

const colorOf = (item: AlertItem) => LEVEL_COLOR[levelOf(item)];

function toGeoJSON(items: AlertItem[], zoom: number, selectedId: string | null) {
  return {
    points: {
      type: "FeatureCollection" as const,
      features: items.map((i) => ({
        type: "Feature" as const,
        properties: { id: i.capture.id, color: colorOf(i), selected: i.capture.id === selectedId ? 1 : 0 },
        geometry: { type: "Point" as const, coordinates: [i.capture.longitude, i.capture.latitude] },
      })),
    },
    cones: {
      type: "FeatureCollection" as const,
      features: items
        .filter((i) => i.capture.heading_degrees != null)
        .map((i) => ({
          type: "Feature" as const,
          properties: { id: i.capture.id, color: colorOf(i) },
          geometry: {
            type: "Polygon" as const,
            coordinates: [viewCone(i.capture.latitude, i.capture.longitude, i.capture.heading_degrees!, CONE_PIXELS * metresPerPixel(i.capture.latitude, zoom))],
          },
        })),
    },
  };
}

export type Bbox = [number, number, number, number];

export interface SatelliteOverlay {
  /** Unique per scene + render style, so a change reloads the tiles. */
  key: string;
  tiles: string;
  bounds: Bbox;
  opacity: number;
}

interface Props {
  /** Sentinel scene drawn between the basemap and the vector layers. */
  overlay?: SatelliteOverlay | null;
  /** Fit the map to this box whenever nonce changes. */
  fitRequest?: { bbox: Bbox; nonce: number } | null;
  /** Called after every pan/zoom with [west, south, east, north]. */
  onViewChange?: (bbox: Bbox) => void;
  /** Items to draw (already filtered). */
  items: AlertItem[];
  selectedId: string | null;
  /** Fly to this capture when it changes (set by clicking a feed row or an incoming alert). */
  focusId: string | null;
  onSelect: (captureId: string) => void;
}

export default function DashboardMap({ items, selectedId, focusId, onSelect, overlay = null, fitRequest = null, onViewChange }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markers = useRef<Map<string, maplibregl.Marker>>(new Map());
  const itemsRef = useRef(items);
  const selectedRef = useRef(selectedId);
  const onSelectRef = useRef(onSelect);
  const onViewRef = useRef(onViewChange);
  const overlayKey = useRef<string | null>(null);
  const [ready, setReady] = useState(false);
  const [basemap, setBasemap] = useState<Basemap>("satellite");
  const [districts, setDistricts] = useState(true);
  const [satTrouble, setSatTrouble] = useState(false);

  useEffect(() => {
    itemsRef.current = items;
    selectedRef.current = selectedId;
    onSelectRef.current = onSelect;
    onViewRef.current = onViewChange;
  });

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

    map.on("load", () => {
      const empty = { type: "FeatureCollection" as const, features: [] };
      map.addSource("districts", { type: "geojson", data: "/data/bd-districts.geojson" });
      map.addSource("divisions", { type: "geojson", data: "/data/bd-divisions.geojson" });
      map.addSource("country", { type: "geojson", data: "/data/bd-country.geojson" });
      map.addSource("cones", { type: "geojson", data: empty });
      map.addSource("captures", { type: "geojson", data: empty });

      map.addLayer({ id: "districts-line", type: "line", source: "districts", paint: { "line-color": "#86efac", "line-opacity": 0.35, "line-width": 0.6 } });
      map.addLayer({
        id: "districts-label",
        type: "symbol",
        source: "districts",
        minzoom: 7.5,
        layout: { "text-field": ["get", "name"], "text-size": 11 },
        paint: { "text-color": "#d7e5da", "text-halo-color": "#000", "text-halo-width": 1.2 },
      });
      map.addLayer({ id: "divisions-line", type: "line", source: "divisions", paint: { "line-color": "#4ade80", "line-opacity": 0.6, "line-width": 1.2, "line-dasharray": [3, 2] } });
      map.addLayer({ id: "country-line", type: "line", source: "country", paint: { "line-color": "#fbbf24", "line-width": 2.2 } });
      map.addLayer({ id: "cones-fill", type: "fill", source: "cones", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.26 } });
      map.addLayer({ id: "cones-line", type: "line", source: "cones", paint: { "line-color": ["get", "color"], "line-width": 1 } });
      map.addLayer({
        id: "captures-selected",
        type: "circle",
        source: "captures",
        filter: ["==", ["get", "selected"], 1],
        paint: { "circle-radius": 15, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 },
      });
      map.addLayer({
        id: "captures-dot",
        type: "circle",
        source: "captures",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 5, 5, 14, 9],
          "circle-color": ["get", "color"],
          "circle-stroke-color": "#000",
          "circle-stroke-width": 1.5,
        },
      });

      map.on("click", "captures-dot", (e) => {
        const id = e.features?.[0]?.properties?.id as string | undefined;
        if (id) onSelectRef.current(id);
      });
      map.on("mouseenter", "captures-dot", () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", "captures-dot", () => (map.getCanvas().style.cursor = ""));
      map.on("zoomend", () => draw());
      const reportView = () => {
        const b = map.getBounds();
        onViewRef.current?.([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
      };
      // The free satellite tile service sometimes answers 503 when busy. Missing tiles are skipped; tell the operator.
      map.on("error", (e) => {
        if ((e as { sourceId?: string }).sourceId === "sat-scene") setSatTrouble(true);
        else console.error(e.error);
      });
      map.on("sourcedata", (e) => {
        if (e.sourceId === "sat-scene" && e.isSourceLoaded) setSatTrouble(false);
      });
      map.on("moveend", reportView);
      reportView();

      setReady(true);
    });

    const draw = () => {
      if (!map.getSource("captures")) return;
      const gj = toGeoJSON(itemsRef.current, map.getZoom(), selectedRef.current);
      (map.getSource("captures") as GeoJSONSource).setData(gj.points);
      (map.getSource("cones") as GeoJSONSource).setData(gj.cones);
    };
    (map as unknown as { __draw: () => void }).__draw = draw;

    const liveMarkers = markers.current;
    return () => {
      liveMarkers.forEach((m) => m.remove());
      liveMarkers.clear();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Pins, cones and pulsing markers follow the data
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    (map as unknown as { __draw: () => void }).__draw();

    // Pulsing HTML markers for unacknowledged WARNING / CRITICAL alerts.
    const active = new Map(items.filter(isActiveAlert).map((i) => [i.capture.id, i]));
    for (const [id, marker] of markers.current) {
      if (!active.has(id)) {
        marker.remove();
        markers.current.delete(id);
      }
    }
    for (const [id, item] of active) {
      const level = item.detection!.alert_level === "CRITICAL" ? "critical" : "warning";
      const existing = markers.current.get(id);
      if (existing) {
        existing.getElement().className = `alert-marker alert-${level}`;
        continue;
      }
      const el = document.createElement("button");
      el.type = "button";
      el.className = `alert-marker alert-${level}`;
      el.setAttribute("aria-label", `${level} alert`);
      el.innerHTML = '<span class="ring"></span><span class="ring ring2"></span><span class="dot"></span>';
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        onSelectRef.current(id);
      });
      const marker = new maplibregl.Marker({ element: el }).setLngLat([item.capture.longitude, item.capture.latitude]).addTo(map);
      markers.current.set(id, marker);
    }
  }, [items, selectedId, ready]);

  // Sentinel scene overlay
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (overlayKey.current && (!overlay || overlay.key !== overlayKey.current)) {
      if (map.getLayer("sat-scene")) map.removeLayer("sat-scene");
      if (map.getSource("sat-scene")) map.removeSource("sat-scene");
      overlayKey.current = null;
    }
    if (overlay && overlay.key !== overlayKey.current) {
      map.addSource("sat-scene", {
        type: "raster",
        tiles: [overlay.tiles],
        tileSize: 256,
        bounds: overlay.bounds,
        maxzoom: 16,
        attribution: `Contains modified Copernicus Sentinel data ${new Date().getFullYear()} · Microsoft Planetary Computer`,
      });
      map.addLayer({ id: "sat-scene", type: "raster", source: "sat-scene", paint: { "raster-opacity": overlay.opacity, "raster-fade-duration": 150 } }, "districts-line");
      overlayKey.current = overlay.key;
    } else if (overlay && map.getLayer("sat-scene")) {
      map.setPaintProperty("sat-scene", "raster-opacity", overlay.opacity);
    }
  }, [overlay, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !fitRequest) return;
    map.fitBounds(fitRequest.bbox, { padding: 30, duration: 900, maxZoom: 15 });
  }, [fitRequest, ready]);

  // Fly to the focused capture
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !focusId) return;
    const item = itemsRef.current.find((i) => i.capture.id === focusId);
    if (item) map.flyTo({ center: [item.capture.longitude, item.capture.latitude], zoom: Math.max(map.getZoom(), 14), duration: 900 });
  }, [focusId, ready]);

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

  return (
    <div className="relative h-full w-full">
      {/* MapLibre's unlayered CSS forces position:relative on its container, so size it via a wrapper. */}
      <div className="absolute inset-0">
        <div ref={container} className="h-full w-full" />
      </div>

      <div className="hud-panel absolute left-3 top-3 space-y-2 rounded-xl p-2 text-xs">
        <div className="flex items-center gap-1 font-mono tracking-widest text-accent">
          <Layers className="h-3.5 w-3.5" /> LAYERS
        </div>
        <div className="grid grid-cols-2 gap-1">
          {(["satellite", "osm"] as Basemap[]).map((b) => (
            <button
              key={b}
              onClick={() => setBasemap(b)}
              className={`rounded-md border px-2 py-1 ${basemap === b ? "border-accent bg-accent/15 text-accent" : "border-line text-foreground/70"}`}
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

      {satTrouble && overlay && (
        <div className="hud-panel absolute right-3 top-3 max-w-[200px] rounded-lg px-2.5 py-1.5 text-[11px] text-warn" role="status">
          Some satellite tiles did not load (service busy). Pan or zoom to retry.
        </div>
      )}

      <div className="hud-panel absolute bottom-3 left-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-3 py-1.5 font-mono text-[10px]">
        {(["CRITICAL", "WARNING", "NORMAL", "BASELINE", "PENDING"] as const).map((k) => (
          <span key={k} className="inline-flex items-center gap-1" style={{ color: LEVEL_COLOR[k] }}>
            ● {k.toLowerCase()}
          </span>
        ))}
      </div>
    </div>
  );
}
