"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AlertTriangle, BellRing, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useNotifications } from "@/lib/notifications/use-notifications";
import type { Notification } from "@/lib/notifications/types";
import { playForAlert, unlockAlertSound } from "@/lib/notifications/sound";
import { cn } from "@/lib/utils";

/**
 * EVERY NEW ALERT POPS UP AND SOUNDS WHILE THE APP IS OPEN (user 2026-12-02,
 * artifact "Notifications & Sound" — https://claude.ai/artifact/8ouyrCAm48mqrYHEEutdpy).
 *
 * Before this, an alert arriving with Raagam in front only raised the bell count:
 * no card, no sound — and app/sw.ts now stays quiet while a window is in front
 * (the OS pop-up and this card would otherwise both fire). This WAS the Resolve
 * Hub pop-up (`components/resolve/live/resolve-popup.tsx`), widened to every
 * module; its card and its rules carry over unchanged.
 *
 * ONE RULE KEPT FROM THE SERVICE DESK (service-desk-plan §4 "Pop-up"): a
 * `resolve.*` alert pops only when it is worth interrupting someone for — a
 * breach, a stale ticket, an Urgent override, a new ticket in your pool. A
 * Service Desk reply stays in the bell, silent, as it always did.
 *
 * NOT FOR THE PAGE YOU ARE ON. An alert whose link is the screen already open
 * (the Pulse chat you are reading) neither pops nor sounds — you are looking at it.
 *
 * Mounted ONCE in the app shell. Only rows that ARRIVE while the tab is open pop
 * up (`onInsert`) — the first load and a refocus refetch never replay old alerts.
 * Not a modal: it never registers with `lib/reload-guard.ts`, never takes focus.
 */
const RESOLVE_POPUP_EVENTS = new Set(["resolve.sd_breach", "resolve.sd_stale", "resolve.sd_urgent", "resolve.sd_new"]);
const MAX_SHOWN = 3;
const TTL_MS = 8000;
/** A warning or danger alert stays long enough to be read across the room. */
const TTL_URGENT_MS = 20000;

type Shown = Notification & { event_key?: string | null };

function worthInterrupting(n: Shown, pathname: string): boolean {
  if (n.event_key?.startsWith("resolve.") && !RESOLVE_POPUP_EVENTS.has(n.event_key)) return false;
  const target = n.href?.split(/[?#]/)[0];
  if (target && target === pathname) return false;
  return true;
}

export function AlertPopup() {
  const router = useRouter();
  const pathname = usePathname();
  const [shown, setShown] = useState<Shown[]>([]);
  useEffect(() => unlockAlertSound(), []);
  const onInsert = useCallback(
    (n: Shown) => {
      if (n.read_at || !worthInterrupting(n, pathname)) return;
      // A Pulse alert's tone is MessageChime's: it rings for every message, and
      // ringing here too would sound the first message of a chat twice.
      if (!n.event_key?.startsWith("comms.")) playForAlert(n.id);
      setShown((prev) => [n, ...prev.filter((p) => p.id !== n.id)].slice(0, MAX_SHOWN));
    },
    [pathname],
  );
  const { markRead } = useNotifications({ onInsert });
  const dismiss = useCallback((id: string) => setShown((prev) => prev.filter((p) => p.id !== id)), []);

  if (shown.length === 0) return null;
  return (
    <div className="pointer-events-none fixed right-4 top-16 z-[190] flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2">
      {shown.map((n) => (
        <PopupCard
          key={n.id}
          n={n}
          onDismiss={dismiss}
          onOpen={() => {
            void markRead(n.id);
            dismiss(n.id);
            if (n.href) router.push(n.href);
          }}
        />
      ))}
    </div>
  );
}

function PopupCard({ n, onDismiss, onOpen }: { n: Shown; onDismiss: (id: string) => void; onOpen: () => void }) {
  const [paused, setPaused] = useState(false);
  const { id } = n;
  const alarm = n.type === "danger" || n.type === "warning";
  useEffect(() => {
    if (paused) return;
    const t = setTimeout(() => onDismiss(id), alarm ? TTL_URGENT_MS : TTL_MS);
    return () => clearTimeout(t);
  }, [paused, id, onDismiss, alarm]);

  return (
    <div
      role="alert"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
      className={cn(
        "pointer-events-auto rounded-md border bg-surface p-3 shadow-lg",
        n.type === "danger" ? "border-danger" : n.type === "warning" ? "border-warning" : "border-info",
      )}
    >
      <div className="flex items-start gap-2">
        <span className={cn("mt-0.5 shrink-0", n.type === "danger" ? "text-danger" : alarm ? "text-warning" : "text-info")}>
          {alarm ? <AlertTriangle className="h-4 w-4" /> : <BellRing className="h-4 w-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-foreground">{n.title}</p>
          {n.body && <p className="mt-0.5 line-clamp-3 text-xs text-muted-foreground">{n.body}</p>}
        </div>
        {/* button-shape: exempt -- a round ✕ chip on a pop-up card */}
        <button
          type="button"
          onClick={() => onDismiss(id)}
          aria-label="Dismiss"
          className="-mr-1 shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {n.href && (
        <div className="mt-2 flex justify-end">
          <Button size="sm" onClick={onOpen}>
            Open
          </Button>
        </div>
      )}
    </div>
  );
}
