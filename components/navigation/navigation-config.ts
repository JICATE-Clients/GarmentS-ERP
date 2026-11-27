/**
 * Glue between the two-level nav components and the app's existing routing
 * config. Deliberately holds no route data of its own — `NAV`
 * (components/shell/nav.ts) and `MODULE_GROUPS` (lib/nav/module-groups.ts)
 * stay the single source of truth for what routes exist. A new module or
 * screen still only ever needs to be declared in ONE of those two places.
 */
import type { MouseEvent } from "react";
import { NAV, type NavItem, type SubNavItem } from "@/components/shell/nav";
import { owningNavHref } from "@/lib/nav/module-groups";
import { hasPermission, type AppUser } from "@/lib/auth/types";
import { menuCatalog, screenOfPath, type CatalogModule } from "@/lib/permissions/screen-catalog";
import { SUBMODULES } from "@/lib/masters/submodules";
import { mastersEntityLinks } from "@/lib/masters/masters-nav";
import { isProviderOnlyHref } from "@/lib/ai/provider-email";

export { NAV };
export type { NavItem, SubNavItem };

export function isRouteActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(href + "/");
}

/**
 * Today as `YYYY-MM-DD` in the operator's LOCAL time, taken once when the
 * bundle loads. Local, not `toISOString()` — that is UTC, and in IST it reads
 * yesterday until 05:30. Module-level so no render calls the clock.
 */
const TODAY = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
})();

/** Whether a registry row's `newUntil` (inclusive) still earns its "New" tag. */
export function isStillNew(newUntil: string | undefined): boolean {
  return !!newUntil && TODAY <= newUntil;
}

/** A plain left-click, no modifier — the only kind worth intercepting.
 *  Ctrl/Cmd/Shift/middle-click all mean "open in a new browser tab" and
 *  must reach the native anchor untouched. */
export function isPlainLeftClick(e: MouseEvent): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

/** Href of the deepest child whose route matches the current path (longest prefix wins). */
export function activeChildHref(
  pathname: string,
  children: { href: string }[],
): string | undefined {
  return children
    .filter((c) => isRouteActive(pathname, c.href))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
}

/** The top-level NAV item that owns the current route, if any. */
export function activeModule(pathname: string, items: NavItem[]): NavItem | undefined {
  return items
    .filter((i) => isRouteActive(pathname, i.href))
    .sort((a, b) => b.href.length - a.href.length)[0];
}

/**
 * Modules whose level-2 menu is not drawn at all, though their `children`
 * stay registered (nav search still finds them). Pulse (user 2026-11-13:
 * "intha screen fulla remove"): the whole Search · Messages · My Approvals
 * column is gone; the rail icon opens Messages, and My Approvals is reached
 * from search, favourites and /approvals.
 */
export const NO_MENU_MODULES: ReadonlySet<string> = new Set(["/comms"]);

/**
 * Whether the module menu (ContextSidebar) draws anything for this module —
 * the same test it applies before rendering: a module with no sub-navigation
 * gets no menu, and Stores counts its live store links as rows. The sidebar
 * shell reads it to size the brand row and the rail's flyout.
 */
export function hasModuleMenu(mod: NavItem | undefined, storeCount: number): boolean {
  if (!mod) return false;
  if (NO_MENU_MODULES.has(mod.href)) return false;
  return (mod.children?.length ?? 0) > 0 || (mod.href === "/stores" && storeCount > 0);
}

/** The child row that should read as active for a module — group-aware.
 *  A grouped module (Orders, Purchase, …) answers from its registry, because
 *  its leaf routes are NOT paths beneath the group they belong to. Ungrouped
 *  modules and injected rows (e.g. Stores' live store links) fall back to a
 *  plain prefix scan. */
export function activeChildFor(
  pathname: string,
  moduleHref: string,
  children: SubNavItem[],
): string | undefined {
  if (children.length === 0) return undefined;
  return owningNavHref(moduleHref, pathname) ?? activeChildHref(pathname, children);
}

type NavUser = Pick<AppUser, "isSuperAdmin" | "permissions" | "moduleMode" | "screenGrants" | "screenBlocks" | "myStaffId" | "isAiProvider"> | null;

/**
 * THE HR "STAFF" ROW IS "MY PROFILE" FOR A REGULAR STAFF MEMBER (user
 * 2026-10-01). An Admin or HR — by role — keeps "Staff" → /hr/staff, the whole
 * list; anyone else with a staff record (`myStaffId`, lib/auth/self-service.ts)
 * gets "My Profile" → /hr/staff/<their id>, and never sees the list row. Every
 * nav surface reads it here — both sidebars, the tab bar, mobile nav, search —
 * so none of them can still say "Staff" to that person.
 */
const STAFF_LIST = "/hr/staff";
export const MY_PROFILE_LABEL = "My Profile";
const MANAGEMENT_LIST = "/hr/management";

/** The row a nav surface should draw for `{href, label}` for this user. */
export function navEntry<T extends { href: string; label: string }>(user: NavUser, row: T): T {
  if (row.href !== STAFF_LIST || !user?.myStaffId) return row;
  return { ...row, href: `${STAFF_LIST}/${user.myStaffId}`, label: MY_PROFILE_LABEL };
}

/**
 * A tab title for `pathname` — "My Profile" on the user's own record, and on a
 * tab still pointing at the list (remembered from before; the list redirects
 * them to their record), so no tab ever says "Staff" to a regular staff member.
 * Admin / HR (no `myStaffId`) keep "Staff".
 */
export function navLabel(user: NavUser, pathname: string, label: string): string {
  if (!user?.myStaffId) return label;
  return pathname === STAFF_LIST || pathname.startsWith(`${STAFF_LIST}/`) ? MY_PROFILE_LABEL : label;
}

/** May the user open this href — its screen's View (0658)? A hub / group row
 *  is not a screen and answers true; its children decide whether it shows. */
export function screenVisible(user: NavUser, href: string): boolean {
  // People ▸ Management Staff is the owners, with their pay and bank — SUPER ADMINS ONLY
  // (user 2026-11-23: "it should only be for high people"). Not HR, not a HOD, not staff.
  if (href === MANAGEMENT_LIST || href.startsWith(`${MANAGEMENT_LIST}/`)) return !!user?.isSuperAdmin;
  // AI Usage / AI Billing are the SOFTWARE PROVIDER's (user 2026-11-27, "give access only for
  // me") — not a role, not even a Super Admin: only the PROVIDER_ADMIN_EMAILS login sees them.
  if (isProviderOnlyHref(href)) return !!user?.isAiProvider;
  const screen = screenOfPath(href);
  if (!screen) {
    // A Master Data sub-module row (/masters/geo) is a hub, not a screen, and
    // the sidebar stops at it — so it shows only when something inside is the
    // user's to open, the same rule its hub card follows (HubPage, 2026-11-16).
    const sub = /^\/masters\/([^/]+)$/.exec(href)?.[1];
    if (sub && SUBMODULES.some((s) => s.slug === sub)) {
      return mastersEntityLinks(sub).some((e) => screenVisible(user, e.href));
    }
    return true;
  }
  return hasPermission(user, screen.module, "view", screen);
}

/** A module's children with every screen the user may not view taken out,
 *  and a group row dropped once nothing under it is left. */
function visibleChildren(user: NavUser, children: SubNavItem[] | undefined): SubNavItem[] | undefined {
  if (!children) return children;
  const out: SubNavItem[] = [];
  for (const c of children) {
    if (c.children?.length) {
      const rows = c.children
        .filter((g) => screenVisible(user, g.href))
        .map((g) => navEntry(user, g));
      if (rows.length) out.push({ ...c, children: rows });
    } else if (screenVisible(user, c.href)) {
      out.push(navEntry(user, c));
    }
  }
  return out;
}

/**
 * NAV items the current user may see, permission-filtered — the module by its
 * View, and (0658) each child screen by ITS View, so a role or a person's
 * email access that grants only some screens sees only those rows. Every nav
 * surface reads this one filter: both sidebars, the mobile nav, the workspace
 * tab bar.
 */
export function visibleModules(user: NavUser): NavItem[] {
  return NAV.filter((i) => hasPermission(user, i.module, "view") && moduleHasOpenable(user, i.href)).map((i) =>
    i.children ? { ...i, children: visibleChildren(user, i.children) } : i,
  );
}

/* A MODULE SHOWS ONLY WHEN ONE OF ITS PAGES IS THEIRS (user 2026-11-16: "user
   can see all the menu, but they should see only ticked in their login"). The
   module's own View answered alone, and it is granted module-wide — so a person
   on job role ALL with whole modules unticked page by page (0840 blocks) still
   had every module on the rail, each opening onto nothing. Now the rail asks
   the same question the Access editor's "Their modules" tab asks: is any page
   of this module viewable for them. Built once from the screen catalog, keyed
   by the module's NAV href (`CatalogModule.key`). A module the catalog does
   not know keeps the old answer. */
let catalogByHref: Map<string, CatalogModule> | null = null;
function moduleHasOpenable(user: NavUser, href: string): boolean {
  if (!user || user.isSuperAdmin) return true;
  catalogByHref ??= new Map(menuCatalog().map((cm) => [cm.key, cm]));
  const cm = catalogByHref.get(href);
  if (!cm) return true;
  return cm.submodules.some((s) => s.screens.some((sc) => hasPermission(user, sc.module, "view", sc)));
}

/**
 * THE SCREENS BESIDE THE ONE ON VIEW (user 2026-10-12, on the tab switcher:
 * "navigation sub field kkulayum poganum") — the switcher lists the current
 * sub-module's other screens, so Consignee → Customer is one pick, not a trip
 * back through the hub.
 *
 * Master Data answers from its own registry (`mastersEntityLinks`), because its
 * entities live on hub pages, not in NAV; every other module from the NAV group
 * holding the current screen, or its flat rows when it has no groups. A hub
 * page or a route in no list answers `null`. Permission-filtered the same way
 * as every other nav surface.
 */
export function siblingScreens(
  user: NavUser,
  pathname: string,
): { label: string; rows: { href: string; label: string }[] } | null {
  const seg = pathname.split("/");
  if (seg[1] === "masters" && seg[3]) {
    const sub = SUBMODULES.find((s) => s.slug === seg[2]);
    if (!sub) return null;
    const rows = mastersEntityLinks(sub.slug)
      .filter((e) => screenVisible(user, e.href))
      .map((e) => ({ href: e.href, label: e.label }));
    return rows.some((r) => isRouteActive(pathname, r.href)) ? { label: sub.label, rows } : null;
  }

  const mod = activeModule(pathname, visibleModules(user));
  if (!mod?.children?.length) return null;
  for (const c of mod.children) {
    if (c.children?.length && activeChildHref(pathname, c.children)) {
      return { label: c.label, rows: c.children };
    }
  }
  const flat = mod.children.filter((c) => !c.children?.length);
  return activeChildHref(pathname, flat) ? { label: mod.label, rows: flat } : null;
}
