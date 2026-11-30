"use client";

import { useEffect, useSyncExternalStore } from "react";
import { READ_SYNC_EVENT } from "@/components/comms/read-sync";
import { mentionsUser, type IncomingMessage } from "@/lib/comms/list-patch";
import { listenForMessages } from "@/lib/comms/message-feed";

/**
 * THE APP ICON'S UNREAD COUNT (user 2026-11-19, artifact "Raagam App Badge").
 * Pulse's unread total goes on the installed app's icon — the Windows taskbar,
 * the Android home screen — through the Badging API. Windows draws that badge
 * itself (a dark circle, bottom-right, like WhatsApp's); no app can style it.
 *
 * A NEAT BADGE WHERE RAAGAM DRAWS IT (user 2026-11-19, artifact "Raagam – A
 * neat count on the app icon": "apply"). A red count on the top-right corner,
 * white-ringed, 99+ above 99, gone at 0 — on the browser tab's own icon
 * (replacing the old "(3) …" title prefix) and on the phone's bottom Pulse tab
 * (`usePulseUnread`, below).
 *
 * Re-read from `/api/comms/unread` (never counted here, so it can never
 * disagree with Pulse) when: the app mounts, a message lands in any chat the
 * person can see, a read marker moves on any of their devices
 * (`READ_SYNC_EVENT`), the tab comes back into view, and once a minute as a
 * net. With the app CLOSED, `app/sw.ts` does the same read on each Pulse push.
 *
 * Mounted once in the app layout, beside CommsReadSync.
 */

// One count for the whole tab: AppBadge writes it, the Pulse tab reads it.
let unread = 0;
const listeners = new Set<() => void>();
function setUnread(n: number) {
  if (n === unread) return;
  unread = n;
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}
/** Pulse's unread total, kept current by `<AppBadge>`. 0 until it has read once. */
export function usePulseUnread(): number {
  return useSyncExternalStore(subscribe, () => unread, () => 0);
}

/** "12", or "99+" above 99 — the badge's one wording everywhere. */
export function badgeText(n: number): string {
  return n > 99 ? "99+" : String(n);
}

// ── The tab icon ───────────────────────────────────────────────────────────
const ICON_SRC = "/icons/icon-96x96.png";
const LINK_ID = "app-badge-favicon";
let iconImg: HTMLImageElement | null = null;

function loadIcon(): Promise<HTMLImageElement> {
  if (iconImg?.complete && iconImg.naturalWidth) return Promise.resolve(iconImg);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      iconImg = img;
      resolve(img);
    };
    img.onerror = reject;
    img.src = ICON_SRC;
  });
}

/** The Raagam icon with the red count on its top-right corner, as a data URL. */
async function badgedIcon(n: number, ring: "white" | "cut" = "white"): Promise<string> {
  const img = await loadIcon();
  const size = 64;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.drawImage(img, 0, 0, size, size);
  const text = badgeText(n);
  ctx.font = `bold ${text.length > 2 ? 20 : 26}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  const h = 34;
  const w = Math.max(h, ctx.measureText(text).width + 14);
  const x = size - w;
  const y = 0;
  const r = h / 2;
  const pill = () => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  };
  // The white ring keeps it clean against the icon and any tab colour. On the
  // taskbar ("cut") the ring is a gap instead, so the bar's own colour shows.
  pill();
  ctx.lineWidth = ring === "cut" ? 4 : 6;
  ctx.strokeStyle = "#ffffff";
  if (ring === "cut") ctx.globalCompositeOperation = "destination-out";
  ctx.stroke();
  ctx.globalCompositeOperation = "source-over";
  pill();
  ctx.fillStyle = "#e5242b";
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + w / 2, y + h / 2 + 1);
  return c.toDataURL("image/png");
}

async function applyTabIcon(n: number) {
  const existing = document.getElementById(LINK_ID) as HTMLLinkElement | null;
  if (n <= 0) {
    // Back to the plain icon: the browser keeps the last <link rel=icon> it
    // saw, so point ours at the ordinary favicon rather than just removing it.
    if (existing) existing.href = "/favicon.ico";
    return;
  }
  try {
    const href = await badgedIcon(n);
    if (n !== unread) return; // a newer count arrived while drawing
    const link = existing ?? Object.assign(document.createElement("link"), { id: LINK_ID, rel: "icon", type: "image/png" });
    link.href = href;
    if (!existing) document.head.appendChild(link);
  } catch {
    // No icon or no canvas: the taskbar badge and the Pulse button still show it.
  }
}

// ── The Windows desktop app (desktop/, user 2026-11-19) ─────────────────────
// Inside the Electron shell the taskbar count is a picture WE draw: a red
// circle, white text. The shell only places it (Windows: bottom-right).
//
// ON TOP OF THE ICON (user 2026-11-19, screenshot of the tab icon: "notification
// like this, on top of the app"). Windows only ever puts an overlay bottom-right,
// so a shell that offers `setIcon` gets the WHOLE taskbar icon redrawn instead —
// the Raagam icon with the red count on its top-right corner, the tab icon's own
// picture. WITHDRAWN 2026-11-20: Windows never showed the swapped icon on the
// taskbar (see applyDesktop), so the count is the bottom-right red circle again.
type DesktopBridge = {
  setBadge: (count: number, png: string | null) => void;
  setIcon?: (count: number, png: string | null) => void;
};

function redCircle(n: number): string | null {
  const size = 32;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2);
  ctx.fillStyle = "#e5242b";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();
  const text = badgeText(n);
  ctx.fillStyle = "#ffffff";
  ctx.font = `bold ${text.length >= 3 ? 12 : text.length === 2 ? 16 : 19}px "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, size / 2, size / 2 + 1);
  return c.toDataURL("image/png");
}

/** True when the desktop shell took the count, so nothing else may draw one. */
function applyDesktop(n: number): boolean {
  const bridge = (window as Window & { raagamDesktop?: DesktopBridge }).raagamDesktop;
  if (!bridge) return false;
  // THE WHOLE-ICON SWAP NEVER REACHED THE TASKBAR (tested 2026-11-20 on the
  // packaged shell): `setIcon` repainted the title bar with the red count while
  // the taskbar kept the plain Raagam icon, so the operator saw no count at all.
  // The overlay is what Windows actually shows — a red circle, bottom-right.
  // Use it always, and never call the shell's `setIcon`: re-setting the window
  // icon drops an overlay set straight after it (tested the same day), and a
  // shell starts on its plain icon anyway.
  try {
    bridge.setBadge(n, n > 0 ? redCircle(n) : null);
  } catch {
    // The shell went away; nothing to show it on.
  }
  return true;
}

export function AppBadge({ userId }: { userId: string }) {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let dead = false;

    const apply = (n: number) => {
      setUnread(n);
      void applyTabIcon(n);
      // THE DESKTOP APP'S COUNT WAS BLACK (user 2026-11-19, screenshot: "not
      // black clr please update in red"). Electron answers the Badging API too,
      // and on Windows it draws its OWN dark circle into the same overlay slot —
      // so the call below replaced the red picture a moment after it was set.
      // In the shell the red circle is the only badge; never call both.
      if (applyDesktop(n)) return;
      const nav = navigator as Navigator & {
        setAppBadge?: (n?: number) => Promise<void>;
        clearAppBadge?: () => Promise<void>;
      };
      // Only an installed app has an icon to badge; elsewhere this is absent
      // or a no-op, and the tab icon above carries the count.
      if (n > 0) void nav.setAppBadge?.(n).catch(() => {});
      else void nav.clearAppBadge?.().catch(() => {});
    };

    let seq = 0;
    const read = async () => {
      const mine = ++seq;
      try {
        const res = await fetch("/api/comms/unread", { cache: "no-store", credentials: "same-origin" });
        const body = (await res.json()) as { count: number | null };
        // Only the newest read may answer: an older one landing late would put
        // a count back that a read has already taken off.
        if (!dead && mine === seq) apply(typeof body.count === "number" ? body.count : 0);
      } catch {
        // Offline or signed out: keep what is showing; the next trigger retries.
      }
    };
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void read(), 1_000);
    };
    // A READ TAKES THE COUNT DOWN WITHOUT THE WAIT (user 2026-11-19, artifact
    // "Raagam – Count drops the moment a message is read", option A). The
    // one-second hold is for a burst of incoming messages; a read marker has
    // already been saved by the time it is heard here, so ask at once.
    /* ONLY WHAT CAN MOVE THE COUNT IS ASKED (2026-11-30, "Pulse speed"). The badge
       is the unread @MENTIONS total, and this used to re-read it — the whole chat
       list on the server — for every message anyone sent, in every open tab. A
       mention is a `<@id>` token for someone other than the author (0750's
       comm_parse_mentions), so a message without the reader's token cannot raise it:
       those are skipped. A row with no body (a payload trimmed by Realtime) is
       still asked about, so nothing is missed by guessing. */
    const onInsert = (row: IncomingMessage) => {
      if (typeof row.body === "string" && !mentionsUser(row, userId)) return;
      soon();
    };
    // A read marker moving FORWARD only ever lowers the count, so at 0 it cannot
    // change it. Moving back (Mark as unread), or a chat not seen yet, is asked.
    const marker = new Map<string, number>();
    const onRead = (e: Event) => {
      const d = (e as CustomEvent<{ conversation_id?: string | null; last_read_at?: string | null } | null>).detail;
      const id = d?.conversation_id ?? null;
      const at = d?.last_read_at ? Date.parse(d.last_read_at) : NaN;
      const before = id ? marker.get(id) : undefined;
      if (id && !Number.isNaN(at)) marker.set(id, Math.max(at, before ?? at));
      if (unread === 0 && before !== undefined && !Number.isNaN(at) && at >= before) return;
      clearTimeout(timer);
      void read();
    };

    void read();
    // The tab's ONE new-message listener, shared with Pulse's chat list
    // (lib/comms/message-feed.ts). Back after a drop, the count is asked
    // again — a mention sent while disconnected would otherwise wait for the
    // minute timer below.
    let dropped = false;
    const stopFeed = listenForMessages(userId, {
      onMessage: onInsert,
      onStatus: (s) => {
        if (s === "live" && dropped) soon();
        dropped = s === "dropped";
      },
    });
    const onVisible = () => {
      if (document.visibilityState === "visible") soon();
    };
    window.addEventListener(READ_SYNC_EVENT, onRead);
    document.addEventListener("visibilitychange", onVisible);
    const net = setInterval(() => void read(), 60_000);

    return () => {
      dead = true;
      clearTimeout(timer);
      clearInterval(net);
      // Signed out (the app layout is gone): no count left on any icon
      // for the next person at this machine.
      apply(0);
      window.removeEventListener(READ_SYNC_EVENT, onRead);
      document.removeEventListener("visibilitychange", onVisible);
      stopFeed();
    };
  }, [userId]);

  return null;
}
