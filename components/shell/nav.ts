import {
  // Module icons, one per module and no two alike (user 2026-10-28: "think
  // better icons"). Planning and Analytics both drew LineChart before; Sample
  // is a garment-sample module, so a shirt says it faster than a shopping bag.
  LayoutDashboard,
  Star,
  Shirt,
  ClipboardList,
  ChartGantt,
  ShoppingCart,
  Warehouse,
  Factory,
  UsersRound,
  Ship,
  Truck,
  IndianRupee,
  Cable,
  FileChartColumn,
  ChartNoAxesCombined,
  Stamp,
  Database,
  UserCog,
  Headset,
  MessagesSquare,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import type { Module } from "@/lib/auth/types";
import { TeamChat } from "@/components/icons/team-chat";
import { MASTERS_SECTION_ACTIONS } from "@/lib/masters/masters-nav";
import { moduleNavChildren } from "@/lib/nav/module-groups";
import type { NavTint } from "@/lib/nav/tints";
import { REPORTS, reportHref } from "@/lib/reports/catalog";

/** A sub-module link nested under a module. Inherits the parent's `module` permission. */
export interface SubNavItem {
  href: string;
  label: string;
  /** A group's heading icon in the module menu (see `ModuleGroup.icon`). */
  icon?: LucideIcon;
  /** The section's own colour tile (`ModuleGroup.tint`). */
  tint?: NavTint;
  /** A group's own screens, for the sidebar's third level — see
   *  `NavChild` in lib/nav/module-groups.ts for why this exists at all. */
  children?: { href: string; label: string; newUntil?: string }[];
}

export interface NavItem {
  href: string;
  label: string;
  module: Module;
  icon: LucideIcon;
  /** Sub-modules shown as an expandable tree under the module. */
  children?: SubNavItem[];
  /** Kept OFF the rail and the phone bar, but still a module: its routes,
   *  permission and active-module matching are unchanged. */
  hidden?: boolean;
}

/**
 * Primary navigation. Items are filtered by `<module>:view` permission.
 * `children` are sub-modules of the same module (permission inherited) and only
 * ever point at real, navigable routes.
 *
 * **A module lists GROUPS, never a screen that lives under another screen in
 * the same list.** Master Data set the shape — five sub-modules, their entities
 * on the hub pages — and `lib/nav/module-groups.ts` now applies it everywhere
 * else, so `children` here is derived rather than hand-listed. Before that,
 * Purchase showed "Indents" beside "Indent Approval" (a route *under* it),
 * Planning listed 20 screens that are really two families plus strays, and
 * Production / Logistics / Reports each repeated their own module root as their
 * first child — two rows for one page (client 2026-08-07).
 *
 * A module absent from that registry keeps a literal list here, and only one
 * does: Reports, which is derived from the report catalog. Sample (`/sales`)
 * was the other until it was grouped like Orders (2026-10-14).
 */
export const NAV: NavItem[] = [
  { href: "/", label: "Dashboard", module: "dashboard", icon: LayoutDashboard },
  /* FAVOURITES, A MODULE OF ITS OWN (user 2026-11-05: "as module like home, under fav";
     screenshot 4073). The person's one-tap tiles (lib/favorites), in the rail right under
     Home — which is the Dashboard: the rail shortens that one to "Home" (GlobalSidebar
     SHORT), so this could not also be called Home. Same `dashboard` grant: both are the
     landing pages every role is meant to have. */
  { href: "/favourites", label: "Favourites", module: "dashboard", icon: Star },
  {
    // RENAMED "Sales" → "Sample" (client 2026-08-14). The module is the
    // pre-bulk stage — fit samples, size sets, revisions — and the old name
    // read as the bulk selling it hands over TO.
    //
    // THE LABEL MOVED AND THE ROUTES DID NOT, deliberately: `/sales/*` stays,
    // along with the `sales` permission key, the `sales_*` tables and the
    // `Sales*` component names. Renaming the segment would break every deep
    // link and bookmark for a word, and the registry's own standing rule is
    // that naming never moves routes. What changes is what the operator reads —
    // this row, the page titles and the back links.
    //
    // "SQ" IS STILL SALES QUOTE. Document names are not the module name, so
    // `/sales/sq-details` and its wording are untouched.
    href: "/sales",
    label: "Sample",
    module: "sales",
    icon: Shirt,
    // GROUPED LIKE ORDERS since 2026-10-14 — Sample Management · Sample
    // Planning, declared in lib/nav/module-groups.ts. The nine screens' history
    // (Sample Entry 0683, PD Request 0719, Costing 0688, Grouping 0702, the two
    // sample plans 0704, Plan Approval 0718/0720, Revision 0716) is in git; the
    // retired Opportunities / SQ / Pipeline / Catalogue rows keep their URLs.
    children: moduleNavChildren("/sales"),
  },
  {
    href: "/orders",
    label: "Orders",
    module: "orders",
    icon: ClipboardList,
    children: moduleNavChildren("/orders"),
  },
  {
    href: "/purchase",
    label: "Purchase",
    module: "materials_purchase",
    icon: ShoppingCart,
    children: moduleNavChildren("/purchase"),
  },
  // PROCESS (user 2026-11-12): job work at outside processors — Knitting first. Its own row,
  // directly UNDER Purchase (user 2026-11-12: "move process as under purchase"); the knitting screens' `stores` permission.
  {
    href: "/process",
    label: "Process",
    module: "stores",
    icon: Workflow,
    children: moduleNavChildren("/process"),
  },
  // PLANNING directly UNDER Process (user 2026-11-18: "move the planing module under
  // the process module in side bar menu"), the same shape as Process under Purchase.
  // Only the row's position moved: routes, the `planning` permission and its groups stay.
  {
    href: "/planning",
    label: "Planning",
    module: "planning",
    icon: ChartGantt,
    children: moduleNavChildren("/planning"),
  },
  {
    href: "/stores",
    label: "Stores",
    module: "stores",
    icon: Warehouse,
    children: moduleNavChildren("/stores"),
  },
  {
    href: "/production",
    label: "Production",
    module: "production",
    icon: Factory,
    children: moduleNavChildren("/production"),
  },
  // Process Planning module removed — depends on Planning tables, pending rebuild
  {
    href: "/hr",
    label: "HR & Payroll",
    module: "hr_payroll",
    icon: UsersRound,
    children: moduleNavChildren("/hr"),
  },
  {
    href: "/logistics",
    label: "Logistics",
    module: "logistics",
    icon: Ship,
    children: moduleNavChildren("/logistics"),
  },
  {
    // Its own module since 2026-10-29 (user: "move the transport as separate
    // … new menu"). Rooted INSIDE Logistics' path on purpose — `activeModule`
    // takes the longest prefix, so no route moved. Same `logistics` permission.
    href: "/logistics/transport",
    label: "Transport",
    module: "logistics",
    icon: Truck,
    children: moduleNavChildren("/logistics/transport"),
  },
  {
    href: "/finance",
    label: "Finance",
    module: "finance",
    icon: IndianRupee, // was Wallet (user 2026-11-03, rail mock-up): the books are in rupees
    children: moduleNavChildren("/finance"),
  },
  {
    href: "/integration",
    label: "Integration",
    module: "integration",
    icon: Cable,
    children: [{ href: "/integration/tally", label: "Tally Export" }],
  },
  {
    href: "/reports",
    label: "Reports",
    module: "reports",
    icon: FileChartColumn,
    // Derived from the catalog so a new report can never appear in the landing
    // grid but go missing from the nav (they used to be two hand-edited lists).
    // No "All Reports" child: the module label already navigates to /reports,
    // so it was a second sidebar row pointing at the page the first one opens.
    children: REPORTS.map((r) => ({ href: reportHref(r), label: r.label })),
  },
  {
    href: "/analytics",
    label: "Analytics",
    module: "reports",
    icon: ChartNoAxesCombined,
    /* ONE BOARD PER QUESTION (Phase 1, user 2026-11-05). The module row opens the
       Overview, so it is not repeated as a child. Each board also needs the screen
       its figures come from (lib/analytics/sources.ts). */
    children: [
      { href: "/analytics/orders", label: "Orders & Buyers" },
      { href: "/analytics/profitability", label: "Profitability" },
      { href: "/analytics/purchase", label: "Purchase & Vendors" },
      { href: "/analytics/stock", label: "Stock" },
      { href: "/analytics/delivery", label: "Delivery & T&A" },
      { href: "/analytics/samples", label: "Samples & Enquiries" },
      { href: "/analytics/people", label: "People & Workplace" },
    ],
  },
  {
    /* APPROVALS — the engine's own two screens (0500–0503).
       TWO ROWS, NOT ONE PER WORKFLOW. The queue is deliberately cross-module —
       one place to see everything waiting on you, rather than four inboxes to
       remember to check — so it belongs beside Analytics as its own module
       rather than repeated under Orders and Purchase.
       `Approval Flows` is the admin half and is a sub-module of it, which is the
       "two levels in the sidebar, the third on the page" shape: it lives at
       /approvals/flows, genuinely beneath the row above it. */
    href: "/approvals",
    label: "Approvals",
    module: "approvals",
    icon: Stamp, // was BadgeCheck (user 2026-11-03): approving is signing off
    // Its Flows child MOVED to Administration ▸ System ▸ Approval Settings (2026-11-24).
    // HIDDEN FOR NOW (user 2026-11-06): the queue is worked from Pulse ▸ My
    // Approvals (/comms/approvals). /approvals and /approvals/flows keep their URLs.
    hidden: true,
  },
  {
    href: "/resolve",
    label: "Help & Repairs", // was "Resolve Hub" (user 2026-10-28: simple English)
    module: "resolve",
    icon: Headset,
    children: moduleNavChildren("/resolve"),
  },
  {
    /* COMMUNICATION HUB (0737, doc/slack.md/slack §4). The root IS a screen —
       Messages — like /approvals, so its children are the hub's other views
       and genuinely live beneath it. Gated by `communication:view`, which 0737
       grants to every role that existed when it ran. Notifications joined in
       phase 4 (0746) and My Approvals in phase 5 (the existing inbox, reused). */
    href: "/comms",
    label: "Pulse", // was "Chats" (user 2026-10-27)
    module: "communication",
    icon: TeamChat, // "Team chat", option F of "Pulse Icon Options" (user 2026-11-13); was MessageCircleMore, before that MessagesSquare
    /* ONE "COLLABORATION" CAPTION HOLDING THE HUB'S FOUR VIEWS (user 2026-10-26:
       "community kulla message channel search saved ithalam venum" — and no
       Order / Sample under it). A group, so ContextSidebar draws it as one
       captioned block; Messages is listed in it because the menu hides the
       module's own root row, which would otherwise leave the conversation list
       reachable only from the rail. */
    /* THREE HEADINGS, NO HUDDLE FOLD (user 2026-11-04, screenshot 122358):
       Messages · My Approvals · Channels. The "Huddle" fold held ONE row, and
       that row was named "Pulse" like the module above it, so the menu said
       Pulse twice and folded a single screen. Each child is now a link WITH an
       icon, which ContextSidebar draws as a heading, level with the Channels
       fold it appends last. /comms/community keeps its route; it was only
       ever the fold's key here.
       My Approvals left Huddle the same day: approving a document is not a
       conversation. It is the EXISTING approval inbox rendered inside the hub
       (phase 5); /approvals stays where it is for everyone who uses it there.
       No "Channels" row (user 2026-10-29: duplicate) — the fold lists them and
       its "Browse channels" opens /comms/channels. Search / Saved /
       Notifications / People / Settings rows removed (user 2026-11-02); their
       routes stay. */
    children: [
      { href: "/comms", label: "Messages", icon: MessagesSquare },
      { href: "/comms/approvals", label: "My Approvals", icon: Stamp },
    ],
  },
  {
    href: "/masters",
    label: "Master Data",
    module: "masters",
    icon: Database,
    children: [
      { href: "/masters/materials", label: "Materials" },
      { href: "/masters/associates", label: "Associates" },
      { href: "/masters/hr", label: "HR" },
      { href: "/masters/currencies", label: "Currencies" },
      { href: "/masters/gst", label: "GST" },
      // Restored 2026-08-12 — see the block comment on the `system` entry in
      // `lib/masters/submodules.ts`. Master Data's children are a literal here
      // rather than derived from SUBMODULES, so a new sub-module needs BOTH
      // edits; everything else (the hub page, the entity route, nav search and
      // the mobile ＋ actions) comes off that one registry.
      { href: "/masters/system", label: "System" },
    ],
  },
  {
    href: "/admin",
    label: "Administration",
    module: "system_admin",
    icon: UserCog, // was ShieldCheck (user 2026-11-03): users, roles and units, not security
    children: moduleNavChildren("/admin"),
  },
];

/**
 * Create/quick actions per section route (keyed by `href`; first entry is the
 * primary action). Powers the mobile "peek sheet" nav — the ＋ button fires the
 * primary action, and the launcher lists all of them under "Quick actions".
 * A section with no entry here simply shows no create affordance.
 * Kept as a flat map (not nested in NAV) so it's trivial to extend per section.
 */
export const SECTION_ACTIONS: Record<string, string[]> = {
  // The hub's ＋ opens New message (`useCreateIntent` in comms-shell.tsx, which
  // sits in the layout, so every /comms route answers it).
  "/comms": ["New Message"],
  // The ＋ quick action opens a new Sample Entry via `?new=1` (`useCreateIntent`
  // in sample-entry-screen.tsx). It replaced "New Opportunity" on 2026-10-06:
  // the opportunity quick-add and its `/sales` pipeline now redirect here.
  "/sales": ["New Sample Entry"],
  "/sales/sample-entry": ["New Sample Entry"],
  "/sales/sample-costing": ["New Sample Costing"],
  "/sales/quotes": ["Prepare Quote"],

  // The module ROOT's entry, which `sectionActions` falls back to for every
  // Orders route without a key of its own — so it stays even though `/orders`
  // itself is now a card index with nothing to create on it.
  "/orders": ["New Order", "Import Orders", "Export List"],
  // The All Orders register, which is where those actions actually land since
  // it moved off the module root (2026-08-13).
  "/orders/all": ["New Order", "Import Orders", "Export List"],
  "/orders/styles": ["New Style"],
  "/orders/internal-work-orders": ["New Work Order"],
  // The ENTRY door. Named for what the screen IS, not for the table it writes.
  "/orders/garment-orders": ["New Garment Order"],
  // The AMEND door — same screen, and it deliberately cannot create: a "New"
  // here would mint a second `sales_orders` row for an operator who meant to
  // correct the first (see `openAdd` in the screen). So the action opens the
  // list rather than a form.
  //
  // A KEY, NOT A DELETION. `mobile-nav` falls back to `New ${singularize(label)}`
  // for a href with no entry, so removing this would re-invent the exact
  // "New Order Amendment" button the guard refuses to honour.
  "/orders/amendments": ["Find Order to Amend"],
  "/orders/process-amendments": ["New Amendment"],
  // Advised Items landing is an accepted-order selector (no create form);
  // create happens on the per-order editor's "New advised item" button.
  "/orders/packing-advice": ["New Packing Advice"],
  "/orders/cancellations": ["New Cancellation"],
  "/orders/completions": ["New Completion"],
  "/orders/ta-masters": ["New TA Activity"],
  "/orders/ta-department-assign": ["New Assignment"],
  "/orders/ta-user-rights": ["Configure Rights"],
  "/orders/ta-style": ["New TA Style"],
  "/orders/ta-plan": ["New TA Plan"],
  "/orders/ta-completion": ["New TA Completion"],

  "/purchase/rfq": ["New RFQ"],
  "/purchase/grn": ["New GRN"],
  "/purchase/dc": ["New Delivery Challan"],

  "/purchase/opening-stock": ["New Opening Stock", "Import"],
  "/purchase/requisitions": ["New MRS"],
  "/purchase/vendor-returns": ["New Return"],
  "/purchase/csp-receipts": ["New CSP Receipt"],

  "/hr/workers": ["New Worker", "Bulk Import"],
  "/hr/staff": ["New Staff"],
  "/hr/contractors": ["New Contractor"],
  "/hr/attendance": ["Mark Attendance"],
  "/hr/piece-records": ["New Piece Record"],
  "/hr/payroll": ["New Payroll Run"],
  "/hr/payslip": ["Generate"],

  "/logistics": ["New Shipment"],
  "/logistics/proforma": ["New Proforma Invoice"],
  "/logistics/lc": ["New Letter of Credit"],
  "/logistics/epcg": ["New EPCG Declaration"],

  "/finance/payables": ["New Bill"],
  "/finance/receivables": ["New Invoice", "Record Receipt"],
  "/finance/ledger": ["New Journal"],
  "/finance/notes": ["New Note"],
  "/finance/pnl": ["Export"],

  "/integration/tally": ["Run Export"],

  // "/admin/users" has no ＋ action: logins come only from the HR Employee
  // master (Send welcome mail on the employee's row), never a blank form.
  "/admin/access-control": ["New Role"],

  // Masters entity pages — generated from the same registries the hub pages
  // render from, so new masters get their ＋ action automatically.
  ...MASTERS_SECTION_ACTIONS,
};

/** Actions for a route, falling back to the module root if the section has none. */
export function sectionActions(sectionHref?: string, moduleHref?: string): string[] {
  if (sectionHref && SECTION_ACTIONS[sectionHref]) return SECTION_ACTIONS[sectionHref];
  if (moduleHref && SECTION_ACTIONS[moduleHref]) return SECTION_ACTIONS[moduleHref];
  return [];
}
