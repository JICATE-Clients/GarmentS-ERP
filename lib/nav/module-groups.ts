import {
  Activity,
  Archive,
  ArchiveX,
  ArrowDownToLine,
  ArrowRightLeft,
  BadgeIndianRupee,
  Banknote,
  BookOpen,
  Boxes,
  ClipboardList,
  Briefcase,
  TrendingUp,
  Building2,
  CalendarClock,
  CalendarOff,
  CalendarRange,
  ChartColumn,
  ClipboardPen,
  Clock,
  Cog,
  FileText,
  Gauge,
  Hammer,
  HardDrive,
  Landmark,
  LayoutDashboard,
  Layers,
  LifeBuoy,
  ListTree,
  PackageCheck,
  PackageOpen,
  Presentation,
  Receipt,
  Ruler,
  Scale,
  ShieldAlert,
  Scissors,
  Server,
  Settings,
  ShoppingBag,
  Tags,
  Truck,
  UserCog,
  Users,
  UserCheck,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { Module } from "@/lib/auth/types";
import type { NavTint } from "./tints";

/**
 * Module → sub-module grouping for the sidebar, and the source the group hub
 * pages render from.
 *
 * ## Why this file exists
 *
 * The sidebar used to list every leaf screen of a module as a flat `children`
 * array, so a sub-module and its own child sat at the same level as equals.
 * Purchase showed "Indents" and "Indent Approval" side by side even though the
 * second is a route *under* the first; Planning listed 20 screens that are
 * really two families (6 BOM, 6 PPM) plus strays; Production, Logistics and
 * Reports each repeated their own module root as their first child, so two
 * sidebar rows pointed at one page (client 2026-08-07).
 *
 * Master Data never had the problem: it lists five SUB-MODULES (Materials,
 * Associates, HR, Currencies, GST) and the entities live on those hub pages.
 * This file applies that shape to every other module.
 *
 * ## The one rule
 *
 * A module's sidebar shows GROUPS and STANDALONE SCREENS — never a screen that
 * lives under another screen in the same list. Two levels in the sidebar, the
 * third on the page, exactly as `/masters` does it.
 *
 * ## One declaration, two readers
 *
 * `components/shell/nav.ts` derives its `children` from here, and each group's
 * hub page renders its cards from here. That is deliberate, and it is the same
 * lesson `lib/reports/catalog.ts` already records: the nav list and the landing
 * grid used to be two hand-edited literals that nothing kept in sync, so a new
 * screen routinely appeared in one and went missing from the other.
 *
 * ## Routes are NOT moved
 *
 * A group's `children` point at the leaf routes that already exist. Grouping is
 * a navigation concern; re-parenting `/planning/fabric-bom` under
 * `/planning/bom/fabric` would break every deep link, bookmark and redirect in
 * the app for no gain. A group slug is a NEW route that only ever renders tiles.
 *
 * ## Why the hubs are static pages, not one `[group]` route per module
 *
 * Four modules already own a dynamic segment at exactly this level —
 * `/orders/[orderId]`, `/stores/[storeId]`, `/sales/[opportunityId]`,
 * `/logistics/[shipmentId]`. Next.js refuses two different slug names for the
 * same dynamic path, so a generic `[group]` route beside them is a build error,
 * not a style choice.
 */

/** A leaf screen inside a group. Points at a route that already exists. */
export interface GroupChild {
  href: string;
  label: string;
  description: string;
  /**
   * A green "New" tag on this screen's sidebar row until the given date
   * (`YYYY-MM-DD`, inclusive), then it goes by itself (Sarvam sidebar review,
   * user 2026-10-29, https://claude.ai/artifact/EgufM8nybBmMcZ3LcvHV4H). A date
   * and never a boolean: a "new" flag nobody remembers to clear is how every
   * row ends up tagged New.
   */
  newUntil?: string;
  /**
   * A CARD on this hub whose sidebar ROW lives somewhere else — another group,
   * or (for a module root) the module row itself. `owningNavHref` and
   * `moduleLeafItems` both skip it here, so exactly ONE row owns the route and
   * the screen is offered to nav search exactly once.
   *
   * This is how a sub-module lists a screen its work depends on without
   * claiming it: Amendments shows Order Amendment, because raising one is
   * amendment work — but the ROW is Order Entry ▸ Garment Order, since that one
   * screen is where a garment order is entered in the first place.
   *
   * That example ran the other way round until 2026-08-11, and the reversal is
   * the point: which group owns the row is a claim about what the screen IS,
   * and it moved when the answer did. The flag is what let it move without the
   * screen leaving the flow group beside the other three amendment screens.
   */
  cardOnly?: boolean;
  /**
   * WHY THIS CARD CANNOT BE WORKED ON. Two different facts, and conflating them
   * is what made the second one invisible for months:
   *
   * - `todo` — NOT BUILT YET. No route, no code. The card goes dashed and reads
   *   "Not set up yet". Master Data has had this since it was written
   *   (`SubChild`'s `todo` type) and every other hub had to say it in prose
   *   instead, so a placeholder screen looked exactly like a working one until
   *   it was clicked.
   *
   * - `unavailable` — BUILT, BUT ITS TABLE IS NOT IN THIS DATABASE. The route
   *   exists, the list page and the [id] detail and hundreds of lines of
   *   actions are all there; the schema behind them is not. This is the exact
   *   INVERSE of `todo` and the check asserts it that way, which is why one
   *   flag could never carry both.
   *
   * The second state exists because 21 of these cards were in it and nothing
   * said so (audit 2026-08-08): every service ends `return (data ?? [])`, so
   * PostgREST's "relation does not exist" is swallowed and the operator gets a
   * clean, empty, finished-looking table. 20 are the Planning module, whose
   * tables `0332_drop_planning_module` removed; the 21st is Orders ▸ TA Plan,
   * hiding inside an otherwise healthy group.
   *
   * BOTH carry no count, for the same reason: `0` is a claim — "nothing here
   * yet, click to add" — and neither a missing screen nor a missing table is
   * making it. A confident `0` on a screen that cannot save is a more
   * convincing lie than no number at all.
   */
  status?: "todo" | "unavailable";
  /**
   * Why an `unavailable` card cannot be used, in the operator's words. Shown
   * instead of `description`, because a description describes a screen that
   * works. Required in practice — a greyed card with no reason is the silent
   * failure this state exists to end — but optional in the type so the check,
   * not the compiler, reports it with a message worth reading.
   */
  unavailableNote?: string;
  /**
   * OWNED BY ANOTHER MODULE — shown with ↗. A group's children are normally
   * routes inside the same module, so this is deliberately rare: it marks the
   * card that takes the operator OUT of the module they are working in.
   *
   * It is not a decoration for "opens something else". `/orders/ta` once passed
   * `external` on all six of its own siblings, which made the glyph mean
   * nothing. A card that opens another HUB of the same module is a different
   * state entirely and is derived by `groupAtRoute` below — never flagged here.
   */
  external?: boolean;
  // There is deliberately NO `countKey` here, and this note is what stops one
  // being added back. The record counts (`lib/nav/hub-counts.ts`) key on the
  // card's OWN href, via the declared `href → table` literal in
  // `lib/nav/hub-count-map.ts` — so a key on the child would be a SECOND place
  // to state one fact, which is the exact failure this file's header records
  // about the nav list and the landing grid. It would also let a card listed in
  // two groups (nine hrefs are) name two different tables for one screen, and a
  // field nothing reads is dead config that reads as live: set it and no number
  // appears, with nothing to say why.
}

/** A sub-module: one sidebar row, one hub page, many leaf screens. */
export interface ModuleGroup {
  kind: "group";
  /** Route segment under the module — the hub page's own route. */
  slug: string;
  label: string;
  /**
   * The group heading's icon in the module menu, drawn in the module's colour
   * (sidebar plan A, user 2026-10-28,
   * https://claude.ai/artifact/EM8N82rVGzbKtJLhtrLaRS). REQUIRED so a new
   * group cannot ship as the one bare heading in its column. Groups only —
   * the screens under them stay text, per the client's 2026-09-16 "it looks
   * much icons".
   */
  icon: LucideIcon;
  /** The section's own colour tile in the sidebar (lib/nav/tints.ts); absent = grey. */
  tint?: NavTint;
  description: string;
  /**
   * NO SIDEBAR ROW, but everything else about the group stays live.
   *
   * `moduleNavChildren` is the only reader that honours this, so the hub page
   * still renders at its own URL, `findGroup` still resolves it, and its cards
   * still work. Only the row disappears.
   *
   * SAFE EXACTLY WHEN EVERY CHILD IS `cardOnly`. Those children are owned by
   * another group's row, so hiding this one strands nothing — it is the precise
   * inverse of what made restoring Garment Orders cheap ("it adds exactly ONE
   * sidebar row, and not one screen changes owner"). Hide a group whose
   * children are NOT cardOnly and those screens lose their only row; the nav
   * check's orphan assertion is what would catch it.
   *
   * Preferred over commenting the block out, which is what "we may need it
   * again" usually becomes: a commented registry entry stops being
   * type-checked, and its routes stop being asserted, so it rots silently.
   */
  hidden?: boolean;
  /**
   * PROVISIONAL — the grouping or its screens are still being settled, so the
   * hub's `note` renders amber rather than as a neutral aside. Same two fields
   * `SubmoduleDef` already carries in `lib/masters/submodules.ts`, spelled the
   * same way, because a hub that explains itself differently from the Master
   * Data hubs is the drift this whole registry exists to stop.
   */
  status?: "provisional";
  /** Banner text above the cards. Renders neutral on its own, amber when
   *  `status` is "provisional". A group with no note shows no banner. */
  note?: string;
  children: GroupChild[];
}

/** A leaf screen with no siblings worth grouping — stays a direct sidebar row. */
export interface ModuleLink {
  kind: "link";
  href: string;
  label: string;
  /**
   * Draws the row as a HEADING — the group headings' icon slot and weight —
   * instead of a plain screen row (user 2026-10-30: "dashboard also should
   * look same like other headings"). For a link that stands at the same level
   * as the groups beside it, such as a module's Dashboard.
   */
  icon?: LucideIcon;
  /** The section's own colour tile in the sidebar (lib/nav/tints.ts); absent = grey. */
  tint?: NavTint;
  /**
   * BUILT, BUT ITS TABLE IS NOT IN THIS DATABASE — the same flag a `GroupChild`
   * carries, and it is here because its absence let one screen lie.
   *
   * `/planning/budgets` is a standalone link, so it was the one Planning entry
   * that could not be marked while its 25 siblings all were — and
   * `hub-count-map.ts` had already recorded it as unavailable. It therefore
   * presented as a working screen over a table 0332 dropped.
   *
   * A `link` has no `todo` state on purpose: a route that does not exist yet has
   * no business being a sidebar row of its own.
   */
  /**
   * THE ROW TAKES THE MODULE GRANT, NOT A SCREEN TICK OF ITS OWN — a module's Overview
   * (user 2026-11-06). Every card on it is already gated by the screen its figures come
   * from (`canViewHref` in `lib/analytics/sources.ts`), so the page itself shows nobody
   * anything they could not open, and a role granted screen by screen keeps its landing
   * page without a new tick.
   *
   * NO LONGER KEPT OUT OF THE PERMISSION TREE (user 2026-11-13: "I built the overview
   * page, not added — why"). `buildScreenCatalog` used to skip these rows, so an
   * Overview could not be given or taken away on Roles & Permissions or Users. It is
   * an ordinary screen there now; the flag is kept as the record of what the row is.
   */
  moduleGrant?: true;
  status?: "unavailable";
  /** Why it cannot be used, in the operator's words. Same contract as
   *  `GroupChild.unavailableNote` — required in practice, optional in the type
   *  so the check reports it with a message worth reading. */
  unavailableNote?: string;
}

export type ModuleEntry = ModuleGroup | ModuleLink;

export interface ModuleGrouping {
  /** Module label, held here so a hub page can render its breadcrumb without
   *  importing `nav.ts` — which imports this file, and would be a cycle. */
  label: string;
  /**
   * One line under the title on the module's own landing page (`ModuleHub`).
   *
   * Optional because the sidebar never showed one and most modules have not
   * been given one yet; `ModuleHub` falls back to a count of sub-modules rather
   * than inventing a sentence, since a made-up summary on a landing page is the
   * drift the hand-written grids were already in.
   */
  description?: string;
  /** Permission key for `requirePermission` on the hub page. */
  module: Module;
  entries: ModuleEntry[];
}

/**
 * Keyed by module href. A module absent from this map keeps whatever `children`
 * `nav.ts` declares for it — Sales already lists five sub-modules and needed no
 * regrouping, Analytics has no children at all.
 */
export const MODULE_GROUPS: Record<string, ModuleGrouping> = {
  // The seven groups below follow the legacy RP-Software 14-step order flow.
  //
  // They replace an earlier three-group cut whose "Order Entry" listed
  // `/orders/garment-orders` as a leaf — a route that was itself a 14-card hub,
  // duplicating `/orders` (same title, and its own "All Orders" card pointed
  // back there). So the operator clicked a sidebar row, got cards, clicked a
  // card, got the same cards again, and the third click returned them to the
  // start; its 14 screens were meanwhile in no sidebar row and no search result
  // (client 2026-08-08). A leaf is a SCREEN — assertion 8 in
  // `scripts/check-module-groups.mts` now enforces that, because every other
  // assertion passed while this shipped.
  //
  // NOTE the Amendments group's slug is `changes`, not `amendments`:
  // `/orders/amendments` is one of its own children, so a hub at that path
  // would both collide on disk and put a row beneath another row.
  "/orders": {
    label: "Orders",
    module: "orders",
    description:
      "The garment order flow — styles and BOMs, entry, amendments, confirmation, execution and closure",
    entries: [
      // OVERVIEW — FIRST (user 2026-11-06: "add an overview page in sidebar"). The module's
      // landing page: the sentence, the strip, the picture and what needs doing
      // (plan https://claude.ai/artifact/5e8SGWe8DPHC7Ua2fQyaiW). Opens only from this row since 2026-11-28;
      // a bare `/orders` is a quiet page.
      { kind: "link", href: "/orders/overview", label: "Overview", icon: LayoutDashboard, moduleGrant: true },
      // THE LEGACY 14-STEP GARMENT ORDERS HUB IS GONE (client 2026-08-13).
      //
      // It was restored as a group on 2026-08-08, hidden from the sidebar on
      // 08-10, and retired here. Each step is the same objection getting
      // sharper: it carded ten screens that the flow groups below already own,
      // so it was a second way in rather than a home. Hiding it removed the
      // row and left the page; this removes the page.
      //
      // What settled it was the operator's rule for the whole menu — a
      // sub-module lists ITS OWN children and nothing borrowed. This hub had no
      // children of its own at all: every one of its nine was `cardOnly`. It
      // was nine tenths of every `cardOnly` card in the app, and deleting it
      // leaves exactly one (Amendments ▸ Order Amendment, below, which now has
      // a route of its own and no longer needs the flag either — so the count
      // is zero).
      //
      // Its ROUTE is not gone. `/orders/garment-orders` is the Garment Order
      // ENTRY screen now — the name operators have used for that screen for
      // years, freed by this deletion. So `OLD_NAV_LEAVES` still finds it
      // reachable and no `REDIRECTED` entry is needed; check:nav asserts that.
      //
      // It also closes a latent bug. `owningNavHref` does not filter `hidden`,
      // so this group could win the sidebar highlight for a row that was never
      // rendered — the operator lands on a screen and nothing lights up.
      // THE CLIENT'S SIX-STEP SETUP, IN ONE ROW (client 2026-08-14).
      //
      // The legacy nine-step process is now six, and all six are declared here
      // in step order rather than scattered across three sub-modules. Before
      // this, Style was the group's ONLY child while steps 2 and 3 sat under
      // "Order Entry", step 4 under "Order Execution", and steps 5 and 6 in
      // Planning — so the flow the operator is taught existed nowhere in the
      // menu, and the row named after it held one screen.
      //
      // THE STEPS MOVED TWICE SINCE THEY WERE LAST WRITTEN DOWN, and both times
      // the change was in the tail. All three lists are the client's; the last
      // supersedes, and keeping the earlier two here is what makes a fourth
      // revision readable as a revision rather than as a correction:
      //
      //   08-10  Style · Order Entry · Material BOM · Fabric BOM · Budget ·
      //          Budget Approval
      //   08-14  … Garment Process Plan · Fabric Plan · Budgeting, with Prepare
      //          and Approve collapsed into the last one
      //   08-17  … Fabric BOM · Fabric Plan · Budgeting · Approval — the BOM is
      //          back and is a step of its own, and Approve is uncollapsed
      //   08-17b Garment Process Plan comes OUT: "only 7 are needed"
      //   08-25  STYLE comes out of the MENU — "we add this in garment order so
      //          only hide it from ui". The step is not deleted, it MOVED INTO
      //          THE SCREEN BELOW IT: 0457 / 0461 put the Style master's own
      //          fields, its components child and its coordinates onto the order
      //          line, and sizes had been there since 0407. A step that is now
      //          the first section of step 1 is not a step of its own.
      //   09-03  FABRIC PLAN comes out of the MENU, and CAD MARKERS with it
      //          ("hide the fabric plan and cad markers from Order Management").
      //          Both are children of `retired` — off the menu, still on the
      //          URL, still in the palette. This is the 08-25 shape, not the
      //          08-17b one: Garment Process Plan LEFT the flow and kept a row
      //          under Order Execution, whereas these two keep no row at all.
      //
      // SO IT IS FIVE STEPS: Order Entry · Material BOM · Fabric BOM ·
      // Budgeting · Approval.
      //
      // AND THE `description` HAS TO MOVE WITH THE COUNT. It is rendered — the
      // sidebar row's tooltip and the hub's own subtitle both print it — so
      // "the six steps a bulk order passes through" over five cards is the
      // stated-vs-shown failure this repo keeps paying for, in the one sentence
      // an operator reads before choosing where to click. The count is never
      // the claim (see below); the sequence is. When the sequence changes,
      // change the number to match the sequence — never the reverse.
      //
      // THE SCREEN IS NOT GONE, and this is the same distinction the 08-14
      // menu change already drew: it is a child of `retired` at the bottom of
      // this table — off the menu, still on the URL, still in the command
      // palette. That last part is load-bearing here in a way it was not for
      // Pack Ratios: `garment_styles` is still read in ten places, the order
      // line's Style picker is `required` ("a line with no style is not a
      // line") and it has no quick-create, so the palette is the only remaining
      // route to making the row an order cannot save without.
      //
      // THE COUNT HAS NEVER BEEN THE CLIENT'S CLAIM — the sequence is. The 08-14
      // list read as six only because Fabric BOM had gone missing under Fabric
      // Plan's name; adding the BOM back made it eight; and the client's answer
      // to eight was to drop the one entry that is not a step every order must
      // pass through. Do not "restore" a step to make a number match a heading
      // somewhere: read the sequence, and change the heading.
      //
      // "ORDER ENTRY" IS A CARD HERE, NOT A ROW. That group is dissolved — its
      // register became a standalone row (below), its two flow screens are the
      // first two steps, and its three legacy screens are retired at the bottom of this
      // table. Cross-listing the steps as `cardOnly` instead was the alternative
      // and is the shape that was already deleted once: the 14-step Garment
      // Orders hub went on 2026-08-13 precisely because every one of its nine
      // children was borrowed, so it was a second way in rather than a home.
      // "ORDER SETUP" WAS RENAMED "ORDER PREPARATION" ON 2026-08-25 (client),
      // and the reason is that Style leaving made the old name false.
      //
      // "Setup" MEANS CONFIGURATION IN THIS APP, and it means it consistently:
      // Stores ▸ Stock Setup, Finance ▸ Chart & Setup, HR ▸ Compliance & Setup
      // are all master/config rows. This group was named that way when its step 1
      // was the Style MASTER — so the label was accurate. With Style gone every
      // card here acts on ONE LIVE ORDER: raise it, work out what it needs
      // (Material BOM, CAD, Fabric BOM, Fabric Plan), cost it, get the budget
      // approved. Nothing in it configures anything, so the word now sends the
      // operator looking for settings and offers them an order.
      //
      // PREPARATION · EXECUTION · CLOSURE is the series it joins, and three of
      // its five siblings are already lifecycle phases. That is what picked this
      // name over the more obvious "Order Planning": there is a whole PLANNING
      // MODULE two rows down the sidebar, whose own rows are Bill of Materials,
      // Fabric Planning and Budgets — the same three words this group's cards
      // use. A row named "Order Planning" sitting above it would read as that
      // module's order-scoped half, which is exactly what it is not.
      //
      // THE SLUG STAYS `setup`, so the URL is still /orders/setup. A label is a
      // name and a slug is an address: renaming the address breaks every deep
      // link and bookmark, moves the hub page on disk, and buys nothing an
      // operator can see. The registry already carries this split deliberately —
      // the Amendments group's slug is `changes` — and `owningNavHref`,
      // `backTarget` and nav search all read the LABEL, so the rename reaches
      // every surface without touching a route.
      //
      // AND "ORDER PREPARATION" BECAME "ORDER MANAGEMENT" ON 2026-08-28
      // (client). The reasoning above is unchanged and still rules out
      // "Order Setup" and "Order Planning"; what the client picked instead is
      // the wider word, because the group no longer only PREPARES an order —
      // Approval closes the loop on it, and the row is where an operator goes
      // for the order itself rather than for one phase of its life. The slug
      // stays `setup` for the same reason it survived the last rename: a label
      // is a name, a slug is an address.
      //
      // A RENAME IS NEVER JUST THE REGISTRY. Every ▸ path written in prose
      // names this row by hand and the registry cannot reach a string — that is
      // the whole reason `npm run check:nav-paths` exists. Run it after
      // touching this label, and fix the WORDING to match the registry rather
      // than the reverse.
      {
        kind: "group",
        slug: "setup",
        label: "Order Management",
        icon: ClipboardPen,
        description:
          "Order entry to approved budget — the five steps a bulk order passes through",
        // Colour Cards was the other half of this group and was removed with its
        // routes and service (client, 2026-08-11): the screen had no rows, its
        // only consumer was the Garment Order colour picker, and that picker is
        // now free text. The `color_cards` / `color_card_colors` TABLES are
        // deliberately left in place — dropping an Orders screen's tables is the
        // 0332 mistake this repo has already spent a session repairing, and
        // empty tables cost nothing to keep.
        children: [
          // STYLE WAS STEP 1 UNTIL 2026-08-25 and is now a child of `retired`.
          // The garment's DNA — coordinates, components, structures — is entered
          // on the order line itself (0457 / 0461), so the card here would open
          // a second place to state what step 1 already states.
          //
          // 1 · ORDER ENTRY — THE SCREEN AN ORDER IS ACTUALLY ENTERED ON.
          //
          // Its row sat under Amendments until 2026-08-11, labelled "Order
          // Amendment", because that is the document it writes — while Order
          // Entry's first child was `/orders`, an eight-field generic scaffold.
          // So the row named Order Entry opened a stand-in and the real legacy
          // screen (the SCNo · Date · Initiated · Type · Customer … header and
          // the ten section rail, dictated tab by tab on 2026-08-10) was filed
          // under a name that says it CHANGES an order rather than raises one.
          //
          // MOVING THE ROW FIXED HALF OF IT. The route was still
          // `/orders/amendments`, so entering a fresh order meant walking a URL
          // that says amendment — and the screen said both at once, "New
          // Garment Order" at the top and "Save amendment" at the bottom. The
          // menu papered over it by listing the one route twice under two
          // labels, which is the shape a wrong name always takes.
          //
          // So the ENTRY screen took a route that means entry (client
          // 2026-08-13), and `/orders/amendments` kept its name and became what
          // it says: the amend door, below. `createAmendment` mints a NEW
          // sales_orders row — this is where an order is raised.
          //
          // THE LABEL IS THE STEP NAME NOW. It read "Garment Order" while its
          // group was "Order Entry"; with the group gone the card has to carry
          // the step, or the operator's entry step has no row and no card
          // bearing its name (it was step 2 then, and is step 1 since Style left
          // the list on 08-25 — which is why the sentence no longer names a
          // number). The route still says `garment-orders`, which is the name
          // operators have used for the screen for years.
          { href: "/orders/garment-orders", label: "Order Entry", description: "Raise a garment order — buyer PO, styles, colours, prices, packing, quantities and logistics" },
          // 2 · MATERIAL BOM — and it belongs beside the order it plans for, not
          // under Amendments where it sat until 2026-08-13.
          //
          // It moved for the reason the card above did. The screen plans an
          // order's material FOR THE FIRST TIME more often than it revises one:
          // `material_bom_amendments` (0265) has no link to a prior BOM — no
          // base id, no parent, no revision column, only `sales_order_id` — and
          // Approve Amendment does not look at it. A screen filed under
          // Amendments that mostly does first-time entry is the same mis-filing
          // the Garment Order had, one door along.
          //
          // Amending a BOM needs no second row: `bomStatus`'s `recalculate`
          // state (status.ts) already means "the order moved since this was
          // computed", so the work queue surfaces the revision work in place. A
          // route filtered to one status would be a filter dressed as a screen —
          // unlike the Garment Order, where the two doors exist because one
          // MINTS A NEW `sales_orders` ROW and the other must not.
          //
          // THE ROUTE WAS RENAMED ON 2026-08-19 (client: "the routing also is
          // wrong — the Material BOM, this one is new, not an amendment"). It
          // had said `material-bom-amendment` since 0265, after the TABLE rather
          // than after the work: the screen has one door and no amend mode, and
          // the revision case is `bomStatus`'s `recalculate` state in place.
          //
          // The old URL answers as a `redirect()` and is declared in `REDIRECTED`
          // in scripts/check-module-groups.mts, which asserts the pair. The lib
          // folder and the `material_bom_amendments` table keep their names —
          // an import sweep and a migration with nothing user-visible at the end.
          { href: "/orders/material-bom", label: "Accessories Plan", description: "Plan every sewing and packing accessory a confirmed order needs, and how much of each" },
          // GARMENT PROCESS PLAN WAS STEP 4 AND IS NOT A STEP (client
          // 2026-08-17, second pass: "only 7 are needed").
          //
          // IT IS NOT DELETED AND ITS URL IS UNCHANGED. `/orders/garment-processes`
          // still works, still opens from search, and now takes its sidebar ROW
          // under Order Execution — where it had been listed as a `cardOnly` card
          // all along, because running a process plan is execution work. Leaving
          // the flag on would have orphaned the screen: `cardOnly` means "the row
          // lives elsewhere", and after this edit there was no elsewhere.
          // check:nav asserts exactly that, which is what makes the pair of edits
          // one change rather than two.
          //
          // The 08-14 list added it to the flow and this one removes it, and
          // both are the client's. What that leaves is doc/orders-six-step.md's
          // original position, arrived at from the other direction: "leaving the
          // numbered flow is not deletion… it stops being a step every order must
          // pass through and becomes optional, which is what 'reduce the number
          // of entries' means".
          //
          // 3 · FABRIC BOM — AND IT WAS MISSING UNDER ANOTHER NAME (client
          // 2026-08-17).
          //
          // The tail of this list used to be two cross-module cards pointing
          // into Planning, and the first of them was labelled **Fabric Plan**
          // while its href was `/planning/fabric-bom` — the Fabric BOM screen.
          // So the step the client asks for by name had no card, and the card
          // that stood in its place named a different step. The mislabel is why
          // it read as complete: six cards, six steps, one of them wrong.
          //
          // FABRIC BOM AND FABRIC PLAN ARE TWO STEPS, not one screen seen twice.
          // The BOM says what fabric each component of each colour needs and how
          // much; the plan says how that fabric is sourced and processed. The
          // client's 08-10 list (doc/orders-six-step.md) had only the BOM, so
          // this is the newer statement and supersedes — the same way that list
          // superseded the one before it.
          //
          // THESE FOUR ARE `todo`, NOT `unavailable`, and the difference is the
          // whole point of having two flags. `unavailable` claims a screen is
          // BUILT and only its table is missing, which was true of the Planning
          // pair — but Planning is not where these are being built. `0332`
          // dropped that module as "built from generic ERP patterns instead of
          // the VB.NET source of truth", so pointing a step of the client's flow
          // at one of its screens offers the operator the exact code that
          // migration rejected. Each of these is an ORDERS route that does not
          // exist yet, and assertion 10 in `scripts/check-module-groups.mts`
          // holds that both ways: a `todo` card whose `page.tsx` appears becomes
          // an error, so the flag cannot outlive the build.
          //
          // The Planning screens keep their own rows under Planning ▸ Bill of
          // Materials and Planning ▸ Fabric Planning, so nothing is orphaned by
          // their leaving this list — check:nav asserts that too.
          // BUILT 2026-08-17 (`0426`). The flag came off in the same change that
          // created `app/(app)/orders/fabric-bom/page.tsx`, because assertion 10
          // holds `status: "todo"` and a missing route as the SAME fact and
          // fails either way round — a `todo` whose page.tsx exists is an error,
          // which is what stops the label outliving the work.
          // CAD MARKERS AND FABRIC PLAN CAME OFF THIS LIST ON 2026-09-03
          // (client: "hide the fabric plan and cad markers from Order
          // Management"). Both are children of `retired` now — off the menu,
          // still on the URL, still in the command palette — and the note there
          // carries what each of them was doing here. Nothing was deleted, and
          // the reasoning for their PLACEMENT (CAD before the Fabric BOM it
          // feeds; Fabric Plan as step 4) is kept there too, because a
          // restoration needs it and a `git log` is a worse place to keep it.
          { href: "/orders/fabric-bom", label: "Fabric Plan", description: "Fabric per component and colour — consumption, cutting wastage and the net requirement" },
          // 4 · BUDGETING — and 5 · APPROVAL — are two STEPS over ONE document.
          //
          // Approval is a transition on the budget's own `status`, never a
          // second record: two records would let the approved figures drift from
          // the budget they approved. The app already does approvals this shape
          // (`/orders/approve-amendments` over the amendment's status), and the
          // legacy schema did too. So the last step is a QUEUE of submitted budgets,
          // and it is a step because the client counts it as one.
          // BUILT 2026-08-17 (`0428`). "the order" became "a GROUP of orders" in
          // the description, and that is the client's own shape from doc/prd.md:
          // "budgeting is done using Fabric BOM and Material BOM of various
          // orders which are grouped together". doc/orders-six-step.md sketched
          // one order per budget and is superseded.
          { href: "/orders/budgets", label: "Budgeting", description: "Cost a group of orders from their BOMs — rates, expenses and the profit position" },
          // T&A HUB (client T&A review, 2026-11-25): every milestone of an order in one
          // place — office, order ladder, approvals, fabric 6–11, trims 12–17. Sits in
          // the order's own flow ABOVE Approval (user 2026-11-25: "move the T&A hub to
          // approval above") — the proposal's "after Order/BOM entry, before final
          // approval", and budget submit refuses an order with no T&A.
          { href: "/orders/ta-hub", label: "T&A Hub", description: "Every order's milestones in one place — mark Done or Delayed with a revised date, see capacity alerts" },
          { href: "/orders/budget-approval", label: "Approval", description: "Approve or reject a submitted order budget — the last gate before purchase may act on it" },
          // (TA Followup and TA Worklist were children here from 2026-09-12
          // until 2026-09-24 — they are now the "Time & Action" sub-module
          // directly below.)
          /* ORDER AMENDMENTS MOVE IN HERE (user 2026-09-23, screenshot 3032:
             "the amendment doesn't have the module name, it's directly listing
             the child"). It stood as a standalone `kind: "link"` row between
             the group headings, so it read as a stray item. Changing an
             approved order is order management — it follows Approval in the
             order's own life — so it is a child of this group, the same move
             TA Followup / TA Worklist made on 2026-09-12. A group of its own
             would be one card on a hub in front of one screen (the register;
             Raise and the workspace are pages beneath it, not rows). */
          { href: "/orders/order-amendments", label: "Order Revisions", description: "Change an approved order — raise a revision, make the change, send it to the MD" },
          /* ORDER PROGRESS (doc/order/digitalisation-plan.md §1, 2026-10-01):
             every live RE from entry to shipment, and whether it will make its
             delivery date. Derived on read; the risk alert links here. */
          { href: "/orders/progress", label: "Order Progress", description: "Where every order stands, from entry to shipment, and which will miss delivery" },
          /* SEASON REPORT (client audio brief, 2026-10-09): the orders of one
             Season + Year, as a picture or as a Summary / Detailed report, with
             Shipped and Pending boxes to see only the balance still to make.
             Season and Year are a pair on Order Info — never a date range. */
          { href: "/orders/season-report", label: "Season Report", description: "Everything committed to a season and year — pieces, colours and sizes, and what is still to ship" },
          /* ORDER PROFIT CHECK (doc/order/digitalisation-plan.md §3, 0667): the
             approved budget against what was actually bought, processed and
             shipped. Named "Profitability", then "Budget vs Actual", then this
             (user 2026-10-01). Moved to /orders/profit-check the same day;
             /orders/profitability redirects, so no link breaks. CMT & other costs are typed in by hand on the order. */
          { href: "/orders/profit-check", label: "Order Profit Check", description: "Did each order make the money we planned? The approved budget beside what was really spent and shipped" },
          /* SCORECARDS (user 2026-10-01: "as separate child"): merchandisers'
             T&A on time, buyers' revisions / approval replies / shipping /
             payment days, suppliers' on-time delivery and rejects — counted on
             read. Managers see all three; anyone else only their own row. */
          { href: "/orders/scorecards", label: "Scorecards", description: "How merchandisers, buyers and suppliers perform — on-time T&A, revisions, shipping, payment and delivery" },
        ],
      },
      // TIME & ACTION — A SUB-MODULE ROW OF ITS OWN (user 2026-09-24: "move
      // the t and a followup and t and a work list as separate Time and
      // Action sub module inside these two child"). The pair were children
      // of Order Management since 2026-09-12; they are the daily-use T&A
      // screens, so they get the sidebar row. Routes are unchanged.
      //
      // Slug `time-action`, not `ta`: `ta` is the HIDDEN group further down
      // holding the six T&A configuration screens, and it stays hidden — only
      // these two were asked for. Its `cardOnly` TA Worklist card now defers
      // to this row.
      // CAD (doc/order/cad.md, 0628; user 2026-09-24: "New 'CAD' sidebar
      // group"). The pattern room's two screens: the LIFECYCLE — allocate a
      // style's CAD to a pattern maker, dispatch it to the buyer, record the
      // decision, re-allocate on rework — and the MARKER SHEET the Fabric BOM
      // seeds consumption from. Placed after Order Management because an
      // order's Fabric BOM cannot be created until every style's CAD is
      // approved (0628's guard). Slug `cad-room`, not `cad`: `/orders/cad` is
      // the CAD Markers screen itself and keeps its URL.
      {
        kind: "group",
        slug: "cad-room",
        label: "CAD",
        icon: Ruler,
        description: "Assign, send and approve each style's CAD",
        children: [
          { href: "/orders/cad-lifecycle", label: "CAD Queue", description: "Assign a style's CAD to a pattern maker, send it to the buyer, and record Approved or Rework" },
          // CAD MARKERS LEFT THIS GROUP ON 2026-09-25 (user: remove the "CAD
          // Maker child" from the CAD sub-module). Back to `retired` below, the
          // same way it went on 09-03 — off the menu, URL and search intact.
        ],
      },
      {
        kind: "group",
        slug: "time-action",
        label: "Time & Action",
        icon: CalendarClock,
        description: "Follow up T&A approvals and work your department's due activities",
        children: [
          // (T&A Hub moved to Order Management, above Approval — 2026-11-25.)
          { href: "/orders/ta-followup", label: "TA Followup", description: "Mark PP and other T&A approvals Sent / Approved / Rework, and chase what is overdue" },
          { href: "/orders/ta-worklist", label: "TA Worklist", description: "Your department's activities due today, and what is running late" },
        ],
      },
      // ORDER AMENDMENTS — A SUB-MODULE ROW OF ITS OWN (doc/order/amedment.md
      // §1, user 2026-09-22: "we dont have amendments separate sub module so
      // create separate"). THIS IS NOT THE "AMENDMENTS" ROW REMOVED ON 09-04.
      // That row grouped three legacy document screens (Order Amendment,
      // Process Amendment, Approve Amendment — still under `retired`); this
      // one is the REGISTER of Amendment Entries raised on APPROVED orders
      // (0604 · 0616): who asked, what kind of change, the margin delta against
      // the approved baseline, and where it stands with the approver.
      //
      // A `link`, not a `group`: the register IS the sub-module, and the entry
      // page beneath it (`/orders/order-amendments/[entryId]`) is a document
      // page, not a second sidebar row — the same shape as `/orders/[orderId]`.
      // A `group` would have put one card on a hub in front of one screen.
      //
      // The route is `order-amendments`, not `amendments`: `/orders/amendments`
      // is the legacy amend door over `GarmentOrderScreen` (a child of
      // `retired`), and this row's "Open order" lands there with `?open=<id>`.
      /* (Order Amendments was a standalone `link` row here until 2026-09-23 — it
         is now a child of Order Management, above.) */
      // THE REGISTER IS OFF THE MENU (client 2026-08-17). It is the fourth child
      // of `retired` at the bottom of this table, and the note there says why the
      // group now holds two different kinds of screen.
      //
      // Its history, kept because the row has moved three times and a fourth
      // move should read as a move: it pointed at `/orders` — the module root —
      // while that route WAS the All Orders table; the root became an index of
      // these sub-modules on 2026-08-13, so the register took a route of its own
      // and became a card of Order Entry; when that group dissolved on 08-14 it
      // was promoted to a standalone `kind: "link"` row here.
      //
      // A `link` HAS NO `hidden` FLAG, and one was deliberately not added.
      // `moduleNavChildren` and `ModuleHub` both read `e.kind === "group" &&
      // e.hidden`, so the flag would have needed a second branch in each, plus a
      // ruling on what `backTarget` and `owningNavHref` should answer for a row
      // that is not rendered. Moving the entry into the group that already means
      // "off the menu, still on the URL" needs none of that and is the shape
      // three screens have been in since 08-14.
      // THE "AMENDMENTS" ROW IS GONE (request, 2026-09-04: "remove the
      // amendment child from order module"). It sat here as its own
      // sub-module row from 2026-08-13 — see the history above this point —
      // with three real children (Order Amendment, Process Amendment,
      // Approve Amendment).
      //
      // ALL THREE ROUTES STAY LIVE. The standing rule is "a screen that loses
      // its sidebar row keeps its URL" (see `retired` below), and these are
      // working screens over live tables (`sales_order_amendments` and
      // friends) — deleting them would strand in-flight amendment data, not
      // tidy a menu. They are re-declared as plain children of `retired`,
      // the same "off the menu, still on the URL" group Order Booking, Style
      // and Fabric Plan already sit in — reachable from `/orders/retired`
      // and from nav search (`moduleLeafItems` does not filter `hidden`),
      // just no longer a row of their own under Orders.
      // THE "CONFIRMATIONS & REVIEW" ROW IS GONE (request, 2026-09-04: first
      // "remove this child" against Contract Review alone, corrected to
      // "meaned remove this sub module" — the whole group, not one of its
      // three). Same shape as the Amendments removal just above it: a
      // dissolved GROUP, so its own hub route (`/orders/confirmations`)
      // becomes a `redirect()` — declared in `REDIRECTED`,
      // `scripts/check-module-groups.mts` — while all three children keep
      // their own working pages over live tables (`sales_order_amendments`
      // and friends) and are re-declared as plain children of `retired`.
      // GARMENT PROCESS PLAN CAME OFF THIS LIST (request, 2026-09-04: "remove
      // the garment process plan"). It had already left once (08-17b, "only 7
      // are needed") and come back as a plain row here on 08-17 when the
      // `cardOnly` flag was dropped from Order Setup — see the row's own
      // history above this point. This time it goes the way Fabric Plan and
      // CAD Markers went the day before: a plain child of `retired`, not a
      // second dissolved-hub redirect, because the screen is a working
      // document over `order_garment_processes` and friends, not a superseded
      // menu.
      {
        kind: "group",
        slug: "execution",
        label: "Order Execution",
        icon: PackageCheck,
        description: "Work orders, advised items and packing advice",
        children: [
          { href: "/orders/internal-work-orders", label: "Internal Work Orders", description: "Raise a work order, then its BOM and budget" },
          /* NO IWO FABRIC BOM / MATERIAL BOM / BUDGET ENTRIES (user 2026-09-20).
             Each work order has exactly ONE BOM and ONE budget, so those entries
             were three extra lists of the same work orders. They open from the
             work order now ("Open Fabric BOM" / "Open Material BOM" / "Open
             Budget" in its row menu and editor), and the work order list shows
             where both stand. The routes are unchanged — /orders/iwo-fabric-bom,
             /orders/iwo-material-bom, /orders/iwo-budgets — and the approval
             inbox still opens a budget directly. To restore the entries, revert
             the commit that removed these three lines. */
          { href: "/orders/advised-items", label: "Advised Items", description: "Accessories Plan lines waiting on buyer specs, by RE No; convert to unlock purchase" },
          { href: "/orders/packing-advice", label: "Packing List Advice", description: "Prepare packing list advice for an order" },
        ],
      },
      {
        kind: "group",
        slug: "closure",
        label: "Order Closure",
        icon: Archive,
        description: "Cancel or complete a garment order",
        children: [
          { href: "/orders/cancellations", label: "Cancellation", description: "Cancel an order with a logged reason" },
          { href: "/orders/completions", label: "Completion", description: "Mark an order complete / closed" },
        ],
      },
      // Already a hub of exactly this shape before the rest of the app caught
      // up — six TA screens behind one sidebar row. Left where it is.
      //
      // HIDDEN FROM THE SIDEBAR (operator request, 2026-09-10) — "off the
      // menu, still on the URL", the same treatment `retired` above already
      // established for exactly this shape of ask. None of these seven
      // children are `cardOnly`, so this reads against the flag's own stated
      // precondition on purpose: nothing else owns their sidebar row, so
      // hiding the group stops them being reachable by menu at all — that is
      // the whole request, not an accident the precondition is there to
      // catch. Every route, `moduleLeafItems` search entry and
      // `SECTION_ACTIONS` quick-create stays live; `owningNavHref` does not
      // filter `hidden`, so opening one of these screens still lights up the
      // Orders module row, just no sub-module row beneath it.
      //
      // `hidden: true` on this ONE group only — the standalone "TA Followup"
      // row that was moved OUT of this group on 2026-09-09 is a different
      // entry and was not asked to go with it.
      {
        kind: "group",
        slug: "ta",
        hidden: true,
        label: "Time & Action (TA)",
        icon: CalendarRange,
        description: "Activities, plans, follow-ups and completion for each order",
        status: "provisional",
        note:
          "These screens are off the Orders menu by request — TA Activity, TA Department Assign, TA User Rights, TA Style, TA Plan and TA Completion. They all still work and still open from search — nothing has been deleted.",
        children: [
          // NO LONGER FIRST-AND-LEADING — its row is under the "Time &
          // Action" sub-module above (2026-09-24), next to TA Followup. `cardOnly`
          // is what keeps it out of `moduleLeafItems`' search listing a
          // second time under this group's label, matching the doc-comment
          // rule on that flag: a screen shown here only because this hub's
          // cards would otherwise be six real setup screens plus a gap
          // where the group's own daily-use lead card used to be.
          { href: "/orders/ta-worklist", label: "TA Worklist", description: "Your department's activities due today, and what is running late", cardOnly: true },
          // MOVED OUT (operator request, 2026-09-09): the customer-approvals
          // tracking board is now its own standalone row, "TA Followup",
          // alongside Order Management rather than nested under this group —
          // see that entry above for why.
          { href: "/orders/ta-masters", label: "TA Activity", description: "Master list of T&A activities" },
          { href: "/orders/ta-department-assign", label: "TA Department Assign", description: "Assign activities to departments and owners" },
          { href: "/orders/ta-user-rights", label: "TA User Rights", description: "Per-user activity permission matrix" },
          { href: "/orders/ta-style", label: "TA Style", description: "Style-level T&A configuration" },
          // Was the one `unavailable` card outside Planning until 0401 restored
          // its tables. 0332 dropped `ta_plan_docs` and `ta_plan_activities` at
          // its line 79 under a `-- TA Plan (0271)` heading — an ORDERS screen
          // caught by a migration scoped to Planning. The screen was complete
          // throughout; only the tables were missing.
          //
          // ONE THING IS STILL HALF-MISSING, and it is not a reason to grey the
          // card: `shipment_plans` (SH Ref No) is Planning's own table, restored
          // by 0401 as a STUB because a PostgREST embed against a missing table
          // fails the whole list query. Nothing in the app inserts into it, so
          // that ONE picker stays empty until Planning is rebuilt.
          // `shipment_plan_id` is nullable, so a plan saves fine without it.
          { href: "/orders/ta-plan", label: "TA Plan", description: "Build a Time & Action plan for an order" },
          { href: "/orders/ta-completion", label: "TA Completion", description: "Record T&A completion" },
        ],
      },
      // OFF THE MENU, STILL ON THE URL (client 2026-08-14).
      //
      // Order Booking, Pack Ratios and Excess Orders were named as redundant
      // legacy menus and their rows are gone. What was asked for is a MENU
      // change, and the standing rule for one is exact: "a screen that loses its
      // sidebar row keeps its URL". These three are not dissolved hubs — they
      // are working screens over live tables — so a `redirect()` would not be
      // retiring a row, it would be deleting three screens and guessing at three
      // successors. `hidden` removes precisely what was asked to go.
      //
      // WHAT SURVIVES: the hub page at /orders/retired, every child's route, and
      // every child's entry in the command palette (`moduleLeafItems` does not
      // filter `hidden`, and that is the property doing the work here — an
      // operator who still needs Pack Ratios can type it). What goes: one
      // sidebar row per screen, and the group's own row.
      //
      // THIS READS AGAINST THE FLAG'S OWN PRECONDITION and the difference is the
      // reason, not the shape. `hidden` is documented as safe exactly when every
      // child is `cardOnly`, because a non-cardOnly child would LOSE ITS ONLY ROW
      // — which is an accident there and the entire request here. The clause
      // guards against stranding a screen by mistake; nothing about it argues
      // against stranding one on purpose, with the way back written down.
      //
      // Preferred over deleting the entries for the reason the flag itself
      // records: a registry entry that is gone stops being type-checked and its
      // routes stop being asserted, so it rots. These stay in the type system,
      // stay in assertion 2's route check, and come back by deleting one word.
      //
      // ALL ORDERS JOINED ON 2026-08-17 (client), and it is the first child here
      // that is NOT a superseded legacy menu — it is the `sales_orders` register,
      // and the only code path in the app that inserts into that table. So the
      // group now means exactly what its `hidden` flag means and no more, "off
      // the menu, still on the URL", and the note below no longer claims Order
      // Setup replaced everything in it.
      //
      // TWO VISIBLE CONSEQUENCES, both inherited from the three above rather
      // than new, and both correct-by-derivation rather than chosen:
      //
      // - `backTarget` sends a group child to its group hub, so the register's
      //   "← Back" reads "Retired Screens" and lands on /orders/retired. That is
      //   the honest answer for a screen with no sidebar row; the alternative,
      //   `cardOnly`, is not available — it would strand the screen out of nav
      //   search and assertion 7 fails a child whose row resolves to nothing.
      // - `owningNavHref` does not filter `hidden`, so it resolves the register
      //   to a row that is never rendered and no sub-module lights up. The
      //   Orders module row still does.
      {
        kind: "group",
        slug: "retired",
        hidden: true,
        label: "Retired Screens",
        icon: ArchiveX,
        description: "Order screens kept reachable, but no longer in the menu",
        status: "provisional",
        note:
          "These screens are off the Orders menu — Order Booking, Pack Ratios and Excess Orders because Order Management replaces them, All Orders, Style, Fabric Route and CAD Markers by request, Order Amendment, Process Amendment and Approve Amendment because the Amendments row itself was removed, Due Date Confirmations, Contract Review and Price Confirmation because the Confirmations & Review row itself was removed, and Garment Process Plan by request. They all still work and still open from search — nothing has been deleted.",
        children: [
          { href: "/orders/order-booking", label: "Order Booking", description: "Book confirmed orders against capacity" },
          { href: "/orders/pack-ratios", label: "Pack Ratios", description: "Size and colour ratios per carton" },
          { href: "/orders/excess-orders", label: "Excess Orders", description: "Supplementary quantities beyond the planned order, size-wise" },
          // STYLE JOINED ON 2026-08-25 (client): "we add this in garment order so
          // only hide it from ui". It was step 1 of Order Preparation (still
          // named Order Setup that morning); 0457 / 0461 put
          // the master's fields, components and coordinates onto the order line,
          // and 0407 had already put sizes there — so the step is now the first
          // section of the screen that used to follow it, and a card for it would
          // be a second door onto one piece of work.
          //
          // IT IS THE THIRD KIND OF SCREEN IN THIS GROUP, and the least retired of
          // them. Order Booking et al are superseded menus; All Orders is a live
          // register taken off the menu by request; this is a MASTER that ten call
          // sites still read and that `pickStyle` seeds every order line from. The
          // group's flag means "off the menu, still on the URL" and nothing more —
          // which is exactly what was asked for, so the card belongs here rather
          // than in a second hidden group meaning the same thing.
          //
          // THE PALETTE ENTRY IS NOT A COURTESY HERE. The order line's Style is
          // `required` and its picker has no quick-create, so with the row gone
          // from the menu, `moduleLeafItems` (which does not filter `hidden`) and
          // `SECTION_ACTIONS["/orders/styles"]` are the only ways left to create
          // the master an order cannot save without. Do not "finish the job" by
          // deleting either — that would make a required field unfillable.
          { href: "/orders/styles", label: "Style", description: "Define garment styles — coordinates, components and sizes" },
          // Keeps its `hub-count-map.ts` entry (`sales_orders`), so the card here
          // still shows how many orders are behind it. Nothing needed changing
          // for that: the map is keyed by href, and `GroupHub` reads it for a
          // child exactly as `ModuleHub` did for the standalone row.
          { href: "/orders/all", label: "All Orders", description: "Every order raised, with its RE No, buyer, value and status" },
          // FABRIC PLAN AND CAD MARKERS JOINED ON 2026-09-03 (client: "hide the
          // fabric plan and cad markers from Order Management"). They are the
          // FOURTH kind of screen in this group and the newest: not a superseded
          // menu, not a live register taken off by request, not a master folded
          // into the screen below it — two BUILT steps of the order flow, hidden
          // while the flow settles.
          //
          // WHY HERE AND NOT `REDIRECTED`. The standing rule is "a screen that
          // loses its sidebar row keeps its URL", and a `redirect()` is only for
          // a DISSOLVED hub — it would mean deleting two working screens over
          // live tables (`order_fabric_plan_stages` 0427, `order_cad_markers`
          // 0460) and guessing at a successor for each. `hidden` removes exactly
          // what was asked to go: the two cards on /orders/setup. Nothing else
          // about either screen changes.
          //
          // WHAT EACH WAS DOING IN ORDER MANAGEMENT, kept because a restoration
          // needs it and `git log` is a worse place for it:
          //
          // · FABRIC PLAN was step 4 — the sourcing and processing path for what
          //   step 3 requires: yarn purchase, knitting, dyeing, stentering,
          //   compacting, and which of those are in-house against
          //   out-processed. Built 2026-08-17 (0427). Fabric BOM is finished
          //   fabric; this walks backwards from it to the yarn, applying each
          //   stage's loss. It is still the ONLY consumer of the Loss % the
          //   Fabric BOM's Fabric Process tab declares (0426: "declare here,
          //   plan there"), so hiding the row does not make that column dead —
          //   it makes its reader reachable by search alone.
          //
          // · CAD MARKERS was never a step. It is a DEPARTMENT'S WORK QUEUE
          //   (0460, doc/file.md §2), which is why it earned a card rather than
          //   a button on one order: a CAD technician opens it in the morning to
          //   see which orders across the whole book are Pending / Draft /
          //   Panels unweighed / Submitted, and reaching that through an order
          //   picker would mean choosing an order before you can see which
          //   orders need you. It sat immediately BEFORE Fabric BOM because it
          //   FEEDS it — the gram weights it captures are what step 3's
          //   consumption is seeded from. That dependency is unchanged and is
          //   the one visible cost of hiding it: the screen that supplies the
          //   seed now has no menu route, so the seeding still works and the
          //   capturing is search-only.
          //
          // Both `page.tsx` files render a PageHeader + DataTable and import no
          // HubCard, so assertion 8 is satisfied here exactly as it was there.
          { href: "/orders/fabric-plan", label: "Fabric Route", description: "The route that makes the fabric — knitting, dyeing and finishing, with each stage's loss" },
          // Hidden again 2026-09-25 (user) — see the CAD group's note above.
          { href: "/orders/cad", label: "CAD Markers", description: "Marker layouts by fabric dia, panel gram weights, and the handoff to the Fabric Plan" },
          /* CAD MARKERS LEFT THIS GROUP ON 2026-09-24 — it is a child of the CAD
             sub-module again (above), beside the CAD Lifecycle the doc/order/cad.md
             build added (user: "New 'CAD' sidebar group"). It was hidden here on
             2026-09-03; the lifecycle gates the Fabric BOM on CAD approval, so the
             sheet the BOM seeds from is back on the menu with it. */
          // AMENDMENTS JOINED ON 2026-09-04 (request: "remove the amendment
          // child from order module"), and it is the FIFTH kind of screen in
          // this group — not a superseded menu, not a live register, not a
          // folded-in master, not a hidden step of the flow, but a whole
          // sub-module row whose children each keep their own working page.
          //
          // The row was Order Entry ▸ Amendments from 2026-08-13 (see the
          // history above this group), with a real amend door of its own —
          // `garment-order-screen.tsx` answers both `mode="create"` and
          // `mode="amend"` off the same component, and `createAmendment`
          // still mints nothing; it amends the `sales_orders` row already on
          // file. None of that changed here — only the sidebar row did.
          { href: "/orders/amendments", label: "Order Amendment", description: "Amend a saved garment order across styles, prices, packing and logistics" },
          { href: "/orders/process-amendments", label: "Process Amendment", description: "Amend an order's component / garment process" },
          { href: "/orders/approve-amendments", label: "Approve Amendment", description: "Approve or reject raised amendments" },
          // DUE DATE CONFIRMATIONS, CONTRACT REVIEW AND PRICE CONFIRMATION
          // JOINED ON 2026-09-04, off the dissolved Confirmations & Review
          // group — same reasoning as the three amendment screens just above:
          // three working screens over `sales_order_amendments` and friends,
          // not a superseded menu, so `hidden` rather than `redirect()`. The
          // GROUP's own hub route (`/orders/confirmations`) is the one that
          // redirects, in `REDIRECTED` beside `/orders/changes`.
          { href: "/orders/due-date-confirmations", label: "Due Date Confirmations", description: "Confirm delivery dates with the buyer" },
          { href: "/orders/contract-review", label: "Contract Review", description: "Review order terms before acceptance" },
          { href: "/orders/price-confirmation", label: "Price Confirmation", description: "Confirm agreed order prices" },
          // GARMENT PROCESS PLAN JOINED ON 2026-09-04 (request: "remove the
          // garment process plan"), off Order Execution — see that group's own
          // note, just above this table, for the full history. A working
          // screen over `order_garment_processes`, not a superseded menu.
          { href: "/orders/garment-processes", label: "Garment Process Plan", description: "Select an accepted order and define its process plan, including out-processing" },
        ],
      },
    ],
  },

  // SAMPLE IS ONE PLAIN LIST (user 2026-10-14, screenshot 3465: "no need
  // grouping, list plainly under sample management"). Earlier the same day it
  // had been split into five groups — Sample Management, PD Request, Sample
  // Planning, Approval, Revise — four of them holding one to three rows. That
  // was reversed: every Sample screen is a child of Sample Management, in the
  // order the work runs (raise → cost → plan the material → approve →
  // hand to PD → revise; PD Request · PD Acknowledge moved after Plan
  // Approval, user 2026-10-15). The four dissolved hubs keep their URLs as redirects
  // here (`REDIRECTED` in scripts/check-module-groups.mts). Routes are
  // unchanged; `/sales` stays the redirect to Sample Entry it already was.
  "/sales": {
    label: "Sample",
    module: "sales",
    entries: [
      // OVERVIEW — FIRST (wave 2, 2026-11-06). Opens only from this row since 2026-11-28; a bare `/sales` is a quiet page.
      { kind: "link", href: "/sales/overview", label: "Overview", icon: LayoutDashboard, moduleGrant: true },
      {
        kind: "group",
        slug: "management",
        label: "Sample Management",
        icon: Scissors,
        description: "Raise, cost, plan, approve and revise samples",
        children: [
          { href: "/sales/sample-entry", label: "Sample Entry", description: "Raise a sample — customer, styles, product info, combos and quantities" },
          { href: "/sales/sample-costing", label: "Costing", description: "Cost a sample style — fabric, CMT, embellishments and trims — send it to the buyer and record their answer" },
          { href: "/sales/sample-grouping", label: "Grouping", description: "Batch sample styles of one season into one fabric purchase" },
          { href: "/sales/sample-fabric-plan", label: "Fabric Plan", description: "Fabric for the sample work orders — consumption, dia and dyeing" },
          { href: "/sales/sample-accessories-plan", label: "Accessories Plan", description: "Sewing and packing accessories for the sample work orders" },
          { href: "/sales/plan-approval", label: "Plan Approval", description: "Approve or send back a submitted Fabric or Accessories Plan" },
          { href: "/sales/pd-request", label: "PD Request", description: "Hand a saved sample to the Sample Department" },
          { href: "/sales/pd-acknowledge", label: "PD Acknowledge", description: "The Sample Department's queue — acknowledge a request, or return it with a reason" },
          { href: "/sales/sample-revision", label: "Revision", description: "Change an approved Fabric or Accessories Plan — raise a revision, edit the plan, send it back for approval" },
        ],
      },
    ],
  },

  "/planning": {
    label: "Planning",
    module: "planning",
    entries: [
      // OVERVIEW — FIRST (user 2026-11-06: "add an overview page in sidebar"). The module's
      // landing page: the sentence, the strip, the picture and what needs doing
      // (plan https://claude.ai/artifact/5e8SGWe8DPHC7Ua2fQyaiW). `/planning` redirects here.
      { kind: "link", href: "/planning/overview", label: "Overview", icon: LayoutDashboard, moduleGrant: true },
      {
        kind: "group",
        slug: "bom",
        label: "Bill of Materials",
        icon: ListTree,
        description: "Fabric, garment, material and accessory BOMs, with shortage and transfer",
        note: "These screens are built, but the Planning tables are not in this database — migration 0332 removed them and the replacement schema has not been applied. Nothing here can be opened or saved yet.",
        status: "provisional",
        children: [
          { href: "/planning/fabric-bom", label: "Fabric Plan", description: "Fabric components, consumption and loss per order", status: "unavailable", unavailableNote: "Screens are built — the Planning tables are not in this database (0332 dropped them)" },
          { href: "/planning/garment-bom", label: "Garment BOM", description: "Garment-level bill of materials", status: "unavailable", unavailableNote: "Screens are built — the Planning tables are not in this database (0332 dropped them)" },
          { href: "/planning/material-bom", label: "Accessories Plan", description: "Sewing and packing materials per order", status: "unavailable", unavailableNote: "Screens are built — the Planning tables are not in this database (0332 dropped them)" },
          { href: "/planning/accessory-bom", label: "Accessories BOM", description: "Accessory requirements per order", status: "unavailable", unavailableNote: "Screens are built — the Planning tables are not in this database (0332 dropped them)" },
          { href: "/planning/bom-shortage", label: "BOM Shortage", description: "Required versus available gap across BOMs", status: "unavailable", unavailableNote: "Screens are built — the Planning tables are not in this database (0332 dropped them)" },
          { href: "/planning/bom-transfer", label: "BOM Transfer", description: "Move BOM quantities between orders", status: "unavailable", unavailableNote: "Screens are built — the Planning tables are not in this database (0332 dropped them)" },
        ],
      },
      {
        kind: "group",
        slug: "ppm",
        label: "PPM",
        icon: Presentation,
        description: "Production planning and material issue, with cancellation and completion",
        note: "These screens are built, but the Planning tables are not in this database — migration 0332 removed them and the replacement schema has not been applied. Nothing here can be opened or saved yet.",
        status: "provisional",
        children: [
          { href: "/planning/garment-ppm", label: "Garment PPM", description: "Garment production planning and material", status: "unavailable", unavailableNote: "Screens are built — the Planning tables are not in this database (0332 dropped them)" },
          { href: "/planning/processing-ppm", label: "Processing PPM", description: "Processing-side PPM documents", status: "unavailable", unavailableNote: "Screens are built — the Planning tables are not in this database (0332 dropped them)" },
          { href: "/planning/purchase-ppm", label: "Purchase PPM", description: "Purchase-side PPM documents", status: "unavailable", unavailableNote: "Screens are built — the Planning tables are not in this database (0332 dropped them)" },
          { href: "/planning/ppm-cancel", label: "PPM Cancel", description: "Cancel a PPM with a logged reason", status: "unavailable", unavailableNote: "Screens are built — the Planning tables are not in this database (0332 dropped them)" },
          { href: "/planning/ppm-completion", label: "PPM Completion", description: "Close out a completed PPM", status: "unavailable", unavailableNote: "Screens are built — the Planning tables are not in this database (0332 dropped them)" },
          { href: "/planning/garment-ppm-cancel", label: "Garment PPM Cancel", description: "Cancel a garment PPM", status: "unavailable", unavailableNote: "Screens are built — the Planning tables are not in this database (0332 dropped them)" },
        ],
      },
      {
        kind: "group",
        slug: "fabric",
        label: "Fabric Planning",
        icon: Layers,
        description: "Fabric orders and consumption against plan",
        note: "These screens are built, but the Planning tables are not in this database — migration 0332 removed them and the replacement schema has not been applied. Nothing here can be opened or saved yet.",
        status: "provisional",
        children: [
          { href: "/planning/fabric-order", label: "Fabric Order", description: "Raise fabric orders from the plan", status: "unavailable", unavailableNote: "Screens are built — the Planning tables are not in this database (0332 dropped them)" },
          { href: "/planning/fabric-consumption", label: "Fabric Consumption", description: "Planned versus actual fabric usage", status: "unavailable", unavailableNote: "Screens are built — the Planning tables are not in this database (0332 dropped them)" },
        ],
      },
      {
        kind: "group",
        slug: "material",
        label: "Material Planning",
        icon: Boxes,
        description: "Excess material plans, rates and excess orders",
        note: "These screens are built, but the Planning tables are not in this database — migration 0332 removed them and the replacement schema has not been applied. Nothing here can be opened or saved yet.",
        status: "provisional",
        children: [
          { href: "/planning/material-excess-plan", label: "Material Excess Plan", description: "Plan excess material against an order", status: "unavailable", unavailableNote: "Screens are built — the Planning tables are not in this database (0332 dropped them)" },
          { href: "/planning/material-rate", label: "Material Rate", description: "Planned material rates", status: "unavailable", unavailableNote: "Screens are built — the Planning tables are not in this database (0332 dropped them)" },
          { href: "/planning/excess-order", label: "Excess Order", description: "Raise an order for excess material", status: "unavailable", unavailableNote: "Screens are built — the Planning tables are not in this database (0332 dropped them)" },
        ],
      },
      {
        kind: "group",
        slug: "capacity",
        label: "Capacity & Production",
        icon: Gauge,
        description: "Line capacity and production scheduling",
        note: "These screens are built, but the Planning tables are not in this database — migration 0332 removed them and the replacement schema has not been applied. Nothing here can be opened or saved yet.",
        status: "provisional",
        children: [
          { href: "/planning/capacity-planning", label: "Capacity Planning", description: "Available capacity per line and period", status: "unavailable", unavailableNote: "Screens are built — the Planning tables are not in this database (0332 dropped them)" },
          { href: "/planning/production-planning", label: "Production Planning", description: "Schedule production against capacity", status: "unavailable", unavailableNote: "Screens are built — the Planning tables are not in this database (0332 dropped them)" },
        ],
      },
      // The one Planning entry that was not marked, because until now a `link`
      // had no way to say it. `hub-count-map.ts` already pinned its count to
      // null for exactly this reason, so the two now agree.
      {
        kind: "link",
        href: "/planning/budgets",
        label: "Budgets",
        status: "unavailable",
        unavailableNote:
          "Screens are built — the Planning tables are not in this database (0332 dropped them)",
      },
    ],
  },

  /* PURCHASE CHILD ALIGNMENT (user 2026-11-02): three sub-modules in the legacy
     RP order — ① Procurement, ② Purchase Store, ③ General Items Purchase — and
     "everything we have we need to move here". So the Stores screens on that list
     (Opening Stock, Adjustment, Transfer, CSP Receipt, Department delivery, MRS)
     MOVED routes to /purchase/* — their /stores/* addresses redirect (REDIRECTED
     in check-module-groups.mts). Their pages and RLS still answer to `stores`,
     so the row needs Purchase (to be listed) and the page Stores (to open) — the
     screen catalog files a screen under its MENU module by rule
     (check-screen-catalog: "every screen carries its menu module's permission key").

     Rows of the list that are one screen here, not a row each:
     - Rejection / Replacement delivery → Delivery Challan (its Rejection tab).
     - Jobwork / Processing Delivery / Processing Receipt → Delivery Challans
       (the Process DC is the job-work DC: Send, then Receive back, one register).
     - Requisitions Approved → Material Requisition Slip (submitted → approved →
       issued on one screen).
     Rows with no screen and no table yet are `todo` (dashed, "Not set up yet"). */
  "/purchase": {
    label: "Purchase",
    module: "materials_purchase",
    entries: [
      // OVERVIEW — FIRST (user 2026-11-06: "add an overview page in sidebar"). The module's
      // landing page: the sentence, the strip, the picture and what needs doing
      // (plan https://claude.ai/artifact/5e8SGWe8DPHC7Ua2fQyaiW). `/purchase` redirects here.
      { kind: "link", href: "/purchase/overview", label: "Overview", icon: LayoutDashboard, moduleGrant: true },
      {
        kind: "group",
        slug: "procurement",
        label: "Procurement",
        icon: ShoppingBag,
        description: "Purchase orders, their approval, rate changes, cancellation and completion",
        children: [
          // doc/purchase/puchase.md (2026-10-23): RE numbers in, requirement lines out, the manager types the rate.
          // First in the group (user 2026-10-26): a PO starts from the requirement, then is worked on Purchase Orders.
          { href: "/purchase/requirement-po", label: "Raise PO", description: "Pick RE numbers; what they still need lists itself; type the rate", newUntil: "2026-11-30" },
          // "Purchase Orders" came off the menu (user 2026-11-03: "purchase order remove it",
          // the row under Raise PO). /purchase/orders redirects to Raise PO; a PO's own page
          // (/purchase/orders/<id>) stays, opened from PO Approval, Raise PO and Indents, and
          // keeps its permission through OFF_MENU_SCREENS in lib/permissions/screen-catalog.ts.
          // The approver's queue of POs raised on Raise PO — Orders ▸ Approval's shape (user 2026-10-28).
          // More than Budget Approval is part of it since 2026-11-03 (user: "merge these two in one single screen") — the "Over budget" switch; /purchase/over-budget redirects here.
          { href: "/purchase/po-approval", label: "PO Approval", description: "Approve every PO raised on Raise PO — within or over budget", newUntil: "2026-11-30" },
          { href: "/purchase/rate-amendments", label: "Rate Amendment", description: "Revise a PO line rate and recompute the total" },
          { href: "/purchase/po-cancellations", label: "Cancel Purchase Order", description: "Cancel a purchase order with a logged reason" },
          { href: "/purchase/completions", label: "PO Completions", description: "Close out a completed purchase order" },
        ],
      },
      {
        kind: "group",
        slug: "store",
        label: "Purchase Store",
        icon: PackageOpen,
        description: "Receipts, delivery challans, returns and stock movements",
        children: [
          // OVERVIEW — FIRST, the store at a glance (user 2026-11-04: "rename it as overview, move it
          // as first child"). Was "Inventory Dashboard", lower down; the route is unchanged. The
          // racks, yarn cones, ageing and Assign a bin over 0793's stock layers (0809 for the move).
          { href: "/purchase/inventory", label: "Overview", description: "The store at a glance — racks and bins, yarn, value, ageing and what needs doing", newUntil: "2026-12-04" },
          { href: "/purchase/grn", label: "Purchase Receipts (GRN)", description: "Partial receipt, QC accept or reject, posts to Stores" },
          /* ONE REGISTER for every DC (user 2026-11-02, the return plan): job-work (process),
             production, and the Rejection / Replacement DCs a GRN raises — so the list's
             Rejection, Replacement, Jobwork and Processing Delivery / Receipt rows all open
             here. /purchase/vendor-returns redirects to its Rejection tab. */
          // General Delivery's and Department Delivery's own rows came OUT 2026-11-04 (user: every
          // outward dispatch in ONE Delivery Challan workspace) — each is a tab here;
          // /purchase/general-delivery and /purchase/interdept redirect.
          { href: "/purchase/dc", label: "Delivery Challan", description: "Job work, inter-unit, general, department, rejection and replacement DCs — send, then receive back" },
          { href: "/purchase/delivery-returns", label: "Delivery Return", description: "Receive back goods sent on a returnable General DC" },
          { href: "/purchase/department-returns", label: "Department Return", description: "Unused or excess material a department gives back, against an issued MRS" },
          { href: "/purchase/opening-stock", label: "Opening Stock", description: "Set a store's initial balances" },
          { href: "/purchase/adjustments", label: "Stock Adjustment", description: "Increase or decrease a lot to match the scale — moisture, recount, damage" },
          { href: "/purchase/transfers", label: "Stock Transfer", description: "Move stock between stores" },
          { href: "/purchase/csp-receipts", label: "CSP Receipt", description: "Customer-supplied and consignment material" },
        ],
      },
      {
        kind: "group",
        slug: "general-items",
        label: "General Items Purchase",
        icon: ClipboardList,
        description: "Requisitions and indents for general (non-order) items",
        children: [
          { href: "/purchase/requisitions", label: "Material Requisition Slip", description: "Department requests from a store — submit, approve, then issue" },
          { href: "/purchase/indents", label: "Indent to Purchase", description: "Department indents — convert to RFQ / PO" },
          { href: "/purchase/indents/approval", label: "Acknowledge Indent", description: "Acknowledge and approve indents raised by departments" },
          { href: "/purchase/general-items-delivery", label: "General Items Delivery", description: "Deliver approved requisitions to the department" },
        ],
      },
      // OFF THE MENU, NOT DELETED (user 2026-11-02: "hide the existing unmentioned
      // child"). The four Purchase screens the alignment list does not name. `hidden`
      // drops the sidebar row only — the hub still renders, the screens still open by
      // URL and from search (`moduleLeafItems` does not filter `hidden`), and they stay
      // in the permission tree flagged "hidden". Same shape as Orders ▸ Retired Screens.
      {
        kind: "group",
        slug: "retired",
        hidden: true,
        label: "Retired Screens",
        icon: ArchiveX,
        description: "Purchase screens kept reachable, but no longer in the menu",
        status: "provisional",
        note:
          "These screens are off the Purchase menu because the Purchase layout (Procurement · Purchase Store · General Items Purchase) does not list them. They all still work and still open from search — nothing has been deleted.",
        children: [
          { href: "/purchase/rfq", label: "RFQ", description: "Request quotes from vendors and award" },
          { href: "/purchase/price-confirmations", label: "Price Confirmation", description: "Confirm agreed purchase prices" },
          // 0765 — who approves a PO, by item class / above budget (user 2026-10-28).
          { href: "/purchase/po-approval-routing", label: "PO Approval Routing", description: "Who approves a PO — by item class, above budget, and the rest" },
          { href: "/purchase/lab", label: "Lab / QC", description: "Test standards and in-house / outside-lab test reports" },
        ],
      },
      // Vendors row removed (user 2026-10-28): Raise PO picks from the Master Data vendor (0737),
      // so /purchase/vendors redirects there — see REDIRECTED in check-module-groups.mts.
    ],
  },

  "/stores": {
    label: "Stores",
    module: "stores",
    entries: [
      // OVERVIEW — FIRST (wave 3, 2026-11-06). The module's landing page; `/stores` redirects here.
      { kind: "link", href: "/stores/overview", label: "Overview", icon: LayoutDashboard, moduleGrant: true },
      // Stock Setup and Issues & Requisitions, CSP Receipts and Transfers moved to
      // Purchase (user 2026-11-02); their old hub and screen addresses redirect.
      /* Stores ▸ Processing (Process Orders) MOVED to Process ▸ Processing (user 2026-11-17, decision
         S2): a dyeing / finishing order is raised as a Processing Delivery now. The old addresses
         redirect; an order's own page (/stores/process-orders/<id>) still answers. */
      {
        kind: "group",
        slug: "receipts",
        label: "Receipts & Returns",
        icon: ArrowDownToLine,
        description: "Pending QC inspection · receipts and returns are under Purchase ▸ Purchase Store",
        children: [
          { href: "/stores/qc-pending", label: "Pending QC", description: "GRN lines waiting for inspection — pass into a bin or send back" },
        ],
      },
    ],
  },

  "/production": {
    label: "Production",
    module: "production",
    entries: [
      {
        kind: "group",
        slug: "manufacturing",
        label: "Manufacturing",
        icon: Hammer,
        description: "Job orders and contractor piece rates",
        children: [
          { href: "/production/job-orders", label: "Job Orders", description: "Job orders and their component details" },
          { href: "/production/piece-rates", label: "Piece Rates", description: "Per-operation contractor rates, submit and approve" },
        ],
      },
      {
        kind: "group",
        slug: "finishing",
        label: "Finishing & Despatch",
        icon: Truck,
        description: "Inspection, packing and finished-goods despatch",
        children: [
          { href: "/production/inspections", label: "Inspections", description: "Final QC with pass, fail or rework" },
          { href: "/production/packing-lists", label: "Packing Lists", description: "Carton-wise packing lists" },
          { href: "/production/despatch", label: "Despatch", description: "Despatch finished goods to Logistics" },
        ],
      },
      { kind: "link", href: "/production/masters", label: "Planning Masters" },
    ],
  },

  /* PROCESS — its own module (user 2026-11-12: "knitting need to move as new module as
     process … like purchase, production, process also module"). Job work at OUTSIDE
     processors. Knitting is its first sub-module (0825, doc/process/knitting-plan.md); it came
     out of Production, whose old addresses redirect here. Same `stores` permission the
     knitting screens have always asked, so nobody gains or loses access by the move. */
  "/process": {
    label: "Process",
    module: "stores",
    description: "Job work at outside processors — knitting orders, the yarn sent and the fabric back",
    entries: [
      /* RATE CONFIRMATION (user 2026-11-17, spec "Rate Confirmation & Over-Budget Approval System",
         DB 0859): the job-work vendors' agreed rates, confirmed before orders are placed. Its own
         sub-module BESIDE Knitting, not inside it — it prices dyeing and finishing too (Phases 3–4).
         FIRST in the module (user 2026-11-17: "move to top before knitting") — rates are confirmed
         before any order is placed. */
      {
        kind: "group",
        slug: "rates",
        label: "Rate Confirmation",
        icon: BadgeIndianRupee,
        description: "Job-work vendors' agreed rates — by fabric category, shade group or process",
        children: [
          { href: "/process/rate-confirmations", label: "Rate Confirmations", description: "Vendors' confirmed rates — by fabric category (knitting), shade group (dyeing) or process (finishing)" },
        ],
      },
      {
        kind: "group",
        slug: "knitting",
        label: "Knitting",
        icon: Layers,
        description: "Knitting orders to outside knitters, the fabric they send back and the yarn they return",
        children: [
          { href: "/process/knitting-hub", label: "Knitting Orders", description: "Program, yarn DC, fabric receipt and yarn return — one order per RE" },
          { href: "/process/knitting-receipts", label: "Fabric Receipts", description: "Knitted fabric received from the knitters" },
          /* PENDING QC (user 2026-11-19): fabric lines received with QC = Pending — in no stock
             until passed into bins or failed back on a Rejection / Replacement DC. Its own
             route, not under /knitting-receipts, so it is not a row beneath another row. */
          { href: "/process/knitting-qc-pending", label: "Pending QC", description: "Knitted fabric waiting for inspection — pass into bins or send back" },
          { href: "/process/knitting-returns", label: "Yarn Returns", description: "Unknitted yarn the knitters sent back" },
        ],
      },
      /* KNITTING REPORTS (client spec "Knitting Report Module", 2026-11-19) — its own sub-module after
         Knitting, each report its own row (user 2026-11-19: "separate submodule … separate child", not
         one screen with a dropdown). All nine read one fabric-line source and share one filter toolbar
         (components/process/knitting-reports.tsx); the hub at /process/knitting-reports lists them.
         SHORT ROW LABELS (user 2026-11-19: the long names were cut off in the sidebar) — the page
         title keeps the full name (KNIT_REPORTS in knitting-report-types.ts). */
      {
        kind: "group",
        slug: "knitting-reports",
        label: "Knitting Reports",
        icon: ChartColumn,
        description: "Pending receipt, order register, cancellation, loss analysis and the yarn at knitters with its value",
        children: [
          { href: "/process/knitting-reports/pending-receipt", label: "Pending Receipt", description: "Fabric still to come back from the knitters, with days overdue" },
          { href: "/process/knitting-reports/register", label: "KO Register", description: "Every Knitting Order — knitter, order, fabric, dia, programmed kg and status" },
          { href: "/process/knitting-reports/cancellation", label: "Cancellations", description: "Cancelled orders — kg cancelled, yarn back, who and why" },
          { href: "/process/knitting-reports/pending-ko", label: "Pending KO", description: "Open orders owing fabric — programmed, delivered, pending, fulfilment %" },
          { href: "/process/knitting-reports/analysis-detailed", label: "Analysis Detail", description: "Per fabric line — dia, gauge, loop, yarn DCs, GRNs, yarn back, loss / gain" },
          { href: "/process/knitting-reports/analysis-summary", label: "Analysis Summary", description: "One row per order — yarn issued, fabric received, yarn back, variance" },
          { href: "/process/knitting-reports/abstract", label: "Analysis Abstract", description: "Per knitter — orders, kg, loss % and on-time %" },
          { href: "/process/knitting-reports/yarn-value-vendor", label: "Yarn Value by Knitter", description: "Our yarn lying at each knitter and what it is worth" },
          { href: "/process/knitting-reports/yarn-value-ko", label: "Yarn Value by KO", description: "Our yarn lying at the knitters, order by order, and its value" },
        ],
      },
      /* PROCESSING (user 2026-11-17, spec "Dyeing & Processing Delivery Module" §2.1): the processes
         after knitting — dyeing, heat setting, compacting, printing — one process or a chain on one DC,
         the fabric back at the stage the process produces (0864), and the loss against the allowed. */
      {
        kind: "group",
        slug: "processing",
        label: "Processing",
        icon: Cog,
        description: "Fabric to dyers and finishers — the delivery, the receipt, the loss",
        children: [
          { href: "/process/processing-delivery", label: "Processing Delivery (DC)", description: "Send fabric to a processor — one process or a chain, rates and stock checked" },
          { href: "/process/processing-receipts", label: "Fabric Receipt (GRN)", description: "Processed fabric back from the processor, at its new stage" },
          { href: "/process/processing-qc-pending", label: "Pending QC", description: "Processed fabric waiting for inspection — pass into bins or send back" },
          { href: "/process/processing-analysis", label: "Processing Analysis", description: "Sent, received and lost at each processor, against the allowed loss" },
        ],
      },
      /* PROCESSING STORE (user 2026-11-19, doc/process/processing-store-plan.md): the store work on
         greige / dyed fabric. NOT copies — Opening Stock, Stock Transfer and Stock Adjustment are the
         Purchase Store screens on the ONE stock ledger, offered here as `external` ↗ cards (their rows
         stay under Purchase ▸ Purchase Store; `cardOnly` cannot cross a module). They carry the fabric
         stage since 0877.
         Fabric Returns is this group's own screen. */
      {
        kind: "group",
        slug: "processing-store",
        label: "Processing Store",
        icon: Boxes,
        description: "Fabric stock — opening, transfer, adjustment and the unprocessed fabric back from processors",
        children: [
          { href: "/process/fabric-returns", label: "Fabric Returns", description: "Unprocessed fabric back from a processor — into store at the stage it was sent" },
          { href: "/purchase/opening-stock", label: "Opening Stock", description: "Opening fabric for an RE or General Stock — each line at its stage (Greige, Dyed …)", external: true },
          { href: "/purchase/transfers", label: "Stock Transfer", description: "General → RE, RE → RE, bin → bin and store → store — the stage travels with the lot", external: true },
          { href: "/purchase/adjustments", label: "Stock Adjustment", description: "Audit recount, moisture, damage and process loss — at the lot's own rate", external: true },
        ],
      },
    ],
  },

  "/hr": {
    label: "HR & Payroll",
    module: "hr_payroll",
    entries: [
      // FIRST, above People (client 2026-10-28: "there should be heading as
      // dashboard"). Being first is also what makes the HR module row land
      // here: ModuleHub on /hr redirects to the first reachable entry.
      { kind: "link", href: "/hr/dashboard", label: "Dashboard", icon: LayoutDashboard },
      {
        kind: "group",
        slug: "people",
        label: "People",
        icon: Users,
        description: "Workers, staff, salary registry, bank details and contractors",
        children: [
          { href: "/hr/workers", label: "Workers", description: "Worker master and bulk import" },
          { href: "/hr/staff", label: "Staff", description: "Staff master" },
          // UNDER PEOPLE, RIGHT AFTER STAFF (user 2026-11-27: "move the salary reg and bank to
          // the people after staff"). Fifth placement: Pay, People, standalone rows beside
          // People (2026-09-12), Pay again (2026-10-30), now People — a person's salary and
          // bank account are part of their record. URLs unchanged.
          { href: "/hr/salary-registry", label: "Salary Registry", description: "Each person's salary structure" },
          { href: "/hr/bank-details", label: "Bank Details", description: "Bank accounts salaries are paid into" },
          // The owners, apart from Staff (user 2026-11-21).
          { href: "/hr/management", label: "Management Staff", description: "Owners and directors — basic details only" },
          { href: "/hr/contractors", label: "Contractors", description: "Contractor master" },
          // Lifecycle REMOVED (user 2026-11-04: "remove lifecycle from people").
          // Team Lifecycle (joining, documents, exits, full & final) does the
          // job; the old screen held no events. /hr/lifecycle redirects there.
        ],
      },
      {
        kind: "group",
        slug: "time",
        label: "Time & Attendance",
        icon: Clock,
        description: "Attendance, piece records and leave",
        children: [
          // "Attendance Report" (user 2026-11-02: "instead here put name as
          // attendance report, I'll tell you what to put in there"); 2026-11-03:
          // the dashboard's ten cards + People table (the Day sheet and Month muster stay at ?view=day / ?view=month).
          { href: "/hr/attendance", label: "Attendance Report", description: "Today's head-count cards and who is in, late, absent or away" },
          // Client 2026-11-02 — the legacy register of the same name: every
          // punch of the day as Time 1, Time 2, … Read-only, from `punches`.
          { href: "/hr/movement-register", label: "Daily Movement Register", description: "Every punch of the day, in order, per person" },
          // User 2026-11-16: the month's FINAL attendance per person — working
          // days, present, OD, leave, LOP — with HR's day-by-day corrections (0848).
          { href: "/hr/attendance-correction", label: "Attendance", description: "The month's attendance register — P, A, pending days and corrections" },
          { href: "/hr/piece-records", label: "Piece Records", description: "Piece-rate output per worker" },
          // Leave & Encashment REMOVED (user 2026-11-03: "remove leave &
          // encashment from time and attendance"). Time Off below does the
          // same job — Leave, Permission, Encashment, Balances — and the old
          // screen held no rows (hr_leaves = 0). /hr/leave redirects there.
          // Was the Attendance page's third tab (?view=live).
          { href: "/hr/live", label: "Live", description: "What the biometric devices are sending, as it arrives" },
        ],
      },
      // TIME OFF — the MyJKKN HR port, phase 1. Straight after Time &
      // Attendance and before Pay (user 2026-11-04: "after time & attendance
      // there should be time off, after that pay") — leave is read beside
      // attendance and feeds pay. It first sat below Compliance & Setup with
      // the other MyJKKN builds (client 2026-10-29). It replaced Time &
      // Attendance ▸ Leave & Encashment on 2026-11-03. Tables, rules and
      // approvals in 0770_hr_time_off.sql.
      {
        kind: "group",
        slug: "time-off",
        label: "Time Off",
        icon: CalendarOff,
        description: "Leave, permissions, comp-off, approvals, balances and encashment",
        children: [
          // The four requests first, named alike (user 2026-11-05: "leave
          // request, permission request, on duty request, comp off request").
          { href: "/hr/time-off/leave", label: "Leave Requests", description: "Apply for leave, withdraw, cancel" },
          { href: "/hr/time-off/permission", label: "Permission Requests", description: "Short time off, in hours" },
          { href: "/hr/time-off/on-duty", label: "On Duty Requests", description: "Work away from the desk, applied in advance" },
          { href: "/hr/time-off/comp-off", label: "Comp Off Requests", description: "Claim credits for days worked, book them as leave" },
          // A late / early / missing punch explained after the day (0852, user 2026-11-17).
          { href: "/hr/time-off/regularise", label: "Regularise Requests", description: "Explain a late, early or missing punch so the day counts" },
          // 0936 — an employee asks; HOD → HR Manager → ED approve (user 2026-11-24). Sits with the
          // other requests, last of them (user 2026-12-02); the route stays /hr/advance-requests.
          { href: "/hr/advance-requests", label: "Advance Requests", description: "Ask for a salary advance and follow its approval" },
          // Leave Encashment sits after Advance Requests, as a request (user 2026-12-02).
          { href: "/hr/time-off/encashment", label: "Encashment Requests", description: "Turn unused leave into pay" },
          { href: "/hr/time-off/approvals", label: "Time Off Approvals", description: "Approve or reject leave, permissions, claims and encashments" },
          { href: "/hr/time-off/calendar", label: "Calendar", description: "Holidays, week offs and who is on leave" },
          { href: "/hr/time-off/setup", label: "Time Off Setup", description: "Leave types, leave years and blackout dates" },
        ],
      },
      {
        kind: "group",
        slug: "pay",
        label: "Pay",
        icon: Banknote,
        description: "Payroll runs, payslips, advances and adjustments",
        children: [
          { href: "/hr/payroll", label: "Payroll Runs", description: "Run payroll for a period" },
          { href: "/hr/payslip", label: "Payslips", description: "Generate and issue payslips" },
          { href: "/hr/advances", label: "Advances", description: "Advances and loans against pay" },
          /* Allowances & Deductions (/hr/adjustments) and Fines & Deductions (/hr/fines) are OFF the
             menu (user 2026-12-02: "remove both, if i wanna add, ill let u know"): recurring allowances
             are set on the person's Salary section and Pay ▸ Amendments. Both routes and their data are
             untouched; put the two rows back here to restore them. */
          { href: "/hr/comp-events", label: "Bonus & Increments", description: "Bonus, increment and compensation events" },
          // Moved from Time Off to Pay, after Bonus & Increments (user 2026-12-02); the route stays.
          { href: "/hr/time-off/balances", label: "Leave Balances", description: "Entitled, used, pending and available, per person" },
          // Allowance and Increment registers, read-only (user 2026-11-28).
          { href: "/hr/amendments", label: "Amendments", description: "Allowance and increment registers — every change, with what it replaced" },
          // 0936 — like Time Off Setup: the pay masters, edited by HR (user 2026-11-24).
          { href: "/hr/pay-setup", label: "Pay Setup", description: "Allowance, deduction and advance / loan types" },
        ],
      },
      {
        kind: "group",
        slug: "compliance",
        label: "Compliance & Setup",
        icon: Scale,
        description: "Statutory documents and payroll settings",
        children: [
          { href: "/hr/statutory", label: "Statutory Docs", description: "PF, ESI and other statutory records" },
          { href: "/hr/settings", label: "Settings", description: "Payroll heads, rules and periods" },
        ],
      },
      {
        kind: "group",
        slug: "team",
        label: "Team Lifecycle",
        icon: UserCheck,
        description: "Joining checklists, documents, assets, exits and full & final settlement",
        children: [
          { href: "/hr/team/joining", label: "Joining Checklists", description: "Each new joiner's checklist, step by step" },
          { href: "/hr/team/documents", label: "People Documents", description: "Upload Aadhaar, PAN, certificates and other papers" },
          { href: "/hr/team/verify", label: "Document Verification", description: "Verify or reject uploaded documents; see what is expiring" },
          { href: "/hr/team/assets", label: "Assets Issued", description: "ID cards, uniforms, phones and tools in each person's hands" },
          { href: "/hr/team/exits", label: "Exits", description: "Resignations, retirements and terminations, step by step" },
          { href: "/hr/team/settlements", label: "Full & Final", description: "Gratuity, leave encashment and recoveries, approved and paid" },
          { href: "/hr/team/retirements", label: "Retirements Due", description: "People reaching retirement age soon" },
          { href: "/hr/team/setup", label: "Lifecycle Setup", description: "Checklist templates, required documents, exit steps, settings" },
        ],
      },
      {
        kind: "group",
        slug: "recruitment",
        label: "Recruitment",
        icon: Briefcase,
        description: "Job openings, candidates, interviews and hiring approval",
        children: [
          { href: "/hr/recruitment/jobs", label: "Job Openings", description: "Vacancies per unit, with each one's candidate counts" },
          { href: "/hr/recruitment/candidates", label: "Candidates", description: "Every applicant from first contact to joining" },
          { href: "/hr/recruitment/interviews", label: "Interviews", description: "Interview rounds, panels and their marks" },
        ],
      },
      {
        kind: "group",
        slug: "performance",
        label: "Performance & Growth",
        icon: TrendingUp,
        description: "Appraisals, promotions and training",
        children: [
          { href: "/hr/performance/rounds", label: "Appraisal Rounds", description: "Appraisal periods per unit, and how far each has got" },
          { href: "/hr/performance/appraisals", label: "Appraisals", description: "Self-rating, supervisor rating and approval for each person" },
          { href: "/hr/performance/promotions", label: "Promotions", description: "Promotions sent for approval; approval sets the designation" },
          { href: "/hr/performance/training", label: "Training", description: "Training sessions, attendance and certificates" },
        ],
      },
      {
        kind: "group",
        slug: "conduct",
        label: "Conduct & Policies",
        icon: ShieldAlert,
        description: "Memos, disciplinary cases and the policy library",
        children: [
          { href: "/hr/conduct/memos", label: "Memos", description: "Memos issued to a person, their reply, and how each was closed" },
          { href: "/hr/conduct/cases", label: "Disciplinary Cases", description: "Enquiry, hearing and a decision approved by the MD" },
          { href: "/hr/conduct/policies", label: "Policies", description: "Written policies, their versions, and who has read them" },
        ],
      },
      // 0823 (2026-11-06): events sent as real Google Calendar invitations,
      // guests picked by Employee ID. One screen, so a standalone row.
      { kind: "link", href: "/hr/events", label: "Events", icon: CalendarClock },
    ],
  },

  "/logistics": {
    label: "Logistics",
    module: "logistics",
    entries: [
      {
        kind: "group",
        slug: "documents",
        label: "Shipping Documents",
        icon: FileText,
        description: "Proforma invoices and letters of credit",
        children: [
          { href: "/logistics/proforma", label: "Proforma Invoices", description: "Raise proforma invoices for a shipment" },
          { href: "/logistics/lc", label: "Letters of Credit", description: "Letters of credit and their terms" },
        ],
      },
      {
        kind: "group",
        slug: "exports",
        label: "Export Incentives",
        icon: BadgeIndianRupee,
        description: "EPCG declarations and incentive claims",
        children: [
          { href: "/logistics/epcg", label: "EPCG Declarations", description: "EPCG scheme declarations" },
          { href: "/logistics/incentives", label: "Export Incentives", description: "Track and claim export incentives" },
        ],
      },
      {
        kind: "group",
        slug: "categories",
        label: "Categories",
        icon: Tags,
        description: "Export and order category assignment",
        children: [
          { href: "/logistics/export-categories", label: "Export Categories", description: "Maintain export category master" },
          { href: "/logistics/order-categories", label: "Order Category Assign", description: "Assign orders to export categories" },
        ],
      },
    ],
  },

  // Vehicle & Transport (doc/vehicle program/plan.md D1, 2026-10-29) — its OWN
  // sidebar module since the same day (user: "move the transport as separate
  // … new menu"); it was a group under Logistics. THE ROUTES DID NOT MOVE:
  // the module root is `/logistics/transport`, and the sidebar picks a module
  // by longest prefix (`activeModule`), so these screens light Transport, not
  // Logistics. Same permission key (`logistics`) — a menu split, not an access
  // change. Trip detail (/logistics/transport/trips/[id]) is a document reached
  // from the board, not a row; the group slug is `operations`, not `trips`, so
  // a hub page never sits on top of that document's segment.
  "/logistics/transport": {
    label: "Transport",
    description: "Vehicles, trip requests, dispatch and the fleet board",
    module: "logistics",
    entries: [
      // OVERVIEW — FIRST (wave 2, 2026-11-06). The module's landing page; `/logistics/transport` redirects here.
      { kind: "link", href: "/logistics/transport/overview", label: "Overview", icon: LayoutDashboard, moduleGrant: true },
      {
        kind: "group",
        slug: "operations",
        label: "Trips",
        icon: Truck,
        description: "Book a vehicle, pool requests onto it and follow the trip",
        children: [
          { href: "/logistics/transport/requests", label: "Trip Requests", description: "Book a vehicle for an order's material", newUntil: "2026-11-30" },
          { href: "/logistics/transport/dispatch", label: "Dispatch", description: "Pool pending requests onto a vehicle", newUntil: "2026-11-30" },
          { href: "/logistics/transport/board", label: "Fleet Board", description: "Live trips, status and load per vehicle", newUntil: "2026-11-30" },
          { href: "/logistics/transport/map", label: "Fleet Map", description: "Places, their fences and every vehicle on a trip", newUntil: "2026-12-31" },
        ],
      },
      {
        kind: "group",
        slug: "setup",
        label: "Fleet Setup",
        icon: Settings,
        description: "The vehicles and the places they stop at",
        children: [
          { href: "/logistics/transport/vehicles", label: "Vehicles", description: "Vehicle master — number, type, payload, GPS device", newUntil: "2026-11-30" },
          { href: "/logistics/transport/places", label: "Transport Places", description: "Units, vendors and other stops with their geofence", newUntil: "2026-11-30" },
        ],
      },
    ],
  },

  "/finance": {
    label: "Finance",
    module: "finance",
    entries: [
      // OVERVIEW — FIRST (wave 3, 2026-11-06). The module's landing page; `/finance` redirects here.
      { kind: "link", href: "/finance/overview", label: "Overview", icon: LayoutDashboard, moduleGrant: true },
      {
        kind: "group",
        slug: "setup",
        label: "Chart & Setup",
        icon: BookOpen,
        description: "Accounts, cost centres, cost heads and party openings",
        children: [
          { href: "/finance/accounts", label: "Chart of Accounts", description: "Account groups and heads" },
          { href: "/finance/cost-centres", label: "Cost Centres", description: "Cost centre master" },
          { href: "/finance/cost-heads", label: "Cost Heads & Items", description: "Cost heads and their items" },
          { href: "/finance/party-openings", label: "Party Openings", description: "Opening balances per party" },
        ],
      },
      {
        kind: "group",
        slug: "ar-ap",
        label: "Payables & Receivables",
        icon: ArrowRightLeft,
        description: "Bills, invoices and debit or credit notes",
        children: [
          { href: "/finance/payables", label: "Payables", description: "Vendor bills and payment due" },
          { href: "/finance/receivables", label: "Receivables", description: "Customer invoices and receipts" },
          { href: "/finance/notes", label: "Debit / Credit Notes", description: "Raise debit and credit notes" },
        ],
      },
      {
        kind: "group",
        slug: "banking",
        label: "Banking",
        icon: Landmark,
        description: "Limits, journals, cheques, forward contracts and rates",
        children: [
          { href: "/finance/bank-limits", label: "Bank Limits", description: "Sanctioned limits per bank" },
          { href: "/finance/bank-journals", label: "Bank Journals", description: "Bank receipt and payment entries" },
          { href: "/finance/cheques", label: "Cheque Register", description: "Issued and received cheques" },
          { href: "/finance/forward-contracts", label: "Forward Contracts", description: "Forward cover against export receivables" },
          { href: "/finance/exchange-rates", label: "Exchange Rates", description: "Period exchange rates" },
        ],
      },
      {
        kind: "group",
        slug: "invoicing",
        label: "Invoicing",
        icon: Receipt,
        description: "Provisional and domestic invoices",
        children: [
          { href: "/finance/provisional-invoices", label: "Provisional Invoices", description: "Raise provisional invoices" },
          { href: "/finance/domestic-invoices", label: "Domestic Invoices", description: "Domestic sales invoices" },
        ],
      },
      {
        kind: "group",
        slug: "results",
        label: "Ledger & Results",
        icon: ChartColumn,
        description: "General ledger, other entries and shipment profitability",
        children: [
          { href: "/finance/ledger", label: "General Ledger", description: "Journals and ledger enquiry" },
          { href: "/finance/other-entries", label: "Other Income / Expense", description: "Entries outside AR and AP" },
          { href: "/finance/pnl", label: "Shipment P&L", description: "Profitability per shipment" },
        ],
      },
    ],
  },

  // RESOLVE HUB — broken-item tickets (doc/resolve/resolve-hub-plan.md §9).
  // Reporting is for everyone; Work, Analytics and Administration each check
  // their own `RH` key on the page, so the module grant only opens the hubs.
  "/resolve": {
    // SIMPLE WORDS (user 2026-10-28): every label here must read for a worker
    // with five years of school — no "triage", "SLA", "routing" or "queue".
    label: "Help & Repairs",
    description: "Tell us a problem, get it fixed, and see what is still broken",
    module: "resolve",
    entries: [
      // DE-DUPLICATED 2026-10-26 (user: "a lot duplicated page in side bar").
      // Three jobs, three groups: raise it, work it, watch it. Dropped rows,
      // each still reachable: IT Help Request (it IS Report a Problem with the
      // IT lane picked — /resolve/report/service still opens it and resolves to
      // that screen) and Complaints (a handler works them in the Inbox; the
      // URL redirects there). The four dashboards moved under one Reports row.
      {
        kind: "group",
        slug: "reporting",
        label: "Ask for Help",
        icon: LifeBuoy,
        tint: "blue",
        description: "Tell us a problem and see what happened to it",
        children: [
          { href: "/resolve/report", label: "Tell a Problem", description: "Something broken, IT help, something to buy, or a complaint — tell us in one chat, or note it for someone who called" },
          { href: "/resolve/my-reports", label: "My Problems", description: "Everything you told us — say it is fixed, open it again, or give stars" },
          // "Check My Complaint" (/resolve/track → the PUBLIC /p/track) left the
          // sidebar 2026-11-25 (user: "remove check my complaint"). The URL is
          // kept: the anonymous receipt and the help chat still link to /p/track,
          // and that is the way in — a secret complaint is followed by its link.
        ],
      },
      // MY JOBS IS A PLAIN ROW (user 2026-11-26, 10 rows → 6,
      // https://claude.ai/artifact/E6TGwZCSMGtzeA6w5gAPJ3). The "Do the Work"
      // group held three rows; Give Out Jobs became My Jobs' "Give out" tab
      // (`/resolve/triage` redirects there) and Note a Phone Call became Tell a
      // Problem's "For someone who called" tab (`/resolve/desk/log`), so the
      // group's hub `/resolve/work` redirects to My Jobs. One inbox for every
      // lane (2026-10-26) — it replaced My Work, Requirements and Complaints.
      // "How to Fix" (/resolve/kb) left the sidebar 2026-11-25; its screen is
      // kept for the ticket's "save as fix steps" and the help chat.
      { kind: "link", href: "/resolve/inbox", label: "My Jobs", icon: Wrench, tint: "amber" },
      {
        kind: "group",
        slug: "insights",
        label: "See Progress",
        icon: Activity,
        tint: "violet",
        description: "How the work is going — counts, who has what, and every job",
        children: [
          // 5 rows → 3 (user 2026-11-25): Problem Summary + IT Summary are one
          // Summary row, Work per Person + IT Staff Scores one People row, each
          // with a Repair / IT switch. `/resolve/desk/dashboard` and
          // `/resolve/desk/performance` redirect to the IT side.
          // Summary + People are one Reports row with two tabs (user 2026-11-26);
          // `/resolve/workload` redirects to the People tab.
          { href: "/resolve/analytics", label: "Reports", description: "Summary and People tabs, each Repair or IT — what breaks most, how fast it gets fixed, and jobs per person" },
          { href: "/resolve/jobs", label: "All Jobs", description: "Every job in this unit — filter it and download it" },
        ],
      },
      {
        kind: "group",
        slug: "setup",
        label: "Settings",
        icon: Settings,
        tint: "teal",
        description: "Places and QR stickers, job types and teams, the Assist problem list and unit rules",
        // 9 rows → 6 (user 2026-11-25), then 6 → 3 (user 2026-11-26). Job Types & Teams has a
        // Repair / IT / Complaint switch (Repair Setup, IT Desk Setup and Complaint Types were
        // three rows answering "who handles it"). Assist & Unit Rules was removed the same day
        // (option A): Problem List and Unit Rules are Job Types & Teams' fourth side,
        // "Assist & Rules". Every old address redirects onto its side and tab.
        children: [
          { href: "/resolve/setup/places", label: "Places & QR Stickers", description: "Rooms, machines and things, and their QR stickers" },
          { href: "/resolve/setup/job-types", label: "Job Types & Teams", description: "Repair, IT and complaint types, the team for each, IT reply time, the Assist problem list and unit rules" },
        ],
      },
    ],
  },

  "/admin": {
    label: "Administration",
    module: "system_admin",
    entries: [
      // OVERVIEW — FIRST (wave 2, 2026-11-06). The module's landing page; `/admin` redirects here.
      { kind: "link", href: "/admin/overview", label: "Overview", icon: LayoutDashboard, moduleGrant: true },
      // USERS & ACCESS LEADS THE MODULE (user 2026-10-01, "struggling to find
      // the user and access control" — https://claude.ai/artifact/TMbj3C6rLF8NSMsenKf6J2).
      // The sidebar folds groups to one open at a time, and as the SECOND group
      // this one was shut on every other Admin screen, hiding Users and Access
      // Control behind a heading that also repeated a screen's own name
      // ("ACCESS CONTROL › Access Control"). First, and renamed; the slug,
      // routes and screens are unchanged.
      {
        kind: "group",
        slug: "access",
        label: "Users & Access",
        icon: UserCog,
        description: "Who may sign in, what each role may open, and edits to approved orders",
        // THREE ROWS, ONE JOB EACH (user 2026-11-13: "user access control look
        // much cluttered … set up an organized one"). A person is set up on ONE
        // screen — Users: login, roles, units and extra screens in one editor.
        // User Permissions was a second list of the same people with a second
        // Status switch meaning something else; it now redirects to Users
        // (declared in REDIRECTED, scripts/check-module-groups.mts). Home
        // Favourites and the Audit Log moved to System — neither grants access.
        children: [
          // ROLES FIRST (user 2026-11-13: "move Roles & Permissions as first,
          // user as second") — a role is set up once, then given to people.
          {
            href: "/admin/access-control",
            label: "Roles & Permissions",
            description: "Screen access by role — everyone holding a role gets its access",
          },
          { href: "/admin/users", label: "Users", description: "Each person's login, roles, units and extra screens" },
          // RESTORED (2026-11-13). The 09-30 merge redirected this route to
          // User Permissions, which never rendered the grant screen — so no
          // override could be granted from anywhere for six weeks.
          {
            href: "/admin/permission-overrides",
            label: "Approved Order Edits",
            description: "Time-limited permission for one person to correct an approved order",
          },
        ],
      },
      {
        kind: "group",
        slug: "organisation",
        label: "Organisation",
        icon: Building2,
        description: "Company profile and divisions",
        // DOCUMENT NO FORMAT LEFT THIS GROUP (client 2026-08-12). It is the
        // legacy Configure ▸ System screen and now lives at
        // /masters/system/document-no-format; /admin/document-no-formats is a
        // `redirect()`, declared in `REDIRECTED` in
        // scripts/check-module-groups.mts so assertion 6 keeps checking it
        // rather than being quietly relieved of an entry.
        //
        // MOVED, NOT COPIED. Leaving the card here as well would be two sidebar
        // rows opening one page — the duplication this whole registry exists to
        // ban. `cardOnly` is not the escape hatch either: that flag is for a
        // second listing WITHIN a module, and the row now belongs to a different
        // module entirely.
        children: [
          { href: "/admin/company", label: "Company Profile", description: "Legal entity, address and identifiers" },
          { href: "/admin/divisions", label: "Divisions", description: "Divisions and units" },
        ],
      },
      {
        kind: "group",
        slug: "resources",
        label: "Resources",
        icon: HardDrive,
        description: "Assets and couriers",
        children: [
          { href: "/admin/assets", label: "Assets", description: "Asset register" },
          { href: "/admin/couriers", label: "Courier", description: "Courier partners and tracking" },
        ],
      },
      {
        kind: "group",
        slug: "system",
        label: "System",
        icon: Server,
        description: "Notifications, scheduled jobs, the audit log, approval settings, Home tiles and the design reference",
        // doc/admin/notification-management-plan.md §5. Scheduled Jobs is its
        // own row, not a Notifications tab: the jobs advance approvals and
        // raise order alerts, not only notifications.
        children: [
          {
            href: "/admin/notifications",
            label: "Notifications",
            description: "Every alert the app sends — who it reached, what failed, and the devices alerts go to",
          },
          {
            href: "/admin/jobs",
            label: "Scheduled Jobs",
            description: "The automatic jobs — when each last ran, whether it is late, and Run now",
          },
          { href: "/admin/audit", label: "Audit Log", description: "Who changed what, and when" },
          // 2026-11-24 (doc/admin/approval-settings-plan.md): every module's approval chain —
          // replaces /approvals/flows, which redirects here.
          { href: "/admin/approval-settings", label: "Approval Settings", description: "Who approves what in every module — rules, tiers, time limits" },
          // 0881 (client 2026-11-19): app-wide limits — the knitting Max Allowed Fabric Gain %.
          { href: "/admin/master-rules", label: "Master Rules", description: "App-wide limits the screens enforce — fabric gain % on knitting receipts" },
          // 0812 (user 2026-11-05): the tiles each role starts with on Home — "Everyone"
          // first, because self-service staff sign in with no role at all.
          { href: "/admin/home-favourites", label: "Home Favourites", description: "The tiles each role starts with on Home" },
          // 0942 · 0945: the software provider's AI pages. Drawn for the provider login
          // ONLY (screenVisible / canViewHref ▸ lib/ai/provider-email.ts) and 404 for
          // everyone else, the client's Super Admin included (user 2026-11-27).
          { href: "/admin/ai-usage", label: "AI Usage", description: "AI tokens used each month and the amount payable" },
          { href: "/admin/ai-billing", label: "AI Billing", description: "AI cost and billing by feature and date — input/output tokens, USD and ₹" },
          {
            href: "/admin/design-reference",
            label: "Design Reference",
            description: "Buttons, status colours, colour tokens and icons — live, in your theme",
          },
        ],
      },
    ],
  },
};

/** The sidebar `children` for a module — groups become one row each. */
export interface NavChild {
  href: string;
  label: string;
  /** The group's heading icon (`ModuleGroup.icon`); absent on a plain link. */
  icon?: LucideIcon;
  /** The section's own colour tile in the sidebar (lib/nav/tints.ts); absent = grey. */
  tint?: NavTint;
  /**
   * A group's OWN children, one level further in — the sidebar's THIRD
   * level (client override, 2026-09-05: Sidebar normally stops at two, per
   * this file's own "one rule" above). Present only for a `kind: "group"`
   * entry, and only when it has children worth listing; `cardOnly` ones are
   * excluded (their row lives in another group) and so are `todo` ones
   * (no route exists yet to link to).
   */
  children?: { href: string; label: string; newUntil?: string }[];
}

export function moduleNavChildren(moduleHref: string): NavChild[] | undefined {
  const grouping = MODULE_GROUPS[moduleHref];
  if (!grouping) return undefined;
  return grouping.entries
    // `hidden` groups keep their hub page and their URL — they are simply not
    // offered as a row. See the flag's own note for when that is safe.
    .filter((e) => !(e.kind === "group" && e.hidden))
    .map((e) =>
      e.kind === "group"
        ? {
            href: `${moduleHref}/${e.slug}`,
            label: e.label,
            icon: e.icon,
            tint: e.tint,
            children: e.children
              .filter((c) => !c.cardOnly && c.status !== "todo")
              .map((c) => ({ href: c.href, label: c.label, newUntil: c.newUntil })),
          }
        : { href: e.href, label: e.label, icon: e.icon, tint: e.tint },
    );
}

/** A group plus its module context, for the hub page. `null` when unknown. */
export function findGroup(moduleHref: string, slug: string) {
  const grouping = MODULE_GROUPS[moduleHref];
  if (!grouping) return null;
  const group = grouping.entries.find(
    (e): e is ModuleGroup => e.kind === "group" && e.slug === slug,
  );
  if (!group) return null;
  return {
    group,
    moduleHref,
    moduleLabel: grouping.label,
    module: grouping.module,
  };
}

/**
 * The GROUP a card opens, when that card opens another hub of the same module
 * rather than a screen. `null` for an ordinary leaf.
 *
 * A card that leads to more cards must not look like a card that leads to work,
 * and there is exactly one of those today: Garment Orders ▸ "Amendments" opens
 * `/orders/changes`, which is itself a card grid. Rendered identically to its
 * nine siblings, it promises a screen and delivers another list — a milder form
 * of the loop the 08-07 regrouping was reported for (client 2026-08-08).
 *
 * DERIVED, NEVER DECLARED. The answer is already in this file: a card opens a
 * hub exactly when its href is a registered group route of the same module,
 * which is the same set assertion 8 in `scripts/check-module-groups.mts` builds
 * to permit the link in the first place. A flag beside it could be forgotten on
 * the next nested sub-module, or left behind when one stops being a hub; this
 * cannot go stale because there is nothing to keep in sync.
 *
 * A single segment only — `/purchase/indents/approval` is a screen beneath a
 * screen, not a hub — and the module root resolves to nothing, so the "All
 * Orders" card stays an ordinary card.
 */
export function groupAtRoute(
  moduleHref: string,
  href: string,
): ModuleGroup | null {
  if (!href.startsWith(moduleHref + "/")) return null;
  const slug = href.slice(moduleHref.length + 1);
  if (!slug || slug.includes("/")) return null;
  return findGroup(moduleHref, slug)?.group ?? null;
}

/** Same test the sidebar uses: exact match, or a segment beneath it. */
function onRoute(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(href + "/");
}

/**
 * The sidebar row that owns a route — the GROUP containing the leaf, or the
 * standalone link itself. `undefined` when the module isn't grouped or nothing
 * matches, so the caller can fall back to a plain prefix scan.
 *
 * This exists because grouping is navigational and the leaf routes did NOT
 * move: `/planning/fabric-bom` is a child of the "Bill of Materials" row but is
 * not a path beneath `/planning/bom`, so the sidebar's prefix test alone would
 * highlight no sub-module at all and the operator would lose their place.
 * Master Data never needed this — its entities really are nested under the hub
 * (`/masters/materials/yarn`), which is exactly the difference re-parenting
 * every route would have bought, at the cost of every existing deep link.
 *
 * Longest match wins, for the same reason the plain scan sorts by length:
 * `/purchase/indents/approval` must beat `/purchase/indents`, which is the pair
 * that sat side by side in the old flat list.
 *
 * A CHILD EQUAL TO THE MODULE ROOT IS SKIPPED. A hub may list its module root as
 * a card — Orders ▸ Order Entry lists "Garment Orders" → `/orders`, the screen an
 * order is entered on. Without this guard that leaf matches the pathname
 * `/orders`, so visiting the module root would highlight the *sub-module* row and
 * `sidebar.tsx` would drop `parentStrong` from the module row entirely: the
 * operator lands on Orders and the sidebar says they are in Order Entry.
 */
export function owningNavHref(
  moduleHref: string,
  pathname: string,
): string | undefined {
  const grouping = MODULE_GROUPS[moduleHref];
  if (!grouping) return undefined;

  let bestRow: string | undefined;
  let bestLen = -1;
  const consider = (row: string, matched: string) => {
    if (onRoute(pathname, matched) && matched.length > bestLen) {
      bestRow = row;
      bestLen = matched.length;
    }
  };

  for (const e of grouping.entries) {
    if (e.kind === "link") {
      consider(e.href, e.href);
      continue;
    }
    const groupHref = `${moduleHref}/${e.slug}`;
    consider(groupHref, groupHref); // the hub page itself
    for (const c of e.children) {
      if (c.href === moduleHref) continue; // the module row owns its own route
      if (c.cardOnly) continue; // a card here; its row is in another group
      consider(groupHref, c.href);
    }
  }
  return bestRow;
}

/**
 * Every screen inside a module's groups, flattened, each tagged with the group
 * it belongs to. Empty for an ungrouped module.
 *
 * This is what keeps SEARCH working. Nav search walks a module's sidebar
 * `children`, and those are now groups — so a leaf like "Fabric BOM" stopped
 * being a row anything could match, and every `SECTION_ACTIONS` entry keyed to
 * a leaf href ("/hr/workers" → "New Worker") went with it. Grouping is meant to
 * shorten the sidebar, not to hide screens from the command palette.
 *
 * TWO children are held back, for opposite reasons — one is listed elsewhere,
 * the other is not a screen at all.
 */
export function moduleLeafItems(
  moduleHref: string,
): { href: string; label: string; groupLabel: string }[] {
  const grouping = MODULE_GROUPS[moduleHref];
  if (!grouping) return [];
  return grouping.entries.flatMap((e) =>
    e.kind === "group"
      ? e.children
          // A `cardOnly` child is a second listing of a screen that already
          // reaches search from its owning group; including it here would put
          // the same screen in the palette twice, under two group labels.
          //
          // A `todo` child has NO ROUTE — that is what the flag means, and the
          // check asserts both directions of it. Offering one to the command
          // palette is offering a search result that 404s, and assertion 7
          // ("every screen a group hides is still findable") would then confirm
          // the unbuilt screen as reachable. A check agreeing with a broken
          // promise is worse than no check: it is the shape of the `created_by`
          // sweep that shipped 143 correct-looking columns full of dashes.
          //
          // An `unavailable` child is excluded for the same reason arrived at
          // from the opposite direction: its route DOES resolve, so the palette
          // result does not 404 — it lands the operator on a clean, empty table
          // that cannot save. A search hit that silently goes nowhere useful is
          // the worse of the two, because nothing about it looks wrong.
          .filter((c) => !c.cardOnly && c.status === undefined)
          .map((c) => ({
            href: c.href,
            label: c.label,
            groupLabel: e.label,
          }))
      : [],
  );
}

/** Every group route, so a check can assert a hub page exists for each. */
export function allGroupRoutes(): string[] {
  return Object.entries(MODULE_GROUPS).flatMap(([moduleHref, g]) =>
    g.entries
      .filter((e): e is ModuleGroup => e.kind === "group")
      .map((e) => `${moduleHref}/${e.slug}`),
  );
}

/**
 * A route that renders a card index (`ModuleHub` for a module root,
 * `GroupHub` for a group's own hub page) rather than a real screen — a
 * grouped module's root, or any `${moduleHref}/${slug}` from its registry.
 *
 * Nothing else qualifies: a `kind: "link"` entry (e.g. `/purchase/vendors`)
 * IS the destination, never a hub in front of one, and a module absent from
 * `MODULE_GROUPS` (Sales, Reports, Analytics, Masters, …) is left alone —
 * this only ever answers from data the registry actually states, never a
 * guess about a module's shape.
 *
 * The workspace tab bar reads this to skip auto-registering a tab while the
 * operator is only drilling through the hierarchy on the way to a screen —
 * the sidebar is what shows that hierarchy; the tab bar shows where they
 * landed.
 */
export function isHubRoute(pathname: string): boolean {
  if (pathname in MODULE_GROUPS) return true;
  return allGroupRoutes().includes(pathname);
}
