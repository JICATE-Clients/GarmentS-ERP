import { defaultCache } from "@serwist/next/worker";
import { Serwist, type PrecacheEntry, type SerwistGlobalConfig } from "serwist";
import {
  SHARE_CACHE,
  SHARE_MAX_AGE_MS,
  SHARE_RECEIVE_PATH,
  shareFileKey,
  shareMetaKey,
  type ShareMeta,
} from "@/lib/comms/share-inbox";

// The build-time precache manifest is injected by @serwist/next.
declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  // Do NOT remove skipWaiting: components/pwa/silent-updater.tsx detects a new
  // build via `controllerchange`, which only fires because the new worker
  // activates itself instead of parking in `waiting`. Drop this and updates
  // stop applying silently — there is no UI anywhere that would reveal it.
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  // defaultCache handles Next static assets, images and fonts. We intentionally
  // do NOT add caching for authenticated Supabase /rest or /auth responses —
  // caching per-user data in a shared service-worker cache is a privacy risk on
  // shared devices.
  runtimeCaching: defaultCache,
  fallbacks: {
    entries: [
      {
        // Serve the offline page for navigations when the network is unavailable.
        url: "/offline",
        matcher: ({ request }) => request.destination === "document",
      },
    ],
  },
});

// ── Files shared INTO Raagam from another app (lib/comms/share-inbox.ts) ─────
// Registered BEFORE Serwist's listeners, so this one answers the share POST.
// The files are parked in Cache Storage on this device and the window goes to
// the "Send to…" screen. Nothing is uploaded until the person picks a chat.
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "POST" || url.origin !== self.location.origin || url.pathname !== SHARE_RECEIVE_PATH) return;
  event.respondWith(
    (async () => {
      try {
        const form = await event.request.formData();
        const id = crypto.randomUUID();
        const cache = await caches.open(SHARE_CACHE);
        // Yesterday's unsent shares go now; a share is not a store.
        for (const req of await cache.keys()) {
          if (!req.url.endsWith("/meta")) continue;
          const old = (await (await cache.match(req))?.json().catch(() => null)) as ShareMeta | null;
          if (!old || Date.now() - old.at > SHARE_MAX_AGE_MS) {
            const prefix = req.url.slice(0, -"meta".length);
            for (const k of await cache.keys()) if (k.url.startsWith(prefix)) await cache.delete(k);
          }
        }
        const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
        const meta: ShareMeta = {
          id,
          at: Date.now(),
          title: String(form.get("title") ?? ""),
          text: String(form.get("text") ?? ""),
          url: String(form.get("url") ?? ""),
          files: files.map((f) => ({ name: f.name, type: f.type, size: f.size })),
        };
        await Promise.all(
          files.map((f, i) =>
            cache.put(shareFileKey(id, i), new Response(f, { headers: { "content-type": f.type || "application/octet-stream" } })),
          ),
        );
        await cache.put(shareMetaKey(id), new Response(JSON.stringify(meta), { headers: { "content-type": "application/json" } }));
        return Response.redirect(`/comms/share?id=${id}`, 303);
      } catch {
        return Response.redirect("/comms/share?failed=1", 303);
      }
    })(),
  );
});

serwist.addEventListeners();

// ── Web push ────────────────────────────────────────────────────────────────
// Payload shape is set by lib/notifications/notify.ts:
//   { title, body, url, icon?, module?, tag?, ts? }
// 0814 (user 2026-11-06): `icon` is the SENDER's face with the module badge
// (/api/notify-icon/…png), so two approvals from two people stop looking alike.
// The Raagam mark stays as the `badge` — the small one-colour glyph Android puts
// in the status bar — so the alert is still plainly from Raagam. The OS draws
// the text in its own font; nothing here can change that.
type PushPayload = {
  title?: string; body?: string; url?: string; icon?: string; module?: string; tag?: string; ts?: number;
  /** 2026-12-02: how hard to call for attention — see `urgencyOf` in lib/notifications/notify.ts. */
  level?: "urgent" | "action" | "normal";
};

/**
 * HOW THE PHONE CALLS FOR ATTENTION (user 2026-12-02, artifact "Notifications &
 * Sound"). A site cannot choose the phone's notification SOUND — every browser
 * ignores it — so what changes by level is what a site can set: the buzz, whether
 * the alert stays on screen until tapped, and whether a repeat alerts again.
 * An approval waiting on you, or an overdue / dangerous job, stays until tapped.
 */
const VIBRATE: Record<NonNullable<PushPayload["level"]>, number[]> = {
  urgent: [400, 150, 400, 150, 400],
  action: [250, 120, 250],
  normal: [180],
};

self.addEventListener("push", (event) => {
  if (!event.data) return;
  let payload: PushPayload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = { body: event.data.text() };
  }
  const options: NotificationOptions & { timestamp?: number; actions?: { action: string; title: string }[]; vibrate?: number[]; renotify?: boolean } = {
    body: payload.body ?? "",
    icon: payload.icon ?? "/icons/icon-192x192.png",
    /* The badge is used as a SHAPE: Android throws its colours away and paints every
       non-transparent pixel white. The old badge was the whole green disc, so it showed
       as a plain white circle (user 2026-11-13). This one is only the "Re" letters on
       transparency, cut from public/brand/raagam-mark.png; 96px is Android's size. */
    badge: "/icons/badge-96x96.png",
    data: { url: payload.url ?? "/" },
    // Same tag = a newer alert about the same thing replaces the older one —
    // and `renotify` makes that replacement buzz and sound again, instead of
    // swapping the text silently (a second reminder that made no noise).
    ...(payload.tag ? { tag: payload.tag, renotify: true } : {}),
    vibrate: VIBRATE[payload.level ?? "normal"],
    requireInteraction: payload.level === "urgent" || payload.level === "action",
    ...(payload.ts ? { timestamp: payload.ts } : {}),
    // One button: Open. Approving waits until the document has been read.
    // A Pulse chat adds "Mark as read" (artifact "Raagam App Badge"): reading a
    // message is not a decision, so it may be done from the pop-up.
    actions: [
      { action: "open", title: payload.module ? `Open in ${payload.module}` : "Open" },
      ...(pulseChatId(payload.url) ? [{ action: "read", title: "Mark as read" }] : []),
    ],
  };
  event.waitUntil(
    (async () => {
      // NOT WHILE YOU ARE LOOKING AT THAT CHAT (same artifact): a focused,
      // visible window already on the chat shows the message itself. Browsers
      // allow a push to go unshown only in exactly that case.
      //
      // NEVER ON AN iPHONE (artifact "Raagam on iPhone", 2026-11-20). WebKit
      // counts every push that shows nothing as a silent push and REVOKES the
      // subscription after about three — the phone then goes quiet, red count
      // included, until someone turns alerts on again. A duplicate pop-up is
      // the lesser harm there; other browsers keep the courtesy.
      //
      // NOT WHILE THE APP IS IN FRONT AT ALL (2026-12-02): a focused, visible
      // Raagam window pops the alert itself with its own tone
      // (components/notifications/alert-popup.tsx), so the OS pop-up would be
      // the same alert twice with two sounds. Same exemption, same browsers.
      const looking = isAppleWebKit() ? false : await appInFront();
      await Promise.all([
        looking ? Promise.resolve() : self.registration.showNotification(payload.title ?? "Garment ERP", options),
        payload.module === "Pulse" ? refreshAppBadge() : Promise.resolve(),
      ]);
    })(),
  );
});

/** The conversation id of a Pulse chat link (`/comms/c/<id>`), else null. */
function pulseChatId(url: string | undefined): string | null {
  return /^\/comms\/c\/([0-9a-f-]{36})(?:[/?#]|$)/i.exec(url ?? "")?.[1] ?? null;
}

/** Safari's engine (iPhone home-screen app, Safari on a Mac): it revokes push
 *  subscriptions that receive pushes without a shown notification. Chrome,
 *  Edge and Firefox on desktop/Android carry "Chrome/" or "Firefox/". */
function isAppleWebKit(): boolean {
  const ua = self.navigator.userAgent;
  return /AppleWebKit/.test(ua) && !/(Chrome|Chromium|Edg|Firefox)\//.test(ua);
}

async function appInFront(): Promise<boolean> {
  try {
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    return clients.some((c) => c.focused && c.visibilityState === "visible");
  } catch {
    return false;
  }
}

// ── The app icon's unread count (user 2026-11-19, artifact "Raagam App Badge")
// A Pulse push may arrive with no tab open, so the worker re-reads the true
// total itself (the session cookie rides along, same origin) rather than
// guessing "+1". components/pwa/app-badge.tsx keeps it current while a tab is
// open. Failures leave the badge as it was — never a wrong number.
async function refreshAppBadge(): Promise<void> {
  const nav = self.navigator as WorkerNavigator & {
    setAppBadge?: (n?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  if (!nav.setAppBadge) return;
  try {
    const res = await fetch("/api/comms/unread", { cache: "no-store", credentials: "include" });
    if (!res.ok) return;
    const { count } = (await res.json()) as { count: number | null };
    if (typeof count !== "number") return;
    if (count > 0) await nav.setAppBadge(count);
    else await nav.clearAppBadge?.();
  } catch {
    // Offline or signed out: keep what is showing.
  }
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url =
    (event.notification.data as { url?: string } | undefined)?.url ?? "/";
  // "Mark as read": read the chat where it is and lower the icon's count —
  // no window is opened or focused. If it fails the chat simply stays unread.
  const chat = event.action === "read" ? pulseChatId(url) : null;
  if (chat) {
    event.waitUntil(
      fetch("/api/comms/read", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId: chat }),
      })
        .catch(() => {})
        .then(() => refreshAppBadge()),
    );
    return;
  }
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      for (const client of clients) {
        // Focus an existing tab and navigate it to the target.
        await client.focus();
        try {
          await client.navigate(url);
        } catch {
          // cross-origin or navigation blocked — ignore
        }
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});

// ── A subscription the browser replaced on its own ──────────────────────────
// Browsers rotate or expire push subscriptions without asking. Unhandled, the
// server keeps the dead endpoint, the next send 404s/410s, notify() prunes it —
// and that device goes silent until someone happens to open the bell and turn
// alerts back on (notification audit 2026-09-30). So re-subscribe with the same
// key and hand the new one to the server, which swaps it for the old row. The
// request carries the session cookie (same origin); a device with no signed-in
// session is simply picked up by the app's re-sync on the next sign-in.
type SubscriptionChangeEvent = ExtendableEvent & {
  oldSubscription?: PushSubscription | null;
  newSubscription?: PushSubscription | null;
};
self.addEventListener("pushsubscriptionchange", (event) => {
  const e = event as SubscriptionChangeEvent;
  e.waitUntil(
    (async () => {
      const old = e.oldSubscription ?? null;
      const key = old?.options?.applicationServerKey ?? null;
      const sub =
        e.newSubscription ??
        (key ? await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }) : null);
      if (!sub) return;
      await fetch("/api/push/resubscribe", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ oldEndpoint: old?.endpoint ?? null, subscription: sub.toJSON() }),
      }).catch(() => {});
    })(),
  );
});
