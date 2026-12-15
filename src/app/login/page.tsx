"use client";

import { useState } from "react";
import { Loader2, Lock, Shield } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase/browser";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { data, error } = await supabaseBrowser().auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      setBusy(false);
      setError(error.message === "Invalid login credentials" ? "Wrong email or password." : error.message);
      return;
    }
    const next = new URLSearchParams(window.location.search).get("next");
    // Only follow same-site paths.
    const safe = next && next.startsWith("/") && !next.startsWith("//") ? next : null;
    // Administrators land on the command centre, everyone else on the camera.
    window.location.href = safe ?? (data.user?.app_metadata?.role === "admin" ? "/command" : "/");
  }

  return (
    <main className="flex h-dvh items-center justify-center p-6">
      <form onSubmit={submit} className="hud-panel w-full max-w-sm space-y-4 rounded-2xl p-6">
        <div className="flex items-center gap-2 text-accent">
          <Shield className="h-5 w-5" />
          <span className="font-mono text-sm font-semibold tracking-widest">BD-SENTINEL AI</span>
        </div>
        <p className="text-xs text-foreground/60">Authorised operators only. Sign in to open the field camera and the command dashboard.</p>

        <label className="block space-y-1 text-xs text-foreground/70">
          Email
          <input
            type="email"
            required
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-lg border border-line bg-black/40 px-3 py-2 text-sm text-foreground outline-none focus:border-accent"
          />
        </label>
        <label className="block space-y-1 text-xs text-foreground/70">
          Password
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-lg border border-line bg-black/40 px-3 py-2 text-sm text-foreground outline-none focus:border-accent"
          />
        </label>

        {error && <p className="text-sm text-danger">{error}</p>}

        <button
          type="submit"
          disabled={busy}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-accent py-2.5 text-sm font-semibold text-black disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />} Sign in
        </button>
      </form>
    </main>
  );
}
