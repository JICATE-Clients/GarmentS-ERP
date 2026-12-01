"use client";

/**
 * Open-tabs registry for the workspace tab bar
 * (components/shell/workspace-tabs-bar.tsx).
 *
 * Module store, not React context — same reasoning as lib/editor-presence.ts:
 * the bar mounts in the root layout, a server-component boundary away from
 * any screen that wants to register a tab, so a provider would have to be
 * threaded across that boundary for no benefit. Anyone can import this.
 *
 * SWITCHING OR CLOSING A TAB NAVIGATES (`router.push`). This is a
 * quick-switch strip over ordinary Next.js routing — it does NOT keep
 * multiple screens mounted at once, so it does not, by itself, solve "don't
 * lose my in-progress edit when I check a Master". A screen's state survives
 * a switch only if the screen already persists it independently
 * (`useFormDraft`, or its own draft/guard). That's a per-screen decision, not
 * something this store can make for it.
 *
 * V1 SIMPLIFICATION, WORTH RECONSIDERING: `WorkspaceTabsBar` auto-registers
 * whatever route is currently mounted, so the bar has something to show
 * immediately, without any screen having wired in yet. The tradeoff is that
 * plain browsing (not just deliberate "open in a tab" actions) grows the tab
 * list. If that reads as clutter once real screens are wired in, the fix is
 * to stop calling `useRegisterWorkspaceTab` from the bar itself and only ever
 * add a tab via `useOpenWorkspaceTab()`.
 */

import { useEffect, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { isHubRoute } from "@/lib/nav/module-groups";

export interface WorkspaceTab {
  id: string;
  href: string;
  title: string;
  /** Key into an icon map owned by the bar component — not a ReactNode, so
   *  the tab list stays JSON-serialisable for sessionStorage. Unused by the
   *  bar today; carried so a screen can start passing one without a second
   *  data-shape change later. */
  icon?: string;
  dirty?: boolean;
  /** WHERE IN THE SCREEN THE OPERATOR LEFT OFF, as a query string (`?open=<id>`).
   *  The tab is keyed by pathname, but a screen's editor is usually local state, so
   *  switching back to the tab used to land on the LIST. A screen that can reopen its
   *  record from a URL (`useOpenIntent`) reports it with `useTabResume`, and
   *  `activate` pushes `href + resume`. Absent = the plain screen. */
  resume?: string;
  /** THE SCREEN'S OWN QUERY STRING as last seen (`?status=draft`, a filter, a tab),
   *  tracked by the bar for EVERY tab so leaving and returning lands where the
   *  operator was whenever that place is in the URL. One-shot intents (`new`,
   *  `open`, `costFor`, `draft`) are never stored: replaying them would open a
   *  blank form or re-run an action. `resume` wins over it when both exist. */
  search?: string;
  /** When this tab was last the active one (ms). Lets a MODULE row in the sidebar
   *  find the screen the operator was last on inside that module. */
  seenAt?: number;
  /** A ONE-TAB MODULE'S OTHER SCREENS (Orders, user 2026-11-30): the `resume` and
   *  `search` each screen had when the tab moved off it, keyed by that screen's
   *  href. A plain tab is one screen, so its own `resume` / `search` are enough;
   *  a one-tab module's tab walks between screens, and without this every move
   *  would forget where the operator was on the screen it left. */
  places?: Record<string, { resume?: string; search?: string; section?: string }>;
  /** THE SECTION OF THE OPEN RECORD (user 2026-11-30, "Keep My Place"), reported
   *  by the section rail itself (`MasterFullScreen` → `useTabSection`) so every
   *  editor that has one gets it without wiring. Sent back only together with
   *  `resume`, by `placeQuery`. */
  section?: string;
  /** THE RECORD A RAIL CLICK SET ASIDE (user 2026-11-30, artifact "Menu First":
   *  "1st menu katanum aprm namba select pandra field la irukkanum"). The rail
   *  lands on the screen's LIST so the module menu shows; the record it had open
   *  waits here, untouched by the list reporting "no record", until the screen is
   *  picked from the menu or its tab is clicked (`placeQuery`). Cleared the moment
   *  any record opens on the screen. */
  parked?: Parked;
}

type Parked = { resume: string; section?: string };

interface WorkspaceTabsState {
  tabs: WorkspaceTab[];
  activeId: string | null;
}

// v2 (2026-12-01): a list saved under the one-tab-per-module rule holds tabs
// titled "Sample" / "Orders" standing on one child screen; read back under the
// tab-per-child rule they would keep the module's name. Start clean instead.
const STORAGE_KEY = "raagam.workspaceTabs.v2";
const EMPTY_STATE: WorkspaceTabsState = { tabs: [], activeId: null };

function readStorage(): WorkspaceTabsState {
  if (typeof window === "undefined") return EMPTY_STATE;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_STATE;
    const parsed = JSON.parse(raw) as WorkspaceTabsState;
    if (!Array.isArray(parsed.tabs)) return EMPTY_STATE;
    // One-time cleanup for a tab list saved before hub routes (a module root,
    // a group's own hub page — see `isHubRoute`) stopped being tab-worthy.
    // Without this, a "Order Management" tab opened in an earlier session
    // keeps showing up forever — closing it by hand is the only way out, and
    // nothing here does that automatically otherwise.
    const tabs = parsed.tabs.filter((t) => !isHubRoute(t.href));
    if (tabs.length === parsed.tabs.length) return foldOneTabModules(parsed);
    const activeId = tabs.some((t) => t.id === parsed.activeId)
      ? parsed.activeId
      : (tabs[tabs.length - 1]?.id ?? null);
    return foldOneTabModules({ tabs, activeId });
  } catch {
    return EMPTY_STATE;
  }
}

let state: WorkspaceTabsState = readStorage();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function persist(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Private/locked-down storage can throw — the strip still works for this
    // session, it just won't survive a reload.
  }
}

function setState(next: WorkspaceTabsState): void {
  // Stamp the tab that is active NOW, so "the last screen in this module" is a
  // fact the store holds, not something a click has to guess.
  if (next.activeId) {
    const now = Date.now();
    next = {
      ...next,
      tabs: next.tabs.map((t) => (t.id === next.activeId && (t.seenAt ?? 0) + 1000 < now ? { ...t, seenAt: now } : t)),
    };
  }
  state = next;
  persist();
  emit();
}

/**
 * FORGET EVERY OPEN TAB — called by the login screen. The strip lives in this
 * browser tab's session, not in the person's account, so without it the next
 * person to sign in here inherits the last one's tabs: TEST HR signed in after
 * the admin and landed on Approval Flows, a screen they may not open (user
 * 2026-11-06). Reaching /login is the one door every new session goes
 * through, whether the last one signed out, timed out or was refused.
 */
export function resetWorkspaceTabs(): void {
  setState(EMPTY_STATE);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): WorkspaceTabsState {
  return state;
}

function getServerSnapshot(): WorkspaceTabsState {
  return EMPTY_STATE;
}

/**
 * A MODULE THAT IS ONE TAB (user 2026-11-28, screenshot 141628, artifact "Pulse
 * One Tab", option A): opening a channel from Pulse stacked a second "Pulse" tab,
 * because `/comms` and `/comms/c/<id>` are two hrefs and a tab is keyed by href.
 * Everything under a root here is ONE tab whose href follows the operator — Home,
 * a channel, DMs, Activity, Search — the way Slack is one window. The title is
 * the module's, never the screen's, so the tab does not rename itself per channel.
 */
/*
 * ORDERS IS ONE TAB TOO (user 2026-11-30, screenshot 101435, artifact "Orders
 * One Tab", option A, whole module): Order Entry, Fabric Plan, Budgeting, T&A Hub
 * … each opened a tab of its own and the strip filled up. Unlike Pulse, an Orders
 * screen remembers its place (Order Entry's `?open=<id>&section=<key>`), so the
 * tab keeps each screen's place in `places` as it moves (see `followTo`) and a
 * sidebar click hands it back (`useOpenWorkspaceTab`).
 *
 * SAMPLE FOLLOWS (user 2026-11-30, artifact "Sample One Tab": "sample kku order
 * la irukka mari venum"). Same rule, same `places` memory — Sample Entry and
 * Costing get back the record they had open.
 *
 * EVERY MODULE IS ONE TAB (user 2026-11-30, artifact "Keep My Place": "all field
 * all module navigation set this"). The list is the rail's modules
 * (`components/shell/nav.ts`), Home and Favourites aside. Transport is a module
 * of its own that lives UNDER `/logistics`, so `oneTabRoot` takes the LONGEST
 * root that matches — `/logistics/transport/x` is Transport, not Logistics.
 *
 * REVERSED 2026-12-01 (user, screenshot 150752, artifact "Child Menu Tabs":
 * "all modules same child menus are separate tab" → "apply"). Every CHILD MENU
 * is a tab of its own again — Sample Entry, Costing, Grouping … each named by
 * the sidebar — in every module, Orders and Sample included; the user was told
 * this undoes the two 11-30 decisions above and chose it. A plain tab is keyed
 * by its href and keeps its own `resume` / `search` / `section`, so "Keep My
 * Place" and "Menu First" still hold per screen. PULSE STAYS ONE TAB: its
 * screens are channels, not child menus, and a tab per channel was the
 * 11-28 complaint. The one-tab machinery below (`followTo`, `places`) is kept
 * for it, and for any module asked back onto this list.
 */
const ONE_TAB_MODULES: Readonly<Record<string, string>> = {
  "/comms": "Pulse",
};

/** The one-tab module `href` belongs to (the longest matching root), or null. */
function oneTabRoot(href: string): string | null {
  let best: string | null = null;
  for (const root of Object.keys(ONE_TAB_MODULES)) {
    if ((href === root || href.startsWith(`${root}/`)) && root.length > (best?.length ?? 0)) best = root;
  }
  return best;
}

/**
 * WHERE TO SEND THE OPERATOR BACK TO on a screen (user 2026-11-30, "Keep My
 * Place"): the open record with the section it was on (`?open=<id>&section=<key>`),
 * else the screen's own query (a filter, a status box), else the plain screen.
 * The section only ever rides WITH a record — on a list it means nothing.
 */
function placeQuery(
  p: { resume?: string; search?: string; section?: string; parked?: Parked } | undefined,
): string {
  if (!p) return "";
  // A record PARKED by a rail click (see `useOpenModule`) counts as the open one.
  const resume = p.resume ?? p.parked?.resume;
  const section = p.resume ? p.section : (p.parked?.section ?? p.section);
  if (resume) {
    if (!section || /[?&]section=/.test(resume)) return resume;
    return `${resume}${resume.includes("?") ? "&" : "?"}section=${encodeURIComponent(section)}`;
  }
  return p.search ?? "";
}

/** The list query only — what a rail click lands on ("Menu First"). */
function listQuery(p: { search?: string } | undefined): string {
  return p?.search ?? "";
}

function findByHref(href: string): WorkspaceTab | undefined {
  const exact = state.tabs.find((t) => t.href === href);
  if (exact) return exact;
  const root = oneTabRoot(href);
  return root ? state.tabs.find((t) => oneTabRoot(t.href) === root) : undefined;
}

/** Point a one-tab module's tab at where the operator now is (and make it active).
 *  A plain tab already sits at `href`, so this is a no-op for it. */
function followTo(tab: WorkspaceTab, href: string): void {
  if (tab.href === href) return;
  const root = oneTabRoot(href);
  // The screen being left keeps its place, so coming back to it can land there.
  // A parked record is still this screen's place: it travels into `places` as
  // the record, so picking the screen from the menu later reopens it.
  const resume = tab.resume ?? tab.parked?.resume;
  const section = tab.resume ? tab.section : (tab.parked?.section ?? tab.section);
  const left = resume || tab.search ? { resume, search: tab.search, section } : undefined;
  const places = { ...tab.places };
  if (left) places[tab.href] = left;
  else delete places[tab.href];
  setState({
    tabs: state.tabs.map((t) =>
      t.id === tab.id
        ? // A query string belongs to the screen it was read on, not the next one.
          {
            ...t,
            href,
            title: root ? ONE_TAB_MODULES[root] : t.title,
            search: undefined,
            resume: undefined,
            section: undefined,
            parked: undefined,
            places,
          }
        : t,
    ),
    activeId: tab.id,
  });
}

/** Fold duplicate tabs of a one-tab module, keeping the most recently seen
 *  (tabs saved before the rule, or opened in a race). */
function foldOneTabModules(s: WorkspaceTabsState): WorkspaceTabsState {
  const keep = new Map<string, WorkspaceTab>();
  for (const t of s.tabs) {
    const root = oneTabRoot(t.href);
    if (!root) continue;
    const held = keep.get(root);
    if (!held || (t.seenAt ?? 0) > (held.seenAt ?? 0)) keep.set(root, t);
  }
  if (keep.size === 0) return s;
  const tabs = s.tabs.filter((t) => {
    const root = oneTabRoot(t.href);
    return !root || keep.get(root)!.id === t.id;
  });
  if (tabs.length === s.tabs.length) return s;
  const active = s.tabs.find((t) => t.id === s.activeId);
  const activeRoot = active ? oneTabRoot(active.href) : null;
  const activeId = activeRoot ? keep.get(activeRoot)!.id : s.activeId;
  return { tabs, activeId };
}

function newId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * THE STRIP IS BOUNDED (user 2026-10-14: "limit active workspace tabs for each
 * sample entry page"). Before this every record page was its own tab —
 * `/sales/sample-costing/<id>/reports` for ten costings was ten "Costing
 * Reports" tabs — and nothing ever closed one but the operator. Two rules, both
 * applied wherever a tab is ADDED (`addTab`), so no screen has to opt in:
 *
 * - **One tab per KIND of record page.** A route whose only difference from an
 *   open tab is a record id (a uuid segment) takes that tab's place, in place,
 *   the way a browser tab follows a link. Not when that tab is `dirty`.
 * - **At most `MAX_OPEN_TABS` screens.** Past it the least recently seen clean
 *   tab is dropped. Home is not counted — it is drawn apart and never closes.
 *
 * Dropping a tab never touches the screen's data: a tab is a shortcut to a
 * route, and a screen that keeps a draft (`useFormDraft`) still has it.
 */
export const MAX_OPEN_TABS = 8;
const UUID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The route with every record id blanked — two hrefs of one family are one screen. */
function familyOf(href: string): string {
  return href
    .split("/")
    .map((s) => (UUID_SEGMENT.test(s) ? ":id" : s))
    .join("/");
}

function addTab(tab: WorkspaceTab): void {
  const family = familyOf(tab.href);
  const same = family.includes(":id")
    ? state.tabs.findIndex((t) => !t.dirty && familyOf(t.href) === family)
    : -1;
  let tabs = same >= 0 ? state.tabs.map((t, i) => (i === same ? tab : t)) : [...state.tabs, tab];
  while (tabs.filter((t) => t.href !== "/").length > MAX_OPEN_TABS) {
    const oldest = tabs
      .filter((t) => t.id !== tab.id && t.href !== "/" && !t.dirty)
      .sort((a, b) => (a.seenAt ?? 0) - (b.seenAt ?? 0))[0];
    if (!oldest) break;
    tabs = tabs.filter((t) => t.id !== oldest.id);
  }
  setState({ tabs, activeId: tab.id });
}

/**
 * Register a tab for `href` if one isn't already open; make it active
 * either way, and refresh its title/icon if a caller now has a better one.
 * Pure — never navigates.
 */
function registerTab(opts: { href: string; title: string; icon?: string }): WorkspaceTab {
  const existing = findByHref(opts.href);
  if (existing && existing.href !== opts.href) {
    followTo(existing, opts.href);
    return existing;
  }
  if (existing) {
    const root = oneTabRoot(opts.href);
    opts = { ...opts, title: root ? ONE_TAB_MODULES[root] : opts.title };
    const needsUpdate =
      state.activeId !== existing.id ||
      existing.title !== opts.title ||
      (opts.icon && existing.icon !== opts.icon);
    if (needsUpdate) {
      setState({
        ...state,
        activeId: existing.id,
        tabs: state.tabs.map((t) =>
          t.id === existing.id ? { ...t, title: opts.title, icon: opts.icon ?? t.icon } : t,
        ),
      });
    }
    return existing;
  }
  const root = oneTabRoot(opts.href);
  const tab: WorkspaceTab = {
    id: newId(),
    href: opts.href,
    title: root ? ONE_TAB_MODULES[root] : opts.title,
    icon: opts.icon,
  };
  addTab(tab);
  return tab;
}

function setTabDirty(id: string, dirty: boolean): void {
  const tab = state.tabs.find((t) => t.id === id);
  if (!tab || !!tab.dirty === dirty) return;
  setState({ ...state, tabs: state.tabs.map((t) => (t.id === id ? { ...t, dirty } : t)) });
}

function setTabResume(href: string, resume: string | null): void {
  const tab = findByHref(href);
  if (!tab || (tab.resume ?? null) === resume) return;
  setState({
    ...state,
    // A record opening is the operator's new place, so a parked one is dropped;
    // the list reporting "no record" leaves it parked ("Menu First").
    tabs: state.tabs.map((t) =>
      t.id === tab.id ? { ...t, resume: resume ?? undefined, parked: resume ? undefined : t.parked } : t,
    ),
  });
}

function setTabSection(href: string, section: string | null): void {
  const tab = findByHref(href);
  // Only the tab standing AT this screen: a one-tab module's tab may be on a
  // screen whose sections are not these.
  if (!tab || tab.href !== href || (tab.section ?? null) === section) return;
  setState({
    ...state,
    tabs: state.tabs.map((t) => (t.id === tab.id ? { ...t, section: section ?? undefined } : t)),
  });
}

/**
 * Tell the tab which SECTION of the open record the operator is on, so coming
 * back lands there (user 2026-11-30, "Keep My Place"). Called by the section rail
 * (`MasterFullScreen`) for every editor that has one — never per screen. `null`
 * while no record is open. Like `useTabResume`, deliberately not cleared on
 * unmount: the point is that it outlives the screen.
 */
export function useTabSection(href: string, section: string | null): void {
  useEffect(() => {
    setTabSection(href, section);
  }, [href, section]);
}

// `show` — the HR People table's list (Present, Late …): reopening the HR
// Dashboard or Attendance Report starts on Present, never on the list last
// looked at (user 2026-11-04). Only those two screens read it.
// `section` — the open record's section (2026-11-30): it rides with `open` in
// `placeQuery`, and kept as a list's query it would land the NEXT record opened
// there on the wrong section.
// `reviseFrom` — Costing's "open this Rev for revising" (2026-12-01): it rides in
// the tab's `resume`, and kept as a list query it would start a revise on every return.
const ONE_SHOT = ["new", "open", "costFor", "reviseFrom", "draft", "show", "section"];

function setTabSearch(href: string, query: string): void {
  const tab = findByHref(href);
  if (!tab) return;
  const p = new URLSearchParams(query);
  for (const k of ONE_SHOT) p.delete(k);
  const qs = p.toString();
  const next = qs ? `?${qs}` : undefined;
  if (tab.search === next) return;
  setState({ ...state, tabs: state.tabs.map((t) => (t.id === tab.id ? { ...t, search: next } : t)) });
}

function removeTab(id: string): { nextActiveHref: string | null } {
  const idx = state.tabs.findIndex((t) => t.id === id);
  if (idx < 0) return { nextActiveHref: null };
  const wasActive = state.activeId === id;
  const nextTabs = state.tabs.filter((t) => t.id !== id);
  const fallback = wasActive ? nextTabs[Math.max(0, idx - 1)] : undefined;
  const nextActiveId = wasActive ? (fallback?.id ?? null) : state.activeId;
  setState({ tabs: nextTabs, activeId: nextActiveId });
  return { nextActiveHref: wasActive ? (fallback?.href ?? null) : null };
}

/** Keep one tab, drop the rest. The kept tab is already wherever the operator
 *  is looking at, so this never navigates. */
function pruneToOne(keepId: string): void {
  const keep = state.tabs.find((t) => t.id === keepId);
  if (!keep) return;
  setState({ tabs: [keep], activeId: keep.id });
}

/**
 * Fold tabs that open the SAME screen into one. Two hrefs can be one screen
 * for a given user: a regular staff member's `/hr/staff` redirects to their
 * own `/hr/staff/<id>`, so a tab for each read "My Profile · My Profile" side
 * by side (user 2026-10-03, screenshot 3231). `canonical` says where an href
 * really lands; the tab already AT that href is kept (else the first), moved
 * onto the canonical href, and the rest are dropped. Pure — never navigates.
 */
function mergeSameScreen(canonical: (href: string) => string): void {
  const keepFor = new Map<string, WorkspaceTab>();
  for (const t of state.tabs) {
    const c = canonical(t.href);
    const held = keepFor.get(c);
    if (!held || (held.href !== c && t.href === c)) keepFor.set(c, t);
  }
  const kept = new Set([...keepFor.values()].map((t) => t.id));
  const changed =
    kept.size !== state.tabs.length || state.tabs.some((t) => canonical(t.href) !== t.href);
  if (!changed) return;
  const byId = new Map(state.tabs.map((t) => [t.id, canonical(t.href)]));
  const active = state.tabs.find((t) => t.id === state.activeId);
  const activeId = active ? (keepFor.get(canonical(active.href))?.id ?? null) : state.activeId;
  setState({
    tabs: state.tabs.filter((t) => kept.has(t.id)).map((t) => ({ ...t, href: byId.get(t.id)! })),
    activeId,
  });
}

function clearAll(): void {
  setState(EMPTY_STATE);
}

/**
 * The bar's own hook: read the open tabs and act on them.
 */
export function useWorkspaceTabs() {
  const router = useRouter();
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  return {
    tabs: snapshot.tabs,
    activeId: snapshot.activeId,
    activate(id: string) {
      const tab = state.tabs.find((t) => t.id === id);
      if (!tab) return;
      setState({ ...state, activeId: id });
      router.push(tab.href + placeQuery(tab));
    },
    close(id: string) {
      const { nextActiveHref } = removeTab(id);
      if (nextActiveHref) router.push(nextActiveHref);
    },
    /** Overflow menu's "Close others" — keeps `id` (normally the active tab)
     *  open and drops every other tab. */
    closeOthers(id: string) {
      pruneToOne(id);
    },
    /** Overflow menu's "Close all" — nothing is left open, so this is the one
     *  action here that always sends the operator back to Home. */
    closeAll() {
      clearAll();
      router.push("/");
    },
    /** See `mergeSameScreen`. */
    mergeSameScreen,
  };
}

/** Is this path segment a record id? The same test `familyOf` blanks with. */
export function isRecordSegment(segment: string): boolean {
  return UUID_SEGMENT.test(segment);
}

/** Hrefs whose screen named its own tab (`useRegisterWorkspaceTab`) — the record
 *  title below never overwrites one of those. */
const namedByScreen = new Set<string>();

/**
 * A RECORD PAGE'S TAB SAYS WHICH RECORD (user 2026-11-03, screenshot 4001: the GRN tab read
 * "3a2f360b 21d0 4d72 A…" — "show the entry no like RE number, GRN no and what the screen is").
 * Called once, from `PageHeader`, so every `[id]` page is named by the title it already declares
 * ("GRN/26-27/0004 · Purchase Receipts (GRN)") without being edited. A screen that names its own
 * tab (`useRegisterWorkspaceTab`) wins in either effect order: this skips an href that screen has
 * claimed, and the screen's own write lands over this one.
 */
export function useRecordTabTitle(opts: { href: string; title: string | null; restore?: string }): void {
  const { href, title, restore } = opts;
  useEffect(() => {
    if (!title || namedByScreen.has(href)) return;
    registerTab({ href, title });
    // A RECORD OPENED INSIDE A LIST PAGE (`/purchase/dc?view=<id>`, screenshot 4002) shares the
    // list's href, so closing it must hand the tab back its screen name.
    if (!restore) return;
    return () => {
      const tab = findByHref(href);
      if (tab && tab.title === title && !namedByScreen.has(href)) {
        setState({ ...state, tabs: state.tabs.map((t) => (t.id === tab.id ? { ...t, title: restore } : t)) });
      }
    };
  }, [href, title, restore]);
}

/**
 * Called by a screen to appear in the workspace tab bar while it's mounted,
 * and to keep the bar's active tab pointed at it. `href` should be the
 * screen's own pathname (`usePathname()`) so returning to an already-open
 * route re-focuses the existing tab instead of stacking a duplicate.
 *
 * Pass `dirty` from the screen's own unsaved-changes state (the same value
 * fed to `useUnsavedGuard`) so the tab shows the same dot the reload guard
 * already tracks — two views onto one flag, not a second one to keep in sync
 * by hand.
 */
export function useRegisterWorkspaceTab(opts: {
  href: string;
  title: string;
  icon?: string;
  dirty?: boolean;
}): void {
  const { href, title, icon, dirty } = opts;

  useEffect(() => {
    namedByScreen.add(href);
    registerTab({ href, title, icon });
  }, [href, title, icon]);

  useEffect(() => {
    const tab = findByHref(href);
    if (tab) setTabDirty(tab.id, !!dirty);
  }, [href, dirty]);
}

/**
 * A MODULE ROW OPENS WHERE THE OPERATOR LEFT IT (user 2026-10-09: leaving Order
 * Entry from page 1 and coming back through the navigation should show page 1,
 * not the module's default page). Finds the most recently active tab under the
 * module's route and goes to it, resume and query string included; with none,
 * it is the plain `openTab` it always was. Clicking the module you are ALREADY
 * in keeps the old behaviour (its landing page) — `inside` says so.
 *
 * EXCEPT the modules in `ALWAYS_LAND`, which open their landing page every
 * time: HR & Payroll always opens its Dashboard (user 2026-10-31: clicking HR
 * reopened People ▸ Lifecycle — "whenever i am clicking the hr&payroll it
 * should … open in dashboard always").
 *
 * HR LEFT THIS LIST ON 2026-11-30 (user, artifact "HR Keeps Its Place": "hr la
 * staff la edit la vittu vera module ku pona thiruba hr ku varum pothu antha edit
 * screen la than irukkanum"). The later instruction wins: HR goes back to the
 * last HR screen like every other module, the staff record it had open
 * included. The set stays, empty, for a module that is asked to land again.
 */
const ALWAYS_LAND = new Set<string>();

export function useOpenModule() {
  const router = useRouter();
  const openTab = useOpenWorkspaceTab();
  return (opts: { href: string; title: string; icon?: string; inside: boolean }) => {
    if (!opts.inside && opts.href !== "/" && !ALWAYS_LAND.has(opts.href)) {
      const prefix = opts.href.endsWith("/") ? opts.href : `${opts.href}/`;
      const last = state.tabs
        .filter((t) => t.href.startsWith(prefix))
        .sort((a, b) => (b.seenAt ?? 0) - (a.seenAt ?? 0))[0];
      if (last) {
        /* MENU FIRST (user 2026-11-30, artifact "Menu First"): land on the last
           screen's LIST, where the module menu shows, not inside its record (an
           editor stands the menu down). The record and its section are PARKED on
           the tab, and come back when that screen is picked from the menu or its
           tab is clicked (`placeQuery`). */
        const resume = last.resume ?? last.parked?.resume;
        const parked: Parked | undefined = resume
          ? { resume, section: last.resume ? last.section : (last.parked?.section ?? last.section) }
          : undefined;
        setState({
          ...state,
          activeId: last.id,
          tabs: state.tabs.map((t) => (t.id === last.id ? { ...t, resume: undefined, parked } : t)),
        });
        router.push(last.href + listQuery(last));
        return;
      }
    }
    openTab(opts);
  };
}

/** The bar's own: keep the active tab's query string current. */
export function useTrackTabSearch(href: string, query: string): void {
  useEffect(() => {
    setTabSearch(href, query);
  }, [href, query]);
}

/**
 * Tell the tab bar where in this screen the operator is, so coming back to the
 * tab through the top navigation lands THERE and not on the screen's list
 * (user 2026-10-09: leaving Order Entry from record no. 1 and returning should
 * reopen record no. 1). `resume` is a query string the screen already answers on
 * load (`?open=<id>`), or `null` while it is on its list. Deliberately does NOT
 * clear on unmount: the whole point is that it outlives the screen.
 */
export function useTabResume(href: string, resume: string | null): void {
  useEffect(() => {
    setTabResume(href, resume);
  }, [href, resume]);
}

/**
 * Ensure the current route has SOME tab, without overwriting a better title
 * a caller may already have set (a sidebar `useOpenWorkspaceTab` click, or a
 * screen's own `useRegisterWorkspaceTab`). This is `WorkspaceTabsBar`'s own
 * fallback — the bug it exists to prevent: the bar re-derives a generic
 * title from the pathname on every route change, and without this guard
 * that generic guess ("Setup") clobbered the sidebar's real label ("Order
 * Management") moments after the click set it correctly, because the bar's
 * effect fires again after the navigation completes.
 *
 * Never call this from a screen — a screen that wants to assert its own
 * title uses `useRegisterWorkspaceTab`, which DOES refresh the title, on
 * purpose: it is the authoritative caller for that route.
 *
 * `skip` is for a route the bar has decided is not tab-worthy (a hub page —
 * see `isHubRoute` in lib/nav/module-groups.ts) — it leaves the store
 * completely alone, rather than registering a tab and hiding it in the UI,
 * so drilling through Orders → Order Management → Order Entry ends with
 * exactly one tab (Order Entry), not three.
 */
export function useEnsureWorkspaceTab(opts: { href: string; title: string; skip?: boolean }): void {
  const { href, title, skip } = opts;

  useEffect(() => {
    if (skip) return;
    const existing = findByHref(href);
    if (existing && existing.href !== href) {
      followTo(existing, href);
      return;
    }
    if (existing) {
      if (state.activeId !== existing.id) setState({ ...state, activeId: existing.id });
      return;
    }
    const root = oneTabRoot(href);
    addTab({ id: newId(), href, title: root ? ONE_TAB_MODULES[root] : title });
  }, [href, title, skip]);
}

/**
 * Open (or focus) a tab from OUTSIDE the screen it points to — a sidebar
 * link, a "+" launcher, a picker's "open in workspace" action. Unlike
 * `useRegisterWorkspaceTab`, this also navigates there.
 *
 * THIS IS WHERE A MODULE/SUB-MODULE TAB ACTUALLY CAME FROM. The two-level
 * sidebar (`GlobalSidebar`, `ContextSidebar`) calls this for every row,
 * including a group's own hub row ("Order Management") — and until this
 * check existed it registered a tab for that hub exactly like it would for a
 * real screen. `useEnsureWorkspaceTab`'s `skip` only ever covered the bar's
 * OWN fallback registration; a sidebar click went through this function
 * instead and skipped that guard entirely. So a hub route here just
 * navigates — no tab, same as standing on it directly.
 */
export function useOpenWorkspaceTab() {
  const router = useRouter();
  return (opts: { href: string; title: string; icon?: string }) => {
    if (opts.href !== "/" && isHubRoute(opts.href)) {
      router.push(opts.href);
      return;
    }
    // A SCREEN THE OPERATOR ALREADY HAS OPEN COMES BACK AS THEY LEFT IT (user 2026-10-09:
    // "take them back to the exact screen they were on when they last exited"): the
    // sidebar row for Order Entry used to push the bare route, i.e. its list, even
    // though the tab remembered order no. 1. A link that carries its own query
    // (`?new=1`) is an explicit request and is left alone.
    // Only a tab standing AT this href carries its query: a one-tab module's tab
    // may be on another of its screens, whose query means nothing here.
    const found = opts.href.includes("?") ? undefined : findByHref(opts.href);
    const kept = found?.href === opts.href ? found : found?.places?.[opts.href];
    registerTab(opts);
    router.push(opts.href + placeQuery(kept));
  };
}
