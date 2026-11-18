"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { sendEmail, emailConfigured } from "@/lib/email/send";
import { passwordResetEmail } from "@/lib/email/password-reset";
import { APP_URL } from "@/lib/email/welcome";
import { safeNext } from "./safe-next";

/**
 * FORGOT PASSWORD — THE APP WRITES THE LINK, NOT SUPABASE (user 2026-11-18).
 *
 * Supabase's own reset mail only links to an address on the project's Redirect URLs
 * list, and SILENTLY falls back to its Site URL for anything else. That Site URL was
 * `http://localhost:3000`, so every reset from a phone opened localhost (auth logs,
 * 13/11 and 18/11: the app asked for raagam-exports.vercel.app, the mail said
 * localhost). Fixing the list by hand had to be redone for every new address.
 *
 * Now Supabase is asked only for a one-time code (`generateLink`, which sends nothing
 * and checks no list) and the app builds the link itself:
 *   - production → `NEXT_PUBLIC_APP_URL` (the live site)
 *   - a Vercel preview → that preview's own address (`VERCEL_URL`, set by Vercel)
 *   - a laptop → the localhost port in use
 * Nothing to keep up to date. The host is NEVER taken from the request outside a
 * loopback address: a forged Host header would otherwise put a working reset code
 * inside a link to someone else's site.
 *
 * It also leaves Supabase's built-in mailer, whose two-mails-an-hour cap refused
 * three operators on 13/11; mail goes out through Resend like the welcome mail.
 */

/** Resets one address may ask for in an hour — enough for "it didn't arrive", too few to flood an inbox. */
const PER_HOUR = 3;
const HOUR_MS = 60 * 60 * 1000;

async function siteUrl(): Promise<string> {
  if (process.env.VERCEL_ENV === "production") return APP_URL;
  if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  const host = (await headers()).get("host") ?? "";
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) return `http://${host}`;
  return APP_URL;
}

/**
 * Asks for a reset link. The answer never says whether the address has a login —
 * "if an account exists, a link is on its way" — so the screen cannot be used to
 * find out who works here.
 *
 * `fallback: true` means this environment has no Resend set up; the screen then uses
 * Supabase's own mail as before, so a reset never simply fails.
 */
export async function requestPasswordReset(
  rawEmail: string,
): Promise<{ ok: true } | { ok: false; fallback: true } | { ok: false; error: string }> {
  const email = rawEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "Enter a valid email address." };
  if (!emailConfigured()) return { ok: false, fallback: true };

  const admin = createAdminClient();
  const pattern = email.replace(/[\\%_]/g, (m) => `\\${m}`);
  const { data: profile } = await admin.from("profiles").select("id, full_name").ilike("email", pattern).maybeSingle();
  if (!profile) return { ok: true };

  // THE HOURLY LIMIT lives on the login itself (app_metadata, which only the service
  // role can write), so it holds across server instances and restarts with no table.
  const { data: got } = await admin.auth.admin.getUserById(profile.id);
  const meta = got.user?.app_metadata ?? {};
  const now = Date.now();
  const recent = (Array.isArray(meta.pw_reset_sent) ? (meta.pw_reset_sent as string[]) : []).filter(
    (t) => now - Date.parse(t) < HOUR_MS,
  );
  if (recent.length >= PER_HOUR) {
    return {
      ok: false,
      error: "Too many reset emails were sent in the last hour. Please use the latest one, or try again later.",
    };
  }

  const { data: link, error } = await admin.auth.admin.generateLink({ type: "recovery", email });
  const tokenHash = link?.properties?.hashed_token;
  if (error || !tokenHash) return { ok: true };

  const url = `${await siteUrl()}/auth/confirm?token_hash=${encodeURIComponent(tokenHash)}&next=${encodeURIComponent("/set-password?reset=1")}`;
  const mail = passwordResetEmail({ name: (profile.full_name as string | null) ?? null, link: url });
  const sent = await sendEmail({ to: email, ...mail });
  if (!sent.sent) {
    return { ok: false, error: "The reset email could not be sent just now. Please try again in a few minutes." };
  }

  await admin.auth.admin.updateUserById(profile.id, {
    app_metadata: { ...meta, pw_reset_sent: [...recent, new Date(now).toISOString()] },
  });
  return { ok: true };
}

/**
 * The Continue button on `/auth/confirm`: spends the one-time code, which signs the
 * person in (the session cookie is set here), then opens Set Password.
 */
export async function confirmPasswordReset(formData: FormData): Promise<void> {
  const tokenHash = String(formData.get("token_hash") ?? "");
  const next = safeNext(String(formData.get("next") ?? ""), "/set-password?reset=1");
  if (!tokenHash) redirect("/auth/confirm?error=missing");

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ type: "recovery", token_hash: tokenHash });
  if (error) redirect("/auth/confirm?error=expired");
  redirect(next);
}
