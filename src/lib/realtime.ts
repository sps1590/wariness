import { supabaseAdmin } from "@/lib/supabase/server";

export const ALERT_CHANNEL = "alerts";

export type RealtimeEvent = "capture" | "detection";

/**
 * Pushes a lightweight "something changed" ping to every open dashboard through Supabase Realtime.
 * The payload carries only ids and the alert level, never coordinates or images: dashboards react to the
 * ping by fetching the real data from the authenticated API. Best effort, never throws.
 */
export async function broadcast(event: RealtimeEvent, payload: Record<string, unknown>): Promise<void> {
  const sb = supabaseAdmin();
  const channel = sb.channel(ALERT_CHANNEL);
  try {
    await channel.httpSend(event, payload);
  } catch (e) {
    console.error("realtime broadcast failed", event, e instanceof Error ? e.message : e);
  } finally {
    void sb.removeChannel(channel);
  }
}
