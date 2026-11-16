import { redirect } from "next/navigation";
import { canViewHref, requireUser } from "@/lib/auth/server";
import { hasPermission, type Module } from "@/lib/auth/types";
import { createAdminClient } from "@/lib/supabase/server";
import { NAV } from "@/components/shell/nav";
import { visibleModules } from "@/components/navigation/navigation-config";
import { myStaff } from "@/lib/people/order-people";

/**
 * WHERE A PERSON LANDS AFTER SIGNING IN (user 2026-10-01: "plan the dynamic
 * routing … it should open as my profile"). Not a page anyone sees — it decides
 * and redirects. Sign-in, the set-password step and the auth callback send
 * here instead of straight to the Dashboard; a link that already names a page
 * (`?redirect=` on the login screen) never comes here at all.
 *
 *   1. The person's roles that name a Home page (0670), in role-name order —
 *      the first one they may actually OPEN. A home page they cannot view is
 *      skipped rather than followed into the "denied" bounce.
 *   2. Otherwise MY PROFILE, when none of their roles opens any module: a
 *      staff login given no module access used to land on an empty Dashboard.
 *   3. Otherwise THE TA WORKLIST, NARROWED TO "MINE", when the login is a
 *      staff member who may open it (2026-10-01). That replaced a separate
 *      My Work page: its T&A card was this worklist, and every other card
 *      already had a screen of its own — the worklist now carries the two
 *      that did not (approvals waiting, unread alerts). A login linked to no
 *      staff record — an administrator, a test account — has no "mine".
 *   4. Otherwise the Dashboard — when its tick is on. Without it (2026-11-16),
 *      the first module of their own menu, so a Pulse-only login opens Pulse.
 *
 * The roles are read with the service role, pinned to the session's own id —
 * the same reason `lib/hr/my-profile.ts` gives, and the same safety: nothing in
 * the request names whose roles to read.
 */
const SELF_PAGES = new Set(["/my-profile", "/me"]);
const MY_WORKLIST = "/orders/ta-worklist?scope=mine";
/** A role saved with the retired My Work page as its home lands where it went. */
const RENAMED: Record<string, string> = { "/my-work": MY_WORKLIST };
/**
 * `canViewHref` matches a PATH: handed `?scope=mine` it finds no screen and
 * answers "yes" for everyone, which would send a login without Orders access
 * straight into the denied bounce. So the query comes off before asking.
 */
const mayOpen = (href: string) => canViewHref(href.split("?")[0]);

export default async function StartPage() {
  const user = await requireUser();

  const { data } = await createAdminClient()
    .from("user_roles")
    .select("roles(name, home_path)")
    .eq("user_id", user.id);

  type RoleJoin = { name: string; home_path: string | null };
  const homes = ((data ?? []) as unknown as { roles: RoleJoin | RoleJoin[] | null }[])
    .flatMap((r) => (Array.isArray(r.roles) ? r.roles : r.roles ? [r.roles] : []))
    .filter((r): r is RoleJoin & { home_path: string } => !!r.home_path)
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const h of homes) {
    // My Profile needs no permission (every login has one); any other home
    // must be one they may open. `/me` is My Profile's old address.
    const home = RENAMED[h.home_path] ?? h.home_path;
    if (SELF_PAGES.has(home) || (await mayOpen(home))) redirect(home);
  }

  const opensAModule =
    user.isSuperAdmin ||
    NAV.some((n) => n.href !== "/" && hasPermission(user, n.module as Module, "view"));

  if (!opensAModule) redirect("/my-profile");
  if ((await myStaff(user.id)) && (await mayOpen(MY_WORKLIST))) redirect(MY_WORKLIST);
  /* NO DASHBOARD TICK, NO DASHBOARD (user 2026-11-16: "if I assign Pulse only
     they will see Pulse only"). Home is not gated by its own tick — its cards
     each are — so a Pulse-only login used to open onto a Home page their menu
     does not even list. They land on the first module of THEIR menu instead
     (`visibleModules`, the sidebar's own filter), so sign-in matches the rail. */
  if (!hasPermission(user, "dashboard", "view")) {
    const first = visibleModules(user).find((m) => m.href !== "/");
    if (first) redirect(first.href);
  }
  redirect("/");
}
