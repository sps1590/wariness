"use client";

import { Download } from "lucide-react";
import { useInstallPrompt } from "@/hooks/useInstallPrompt";

/** Shows only while the browser says the app can be installed. */
export default function InstallButton({ className = "" }: { className?: string }) {
  const { canInstall, install } = useInstallPrompt();
  if (!canInstall) return null;
  return (
    <button onClick={install} className={`inline-flex items-center gap-1.5 rounded-full border border-accent px-3 py-1 text-xs text-accent ${className}`}>
      <Download className="h-4 w-4" /> Install app
    </button>
  );
}
