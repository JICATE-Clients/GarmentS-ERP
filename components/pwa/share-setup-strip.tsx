"use client";

import { useSyncExternalStore } from "react";
import { Download, Share2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { promptInstall, usePwaInstall } from "@/lib/pwa/install";

/**
 * RAAGAM PULSE FOR EVERY PHONE (user 2026-11-20, artifact "Raagam Pulse for
 * every phone", option A). The Share-sheet tile (app/manifest.ts
 * `share_target`) is live, but Android lists it only on a phone where Raagam is
 * INSTALLED, and only once that install has picked up the 19 Nov manifest — so
 * some people had it and most did not, and nothing in the app said why. The
 * site cannot put the tile on a phone; this strip tells each phone the one step
 * it is missing, at the top of the Pulse list where sharing is thought about.
 *
 *   • Android, in a browser tab  → Install (Chrome's own dialog when it is
 *                                  holding one, else the ⋮ → Install app words).
 *                                  Not dismissible for good: it is the whole
 *                                  route in, and it disappears once installed.
 *   • Android, installed app     → one-time tip: not in the Share list? reinstall
 *                                  once (installs from before 19 Nov refresh only
 *                                  every few days). Dismissed for good.
 *   • iPhone                     → one-time note that iOS keeps web apps out of
 *                                  its Share sheet; 📎 in a chat is the way.
 *   • Desktop                    → nothing. It is a phone feature.
 *
 * A plain strip, not an overlay: it must never register with lib/reload-guard.
 */
const TIP_KEY = "raagam-pulse-share-tip-dismissed";

type Variant = "install" | "reinstall" | "ios" | null;

// The dismissal lives in localStorage, read as an external store so the server
// render (hidden) and the client agree without a setState-in-effect.
const tipListeners = new Set<() => void>();
function readTipDismissed(): boolean {
  try {
    return localStorage.getItem(TIP_KEY) === "1";
  } catch {
    return false;
  }
}
function dismissTip() {
  try {
    localStorage.setItem(TIP_KEY, "1");
  } catch {
    /* private mode: the tip comes back next load */
  }
  tipListeners.forEach((l) => l());
}

export function ShareSetupStrip() {
  const { standalone, installed, canPrompt, ios, android } = usePwaInstall();
  const tipDismissed = useSyncExternalStore(
    (l) => {
      tipListeners.add(l);
      return () => tipListeners.delete(l);
    },
    readTipDismissed,
    () => true,
  );

  let variant: Variant = null;
  if (android && !standalone && !installed) variant = "install";
  else if (android && standalone && !tipDismissed) variant = "reinstall";
  else if (ios && !tipDismissed) variant = "ios";
  if (!variant) return null;

  return (
    <div
      role="note"
      className="mx-2 mt-2 flex items-start gap-2.5 rounded-lg border border-border bg-primary/5 px-3 py-2.5"
    >
      <Share2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
      <div className="min-w-0 flex-1 text-[13px] leading-snug">
        {variant === "install" && (
          <>
            <p className="font-semibold text-foreground">Share from WhatsApp straight into Pulse</p>
            <p className="mt-0.5 text-muted-foreground">
              {canPrompt
                ? "Install the app once and Garment Pulse appears in your phone's Share list."
                : "In Chrome tap ⋮ → Install app (or open the Garment Pulse icon if it is already installed)."}
            </p>
            {canPrompt && (
              <Button type="button" size="sm" onClick={() => void promptInstall()} className="mt-2">
                <Download className="h-4 w-4" aria-hidden />
                Install
              </Button>
            )}
          </>
        )}
        {variant === "reinstall" && (
          <p className="text-muted-foreground">
            <span className="font-semibold text-foreground">Garment Pulse not in your Share list?</span>{" "}
            Long-press the app icon → Uninstall, then install it again from Chrome. Your chats stay.
          </p>
        )}
        {variant === "ios" && (
          <p className="text-muted-foreground">
            <span className="font-semibold text-foreground">Sharing from other apps needs Android.</span>{" "}
            iPhone keeps web apps out of its Share list. Use 📎 in a chat to send a photo or file.
          </p>
        )}
      </div>
      {variant !== "install" && (
        // button-shape: exempt -- a 28px ✕ chip on a notice strip, the same as the install toast's
        <button
          type="button"
          onClick={dismissTip}
          aria-label="Dismiss"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-surface-muted"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      )}
    </div>
  );
}
