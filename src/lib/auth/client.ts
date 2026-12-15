"use client";

import { supabaseBrowser } from "@/lib/supabase/browser";

/** Local-development escape hatch only. Dead code in production builds. */
export function authBypassed(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_AUTH_DISABLED === "1";
}

export function isOperator(appMetadata: Record<string, unknown> | undefined | null): boolean {
  const role = appMetadata?.role;
  return role === "operator" || role === "admin";
}

export function isAdmin(appMetadata: Record<string, unknown> | undefined | null): boolean {
  return appMetadata?.role === "admin";
}

/** fetch() that attaches the operator's access token. Use for every call to /api. */
export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!authBypassed()) {
    const { data } = await supabaseBrowser().auth.getSession();
    if (data.session) headers.set("Authorization", `Bearer ${data.session.access_token}`);
  }
  const res = await fetch(input, { ...init, headers });
  if (res.status === 401 && !authBypassed() && typeof window !== "undefined" && window.location.pathname !== "/login") {
    await supabaseBrowser().auth.signOut();
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
  }
  return res;
}

export async function signOut() {
  await supabaseBrowser().auth.signOut();
  window.location.href = "/login";
}
