/**
 * Is this login the SOFTWARE PROVIDER (PROVIDER_ADMIN_EMAILS, comma-separated)? Pure and
 * import-free so `lib/auth/server.ts` can stamp `AppUser.isAiProvider` without a cycle —
 * that flag is what shows the AI Usage / AI Billing menu rows to the provider and nobody
 * else. Read on the server only: the env var never reaches the browser, only the boolean.
 */
export function isProviderEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const allow = (process.env.PROVIDER_ADMIN_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return allow.includes(email.trim().toLowerCase());
}

/** The provider-only screens — both are gated by `requireProvider()` on the page too. */
export const PROVIDER_ONLY_HREFS = ["/admin/ai-usage", "/admin/ai-billing"] as const;

export function isProviderOnlyHref(href: string): boolean {
  return PROVIDER_ONLY_HREFS.some((h) => href === h || href.startsWith(`${h}/`) || href.startsWith(`${h}?`));
}
