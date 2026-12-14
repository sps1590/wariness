import { requireOperator } from "@/lib/auth/server";
import { loadAlertItems } from "@/lib/alerts-server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Dashboard feed: captures with their latest AI result, previous image and signed image URLs. */
export async function GET(request: Request) {
  const auth = await requireOperator(request);
  if (!auth.ok) return auth.response;

  const q = new URL(request.url).searchParams;
  const captureId = q.get("capture_id") ?? undefined;
  if (captureId && !UUID_RE.test(captureId)) return Response.json({ error: "Invalid capture_id" }, { status: 400 });

  try {
    const items = await loadAlertItems({ limit: Number(q.get("limit")) || 200, captureId });
    return Response.json({ items });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Could not load alerts" }, { status: 500 });
  }
}
