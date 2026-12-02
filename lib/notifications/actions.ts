"use server";

import { createClient } from "@/lib/supabase/server";
import { getAppUser } from "@/lib/auth/server";

type Result = { ok: true } | { ok: false; error: string };

interface PushSub {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userAgent?: string;
}

/** Register (or refresh) a web-push subscription for the current user's device. */
export async function subscribeToPush(sub: PushSub): Promise<Result> {
  const user = await getAppUser();
  if (!user) return { ok: false, error: "Not authenticated" };

  const supabase = await createClient();
  const { error } = await supabase.from("push_subscriptions").upsert(
    {
      user_id: user.id,
      endpoint: sub.endpoint,
      p256dh: sub.keys.p256dh,
      auth: sub.keys.auth,
      user_agent: sub.userAgent ?? null,
    },
    { onConflict: "user_id,endpoint" },
  );
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/** Remove a device's web-push subscription. */
export async function unsubscribeFromPush(endpoint: string): Promise<Result> {
  const user = await getAppUser();
  if (!user) return { ok: false, error: "Not authenticated" };

  const supabase = await createClient();
  await supabase
    .from("push_subscriptions")
    .delete()
    .eq("user_id", user.id)
    .eq("endpoint", endpoint);
  return { ok: true };
}

/** Mark all of the current user's notifications as read (server fallback). */
export async function markAllRead(): Promise<Result> {
  const user = await getAppUser();
  if (!user) return { ok: false, error: "Not authenticated" };

  const supabase = await createClient();
  await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .is("read_at", null);
  return { ok: true };
}

/** Mark one of the current user's notifications read (RLS: own rows only). */
export async function markNotificationRead(id: string): Promise<Result> {
  const user = await getAppUser();
  if (!user) return { ok: false, error: "Not authenticated" };
  if (typeof id !== "string" || !id) return { ok: false, error: "Unknown notification" };

  const supabase = await createClient();
  const { error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("id", id)
    .is("read_at", null);
  if (error) return { ok: false, error: "That notification could not be marked read." };
  return { ok: true };
}

/**
 * "SEND ME AN URGENT TEST ALERT" (user 2026-12-02, artifact "Notifications &
 * Sound" — its "Send an urgent one" button, applied). The person sends a REAL
 * alert to themselves, down the same road every alert takes — `notify()`, the
 * notifications row, Realtime, the in-app pop-up and tone, and web push to each
 * of their devices — so "I hear nothing" can be answered on the spot.
 *
 * It rides the existing `admin.test` event ("Test notification"): already
 * declared, seeded and switchable on Administration ▸ System ▸ Notifications, so
 * no new event and no migration. `danger` makes it the `urgent` level: the long
 * buzz, and it stays on screen until tapped. No link on purpose — the pop-up
 * never stands down because the operator happens to be on the linked page.
 *
 * Only ever to the caller themselves, and rate-limited: it is a test, not a
 * way to make a phone ring.
 */
export async function sendMyUrgentTestAlert(): Promise<{ ok: true; pushSent: number } | { ok: false; error: string }> {
  const user = await getAppUser();
  if (!user) return { ok: false, error: "Not authenticated" };
  const { allow } = await import("@/lib/rate-limit");
  if (!allow(`self-test-alert:${user.id}`, 5, 10 * 60_000)) {
    return { ok: false, error: "Five tests in ten minutes — wait a few minutes and try again." };
  }
  const { notify } = await import("./notify");
  const id = await notify(
    "admin.test",
    { userId: user.id },
    {
      title: "Urgent test alert",
      body: "This is how an urgent alert looks and sounds. Nothing to do.",
      type: "danger",
    },
    { source: "action", actorId: null },
  );
  if (!id) return { ok: false, error: "Not sent — the Test notification may be switched off by an administrator." };
  const { createAdminClient } = await import("@/lib/supabase/server");
  const { data } = await createAdminClient()
    .from("notification_dispatches")
    .select("push_sent, suppressed")
    .eq("id", id)
    .maybeSingle();
  if (data?.suppressed) return { ok: false, error: "Not sent — the Test notification is switched off on Administration ▸ System ▸ Notifications." };
  return { ok: true, pushSent: data?.push_sent ?? 0 };
}
