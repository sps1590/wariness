import { requireAdmin } from "@/lib/auth/server";
import { SAT_CAPTURE_COLS, toViews, type SatCaptureRow } from "@/lib/satellite/capture";
import { toWatchView, WATCH_COLS, type WatchRow } from "@/lib/satellite/runner";
import { supabaseAdmin } from "@/lib/supabase/server";

export const maxDuration = 30;

/** Monitored areas and the most recent satellite captures. Administrators only. */
export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;
  const sb = supabaseAdmin();
  const limit = Math.min(Math.max(Number(new URL(request.url).searchParams.get("limit")) || 24, 1), 60);
  try {
    const [w, c] = await Promise.all([
      sb.from("satellite_watches").select(WATCH_COLS).order("zone", { ascending: true }).order("name", { ascending: true }),
      sb.from("satellite_captures").select(SAT_CAPTURE_COLS).order("created_at", { ascending: false }).limit(limit),
    ]);
    if (w.error) throw new Error(w.error.message);
    if (c.error) throw new Error(c.error.message);
    const now = Date.now();
    return Response.json({
      watches: ((w.data ?? []) as WatchRow[]).map((x) => toWatchView(x, now)),
      captures: await toViews((c.data ?? []) as unknown as SatCaptureRow[]),
    });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Could not load satellite data" }, { status: 500 });
  }
}
