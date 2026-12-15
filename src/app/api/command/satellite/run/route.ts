import { requireAdmin } from "@/lib/auth/server";
import { runWatches } from "@/lib/satellite/runner";

export const maxDuration = 60;

/** "Run now" from the Command Center. Body: { watch_id?: string } runs that one area regardless of schedule. */
export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;
  const b = (await request.json().catch(() => ({}))) as { watch_id?: unknown };
  const watchId = typeof b.watch_id === "string" && /^[0-9a-f-]{36}$/i.test(b.watch_id) ? b.watch_id : undefined;
  try {
    const summary = await runWatches({ requestedBy: auth.operator.email ?? auth.operator.id, watchId, force: !!watchId, budgetMs: 45_000 });
    return Response.json({ summary });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Run failed" }, { status: 500 });
  }
}
