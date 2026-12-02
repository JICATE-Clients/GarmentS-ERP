import "server-only";
import webpush from "web-push";
import { createAdminClient } from "@/lib/supabase/server";
import { notificationInput, type NotificationInput } from "./types";
import { NOTIFICATION_EVENTS, type NotificationEventKey } from "./events";
import { resolveActor, sessionUserId } from "./actor";
import { moduleLook, notificationIconPath } from "./look";

/**
 * Who receives a notification. One user, an explicit list, everyone in a role,
 * everyone who holds a module:action permission (role-granted, email access
 * (0658) or super admin — active logins only, 0660), or the logins of named
 * EMPLOYEES (a merchandiser, a milestone owner), resolved by employee code then
 * email through `employee_login_ids` (0660).
 */
export type NotifyTarget =
  | { userId: string }
  | { userIds: string[] }
  | { role: string }
  | { permission: { module: string; action: string } }
  | { employeeIds: string[] };

export type NotifyOptions = {
  /**
   * AN ALERT THAT REACHES NOBODY GOES TO THE ADMINISTRATORS (0660, notification
   * audit 2026-09-30). "New order → CAD Technician" with nobody holding the
   * role used to vanish without trace. Now it goes to Administrator role holders
   * and super admins, prefixed with why. Only the UNROUTED ones — copying them
   * on every alert is how admins learn to ignore the buzz.
   *
   * Since 0673 the event's own setting (Administration ▸ Notifications) decides
   * this first; a caller may still pass `false` where an empty list is a
   * legitimate answer FOR THIS CALL (nobody to tell is nothing to report). It
   * can only veto, never force it on against the setting.
   */
  fallbackToAdmins?: boolean;
  /**
   * A STABLE ID FOR THIS EVENT (0746) — e.g. a message id. Each row is written
   * with `dedupe_key = "<event>:<dedupeKey>"`, and `unique (user_id,
   * dedupe_key)` means the same event reaches the same person once, however
   * often this runs. Push goes only to the people whose row was NEW. Omit it
   * and nothing changes: NULL keys never collide.
   */
  dedupeKey?: string;
  /** Where the alert came from, for the dispatch log. Sweeps pass "cron". */
  source?: "action" | "cron" | "admin";
  /**
   * Who raised it. Omitted = the SIGNED-IN user (0814: their face goes on the
   * bell and the pop-up). `source: "cron"` never takes the session — a sweep
   * that runs inside someone's page load did not become theirs — so it stays
   * null and the alert wears its module's icon. Pass `null` when a person is
   * signed in but did not cause it.
   */
  actorId?: string | null;
  /**
   * The phone pop-up's TAG, when it should not be per-event (2026-12-02). Pulse
   * passes one per CONVERSATION, so the first alert and every `pushAgain` after
   * it replace one pop-up instead of stacking one per message. Default:
   * `<event>:<dedupeKey>`, as before.
   */
  pushTag?: string;
};

const FALLBACK_NOTE = "No one is set up to receive this alert, so it came to you. ";

type AdminClient = ReturnType<typeof createAdminClient>;

/**
 * BUZZ THE PHONE AGAIN, WITH NO NEW ROW (user 2026-12-02: "oru sila msg than
 * notification sound varuthu" — only some messages made a sound).
 *
 * Pulse keeps ONE unread alert per chat (artifact "Pulse – One message, one
 * alert", 2026-11-21), so the 2nd, 3rd … message of a chat not yet read wrote no
 * row and therefore sent no push: the phone stayed silent. That half of the
 * 2026-11-21 decision ("is not buzzed again") is reversed by this instruction;
 * the other half stands — the bell still holds one row per chat. This sends the
 * push alone, under the same `tag` as the first, so the phone's one pop-up for
 * that chat is REPLACED and sounds again (`renotify`, app/sw.ts) rather than a
 * new one stacking per message.
 *
 * Honours the event's switches (Administration ▸ System ▸ Notifications): off,
 * or push off, sends nothing. Not logged as a dispatch — no alert was raised, the
 * existing one rang again. Never throws.
 */
export async function pushAgain(
  event: NotificationEventKey,
  userIds: string[],
  payload: { title: string; body?: string; href?: string; type?: NotificationInput["type"] },
  options: { tag: string; actorId?: string | null },
): Promise<void> {
  try {
    if (!userIds.length || !configureVapid()) return;
    const admin = createAdminClient();
    const policy = await policyFor(admin, event);
    if (!policy.enabled || !policy.push) return;
    const { data: subs } = await admin.from("push_subscriptions").select("endpoint, p256dh, auth").in("user_id", userIds);
    if (!subs?.length) return;
    const actor = await resolveActor(options.actorId ?? null);
    const mod = moduleLook(NOTIFICATION_EVENTS[event].module);
    const type = payload.type ?? "info";
    const message = JSON.stringify({
      title:
        actor?.name && !payload.title.toLowerCase().includes(actor.name.toLowerCase())
          ? `${actor.name} · ${payload.title}`
          : payload.title,
      body: payload.body ?? "",
      url: payload.href ?? "/",
      icon: notificationIconPath(mod.key, actor),
      module: mod.label,
      tag: options.tag,
      ts: Date.now(),
      level: urgencyOf(type, NOTIFICATION_EVENTS[event].mandatory),
    });
    await Promise.allSettled(
      subs.map((s) => webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, message)),
    );
  } catch {
    // best effort — a missed re-buzz must never break the send
  }
}

/**
 * How hard the phone calls for attention (app/sw.ts `VIBRATE`). A danger or
 * warning alert (overdue, escalated, dangerous) is `urgent`; a mandatory event —
 * one that moves work, an approval waiting on someone — is `action`; the rest
 * `normal`. Both of the first two stay on screen until tapped.
 */
function urgencyOf(type: string, mandatory: boolean): "urgent" | "action" | "normal" {
  if (type === "danger" || type === "warning") return "urgent";
  return mandatory ? "action" : "normal";
}

let vapidReady = false;
function configureVapid(): boolean {
  if (vapidReady) return true;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return false; // push simply skipped until keys are set
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT ?? "mailto:admin@example.com",
    publicKey,
    privateKey,
  );
  vapidReady = true;
  return true;
}

async function resolveRecipients(
  admin: AdminClient,
  target: NotifyTarget,
): Promise<string[]> {
  if ("userId" in target) return [target.userId];
  if ("userIds" in target) return target.userIds;
  if ("employeeIds" in target) {
    const ids = [...new Set(target.employeeIds.filter(Boolean))];
    if (!ids.length) return [];
    const { data } = await admin.rpc("employee_login_ids", { p_employees: ids });
    return (data ?? []).map((r: { profile_id: string }) => r.profile_id);
  }
  if ("role" in target) {
    const { data } = await admin.rpc("users_with_role", { p_name: target.role });
    return (data ?? []).map((r: { user_id: string }) => r.user_id);
  }
  const { data } = await admin.rpc("users_with_permission", {
    p_module: target.permission.module,
    p_action: target.permission.action,
  });
  return (data ?? []).map((r: { user_id: string }) => r.user_id);
}

// ─── Event policy (0673) ─────────────────────────────────────────────────────

type CcRow = {
  kind: "role" | "user" | "permission";
  role_name: string | null;
  user_id: string | null;
  perm_module: string | null;
  perm_action: string | null;
};
type EventPolicy = { enabled: boolean; push: boolean; fallbackToAdmins: boolean; cc: CcRow[] };

/**
 * THE POLICY IS CACHED, BECAUSE AN ALERT MUST NOT COST A ROUND TRIP TO ASK
 * WHETHER IT MAY BE SENT. Server actions are queued (~260 ms a serial await),
 * and a sweep raising forty alerts would ask forty times. One read per server
 * instance per minute; the admin's own save calls
 * `invalidateNotificationPolicy()`, and other instances catch up within the TTL.
 */
const POLICY_TTL_MS = 60_000;
let policyCache: { at: number; byKey: Map<string, EventPolicy> } | null = null;

export function invalidateNotificationPolicy(): void {
  policyCache = null;
}

function registryPolicy(event: NotificationEventKey): EventPolicy {
  const def = NOTIFICATION_EVENTS[event];
  return { enabled: true, push: def.push, fallbackToAdmins: def.fallbackToAdmins, cc: [] };
}

async function policyFor(admin: AdminClient, event: NotificationEventKey): Promise<EventPolicy> {
  if (!policyCache || Date.now() - policyCache.at > POLICY_TTL_MS) {
    const [settings, cc] = await Promise.all([
      admin.from("notification_event_settings").select("event_key, enabled, push, fallback_to_admins"),
      admin
        .from("notification_event_cc")
        .select("event_key, kind, user_id, perm_module, perm_action, role:roles!role_id(name)"),
    ]);
    /* AN UNREADABLE POLICY TABLE NEVER SILENCES AN ALERT. On any error the
       registry's defaults stand and the cache is not filled, so the next alert
       asks again — a missing switch is better than a missing approval. */
    if (settings.error || cc.error) return registryPolicy(event);
    const byKey = new Map<string, EventPolicy>();
    for (const s of (settings.data ?? []) as {
      event_key: string;
      enabled: boolean;
      push: boolean;
      fallback_to_admins: boolean;
    }[]) {
      byKey.set(s.event_key, { enabled: s.enabled, push: s.push, fallbackToAdmins: s.fallback_to_admins, cc: [] });
    }
    for (const c of (cc.data ?? []) as unknown as (Omit<CcRow, "role_name"> & {
      event_key: string;
      role: { name: string } | { name: string }[] | null;
    })[]) {
      const role = Array.isArray(c.role) ? c.role[0] : c.role;
      byKey.get(c.event_key)?.cc.push({
        kind: c.kind,
        role_name: role?.name ?? null,
        user_id: c.user_id,
        perm_module: c.perm_module,
        perm_action: c.perm_action,
      });
    }
    policyCache = { at: Date.now(), byKey };
  }
  const p = policyCache.byKey.get(event) ?? registryPolicy(event);
  // MANDATORY IS THE REGISTRY'S CALL, NOT THE ROW'S (plan §4.1). The database
  // refuses "mandatory and disabled" too; this holds even if a row is missing.
  return NOTIFICATION_EVENTS[event].mandatory ? { ...p, enabled: true } : p;
}

function ccTarget(c: CcRow): NotifyTarget | null {
  if (c.kind === "user" && c.user_id) return { userId: c.user_id };
  if (c.kind === "role" && c.role_name) return { role: c.role_name };
  if (c.kind === "permission" && c.perm_module && c.perm_action)
    return { permission: { module: c.perm_module, action: c.perm_action } };
  return null;
}

/**
 * Raise a notification for one or more users. Inserts a row per recipient (which
 * the recipient's open app receives live via Supabase Realtime) AND sends web
 * push to each recipient's registered devices (for when the app is closed).
 *
 * EVERY CALL NAMES ITS EVENT (0673) — a key from lib/notifications/events.ts.
 * The event's settings decide whether it is sent at all, whether it pushes,
 * who is copied, and whether an unrouted one falls back; and every call leaves
 * one `notification_dispatches` row saying what happened, INCLUDING the calls
 * that were suppressed — "why didn't I get it?" must have an answer on screen.
 *
 * Fire-and-forget: never throws, so a failure here can't break the ERP action
 * that triggered it (modeled on lib/audit.ts writeAudit). The log is written
 * best-effort around the alert, never in front of it.
 *
 * Returns the dispatch's log id (null if nothing could be logged) so an
 * administrator's Test can read back what happened; every other caller ignores it.
 *
 * @example
 *   await notify("cad.weights_ready", { userId }, { title: "…", href: "/orders/fabric-bom", type: "success" });
 *   await notify("order.risk", { role: "Managing Director" }, payload, { source: "cron" });
 */
export async function notify(
  event: NotificationEventKey,
  target: NotifyTarget,
  payload: NotificationInput,
  options: NotifyOptions = {},
): Promise<string | null> {
  try {
    const parsed = notificationInput.safeParse(payload);
    if (!parsed.success) return null;
    const { title, href } = parsed.data;
    const type = parsed.data.type ?? "info";
    let body = parsed.data.body;

    const admin = createAdminClient();
    // Started now, awaited only where it is written: the sender's name and photo
    // cost no extra wait in front of the alert.
    // A SWEEP NEVER BORROWS A SESSION: the approval SLA sweep also runs inside
    // whoever opens /approvals, and that person did not cause the overdue alert.
    const actorP = (async () =>
      resolveActor(
        options.actorId !== undefined ? options.actorId : options.source === "cron" ? null : await sessionUserId(),
      ))();
    const policy = await policyFor(admin, event);
    const dispatchId = crypto.randomUUID();
    const actor = await actorP;
    const log = {
      id: dispatchId,
      event_key: event,
      title,
      body: body ?? null,
      href: href ?? null,
      type,
      target,
      source: options.source ?? "action",
      actor_id: actor?.id ?? null,
    };

    // A disabled event still leaves its row: suppressed, and why.
    if (!policy.enabled) {
      const { error } = await admin.from("notification_dispatches").insert({ ...log, suppressed: "disabled" });
      return error ? null : dispatchId;
    }

    const primary = [...new Set(await resolveRecipients(admin, target))].filter(Boolean);
    let cc: string[] = [];
    if (policy.cc.length) {
      const targets = policy.cc.map(ccTarget).filter((t): t is NotifyTarget => !!t);
      const lists = await Promise.all(targets.map((t) => resolveRecipients(admin, t)));
      const seen = new Set(primary);
      cc = [...new Set(lists.flat())].filter((id) => id && !seen.has(id));
    }
    let recipients = [...primary, ...cc];

    let fallbackUsed = false;
    if (recipients.length === 0 && policy.fallbackToAdmins && options.fallbackToAdmins !== false) {
      const { data } = await admin.rpc("notification_fallback_recipients");
      recipients = [...new Set((data ?? []).map((r: { user_id: string }) => r.user_id))].filter(Boolean) as string[];
      if (recipients.length) {
        fallbackUsed = true;
        body = FALLBACK_NOTE + (body ?? "");
      }
    }

    const { error: logErr } = await admin.from("notification_dispatches").insert({
      ...log,
      body: body ?? null,
      primary_count: primary.length,
      cc_count: cc.length,
      recipient_count: recipients.length,
      fallback_used: fallbackUsed,
      suppressed: recipients.length === 0 ? "no_recipients" : null,
    });
    // A log that could not be written must not cost the alert its link to it.
    const linkId = logErr ? null : dispatchId;
    if (recipients.length === 0) return linkId;

    // 1) In-app rows (service role bypasses RLS for the fan-out insert).
    const rows = recipients.map((user_id) => ({
      user_id,
      title,
      body: body ?? null,
      href: href ?? null,
      type,
      event_key: event,
      dispatch_id: linkId,
      actor_id: actor?.id ?? null,
      actor_name: actor?.name ?? null,
      actor_photo: actor?.photo ?? null,
      // Only sent when the caller passed a key, so a database without 0746's
      // column still takes every un-keyed alert exactly as before.
      ...(options.dedupeKey ? { dedupe_key: `${event}:${options.dedupeKey}` } : {}),
    }));
    let delivered = recipients;
    let rowErr: { message: string } | null = null;
    if (options.dedupeKey) {
      // ignore-duplicates + select returns ONLY the rows actually inserted:
      // anyone already told about this event is skipped, and is not pushed.
      const { data, error } = await admin
        .from("notifications")
        .upsert(rows, { onConflict: "user_id,dedupe_key", ignoreDuplicates: true })
        .select("user_id");
      rowErr = error;
      delivered = error ? [] : ((data ?? []) as { user_id: string }[]).map((r) => r.user_id);
    } else {
      ({ error: rowErr } = await admin.from("notifications").insert(rows));
    }
    if (linkId && (rowErr || delivered.length !== recipients.length)) {
      await admin
        .from("notification_dispatches")
        .update(rowErr ? { error: rowErr.message, recipient_count: 0 } : { recipient_count: delivered.length })
        .eq("id", linkId);
    }
    if (delivered.length === 0) return linkId;

    // 2) Web push to each recipient's devices (best-effort).
    if (!policy.push || !configureVapid()) return linkId;
    const { data: subs } = await admin
      .from("push_subscriptions")
      .select("id, endpoint, p256dh, auth")
      .in("user_id", delivered);
    if (!subs?.length) return linkId;

    /* THE POP-UP (0814): the OS draws it in its own font with no colour, so the
       picture carries the sender's face and the module badge, and the title says
       who. `tag` lets a newer alert about the same thing replace the older one. */
    const mod = moduleLook(NOTIFICATION_EVENTS[event].module);
    const message = JSON.stringify({
      // "Priya S · …" unless the title already names them (Pulse's "New message from Priya S").
      title: actor?.name && !title.toLowerCase().includes(actor.name.toLowerCase()) ? `${actor.name} · ${title}` : title,
      body: body ?? "",
      url: href ?? "/",
      icon: notificationIconPath(mod.key, actor),
      module: mod.label,
      tag: options.pushTag ?? (options.dedupeKey ? `${event}:${options.dedupeKey}` : undefined),
      ts: Date.now(),
      level: urgencyOf(type, NOTIFICATION_EVENTS[event].mandatory),
    });
    const ok: string[] = [];
    const failed: string[] = [];
    const pruned: string[] = [];
    let lastError: string | null = null;
    await Promise.allSettled(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            message,
          );
          ok.push(s.id);
        } catch (err) {
          const code =
            err && typeof err === "object" && "statusCode" in err
              ? (err as { statusCode?: number }).statusCode
              : undefined;
          // 404/410 = subscription expired/unsubscribed → prune it.
          if (code === 404 || code === 410) pruned.push(s.id);
          else {
            failed.push(s.id);
            lastError = err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300);
          }
        }
      }),
    );
    // Device stats, the prune and the dispatch's push counts — one round trip.
    await admin.rpc("notification_record_push", {
      p_dispatch: linkId,
      p_ok: ok,
      p_failed: failed,
      p_pruned: pruned,
      p_error: lastError,
    });
    return linkId;
  } catch {
    // notifications must never break the triggering operation
    return null;
  }
}
