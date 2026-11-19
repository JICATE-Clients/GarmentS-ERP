import "server-only";
import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/server";
import { sendEmail } from "@/lib/email/send";
import { passwordResetEmail } from "@/lib/email/password-reset";
import { APP_URL } from "@/lib/email/welcome";

/**
 * THE RESET LINK, BUILT BY THE APP (user 2026-11-18) — shared by the sign-in
 * page's "Forgot password?" (`requestPasswordReset`) and the admin's Users ▸
 * Reset password ▸ Send reset link (`adminResetPassword`, 2026-11-19), so the
 * two can never send different mails or links. Why the app builds it rather
 * than Supabase: see `lib/auth/password-reset.ts`.
 *
 * Not a "use server" module: nothing here may be called from a browser.
 */

/** Resets one address may be sent in an hour — enough for "it didn't arrive", too few to flood an inbox. */
const PER_HOUR = 3;
const HOUR_MS = 60 * 60 * 1000;

async function siteUrl(): Promise<string> {
  if (process.env.VERCEL_ENV === "production") return APP_URL;
  if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  const host = (await headers()).get("host") ?? "";
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) return `http://${host}`;
  return APP_URL;
}

export type ResetLinkResult =
  | { sent: true }
  | { sent: false; reason: "rate_limited" | "no_code" | "not_configured" | "send_failed"; detail?: string };

/**
 * Mails a one-time reset link to an existing login. The hourly limit lives on the
 * login itself (app_metadata, which only the service role can write), so it holds
 * across server instances and restarts with no table.
 */
export async function mailResetLink(input: { userId: string; email: string; name: string | null }): Promise<ResetLinkResult> {
  const admin = createAdminClient();
  const { data: got } = await admin.auth.admin.getUserById(input.userId);
  const meta = got.user?.app_metadata ?? {};
  const now = Date.now();
  const recent = (Array.isArray(meta.pw_reset_sent) ? (meta.pw_reset_sent as string[]) : []).filter(
    (t) => now - Date.parse(t) < HOUR_MS,
  );
  if (recent.length >= PER_HOUR) return { sent: false, reason: "rate_limited" };

  const { data: link, error } = await admin.auth.admin.generateLink({ type: "recovery", email: input.email });
  const tokenHash = link?.properties?.hashed_token;
  if (error || !tokenHash) return { sent: false, reason: "no_code", detail: error?.message };

  const url = `${await siteUrl()}/auth/confirm?token_hash=${encodeURIComponent(tokenHash)}&next=${encodeURIComponent("/set-password?reset=1")}`;
  const mail = passwordResetEmail({ name: input.name, link: url });
  const res = await sendEmail({ to: input.email, ...mail });
  if (!res.sent) return { sent: false, reason: res.reason === "not_configured" ? "not_configured" : "send_failed", detail: res.detail };

  await admin.auth.admin.updateUserById(input.userId, {
    app_metadata: { ...meta, pw_reset_sent: [...recent, new Date(now).toISOString()] },
  });
  return { sent: true };
}
