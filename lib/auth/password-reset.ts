"use server";

import { redirect } from "next/navigation";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { emailConfigured } from "@/lib/email/send";
import { mailResetLink } from "./reset-link";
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

  // The link, the mail and the hourly limit: `mailResetLink`, shared with the
  // admin's Users ▸ Reset password (2026-11-19).
  const res = await mailResetLink({ userId: profile.id, email, name: (profile.full_name as string | null) ?? null });
  if (res.sent || res.reason === "no_code") return { ok: true };
  if (res.reason === "rate_limited") {
    return {
      ok: false,
      error: "Too many reset emails were sent in the last hour. Please use the latest one, or try again later.",
    };
  }
  return { ok: false, error: "The reset email could not be sent just now. Please try again in a few minutes." };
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
