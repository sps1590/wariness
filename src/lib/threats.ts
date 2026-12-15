/** Threat taxonomy shared by the vision pipeline, the risk engine and the command dashboard. */

export type Category = "armor" | "armed" | "crowd" | "vehicle" | "digging" | "drone" | "structure" | "human" | "vegetation" | "other";

export interface CategoryMeta {
  label: string;
  /** Risk multiplier used by the risk engine. */
  weight: number;
  color: string;
  /** The three classes commanders asked to be tracked above everything else. */
  priority: boolean;
}

export const CATEGORY_META: Record<Category, CategoryMeta> = {
  armor: { label: "Heavy armor", weight: 3, color: "#ef4444", priority: true },
  armed: { label: "Armed persons", weight: 3, color: "#f97316", priority: true },
  crowd: { label: "Unusual crowd", weight: 2, color: "#e879f9", priority: true },
  vehicle: { label: "Vehicles / boats", weight: 1.5, color: "#fbbf24", priority: false },
  digging: { label: "Digging / tunnelling", weight: 1.5, color: "#a78bfa", priority: false },
  drone: { label: "Drone activity", weight: 1.5, color: "#38bdf8", priority: false },
  structure: { label: "New structures", weight: 1.3, color: "#fb923c", priority: false },
  human: { label: "Human movement", weight: 1, color: "#4ade80", priority: false },
  vegetation: { label: "Vegetation clearing", weight: 0.8, color: "#a3e635", priority: false },
  other: { label: "Other change", weight: 1, color: "#94a3b8", priority: false },
};

export const CATEGORIES = Object.keys(CATEGORY_META) as Category[];
export const PRIORITY_CATEGORIES: Category[] = ["armor", "armed", "crowd"];

/** A scene with at least this many people counts as an unexpected crowd. */
export const CROWD_MIN_PEOPLE = 15;
/** A crowd this large, or any crowd within 1 km of the boundary, is treated as immediate. */
export const CROWD_LARGE_PEOPLE = 50;

/** Preset names added for the command dashboard. They must match the rows in migration 005. */
export const THREAT_PRESET_NAMES = ["Heavy Armor / Military Vehicle", "Armed Persons", "Unusual Crowd Gathering"] as const;

/** Map a preset name or a custom keyword onto a category. */
export function categoryOfName(name: string): Category {
  const n = name.toLowerCase();
  if (/(armed|rifle|weapon|gun|militia|firearm)/.test(n)) return "armed";
  if (/(armor|armour|tank|apc|artillery|military|howitzer)/.test(n)) return "armor";
  if (/(crowd|mob|gathering|mass movement|large group)/.test(n)) return "crowd";
  if (/(drone|uav|aircraft)/.test(n)) return "drone";
  if (/(dig|trench|tunnel|excavat)/.test(n)) return "digging";
  if (/(structure|building|fence|bunker|hut|encroach)/.test(n)) return "structure";
  if (/(vegetation|clearing|deforest|burn)/.test(n)) return "vegetation";
  if (/(vehicle|truck|boat|motorcycle|convoy|track)/.test(n)) return "vehicle";
  if (/(human|person|people|movement|group|footprint)/.test(n)) return "human";
  return "other";
}

export interface SceneCounts {
  people: number;
  armed_people: number;
  armored_vehicles: number;
  other_vehicles: number;
}

/** Categories for one result: confident preset or keyword hits, plus whatever the scene counts imply. */
export function deriveCategories(items: { name: string; confidence: number }[], counts: SceneCounts | null, confident = 50): Category[] {
  const set = new Set<Category>();
  for (const i of items) if (i.confidence >= confident) set.add(categoryOfName(i.name));
  if (counts) {
    if (counts.armed_people > 0) set.add("armed");
    if (counts.armored_vehicles > 0) set.add("armor");
    if (counts.people >= CROWD_MIN_PEOPLE) set.add("crowd");
  }
  return [...set].sort((a, b) => CATEGORY_META[b].weight - CATEGORY_META[a].weight);
}
