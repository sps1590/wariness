import { buildUserText, RESPONSE_SCHEMA, SYSTEM_INSTRUCTION } from "./prompt";
import type { ImageContext, PresetInput, Verdict } from "./types";

/**
 * Models are tried in order. Flash-Lite answers in ~3 s; the larger Flash models were measured at
 * 30-60 s or "high demand" errors on this API key, so they are opt-in via GEMINI_MODEL.
 */
export const MODEL_CHAIN: string[] = [
  ...new Set([process.env.GEMINI_MODEL, "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"].filter((m): m is string => !!m)),
];
const ATTEMPT_TIMEOUT_MS = 25_000;

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
  error?: { message?: string; status?: string };
}

export interface GeminiResult {
  verdict: Verdict;
  model: string;
  usage: GeminiResponse["usageMetadata"];
  latencyMs: number;
}

/** Errors worth trying the next model for (overload, rate limit, retired model, timeout). */
class RetryableError extends Error {}

async function callModel(model: string, body: unknown): Promise<{ data: GeminiResponse }> {
  let res: Response;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY! },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
    });
  } catch (e) {
    throw new RetryableError(`${model}: ${e instanceof Error ? e.message : "network error"}`);
  }
  const data = (await res.json().catch(() => ({}))) as GeminiResponse;
  if (!res.ok) {
    const msg = `Gemini ${res.status} (${model}): ${data.error?.message ?? res.statusText}`;
    if (res.status === 404 || res.status === 429 || res.status >= 500) throw new RetryableError(msg);
    throw new Error(msg);
  }
  return { data };
}

/** Sends the image sequence to Gemini and returns a validated structured verdict. */
export async function compareImages(input: {
  images: ImageContext[];
  presets: PresetInput[];
  keywords: string[];
  headingDeltaDeg: number | null;
  timeGapHours: number | null;
}): Promise<GeminiResult> {
  if (!process.env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is not configured");

  const parts: unknown[] = [{ text: buildUserText(input) }];
  for (const img of input.images) {
    parts.push({ text: `${img.label}:` });
    parts.push({ inline_data: { mime_type: img.mime, data: img.base64 } });
  }

  const body = {
    systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
    contents: [{ role: "user", parts }],
    generationConfig: { temperature: 0.1, responseMimeType: "application/json", responseSchema: RESPONSE_SCHEMA },
  };

  const started = Date.now();
  const failures: string[] = [];
  for (const model of MODEL_CHAIN) {
    try {
      const { data } = await callModel(model, body);
      if (data.promptFeedback?.blockReason) throw new Error(`Gemini blocked the request: ${data.promptFeedback.blockReason}`);

      const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
      if (!text) throw new RetryableError(`${model}: no content (${data.candidates?.[0]?.finishReason ?? "unknown"})`);
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        throw new RetryableError(`${model}: invalid JSON`);
      }
      return { verdict: normaliseVerdict(raw), model, usage: data.usageMetadata, latencyMs: Date.now() - started };
    } catch (e) {
      if (!(e instanceof RetryableError)) throw e;
      failures.push(e.message);
    }
  }
  throw new Error(`All models failed: ${failures.join(" | ")}`.slice(0, 480));
}

/** Structured generation (text, optionally with images) using the same model chain and retry rules as the vision call. */
export async function generateStructured(opts: { system: string; user: string; schema: unknown; temperature?: number; images?: { label: string; mime: string; base64: string }[] }): Promise<{ json: unknown; model: string; latencyMs: number }> {
  if (!process.env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is not configured");
  const body = {
    systemInstruction: { parts: [{ text: opts.system }] },
    contents: [
      {
        role: "user",
        parts: [{ text: opts.user }, ...(opts.images ?? []).flatMap((i) => [{ text: `${i.label}:` }, { inline_data: { mime_type: i.mime, data: i.base64 } }])],
      },
    ],
    generationConfig: { temperature: opts.temperature ?? 0.2, responseMimeType: "application/json", responseSchema: opts.schema },
  };
  const started = Date.now();
  const failures: string[] = [];
  for (const model of MODEL_CHAIN) {
    try {
      const { data } = await callModel(model, body);
      if (data.promptFeedback?.blockReason) throw new Error(`Gemini blocked the request: ${data.promptFeedback.blockReason}`);
      const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
      if (!text) throw new RetryableError(`${model}: no content (${data.candidates?.[0]?.finishReason ?? "unknown"})`);
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        throw new RetryableError(`${model}: invalid JSON`);
      }
      return { json, model, latencyMs: Date.now() - started };
    } catch (e) {
      if (!(e instanceof RetryableError)) throw e;
      failures.push(e.message);
    }
  }
  throw new Error(`All models failed: ${failures.join(" | ")}`.slice(0, 480));
}

const clamp = (n: unknown, lo: number, hi: number, fallback = 0) =>
  typeof n === "number" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
const str = (v: unknown, max = 600) => (typeof v === "string" ? v.slice(0, max) : "");

/** Never trust model output shape: coerce every field and drop anything malformed. */
export function normaliseVerdict(raw: unknown): Verdict {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  const severity = ["LOW", "MEDIUM", "HIGH", "CRITICAL"].includes(r.threat_severity as string)
    ? (r.threat_severity as Verdict["threat_severity"])
    : "LOW";
  const reliability = ["high", "medium", "low"].includes(r.viewpoint_reliability as string)
    ? (r.viewpoint_reliability as Verdict["viewpoint_reliability"])
    : "medium";

  return {
    change_detected: r.change_detected === true,
    change_percentage: clamp(r.change_percentage, 0, 100),
    detected_presets: arr(r.detected_presets)
      .map((p: Record<string, unknown>) => ({ name: str(p?.name, 80), confidence: clamp(p?.confidence, 0, 100), evidence: str(p?.evidence) }))
      .filter((p) => p.name),
    keyword_matches: arr(r.keyword_matches)
      .map((k: Record<string, unknown>) => ({
        keyword: str(k?.keyword, 80),
        matched: k?.matched === true,
        confidence: clamp(k?.confidence, 0, 100),
        evidence: str(k?.evidence),
      }))
      .filter((k) => k.keyword),
    bounding_boxes: arr(r.bounding_boxes)
      .map((b: Record<string, unknown>) => ({
        label: str(b?.label, 80),
        box_2d: Array.isArray(b?.box_2d) ? (b.box_2d as unknown[]).slice(0, 4).map((n) => clamp(n, 0, 1000)) : [],
        confidence: clamp(b?.confidence, 0, 100),
      }))
      .filter((b) => b.box_2d.length === 4),
    scene_counts: (() => {
      const c = (r.scene_counts && typeof r.scene_counts === "object" ? r.scene_counts : {}) as Record<string, unknown>;
      const n = (v: unknown) => Math.round(clamp(v, 0, 5000));
      return { people: n(c.people), armed_people: n(c.armed_people), armored_vehicles: n(c.armored_vehicles), other_vehicles: n(c.other_vehicles) };
    })(),
    detailed_findings: str(r.detailed_findings, 1500),
    threat_severity: severity,
    viewpoint_reliability: reliability,
    viewpoint_note: str(r.viewpoint_note),
  };
}
