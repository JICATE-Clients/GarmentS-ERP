"use client";

import { useEffect, useState } from "react";
import { Download, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  dismissHint,
  isHintDismissed,
  promptInstall,
  usePwaInstall,
} from "@/lib/pwa/install";

/**
 * App-wide install affordance. On Android/Chrome it surfaces the native install
 * flow via the deferred `beforeinstallprompt`; on iOS Safari (no such event) it
 * shows the manual "Add to Home Screen" hint. Hidden once installed/standalone
 * or after the user dismisses it (persisted in localStorage).
 *
 * The event itself is captured in `lib/pwa/install.ts`, not here: the profile
 * menu's "Install app" row reads the same store, and `requestHint()` from that
 * row is what brings this toast back after a dismissal (client, 2026-09-22).
 */
export function InstallPrompt() {
  const { standalone, installed, canPrompt, ios, hintRequested } = usePwaInstall();
  const [dismissed, setDismissed] = useState(true); // assume hidden until checked

  useEffect(() => {
    setDismissed(isHintDismissed());
  }, []);
  // The menu row asked for the toast: it already cleared the persisted flag.
  useEffect(() => {
    if (hintRequested) setDismissed(false);
  }, [hintRequested]);

  function dismiss() {
    dismissHint();
    setDismissed(true);
  }

  async function install() {
    const outcome = await promptInstall();
    if (outcome === "dismissed") dismiss();
  }

  if (standalone || installed || dismissed) return null;
  if (!canPrompt && !ios) return null; // nothing to offer (e.g. desktop w/o event)

  return (
    // Green to match the login page (user 2026-11-26, option A): white card,
    // the login's light-green border, and Sign in's own green for R + Install.
    <div className="fixed inset-x-3 bottom-24 z-30 mx-auto max-w-sm rounded-2xl border-[1.5px] border-[#cfe3b4] bg-white p-3.5 shadow-[0_14px_30px_rgba(20,30,10,0.22)] md:bottom-4 md:left-4 md:right-auto md:mx-0">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#4a7a14] text-sm font-bold text-white">
          G
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-[#1b2a12]">Install Garment ERP</p>
          {ios && !canPrompt ? (
            <p className="mt-0.5 text-[12px] leading-snug text-[#556b40]">
              Tap the <span className="font-medium">Share</span> button, then
              <span className="font-medium"> Add to Home Screen</span>
              <Plus className="inline h-3.5 w-3.5 align-text-bottom" />.
            </p>
          ) : (
            <p className="mt-0.5 text-[12px] leading-snug text-[#556b40]">
              Add it to your home screen for quick, full-screen access.
            </p>
          )}
          {canPrompt && (
            <Button type="button" size="sm" onClick={install} className="mt-2.5 bg-[#4a7a14] text-white hover:bg-[#3f6a10]">
              <Download className="h-4 w-4" />
              Install
            </Button>
          )}
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#6b7f58] hover:text-[#1b2a12] active:bg-[#f1f8e6]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
