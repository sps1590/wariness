/** Shared (client + server) definitions for the Sentinel-1 / Sentinel-2 viewer. */

export type Mission = "s2" | "s1";

export interface RenderStyle {
  id: string;
  label: string;
  note: string;
}

export const MISSIONS: Record<Mission, { label: string; short: string; blurb: string }> = {
  s2: {
    label: "Sentinel-2 optical",
    short: "S2 optical",
    blurb: "10 m colour imagery, every ~5 days. Blocked by cloud, so the monsoon season (Jun to Oct) has fewer usable scenes.",
  },
  s1: {
    label: "Sentinel-1 SAR",
    short: "S1 radar",
    blurb: "10 m radar, every ~6 to 12 days. Sees through cloud and at night. Water is dark; buildings, vehicles and cleared ground look bright.",
  },
};

export const STYLES: Record<Mission, RenderStyle[]> = {
  s2: [
    { id: "truecolor", label: "True colour", note: "Natural colour." },
    { id: "nir", label: "False colour (NIR)", note: "Healthy vegetation shows red. Cleared ground, new tracks and water stand out." },
  ],
  s1: [
    { id: "vv", label: "SAR VV", note: "Best general-purpose polarisation for land and water." },
    { id: "vh", label: "SAR VH", note: "More sensitive to vegetation and rough surfaces." },
  ],
};

export interface SatScene {
  id: string;
  mission: Mission;
  /** ISO timestamp of the acquisition (UTC). */
  datetime: string;
  platform: string | null;
  /** Cloud cover in percent (optical only). */
  cloud: number | null;
  /** ascending / descending (radar only). */
  orbit: string | null;
  bbox: [number, number, number, number];
  /** Sentinel-2 MGRS grid tile, e.g. T46QDJ. */
  gridTile: string | null;
  /** XYZ tile templates, one per render style id. */
  tiles: Record<string, string>;
}

export interface SampleAoi {
  id: string;
  name: string;
  why: string;
  /** [west, south, east, north] */
  bbox: [number, number, number, number];
}

/** Ready-made areas of interest so the viewer is useful before anyone draws anything. */
export const SAMPLE_AOIS: SampleAoi[] = [
  { id: "teknaf", name: "Teknaf and Naf River", why: "South-east border with Myanmar along the Naf estuary", bbox: [92.15, 20.74, 92.45, 21.05] },
  { id: "kutupalong", name: "Kutupalong camps, Ukhia", why: "Dense settlement growth and hill clearing", bbox: [92.08, 21.12, 92.25, 21.28] },
  { id: "bandarban", name: "Bandarban hill border", why: "Forested Chittagong Hill Tracts frontier", bbox: [92.2, 21.7, 92.6, 22.1] },
  { id: "sundarbans", name: "Sundarbans coast", why: "Mangrove border with India, river and boat traffic", bbox: [89.3, 21.8, 89.95, 22.6] },
  { id: "benapole", name: "Benapole land port", why: "Busiest land crossing with India", bbox: [88.75, 22.95, 89.0, 23.15] },
  { id: "sylhet", name: "Sylhet haor and Tanguar", why: "Seasonal wetlands on the Meghalaya border", bbox: [90.85, 24.95, 91.3, 25.3] },
  { id: "chittagong", name: "Chittagong port", why: "Main seaport and Karnaphuli river mouth", bbox: [91.7, 22.2, 91.95, 22.45] },
  { id: "dhaka", name: "Dhaka", why: "Capital region", bbox: [90.25, 23.65, 90.55, 23.95] },
];
