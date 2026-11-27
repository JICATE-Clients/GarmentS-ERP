import "server-only";
import { notFound } from "next/navigation";
import { getAppUser } from "@/lib/auth/server";
import { isProviderEmail } from "./provider-email";

/**
 * THE AI BILLING PAGES ARE THE SOFTWARE PROVIDER'S ONLY (user 2026-11-27: "for now hide
 * that AI usage page also from client, give access only for me").
 *
 * Not a role or a screen grant: a Super Admin passes every grant, so the client's own
 * admin would see both pages. The gate is `PROVIDER_ADMIN_EMAILS` (comma-separated), a
 * server environment variable the client cannot edit. Everyone else gets a plain 404, and
 * the two menu rows (Administration ▸ System) are drawn for the provider only
 * (`AppUser.isAiProvider`, read by `screenVisible` and `canViewHref`).
 *
 * To show the client their bill later: drop /admin/ai-usage from PROVIDER_ONLY_HREFS
 * (provider-email.ts) and swap its `requireProvider()` for `requirePermission("system_admin", "view")`.
 */

export { isProviderEmail };

export async function isProvider(): Promise<boolean> {
  return isProviderEmail((await getAppUser())?.email);
}

/** For a page: 404 unless the viewer is the provider. */
export async function requireProvider(): Promise<void> {
  if (!(await isProvider())) notFound();
}
