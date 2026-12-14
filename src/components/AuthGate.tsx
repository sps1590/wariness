"use client";

import { useEffect, useState } from "react";
import { Loader2, ShieldAlert } from "lucide-react";
import { authBypassed, isOperator, signOut } from "@/lib/auth/client";
import { supabaseBrowser } from "@/lib/supabase/browser";

type State = "loading" | "ok" | "denied";

/** Wraps a page so only a signed-in operator sees it. Data is also protected server-side. */
export default function AuthGate({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<State>(authBypassed() ? "ok" : "loading");

  useEffect(() => {
    if (authBypassed()) return;
    const sb = supabaseBrowser();

    const evaluate = (user: { app_metadata?: Record<string, unknown> } | null | undefined) => {
      if (!user) {
        window.location.replace(`/login?next=${encodeURIComponent(window.location.pathname)}`);
        return;
      }
      setState(isOperator(user.app_metadata) ? "ok" : "denied");
    };

    sb.auth.getSession().then(({ data }) => evaluate(data.session?.user));
    const { data: sub } = sb.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") evaluate(null);
      else if (session) evaluate(session.user);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  if (state === "ok") return <>{children}</>;

  return (
    <main className="flex h-dvh items-center justify-center p-6">
      {state === "loading" ? (
        <Loader2 className="h-6 w-6 animate-spin text-accent" />
      ) : (
        <div className="hud-panel max-w-sm rounded-xl p-5 text-center">
          <ShieldAlert className="mx-auto mb-2 h-7 w-7 text-warn" />
          <p className="text-sm">This account is signed in but is not authorised as an operator. Ask an administrator to grant access.</p>
          <button onClick={signOut} className="mt-4 rounded-full border border-line px-4 py-1.5 text-sm text-accent">
            Sign out
          </button>
        </div>
      )}
    </main>
  );
}
