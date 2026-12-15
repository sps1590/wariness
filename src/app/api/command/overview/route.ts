import { requireAdmin } from "@/lib/auth/server";
import { analyse } from "@/lib/command/analytics";
import { buildDemoFacts } from "@/lib/command/demo";
import { countPending, loadDecisions, loadFacts, loadLatestAssessment } from "@/lib/command/server";
import { PRIORITY_CATEGORIES } from "@/lib/threats";

export const maxDuration = 30;

/**
 * Everything the command dashboard needs in one call: risk analytics, the incident list for the map,
 * the latest stored AI assessment and the decision log. Administrators only.
 * ?demo=1 returns a clearly simulated exercise scenario instead of real data (nothing is stored).
 */
export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;

  const demo = new URL(request.url).searchParams.get("demo") === "1";
  const now = Date.now();
  try {
    const { facts, classesSince } = demo ? { facts: buildDemoFacts(now), classesSince: null } : await loadFacts(14);
    const analytics = analyse(facts, now, { pendingReanalysis: countPending(facts, classesSince) });

    const incidents = facts
      .filter((f) => f.alert !== "NORMAL" || f.categories.some((c) => PRIORITY_CATEGORIES.includes(c)))
      .sort((a, b) => +new Date(b.at) - +new Date(a.at))
      .slice(0, 300);

    const [assessment, decisions] = demo ? [null, []] : await Promise.all([loadLatestAssessment(), loadDecisions(100)]);
    const sinceAlerts = assessment ? facts.filter((f) => f.alert !== "NORMAL" && f.analyzedAt > assessment.createdAt) : [];
    const newAlertsSince = sinceAlerts.length;
    // A new critical alert or a priority-class sighting should not wait for the next scheduled assessment.
    const newUrgentSince = sinceAlerts.filter((f) => f.alert === "CRITICAL" || f.categories.some((c) => PRIORITY_CATEGORIES.includes(c))).length;

    return Response.json({ mode: demo ? "demo" : "live", analytics, incidents, assessment, newAlertsSince, newUrgentSince, decisions, you: { email: auth.operator.email } });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Could not build the overview" }, { status: 500 });
  }
}
