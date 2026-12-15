import { deriveCategories, type SceneCounts } from "@/lib/threats";
import type { IncidentFact } from "./types";

/**
 * A made-up exercise scenario so the command dashboard can be explored before real data exists.
 * It is generated on the fly, never stored, and every record is flagged `simulated` so the UI and the
 * AI both treat it as an exercise. The places are real border areas; the events are NOT real.
 */
interface Site {
  division: string;
  district: string;
  upazila: string;
  lat: number;
  lng: number;
  boundaryM: number;
}

const SITES = {
  teknaf: { division: "Chittagong", district: "Cox's Bazar", upazila: "Teknaf", lat: 20.8626, lng: 92.3058, boundaryM: 1300 },
  ukhia: { division: "Chittagong", district: "Cox's Bazar", upazila: "Ukhia", lat: 21.2087, lng: 92.1523, boundaryM: 2200 },
  thanchi: { division: "Chittagong", district: "Bandarban", upazila: "Thanchi", lat: 21.7905, lng: 92.4417, boundaryM: 1500 },
  jaintiapur: { division: "Sylhet", district: "Sylhet", upazila: "Jaintiapur", lat: 25.1311, lng: 92.1169, boundaryM: 800 },
  sharsha: { division: "Khulna", district: "Jessore", upazila: "Sharsha", lat: 23.0552, lng: 88.8733, boundaryM: 600 },
  shyamnagar: { division: "Khulna", district: "Satkhira", upazila: "Shyamnagar", lat: 22.3257, lng: 89.1103, boundaryM: 2500 },
} satisfies Record<string, Site>;

type PresetSpec = [name: string, confidence: number];

export function buildDemoFacts(now: number): IncidentFact[] {
  let n = 0;
  const mk = (
    hoursAgo: number,
    site: Site,
    alert: IncidentFact["alert"],
    presets: PresetSpec[],
    counts: Partial<SceneCounts>,
    findings: string,
    extra: Partial<IncidentFact> = {},
  ): IncidentFact => {
    n++;
    const full: SceneCounts = { people: 0, armed_people: 0, armored_vehicles: 0, other_vehicles: 0, ...counts };
    const items = presets.map(([name, confidence]) => ({ kind: "preset" as const, name, confidence, evidence: "Simulated exercise evidence." }));
    const at = new Date(now - hoursAgo * 3_600_000).toISOString();
    return {
      id: `demo-det-${n}`,
      captureId: `demo-cap-${n}`,
      at,
      analyzedAt: at,
      lat: site.lat + ((n * 37) % 11) * 0.0004,
      lng: site.lng + ((n * 53) % 13) * 0.0004,
      division: site.division,
      district: site.district,
      upazila: site.upazila,
      boundaryM: site.boundaryM,
      alert,
      severity: alert === "CRITICAL" ? "CRITICAL" : alert === "WARNING" ? "MEDIUM" : "LOW",
      presets: items,
      categories: deriveCategories(items, full),
      counts: full,
      findings: `[SIMULATED] ${findings}`,
      acknowledged: false,
      changePct: alert === "NORMAL" ? 0 : 12,
      reliability: "high",
      simulated: true,
      ...extra,
    };
  };

  const S = SITES;
  return [
    mk(2, S.teknaf, "CRITICAL", [["Armed Persons", 86], ["Human Movement", 90]], { people: 6, armed_people: 3 }, "Six people moving along the embankment toward the river; three appear to carry long weapons."),
    mk(5, S.teknaf, "WARNING", [["Unauthorized Vehicle", 72]], { other_vehicles: 2 }, "Two small boats pulled up on the far bank that were not there in the previous image."),
    mk(20, S.teknaf, "WARNING", [["Human Movement", 80]], { people: 8 }, "A group of eight people crossing the field in single file."),
    mk(70, S.teknaf, "WARNING", [["Drone Activity", 74]], {}, "A small multirotor aircraft hovering above the tree line."),
    mk(3, S.ukhia, "WARNING", [["Unusual Crowd Gathering", 78], ["Human Movement", 85]], { people: 64 }, "A dense crowd of roughly sixty people has gathered along the road beside the fence."),
    mk(9, S.ukhia, "WARNING", [["Human Movement", 70]], { people: 22 }, "About twenty people walking in a group toward the boundary road."),
    mk(30, S.ukhia, "NORMAL", [], {}, "No significant change."),
    mk(100, S.ukhia, "WARNING", [["Human Movement", 60]], { people: 5 }, "Five people standing near the fence."),
    mk(6, S.thanchi, "CRITICAL", [["Heavy Armor / Military Vehicle", 81]], { armored_vehicles: 2, other_vehicles: 3 }, "Two tracked armoured vehicles and three trucks parked on the hill road on the far side."),
    mk(7, S.thanchi, "WARNING", [["Unauthorized Vehicle", 85]], { other_vehicles: 3 }, "Three trucks on the track.", { acknowledged: true }),
    mk(12, S.jaintiapur, "WARNING", [["Digging / Trenching", 76]], {}, "Fresh disturbed earth and a shallow trench near the border pillar."),
    mk(40, S.jaintiapur, "WARNING", [["New Structure / Encroachment", 68]], {}, "A new bamboo hut has appeared beside the path."),
    mk(1, S.sharsha, "WARNING", [["Human Movement", 66]], { people: 9 }, "Nine people moving across the paddy field."),
    mk(26, S.sharsha, "NORMAL", [], {}, "No significant change."),
    mk(120, S.sharsha, "NORMAL", [], {}, "Baseline established.", { changePct: 0 }),
    mk(50, S.shyamnagar, "WARNING", [["Vegetation Clearing", 70]], {}, "A strip of mangrove has been cut and a new path leads to the creek."),
  ];
}
