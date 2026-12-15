"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Loader2, ShieldAlert } from "lucide-react";
import { authBypassed, isAdmin, isOperator, signOut } from "@/lib/auth/client";
import { supabaseBrowser } from "@/lib/supabase/browser";

type State = "loading" | "ok" | "denied" | "needs-admin";

/**
 * Wraps a page so only a signed-in user with the right role sees it. Data is also protected server-side,
 * so this is a convenience, not the security boundary.
 */
export default function AuthGate({ children, require = "operator" }: { children: React.ReactNode; require?: "operator" | "admin" }) {
  const [state, setState] = useState<State>(authBypassed() ? "ok" : "loading");

  useEffect(() => {
    if (authBypassed()) return;
    const sb = supabaseBrowser();

    const evaluate = (user: { app_metadata?: Record<string, unknown> } | null | undefined) => {
      if (!user) {
        window.location.replace(`/login?next=${encodeURIComponent(window.location.pathname)}`);
        return;
      }
      if (!isOperator(user.app_metadata)) return setState("denied");
      if (require === "admin" && !isAdmin(user.app_metadata)) return setState("needs-admin");
      setState("ok");
    };

    sb.auth.getSession().then(({ data }) => evaluate(data.session?.user));
    const { data: sub } = sb.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") evaluate(null);
      else if (session) evaluate(session.user);
    });
    return () => sub.subscription.unsubscribe();
  }, [require]);

  if (state === "ok") return <>{children}</>;

  return (
    <main className="flex h-dvh items-center justify-center p-6">
      {state === "loading" ? (
        <Loader2 className="h-6 w-6 animate-spin text-accent" />
      ) : (
        <div className="hud-panel max-w-sm rounded-xl p-5 text-center">
          <ShieldAlert className="mx-auto mb-2 h-7 w-7 text-warn" />
          <p className="text-sm">
            {state === "needs-admin"
              ? "This area is for administrators. Your account can use the field camera and the operations dashboard."
              : "This account is signed in but is not authorised as an operator. Ask an administrator to grant access."}
          </p>
          <div className="mt-4 flex justify-center gap-2">
            {state === "needs-admin" && (
              <Link href="/dashboard" className="rounded-full border border-line px-4 py-1.5 text-sm text-accent">
                Operations dashboard
              </Link>
            )}
            <button onClick={signOut} className="rounded-full border border-line px-4 py-1.5 text-sm text-foreground/70">
              Sign out
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
