import { supabaseAdmin } from "@/lib/supabase/server";

export interface Operator {
  id: string;
  email: string | null;
}

export type AuthResult = { ok: true; operator: Operator } | { ok: false; response: Response };

const ROLES = ["operator", "admin"];
const verified = new Map<string, { exp: number; operator: Operator }>();
const CACHE_MS = 30_000;

/** Local-development escape hatch only. Ignored in production builds. */
export function authDisabled(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.AUTH_DISABLED === "1";
}

export function hasOperatorRole(appMetadata: Record<string, unknown> | undefined | null): boolean {
  const role = appMetadata?.role;
  return typeof role === "string" && ROLES.includes(role);
}

/**
 * Every API route calls this first. The caller must send a valid Supabase access token
 * (Authorization: Bearer ...) for a user whose app_metadata.role is "operator" or "admin".
 * app_metadata can only be written with the service-role key, so open sign-ups gain nothing.
 */
export async function requireOperator(request: Request): Promise<AuthResult> {
  if (authDisabled()) return { ok: true, operator: { id: "dev", email: "dev@localhost" } };

  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return { ok: false, response: Response.json({ error: "Sign in required" }, { status: 401 }) };

  const hit = verified.get(token);
  if (hit && hit.exp > Date.now()) return { ok: true, operator: hit.operator };

  const { data, error } = await supabaseAdmin().auth.getUser(token);
  if (error || !data.user) return { ok: false, response: Response.json({ error: "Session expired. Sign in again." }, { status: 401 }) };
  if (!hasOperatorRole(data.user.app_metadata)) {
    return { ok: false, response: Response.json({ error: "This account is not authorised as an operator" }, { status: 403 }) };
  }

  const operator = { id: data.user.id, email: data.user.email ?? null };
  if (verified.size > 200) verified.clear();
  verified.set(token, { exp: Date.now() + CACHE_MS, operator });
  return { ok: true, operator };
}
