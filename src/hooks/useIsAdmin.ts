"use client";

import { useEffect, useState } from "react";
import { authBypassed, isAdmin } from "@/lib/auth/client";
import { supabaseBrowser } from "@/lib/supabase/browser";

/** Whether the signed-in user is an administrator. Only decides what to show; the server enforces access. */
export function useIsAdmin(): boolean {
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    if (authBypassed()) return setAdmin(true);
    supabaseBrowser()
      .auth.getSession()
      .then(({ data }) => setAdmin(isAdmin(data.session?.user.app_metadata)));
  }, []);
  return admin;
}
