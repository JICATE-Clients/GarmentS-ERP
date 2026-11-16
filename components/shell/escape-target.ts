import { backTarget } from "@/lib/nav/back-target";
import { MODULE_GROUPS } from "@/lib/nav/module-groups";
import { NAV } from "./nav";

/**
 * WHERE ESCAPE GOES WHEN NOTHING IS OPEN: THE SCREEN ABOVE THIS ONE.
 *
 * It used to be the browser's Back, so Esc returned to whatever page the
 * operator happened to come from — after a while on Time Off Setup, every Esc
 * from every screen landed there (user 2026-11-16, "instead of going out of the
 * current page it always goes to the timeoff setup"). The user chose "up one
 * level": the same answer every time, whatever was visited before.
 *
 *   - a registered leaf → its sub-module hub (`backTarget`, the registry the
 *     sidebar and the "← Back" link already read);
 *   - a sub-module hub → its module;
 *   - anything deeper (a document `/purchase/grn/{id}`, a Master Data entity)
 *     → the nearest ancestor path the menu knows;
 *   - a module root → `null`: it is the top of its own trail, so Esc stays put.
 *
 * `undefined` means "not inside any module" — the caller keeps the old
 * browser-Back there rather than guessing a route that may not exist.
 */
export function escapeTarget(pathname: string): string | null | undefined {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;

  const mod = NAV.filter((m) => path === m.href || path.startsWith(m.href + "/")).sort(
    (a, b) => b.href.length - a.href.length,
  )[0];
  if (!mod) return undefined;
  if (path === mod.href) return null;

  const back = backTarget(path);
  if (back) return back.href;

  const grouping = MODULE_GROUPS[mod.href];
  if (grouping?.entries.some((e) => e.kind === "group" && `${mod.href}/${e.slug}` === path)) {
    return mod.href;
  }

  // Every route the menu knows in this module: its sub-modules, their screens,
  // and every screen the registry lists under a group.
  const known = new Set<string>([mod.href]);
  for (const c of mod.children ?? []) {
    known.add(c.href);
    for (const g of c.children ?? []) known.add(g.href);
  }
  for (const e of grouping?.entries ?? []) {
    if (e.kind === "link") known.add(e.href);
    else {
      known.add(`${mod.href}/${e.slug}`);
      for (const c of e.children) if (c.status !== "todo") known.add(c.href);
    }
  }

  let up = path;
  while (up.length > mod.href.length) {
    up = up.slice(0, up.lastIndexOf("/"));
    if (known.has(up)) return up;
  }
  return mod.href;
}
