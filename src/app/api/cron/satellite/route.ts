import { timingSafeEqual } from "node:crypto";
import { runWatches } from "@/lib/satellite/runner";

export const maxDuration = 60;

function authorised(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false; // fail closed when not configured
  const given = request.headers.get("authorization") ?? "";
  const want = `Bearer ${secret}`;
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Called by Vercel Cron (see vercel.json). Vercel sends "Authorization: Bearer $CRON_SECRET".
 * Captures any new Sentinel pass over each due watched area. Several entries run it through the day,
 * so areas that did not fit in one run are picked up by the next.
 */
export async function GET(request: Request) {
  if (!authorised(request)) return Response.json({ error: "Unauthorised" }, { status: 401 });
  try {
    const summary = await runWatches({ requestedBy: "scheduler", budgetMs: 45_000 });
    return Response.json({ ok: true, summary });
  } catch (e) {
    return Response.json({ ok: false, error: e instanceof Error ? e.message : "Run failed" }, { status: 500 });
  }
}
