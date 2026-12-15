import { requireAdmin } from "@/lib/auth/server";
import { analyzeCapture } from "@/lib/analysis/analyze";
import { loadFacts } from "@/lib/command/server";

export const maxDuration = 60;

const BATCH = 5;

/**
 * Re-run the AI on older captures that predate the armor / armed-person / crowd classes, a few at a time
 * (oldest first). Quiet: it only raises an alarm if the new result is worse than the old one.
 */
export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;

  try {
    const { facts, classesSince } = await loadFacts(14);
    if (!classesSince) return Response.json({ done: 0, failed: 0, remaining: 0 });
    const pending = facts.filter((f) => f.analyzedAt < classesSince).sort((a, b) => +new Date(a.at) - +new Date(b.at));
    let done = 0;
    let failed = 0;
    for (const f of pending.slice(0, BATCH)) {
      try {
        const row = await analyzeCapture(f.captureId, { force: true, reanalysis: true });
        if (row.status === "failed") failed++;
        else done++;
      } catch {
        failed++;
      }
    }
    return Response.json({ done, failed, remaining: Math.max(0, pending.length - done) });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Re-analysis failed" }, { status: 500 });
  }
}
