import { requireOperator } from "@/lib/auth/server";
import { analyzeCapture, CooldownError } from "@/lib/analysis/analyze";

// The AI comparison downloads up to three images and waits on the vision model.
export const maxDuration = 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Manual / keyword re-scan of one capture. New captures are analysed automatically on submission;
 * use this to scan again with custom keywords such as "boat movement", "bunker" or "fence cut".
 * Body: { capture_id: string, keywords?: string[], force?: boolean }
 */
export async function POST(request: Request) {
  const auth = await requireOperator(request);
  if (!auth.ok) return auth.response;
  const body = (await request.json().catch(() => null)) as { capture_id?: unknown; keywords?: unknown; force?: unknown } | null;
  if (typeof body?.capture_id !== "string" || !UUID_RE.test(body.capture_id)) {
    return Response.json({ error: "capture_id (uuid) is required" }, { status: 400 });
  }

  try {
    const detection = await analyzeCapture(body.capture_id, {
      keywords: body.keywords as string[] | undefined,
      force: body.force === true,
    });
    return Response.json({ detection });
  } catch (e) {
    if (e instanceof CooldownError) {
      return Response.json({ error: e.message }, { status: 429, headers: { "Retry-After": String(e.retryAfterSec) } });
    }
    const message = e instanceof Error ? e.message : "Analysis failed";
    return Response.json({ error: message }, { status: message === "Capture not found" ? 404 : 500 });
  }
}
