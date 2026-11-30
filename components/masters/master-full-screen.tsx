"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { usePathname } from "next/navigation";
import { ChevronLeft, Menu, X, type LucideIcon } from "lucide-react";
import { BackLink } from "@/components/ui/back-link";
import { Button } from "@/components/ui/button";
import { Truncated } from "@/components/ui/truncated";
import { LockScope, UnlockScope } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import {
  focusablesIn,
  focusField,
  focusFirstField,
  focusLastField,
  isFieldLike,
  isOffTabPath,
  registerContentEdge,
} from "@/lib/focus";
import { useRegisterShortcut } from "@/lib/shortcuts";
import { useEditorPresence } from "@/lib/editor-presence";
import { useTabSection } from "@/lib/workspace-tabs";
import { openMenuPeek } from "@/lib/menu-peek";
import { useBelowTabStrip } from "@/lib/ui/use-below-tab-strip";
import {
  useModalGuard,
  useUnsavedGuard,
  confirmDiscard,
  hasOpenModalInDom,
} from "@/lib/reload-guard";

/**
 * The COMPLEX-tier editor surface: a full-screen takeover with a left section
 * rail (horizontal chip strip on mobile), sticky identity header and a
 * Cancel / [Save as Draft] / Save footer. Extracted from
 * customer-master-screen.tsx — section-SWITCHING (one section rendered at a
 * time), not scroll-spy, which is the proven UX there.
 *
 * Deliberately NOT portaled and fixed at z-[80]: nested picker Sheets keep
 * their default zIndexBase=90 and stack above it, exactly as customer/vendor
 * already rely on.
 *
 * Escape closes this surface. It deliberately did NOT, on the grounds that
 * "closing a dirty 30-field form must be an explicit ✕ / Cancel" — a sound
 * objection to an Escape that discarded work silently, which is the only kind
 * that existed at the time. Escape now asks first (`confirmDiscard`), so the
 * objection is answered rather than overruled, and Escape can mean the same
 * thing here as everywhere else in the app (client 2026-07-27).
 */
export type FullScreenSection = {
  key: string;
  label: string;
  icon: LucideIcon;
  /** Completion dot on the rail ("has data"). */
  done?: boolean;
  /**
   * THIS ROW BELONGS UNDER THE ONE ABOVE IT — indented on the rail.
   *
   * A record whose first section grows past a screenful has to break somewhere,
   * and the operator asked for the break to be VISIBLE in the rail rather than
   * a run of headings inside one long pane (client 2026-09-11, HR Staff: "in
   * detail the 3 lines can be there, under the details other all heading can
   * show in left side bar under the detail ... so if i click from the left side
   * only those regarding fields can show").
   *
   * INDENTATION ONLY — it is NOT a collapsible tree, and deliberately so. Every
   * row stays in `sections`, so the arrow walk, `goToSection`, the Tab hand-off
   * between panes and `sectionValidity` all keep seeing one flat list; a parent
   * that could hide its children would be able to hide a blank mandatory field
   * from the operator while still blocking Save, which is the failure
   * `sectionValidity` exists to prevent.
   *
   * The parent is simply whichever row precedes it, so ordering IS the nesting.
   */
  sub?: boolean;
  /**
   * A CATEGORY ROW THAT OWNS NO PANE — clicking it opens its FIRST CHILD.
   *
   * Some parents have content of their own and some do not, and the difference
   * is real rather than a style choice. HR Staff's `Detail` keeps the identity
   * block, so its pane is worth opening; `General` is nothing BUT its four
   * groups (Permanent Address, Correspondence Address, Personal, Identifiers),
   * so a `General` pane would be a blank screen with a footer.
   *
   * One rule covers both: a parent shows whatever is not in a child, and where
   * that is nothing, the row becomes pure navigation. `content` should be
   * `null` on such a row — it is never rendered.
   *
   * ENFORCED BY `resolveSection` at every place the section changes — the
   * initial section, `goToSection` (rail click, a blocked Save's jump) and the
   * rail's arrow walk — and the Tab / Enter hand-off skips the row outright.
   * This used to claim `goToSection` was the only door; it was not, and the
   * category rows opened blank until all four were covered.
   *
   * Requires at least one `sub` row beneath it. A `groupOnly` row with no
   * children would be a dead end, so it falls back to behaving normally.
   */
  groupOnly?: boolean;
  /**
   * NOTHING TO TYPE IN HERE RIGHT NOW — the Tab / Enter hand-off passes OVER
   * this section instead of landing in it (client 2026-08-19).
   *
   * For a section that is switched off rather than empty: Pack type(s) with Pack
   * off renders one sentence and a "Turn Pack on" button, so tabbing into it put
   * the cursor somewhere it could not type and `land()` fell back to the rail.
   *
   * DECLARE IT ON THE SAME OBJECT THAT RENDERS THE EMPTY CONTENT. Where a
   * section is chosen by a ternary — as Pack type(s) is — put `skipTab: true`
   * inside the OFF branch, so the flag and the fieldless panel are one object
   * and cannot drift apart. A flag computed separately from the content it
   * describes is a flag that will one day describe the wrong thing.
   *
   * It is about the TYPING PATH only. The rail still lists the section, the
   * mouse and the rail's arrow keys still reach it, and the button inside still
   * works — which is the point, since that button is what switches the section
   * back on.
   *
   * Do NOT use it to hide a section that merely looks empty: a grid with no rows
   * yet still has a "+ Add" the operator is meant to reach, and a section with
   * read-only fields is still somewhere they may want to read. This is for a
   * section with no focusable field at all.
   */
  skipTab?: boolean;
  /**
   * THE SECTION CANNOT BE ENTERED AT ALL — a stronger `skipTab` (client
   * 2026-08-31: "if pack no means it should disable the focus, no need to go the
   * section … if yes only that time only need to allow the focus to move to the
   * section").
   *
   * `skipTab` takes a section off the TYPING path and deliberately leaves the
   * rail's arrows and the mouse able to reach it, because the section's own
   * button was how it switched itself back on. This goes further: the rail row
   * is a disabled `<button>`, so it is not focusable, not clickable, and
   * `railButtons` filters it out of the arrow / Home / End walk. The Tab and
   * Enter hand-off skips it too — `disabled` implies `skipTab`, so a caller
   * cannot set one and forget the other.
   *
   * ## ONLY WHERE THE SWITCH LIVES SOMEWHERE ELSE
   *
   * This is the difference between a gate and a dead end, and it is the same
   * trap the Styles grid hit when `hideAdd` removed the only route to a second
   * style. Pack type(s) is safe because `Pack` is a field on **Order Info** — the
   * operator turns it on where they turned it off. **Never set this on a section
   * whose own content holds the only control that re-enables it**: the section
   * would be unreachable and the switch inside it unreachable with it.
   *
   * A disabled section is still LISTED, greyed, so the operator keeps their map
   * of the document — a rail whose rows come and go loses them their place, and
   * the row is what says the section exists and is switched off.
   */
  disabled?: boolean;
  /**
   * BLOCKING problems in this section — a red count on the rail, replacing the
   * `done` dot, and where `goToSection(key, "problem")` steers.
   *
   * It exists because only ONE section is mounted at a time, which makes a
   * blocked Save unexplainable without it: `customer-master-screen.tsx:1649`
   * and `vendor-master-screen.tsx:2240` both read
   *   canSave: !!form.name.trim() && !gstDupError && !nameDupError
   * where those two errors render in two DIFFERENT sections. An operator on
   * Identity with a colliding GST number on General sees a dead Save button, no
   * error anywhere on screen, and — until `goToSection` below — no way for the
   * screen to take them there even if it knew.
   *
   * A COUNT, not a dot: on a ten-section document a dot says "something is
   * wrong here" and a count says how much is left, which is the difference
   * between one trip to the section and three.
   *
   * Blocking only. Derive it from `blockingBySection` in `lib/screens/validity.ts`
   * so that a red badge and a cursor that will not leave a field always mean the
   * same thing — an advisory that deadened a section would teach the operator to
   * distrust both.
   */
  problems?: number;
  /**
   * THIS SECTION LIFTS THE 1180px CONTENT CAP.
   *
   * For a section whose whole content is one wide `ChildGrid` — a line grid with
   * ten or more columns — and nothing else. Client, 2026-08-17: a Fabric BOM line
   * carries 14 fields, and under the cap they could only be stacked four-per-row,
   * so ONE line filled four bands of the screen while the pane sat inside two
   * inches of empty margin on either side.
   *
   * ## WHY THE CAP EXISTS, AND WHY THIS DOES NOT REPEAL IT
   *
   * 1180px is `doc/ui/LAYOUT.md` §1 and it stops FIELDS stretching to absurd
   * widths on a wide monitor — a Year box 900px across. That reasoning is about a
   * `FieldGrid`, whose columns divide the pane between them. A `<table>` divides
   * nothing: every column carries its own declared width, so extra pane width
   * buys columns rather than stretching them, and the argument the cap rests on
   * does not apply to the case this flag is for.
   *
   * So it is per SECTION and opt-in, not a new default. A section carrying
   * ordinary fields must never set it: those really would stretch.
   *
   * ## IT DOES NOT MAKE A GRID SCROLL SIDEWAYS — IT IS WHAT AVOIDS THAT
   *
   * `ChildGrid`'s table sits in an `overflow-x-auto` wrapper, so declared widths
   * summing past the pane produce the horizontal scrollbar the operator's rule 4
   * bans. More pane is what lets the sum fit. Below the breakpoint the grid still
   * falls back to stacked cards on its own, so a narrow screen stacks rather than
   * scrolling — which is the same answer rule 4 gives, reached from the other
   * side.
   */
  wide?: boolean;
  /** Rendered only while this section is active. */
  content: ReactNode;
};

/**
 * WHY A FORWARD STEP IS REFUSED, AND HOW FAR THE REFUSAL REACHES.
 *
 * `stepGuard` returning a bare STRING is the original behaviour and is
 * unchanged: Next refuses, the rail stays free. The object form exists
 * because the two guards this shell now carries want different reaches, and
 * the difference is not a preference — it is a property of where the fix is.
 *
 *   - The Quantities guard (2026-08-30) refuses a breakup that contradicts a
 *     PO Qty typed on ANOTHER tab. Its own note is emphatic that the rail must
 *     stay open, because "the only cell that can satisfy the rule would be
 *     behind the rule". Bare string. Nothing about it changes.
 *   - The Style(s) guard (client 2026-08-31: "block progress to subsequent
 *     tabs") refuses a line missing its own mandatory cells. Every one of
 *     those cells is ON the Style(s) tab, so there is no repair trip to
 *     protect and the locked-room argument does not arise. `sealRail: true`.
 *
 * BACKWARD IS ALWAYS FREE, WHICHEVER FORM IS USED, and that is what makes the
 * seal safe rather than a trap: the rail refuses only a move to a LATER
 * section, so an operator held on Style(s) can still go back to Order Info,
 * and one held anywhere can always retreat. `goToSection` — the imperative
 * path `revealFirstProblem` uses — is never guarded at all, so "take me to the
 * problem" outranks every seal.
 */
export type StepBlock = {
  /** What the operator is told. The screen owns the wording. */
  reason: string;
  /** Also refuse a FORWARD rail click and Tab off the last field. */
  sealRail?: boolean;
};

/**
 * Where the cursor lands after a section switch.
 *
 * `"problem"` and `{fieldId}` are consulted only AFTER the target section has
 * mounted — which is the whole reason validity is computed from state rather
 * than read off the DOM. A blank mandatory field on an inactive section has no
 * node, so it carries no `data-required-empty` for a query to find.
 */
/**
 * `"rail"` means DO NOT MOVE THE CURSOR — the rail already has it.
 *
 * Every other landing pulls focus into the section that just opened, which is
 * right when the switch came from a field (Tab/Enter/an arrow off the edge) and
 * wrong when it came from the rail itself: arrowing down the rail would land in
 * the fields on the first press, and the operator could never reach the third
 * section (client 2026-08-19, "I can't move section to section using the arrow
 * key ... left side sections and inside page new section both").
 */
type Landing = "first" | "last" | "problem" | "rail" | { fieldId: string };

export type MasterFullScreenHandle = {
  /**
   * Switch section and place the cursor. The API this surface has never had:
   * `section` is local `useState` with no way in from a parent, so a screen that
   * knew which section held the error still could not go there.
   *
   * `"problem"` targets the first field carrying `data-dup-error`, then
   * `data-required-empty` — duplicate first, the same precedence `holdReason()`
   * in `keyboard-nav-provider.tsx` already applies, because "already exists" is
   * the more useful thing to say. The operator therefore lands on a field that
   * is ALREADY holding, and the existing cursor hold takes over: the reveal and
   * the hold are the same mechanism seen from opposite ends.
   */
  goToSection: (key: string, land?: Landing) => void;
  /**
   * Slide out the phone side menu (`mobileNav="drawer"`). For a screen that
   * draws its OWN trigger — see `drawerTrigger="external"`. A no-op where
   * there is no drawer.
   */
  openNav: () => void;
};

/**
 * WHERE A SECTION KEY ACTUALLY LANDS — a `groupOnly` category resolves to its
 * first child, everything else to itself.
 *
 * ONE FUNCTION, CALLED FROM EVERY PLACE THE SHELL CHANGES SECTION: the initial
 * section, `goToSection`, and the rail's arrow walk. The first cut put this
 * logic inline in `goToSection` alone on the belief that every route passed
 * through it; three did not, so clicking a category landed on its empty pane
 * (client 2026-09-11: "whenever i click fields which has children it shows
 * this blank"). A rule that has to be remembered at each call site is a rule
 * that will be forgotten at one of them — the fourth route, the Tab / Enter
 * hand-off, SKIPS category rows instead of resolving them (see `advance`),
 * because resolving backwards from a first child would land on itself.
 */
function resolveSection(list: FullScreenSection[], key: string): string {
  const at = list.findIndex((x) => x.key === key);
  if (at >= 0 && list[at].groupOnly && list[at + 1]?.sub) return list[at + 1].key;
  return key;
}

/** The rail's section buttons, in order. */
/**
 * `:not([disabled])` — A SWITCHED-OFF SECTION IS NOT A STOP ON THE RAIL EITHER
 * (client 2026-08-31: "if pack no means it should disable the focus, no need to
 * go the section … if yes only that time only need to allow the focus to move
 * to the section").
 *
 * Filtering here rather than at each reader is what makes it one rule: the
 * arrows, Home/End and the "which row is focused" lookup all walk this list, so
 * a disabled row leaves every one of them at once. A disabled `<button>` is also
 * not clickable and not focusable natively, so the mouse and native Tab agree
 * without a third test.
 */
function railButtons(rail: HTMLElement | null): HTMLElement[] {
  return rail
    ? Array.from(rail.querySelectorAll<HTMLElement>("[data-section-key]:not([disabled])"))
    : [];
}

export function MasterFullScreen({
  ref,
  mount = "overlay",
  dirty = false,
  paneHeading = false,
  open,
  onClose,
  modeLabel,
  footerOnLastSection = false,
  footerAlsoOn,
  header,
  sections,
  onEnterSection,
  railCollapsed = false,
  fitRail = false,
  wideRail = false,
  railHeading = "Sections",
  mobileNav = "strip",
  drawerTrigger = "bar",
  onExpandRail,
  initialSection,
  summary,
  locked = false,
  viewOnly = false,
  footer,
}: {
  ref?: Ref<MasterFullScreenHandle>;
  /**
   * WHERE THIS SURFACE IS MOUNTED. Same rail, same header, same footer, same
   * keyboard — two hosts.
   *
   * `"overlay"` (default) — a `fixed inset-0` takeover above a list. Every
   * existing caller is this, and nothing about it changes.
   *
   * `"page"` — the editor IS the route (`/orders/amendments/[id]`), sitting in
   * normal flow under the app chrome. This is what a DOCUMENT needs: a
   * shareable link, a working browser Back, and a screen that survives a
   * refresh. It is also the only way a rail editor can replace a page-level top
   * tab strip without eating the sidebar.
   *
   * What must NOT differ is the content pane: it carries `data-focus-scope` and
   * `data-focus-region="content"` in both, so `isEditorScope()` is true either
   * way. That marker is precisely the one AGENTS.md records ~51 page-level
   * editors as missing (`--check tab-page-form`), and a page mount here cannot
   * be missing it because it is not conditional on the mount.
   */
  mount?: "overlay" | "page";
  /**
   * Unsaved work. PAGE MOUNT ONLY, and required there.
   *
   * A page mount cannot use `useModalGuard`: that blocks the silent PWA
   * auto-update for as long as the surface is mounted, and on a route that is
   * forever — the same failure AGENTS.md records for an ungated tooltip flag
   * ("permanently blocks the silent auto-update on that route"). An overlay is
   * transient and modal; a page is neither. So a page gates the reload on real
   * dirtiness instead.
   */
  dirty?: boolean;
  /** Always true on a page mount — the route IS the editor. */
  open: boolean;
  onClose: () => void;
  /** Thin top strip, e.g. <>Editing <b>Acme</b></> — pair with the ✕ it renders. */
  modeLabel: ReactNode;
  /**
   * HOLD THE BUTTON BAR BACK UNTIL THE LAST SECTION (client 2026-08-28: "that
   * batch should show at the last schema which is requirement not in the other
   * 2"). Off by default, so the 40 other screens mounting this editor keep the
   * footer on every section.
   *
   * It hides the BAR, not the ability to save: Enter off the last field and
   * Ctrl+S both go through the registered "save" shortcut, which this footer was
   * never part of. An operator who has filled the first section can still commit
   * it without hunting for the last tab.
   *
   * Only set it where the sections are a SEQUENCE the operator works through in
   * order and the last one is the summary — Material BOM ends on Requirement,
   * which is the figure the whole document exists to produce. On a document whose
   * sections are independent (a customer's Identity / General / Banking) this
   * would just hide Save behind a tab nobody has a reason to visit.
   */
  footerOnLastSection?: boolean;
  /**
   * With `footerOnLastSection`: other sections whose bar shows too. Pair it
   * with `footer.stepper` and such a section's bar reads Cancel · Next — the
   * way on to the last one (user 2026-10-22, Material BOM ▸ Requirement:
   * "next button add pannu").
   */
  footerAlsoOn?: string[];
  /**
   * The sticky identity band. OPTIONAL — omit it and the band is not rendered.
   *
   * An overlay needs it: it covers the whole screen, so without it there is
   * nothing on screen naming the record being edited. A PAGE mount usually does
   * not, because the route already carries a `PageHeader` above it, and two
   * title bands stacked is the same record announced twice.
   */
  header?: {
    /** Defaults to an initials block derived from `initials`. */
    avatar?: ReactNode;
    /** Fallback text for the default avatar (e.g. "AC"). */
    initials?: string;
    title: ReactNode;
    /** Pills + unsaved marker etc., rendered inline after the title. */
    badges?: ReactNode;
    /** Muted meta line under the title (code · country · flags). */
    meta?: ReactNode;
    /** Right-hand header zone (e.g. customer's applicant chips). */
    right?: ReactNode;
    /**
     * "← Back" at the start of the band — the app's own `BackLink`, closing the
     * editor through `onClose` with the same discard question every Back asks.
     * The NAME of what it returns to ("Fabric Plan"), read in its tooltip.
     * Opt-in (user 2026-10-22, Fabric Plan: "back button venum"), the same
     * link Order Entry's editor draws; an editor without it keeps the ✕ and
     * Escape as its way out.
     */
    back?: string;
  };
  sections: FullScreenSection[];
  /**
   * CALLED WHENEVER A SECTION BECOMES THE VISIBLE ONE — including the first one
   * on mount, and however the operator got there: the rail, the stepper's Next,
   * or Tab off the last field.
   *
   * IT EXISTS SO A SCREEN CAN SEED ON AN ACTION RATHER THAN IN AN EFFECT.
   * `seedComboFromStyle` on the Garment Order records the rule at length: an
   * effect watching a screen's own state "also fires when a SAVED order is
   * opened, and would overwrite every stored composition on load", and a
   * standing top-up "would re-add a row the operator deliberately removed the
   * moment anything else re-rendered it — the grid would argue back". Opening a
   * section is a deliberate act, the same way the [Detail] button is, so it is
   * a safe place to fill a grid in from what the operator has already stated
   * elsewhere.
   *
   * A HANDLER MUST STILL BE IDEMPOTENT. This fires on mount and on every
   * revisit, so "add what is missing" needs the caller's own guard against
   * resurrecting something deleted; the callback is the trigger, never the rule.
   */
  onEnterSection?: (key: string) => void;
  /**
   * Fold the section rail away and give its 192px to the content.
   *
   * FOR A SECTION THAT IS ITSELF A LIST PLUS AN EDITOR. Material BOM is the case
   * (client 2026-08-20, screenshot 2402): its items are a list of lines beside
   * the open line's fields, so with the rail up the operator met 192px of
   * sections, then 330px of lines, and only then a field — two levels of
   * navigation stacked in front of the work, on a document with 22 fields to
   * fill.
   *
   * CONTROLLED BY THE CALLER, never by this component. Whether a record is "being
   * worked on" is the screen's own state, and a surface that guessed would fold
   * the rail on screens that have no second list to justify it.
   *
   * NOTHING IS UNREACHABLE WHILE IT IS FOLDED, which is the condition on doing
   * this at all: the `<nav>` stays in the DOM (only its desktop grid column
   * goes), the mobile chip strip is untouched, the rail's arrow keys still work,
   * and `onExpandRail` below draws a visible way back. A section hidden with no
   * route to it would be the "requiring a hidden field" failure one level up.
   */
  railCollapsed?: boolean;
  /**
   * A 200px RAIL WITH TIGHTER ROWS, WHOSE LABELS STILL FIT (operator,
   * 2026-09-17, Fabric BOM ▸ Sections).
   *
   * It was a 240px `wideRail` earlier the same day, added because "Fabric
   * Allocati…" clipped on the 192px default — and was then reported as too
   * wide. The label was never short of rail; it was short of ROW. The default
   * item spends ~72px on chrome (the rail's `p-3`, the row's `px-2.5`, a 10px
   * icon gap, borders), leaving ~120px at 192. This mode takes the rail to
   * `p-2`, the row to `px-2` and the gap to `gap-2` — ~58px — so a 200px rail
   * leaves ~142px, and "Fabric Allocation" (~130px semibold) sits whole.
   *
   * `truncate` STAYS ON, as a guard rather than an expectation: a label that
   * did outgrow the row would otherwise push past the active row's border and
   * fill. Opt-in per screen, not a new default — the 192px rail and its
   * spacing are the client's own (2026-08-27).
   */
  fitRail?: boolean;
  /**
   * A 232px RAIL (272 until 2026-11-23: "shrink the left bar more"; sub-rows drop their icon), FOR A RECORD WHOSE SECTION NAMES MUST READ WHOLE (user
   * 2026-11-20, HR Staff / Worker: "make the left side bar a little wider, the
   * full name should show"). That rail nests three deep and its names are long
   * ("About the Person", "Languages Known", "Conduct & Achievements"), so at
   * 192px half of them cut to "About the Per…". Opt-in per screen: the 192px
   * default is the client's own (2026-08-27) and stays everywhere else.
   */
  wideRail?: boolean;
  /**
   * What the rail calls itself. Default "Sections".
   *
   * A generic word is right on a generic editor, and wrong on one the operator
   * knows by the thing it holds — the HR record's rail is the staff member's
   * own file, so it says so (client 2026-09-19: "there is name called sections
   * right, make the name as staff info"). Kept as a PROP rather than a rename
   * because this shell carries every master in the app; "Staff Info" over a
   * Vendor's rail would be worse than the generic word it replaced.
   */
  railHeading?: string;
  /**
   * HOW A PHONE REACHES THE SECTIONS (below `md`; desktop never changes).
   *
   * `"strip"` (default) is the horizontal chip strip every editor has had.
   * `"drawer"` turns the same rail into a Gmail-style side menu: a top bar
   * with ☰ and the current section, the rail sliding in from the left over
   * a dimmed page, closing on a pick, a tap outside or Escape (client
   * 2026-09-30, the HR worker record: ~30 sections in a sideways strip were
   * a list nobody could see whole — "left side menu mari touch panni
   * ovvoru filed aa open pannikra mari mail la irukkumla").
   *
   * OPT-IN PER SCREEN, like `railHeading`: this shell carries every master
   * and order editor, and a rail of four sections is better served by the
   * strip than by a menu hiding four chips. It is the SAME `<nav>` and the
   * same rows — keys, roving tabindex, the sealRail guard and group toggling
   * are untouched; only where the list sits on a phone changes.
   */
  mobileNav?: "strip" | "drawer";
  /**
   * Who opens the drawer. `"bar"` (default): the shell draws its own phone
   * row — ☰, the section, n / total. `"external"`: the screen already has a
   * line of its own above the shell and puts a Sections button THERE, calling
   * `openNav()` on the handle — so the phone does not spend a second row on
   * it (client 2026-09-30, the HR worker record: the button belongs in the
   * "NEW WORKER — ← Back to list" line, whose middle was an empty rule).
   */
  drawerTrigger?: "bar" | "external";
  /**
   * Bring the rail back. Required in spirit by `railCollapsed`: without it the
   * fold is a one-way door, and the operator has no way to reach another section
   * except by leaving the record.
   */
  onExpandRail?: () => void;
  initialSection?: string;
  /**
   * NAME THE ACTIVE SECTION AT THE TOP OF ITS PANE, visibly, from its own rail
   * label. OFF by default.
   *
   * This runs against the shell's standing rule and does so on purpose. On
   * 2026-09-03 the client asked, on Fabric BOM, for the in-pane title to go —
   * "it's showing the tab same look duplicated" — which is why `SectionBody`
   * renders its title `sr-only` while the rail is up (see `SectionNamedByRail`
   * below). On 2026-09-11 the same client asked for the opposite on HR Staff:
   * "the left side heading also should present in the inside".
   *
   * Both are right for their screen, which is why this is a prop and not a
   * change to the default. HR's rail is deep (24 rows, four nested groups) and
   * at 228px it truncates — "Pay — Act…", "Salary Reg…" — so the pane is the
   * only place the full name of where you are can appear. Fabric BOM's rail has
   * short, whole labels, and there the heading really is a duplicate. Flipping
   * the default would have undone the 09-03 decision on 40 screens to answer a
   * complaint about one.
   *
   * Drawn from `label`, never a second string, so the heading and the rail row
   * cannot disagree. Do not combine with a `SectionBody` title on the same
   * screen — the pane would carry two names.
   */
  paneHeading?: boolean;
  /**
   * A BAND OF HEADLINE FIGURES PINNED DIRECTLY ABOVE THE FOOTER, on every
   * section, outside the scrolling pane. OFF by default — omit it and nothing
   * renders, not even an empty strip.
   *
   * FOR A DOCUMENT WHOSE BOTTOM LINE MUST STAY IN SIGHT WHILE ANY PART OF IT IS
   * EDITED. The legacy budget carries its Sales and Profit / Loss figures in a
   * bar along the bottom of the window (Orders ▸ Budgeting, 2026-09-18): the
   * operator types a yarn rate on one tab and watches the margin move. As a
   * section of its own those figures were one click away from every rate that
   * changes them, which is the one place they are no use.
   *
   * CHROME, NEVER FIELDS. Read-only figures and sentences — nothing here may be
   * focusable. It sits outside `data-focus-region="content"`, so a field put
   * here would fall out of the Tab cycle's field region, and a button would be
   * one more stop between the last field and Save. If a figure needs acting on,
   * the action belongs in the section that owns the number.
   *
   * NOT PART OF `footer`, because it is not held back by `footerOnLastSection`:
   * that prop hides the BUTTON BAR, and a bottom line that vanished on every
   * section but the last would be the section it replaced, one tab further away.
   */
  summary?: ReactNode;
  /**
   * THE RECORD MAY BE READ AND NOT CHANGED — and the screen says why, on every
   * section (Phase 5, 2026-09-18: an order whose budget is approved is locked in
   * Order Entry, Fabric BOM and Material BOM until the budget is reopened).
   *
   * Three things follow from the one prop, so no screen can do two of them:
   *
   *  - **A banner at the top of the pane** carrying `message` — the reason and
   *    the way out ("Reopen the budget (Amendment Protocol) to change it").
   *  - **Every field inside is read-only**, through `LockScope`: the primitives
   *    read it, so no editor has to thread `readOnly` through its cells.
   *  - **The footer is one Close, as for `viewOnly`** (user 2026-09-24: an
   *    approved order showed a dimmed Save that could only ever refuse — "no
   *    orphaned save buttons"). This REVERSES the earlier rule, under which
   *    Save stayed enabled and toasted the reason: a Save that exists to say
   *    no is a button the operator keeps trying. Ctrl+S still answers with the
   *    message (`fireSave`), so the key is never silent.
   *
   * The DATABASE is the lock (0576's triggers); this is what makes the refusal a
   * sentence on screen before anything is typed rather than an error after.
   *
   * `false` / omitted = unlocked, and nothing about the surface changes.
   *
   * **`open`** (0604 · 0616) — the areas an open Amendment Entry names. The
   * lock stays on the whole record and `UnlockScope` lifts it inside those
   * areas only; a SECTION whose key is in the set is unlocked whole (its
   * content is wrapped for it), a header FIELD is wrapped by the screen. The
   * banner then reads the entry, not the refusal, and Save is live.
   *
   * **`action`** — the way out, drawn at the banner's right (an order's
   * "+ Raise Revision", which LINKS to the register rather than raising here:
   * the register stays the one door, user 2026-09-23 / 09-24).
   */
  locked?: { message: ReactNode; open?: readonly string[]; action?: ReactNode } | false;
  /**
   * OPENED TO READ, NOT TO CHANGE — the row's Eye (client 2026-09-19, Order
   * Entry: the Eye used to open a sheet of raw columns; "open the full order
   * screen in read-only mode so merchandisers can view the complete order").
   *
   * Not `locked`, though it borrows the lock's `LockScope`, and the difference
   * is the footer. A locked record is one the operator came to EDIT and may
   * not, so Save stays and answers with the reason. A viewer never asked to
   * edit: a Save that only ever refuses is a button that exists to say no. So
   * the footer is one **Close**, and Save / Save as Draft / Next are not drawn.
   *
   *  - Fields read-only through `LockScope`, same as the lock.
   *  - `stepGuard` stands down — on the rail AND on Next. It defends a record
   *    being ENTERED; a stored order whose numbers already disagree must not
   *    seal a reader out of the tabs after it.
   *  - Ctrl+S does nothing: there is nothing to save.
   *  - The lock's banner still shows when `locked` is ALSO set — the reason an
   *    approved order cannot be edited is worth reading while viewing it.
   *
   * THE DATABASE IS STILL THE GUARD. A plain `<Button>` inside a section (an
   * "+ Add", a [Detail] opener) is not a `LockScope` reader, so it may still
   * open or append in local state — which a viewer has no way to save.
   */
  viewOnly?: boolean;
  footer: {
    /** Left status text; e.g. "Unsaved changes". */
    status?: ReactNode;
    onCancel: () => void;
    onSave: () => void;
    saveLabel: string;
    /**
     * "The record is complete." When this is false AND `onBlockedSave` is
     * supplied, Save stays CLICKABLE — see `onBlockedSave`.
     */
    canSave: boolean;
    /**
     * Called instead of `onSave` when `canSave` is false. Supply it and Save
     * stops being disabled and starts being informative: the screen toasts the
     * reason and calls `goToSection(problem.section, "problem")`.
     *
     * KEEPING THE BUTTON ENABLED IS NOT COSMETIC. `submitTargetOf`
     * (`lib/focus.ts`) resolves the surface's primary action to the footer's
     * last NON-disabled button. Disable Save and Enter-off-the-last-field and
     * Ctrl+S both fall through to "Save as Draft" or Cancel — which is the
     * 2026-07-25 bug where Ctrl+S resolved to Cancel. Enabled, all three entry
     * points route here and do the same thing.
     *
     * Omit it and the button behaves exactly as it always has: disabled.
     */
    onBlockedSave?: () => void;
    /**
     * DRAW SAVE AS OUTLINE — the screen's next step is elsewhere (user
     * 2026-10-09, button plan Rule 2: one filled button on screen). A saved,
     * untouched record whose header offers Submit had two filled buttons, and
     * neither said "this one". Only the LOOK changes: Save stays the footer's
     * last enabled button, so Enter off the last field and Ctrl+S still save.
     */
    saveQuiet?: boolean;
    /**
     * SUBMIT TAKES SAVE'S PLACE ONCE THE RECORD IS SAVED (user 2026-10-14:
     * "after saving, the save button will hide and the submit button will be
     * visible — no more navigation"). Pass it only while the record is saved
     * and untouched; the first edit drops it and Save is back.
     *
     * SAVE IS HIDDEN, NOT REMOVED. `submitTargetOf` (lib/focus.ts) gives Enter
     * and Ctrl+S to the footer's LAST button, and Submit is drawn before Save
     * so that stays Save — a keystroke meant to save must never send a record
     * for approval. Re-saving an untouched record is harmless.
     */
    submit?: { label: string; onClick: () => void } | null;
    /** Renders a "Save as Draft" outline button when provided. */
    onSaveDraft?: () => void;
    draftLabel?: string;
    isPending?: boolean;
    /** Between the status text and Cancel — e.g. a "3 to fix" summary that
     *  re-fires the reveal. Chrome, so Tab steps over it and the mouse reaches it. */
    extra?: ReactNode;
    /**
     * STEP THROUGH THE SECTIONS, AND ONLY OFFER SAVE ON THE LAST ONE (client
     * 2026-08-27, on Garment Order entry: "instead just show the Next button
     * until the last tab — once we reach the last tab show this option").
     *
     * With it on, every section but the last shows **Next** where the save
     * cluster normally sits; the last one shows exactly what it shows today.
     * Cancel stays on every step — it is not part of what was objected to, and
     * removing it would leave the ✕ in the header as the only visible way out.
     *
     * `extra` GOES WITH THE SAVE CLUSTER, not with Next. It is the "6 to fix"
     * count, and on the first tab of a new document it counts fields the
     * operator has not reached yet — a red number telling them they are already
     * failing at something they have not been asked. It reappears with Save,
     * where the count is about a decision they are actually making.
     *
     * IT BELONGS HERE AND NOT IN THE SCREEN. "Am I on the last section?" is a
     * question only this component can answer — `section` is local state and
     * `sections` is its own prop, which is precisely why `goToSection` had to be
     * added to the handle for the reverse direction. A screen answering it would
     * need both mirrored up, and the two would drift the first time a section
     * was added.
     *
     * OPT-IN. Every masters screen shares this footer, and a two-section master
     * does not want a wizard. Nothing changes for a caller that omits it.
     */
    stepper?: boolean;
    /**
     * A NEXT BESIDE SAVE, on these sections only (user 2026-10-22, Fabric Plan:
     * "yarn process fabric process ku next button venum"). Unlike `stepper` it
     * takes nothing away: Save stays the filled button (and the one Enter off
     * the last field resolves to), Next is an outline step to the following
     * section. Ignored on the last section and while `stepper` is stepping.
     */
    nextOn?: string[];
    /**
     * A "SKIP" BESIDE NEXT, IN PLACE OF CANCEL (client 2026-09-30, HR worker
     * editor: "save cancel button kku pathila next skip button"). Only while
     * `stepper` is stepping; the last section shows Cancel + Save as before.
     *
     * The two buttons differ by `stepGuard` and nothing else: **Next** asks the
     * guard (this section's mandatory fields), **Skip** steps forward without
     * asking — the section is left for later, and Save still refuses at the end
     * and `onBlockedSave` still brings the operator back to it.
     *
     * Cancel may leave the footer ONLY because the screen offers another way
     * out on screen (the HR band's "Back to list", and Escape). A caller with
     * no such exit must not set this.
     */
    skip?: boolean;
    /**
     * REFUSE A FORWARD STEP OUT OF ONE NAMED SECTION. Return the reason, or
     * null to allow the move. Consulted ONLY by the footer's Next button.
     *
     * This is a deliberate, narrow exception to the note on the Next button
     * below — "Next is a MOVE, and a section is routinely left half-filled on
     * the way past". That reasoning stands and is not being softened: what the
     * client asked for (Garment Order entry) is not "the section must be
     * complete before you may leave it", it is one cross-tab arithmetic rule
     * that cannot be repaired anywhere but here. A number typed on Quantities
     * that contradicts a number typed on Style(s) is not a half-filled field —
     * it is two answers to one question, and carrying it forward means the
     * operator discovers it at Save, several tabs from the cell that caused it.
     *
     * WHICH IS WHY THIS IS A CALLER-SUPPLIED, PER-SECTION GUARD AND NOT A
     * `canSave` GATE. A gate on `canSave` would trap the operator on step one
     * of a 22-field document — the exact wizard the Next button's comment
     * refuses to become. The screen names the one section it can defend and
     * every other section steps forward untouched.
     *
     * Called during render as well, to dim the button; it must be pure.
     */
    stepGuard?: (fromKey: string) => string | StepBlock | null;
    /**
     * Called with that reason when `stepGuard` refuses. The screen owns the
     * message, exactly as it owns `onBlockedSave`'s — a shell that toasted its
     * own wording would say it in a voice the screen cannot correct, and the
     * reason here is arithmetic the screen alone can phrase ("Assortment
     * breakup is 1,180 against a PO Qty of 1,200").
     */
    onStepBlocked?: (reason: string) => void;
  };
}) {
  /*
   * BACK ON THE SECTION IT WAS LEFT ON (user 2026-11-30, artifact "Keep My
   * Place": "all field all module navigation set this"). The tab sends a record
   * back as `?open=<id>&section=<key>` (`placeQuery` in lib/workspace-tabs.ts);
   * the screen opens the record and this shell opens on the section. Here, once,
   * so every editor with a rail has it and a new one has it without wiring.
   *
   * ONE-SHOT: read from the address when the shell mounts, used for the first
   * open only, then struck from the address — so the next record opened on this
   * screen starts on its first section, never on this one's. A caller's own
   * `initialSection` (a revision landing on Prices) always wins, and its
   * `?section=` is left alone. A key the record does not have, or has switched
   * off, is ignored: `resolveSection` has no fallback for an unknown key.
   */
  const pathname = usePathname();
  const [urlSection, setUrlSection] = useState<string | null>(() =>
    typeof window === "undefined" || initialSection
      ? null
      : new URLSearchParams(window.location.search).get("section"),
  );
  const resumeKey =
    urlSection && sections.some((s) => s.key === urlSection && !s.disabled) ? urlSection : null;
  const firstKey = resolveSection(sections, initialSection ?? resumeKey ?? sections[0]?.key ?? "");
  /** Only for the lock's refusal — see `locked`. Above every early return. */
  const { error: toastError } = useToast();
  const [section, setSection] = useState(firstKey);
  /** `mobileNav="drawer"` only: whether the phone side menu is out. Below
   *  `md` the rail is off-canvas until this is true; from `md` up every class
   *  it drives is overridden, so desktop never reads it. */
  const [navOpen, setNavOpen] = useState(false);
  const drawer = mobileNav === "drawer";

  /* THROUGH A REF, so the effect below is keyed on the SECTION and not on the
     caller's function identity — an inline arrow is a new value every render,
     which would fire this on every keystroke in the pane. */
  const onEnterRef = useRef(onEnterSection);
  onEnterRef.current = onEnterSection;
  useEffect(() => {
    onEnterRef.current?.(section);
  }, [section]);
  /**
   * THE SECTION AFTER THIS ONE, or null when this is the last — the whole of
   * `footer.stepper`'s state, derived per render rather than stored.
   *
   * Derived, so it cannot go stale when `sections` changes: this screen's list
   * is filtered per door (the Reason section is only on the amend door), and a
   * remembered index would point at the wrong row the moment one is added or
   * dropped. `-1` from `findIndex` yields `sections[0]` on the right-hand side,
   * so an unknown key falls back to "there is a next one" rather than showing
   * Save on a section the shell cannot place.
   */
  const nextSectionKey =
    sections[sections.findIndex((s) => s.key === section) + 1]?.key ?? null;
  /* The section BEFORE this one, for the step footer's Prev (user 2026-11-16:
     "there is only skip and next, add prev also"). */
  const prevSectionKey = sections[sections.findIndex((s) => s.key === section) - 1]?.key ?? null;
  /* READ, NOT EDITED: the Eye, or a lock with nothing open (see `locked`).
     Both get the one-Close footer and no step guards. */
  const reading = viewOnly || (!!locked && !(locked.open && locked.open.length > 0));
  const stepping = !reading && !!footer.stepper && nextSectionKey !== null;
  const rootRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // The scrolling pane that carries `data-focus-scope` — i.e. the element a
  // field's navigation scope resolves to. `contentRef` is the inner width-capped
  // div and is a DESCENDANT of it, which is the wrong end for a lookup that walks
  // upwards, so the section hand-off has to be keyed on this one.
  const paneRef = useRef<HTMLDivElement>(null);
  /** Where the cursor lands after a section switch — see `onContentEdge`. */
  const landingRef = useRef<Landing>("first");
  // Latest sections/active key behind a ref, so `onContentEdge` (registered once
  // per open) reads the current ones without re-subscribing on every render (the
  // `sections` array is a fresh literal at every consumer's render).
  const navRef = useRef({ sections, section });
  useEffect(() => {
    navRef.current = { sections, section };
  });

  // Hold off the silent PWA auto-reload while this editor is open. Required
  // explicitly: unlike Sheet, this overlay is a bare fixed-inset div with no
  // role="dialog", so reload-guard's DOM scan cannot see it.
  //
  // OVERLAY ONLY — see the `dirty` prop. A modal guard on a route never lifts,
  // so the page would never receive a deploy.
  /**
   * COLLAPSING THE `sub` ROWS UNDER THEIR PARENT.
   *
   * A run of `sub` rows belongs to the last non-`sub` row above it, so ORDER is
   * the nesting and no caller declares a parent twice.
   *
   * Shown when the operator has opened the group, OR when the section they are
   * actually in is one of its children — the second half is what makes this safe
   * to collapse at all. Tab off the parent's last field, `goToSection` from a
   * blocked Save, the arrow walk: each of those can land on a child, and each
   * reveals the row it landed on rather than moving the cursor somewhere the
   * rail does not admit exists. Derived per render rather than synced in an
   * effect, so the two can never disagree.
   *
   * It hides ROWS, never sections: `sections` stays flat, so `sectionValidity`,
   * the Tab hand-off and `goToSection` are untouched by any of this. A collapsed
   * group can no more hide a blocking field than a scrolled-past row could.
   */
  const parentOfRow = useMemo(() => {
    const map = new Map<string, string>();
    let lastTop: string | null = null;
    for (const s of sections) {
      if (s.sub) {
        if (lastTop) map.set(s.key, lastTop);
      } else lastTop = s.key;
    }
    return map;
  }, [sections]);
  const hasChildren = useMemo(
    () => new Set(parentOfRow.values()),
    [parentOfRow],
  );
  /**
   * The parent row the operator has asked to open. It only counts WHILE THEY
   * ARE STANDING ON THAT ROW — see `groupOpen`.
   */
  const [openParent, setOpenParent] = useState<string | null>(null);
  const activeParent = parentOfRow.get(section) ?? null;
  /**
   * A GROUP IS OPEN IF YOU ARE INSIDE IT, or if you are on its parent row and
   * asked for it. Those two clauses are what make every case behave:
   *
   *   new record            section = the parent, nobody asked  -> CLOSED
   *   click the parent      section = the parent, asked         -> open
   *   click it again        the ask is withdrawn                -> CLOSED
   *   click a child         you are inside                      -> open
   *   click the parent then the ask is withdrawn AND you leave  -> CLOSED
   *   Tab / blocked Save    you are inside                      -> open
   *   move to another top   neither clause holds                -> CLOSED
   *
   * The fifth line is the one that needs both halves: the click sets
   * `openParent` to null AND navigates to the parent, so `activeParent` stops
   * matching too. Withdrawing the ask alone would leave the first clause
   * holding the group open.
   *
   * Tying the manual half to `section === key` is what stops a `groupOnly`
   * parent latching open forever: clicking one moves you INTO its first child,
   * so the first clause takes over and the second stops applying. It also means
   * a group can never close while the operator is standing in it — hiding the
   * row they are on would lose them their place, which is the same reason a
   * disabled section stays listed.
   */
  const groupOpen = (key: string) =>
    activeParent === key || (openParent === key && section === key);
  const railRows = sections.filter(
    (s) => !s.sub || groupOpen(parentOfRow.get(s.key) ?? ""),
  );

  useModalGuard(open && mount === "overlay");
  // The side menu is a hand-rolled overlay: while it is out, a silent
  // auto-reload would yank it from under the operator (AGENTS.md, STANDING).
  useModalGuard(open && drawer && navOpen);

  // The page mount's counterpart: gate on real unsaved work, and include
  // `isPending` — a reload landing mid-server-action loses the success toast and
  // leaves the operator unsure whether the save committed (AGENTS.md, STANDING).
  useUnsavedGuard(mount === "page" && (dirty || !!footer.isPending));

  /**
   * Stand the app sidebar down while an editor is open, so the record gets
   * the full width (client 2026-08-10).
   *
   * OVERLAYS TOO, SINCE 2026-10-05 (client, screenshot 3272: "why the sidebar
   * is not closing while inside of the entry"). This was page-mount only, on
   * the grounds that an overlay — `fixed inset-0` — is drawn over the whole
   * shell and so already covers the sidebar. It stopped being true with the
   * floating work panel (2026-10-01): the panel is now the overlay's
   * containing block, so the overlay covers the panel and the sidebar stays up
   * beside it, taking ~300px from every Budget / BOM editor.
   * `useEditorPresence` releases on unmount, so the sidebar cannot get stuck
   * hidden.
   */
  useEditorPresence(open);

  // Re-open always lands on the initial section.
  useEffect(() => {
    if (open) setSection(firstKey);
    // The remembered section is spent on this open (see `urlSection`).
    if (open && urlSection) {
      setUrlSection(null);
      const next = new URLSearchParams(window.location.search);
      if (next.has("section")) {
        next.delete("section");
        const qs = next.toString();
        window.history.replaceState(window.history.state, "", qs ? `${pathname}?${qs}` : pathname);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Tell the tab which section is showing, so coming back lands here.
  useTabSection(pathname, open ? section : null);

  // Autofocus the active section's first field (checklist "Auto Focus") — on open
  // and whenever the section switches. Arriving BACKWARDS (Shift+Tab off the
  // first field of the section after this one) lands on the last field instead,
  // which is where native Shift+Tab would have gone had both panes been mounted.
  //
  // The timeout is load-bearing: a section switch re-mounts the content, so the
  // fields we are aiming at do not exist until after the commit.
  const land = useCallback(() => {
    const landing = landingRef.current;
    landingRef.current = "first";
    /**
     * THE RAIL KEEPS THE CURSOR. A section opened by arrowing the rail must not
     * pull focus into the fields, or the second arrow press happens in the form
     * and the operator can never reach the third section — see `Landing`.
     *
     * Returning before the fallback matters as much as before the targeted
     * landings: the fallback focuses the rail button for the ACTIVE section,
     * which would fight the button the operator is standing on mid-move.
     */
    if (landing === "rail") return;
    const pane = contentRef.current;
    let moved = false;

    // A named field wins outright — it is the only landing that can promise the
    // cursor reaches the control the message is about, rather than the first
    // marked one in the section.
    if (typeof landing === "object") {
      const el = pane?.querySelector<HTMLElement>(`#${CSS.escape(landing.fieldId)}`);
      if (el) {
        focusField(el);
        moved = true;
      }
    } else if (landing === "problem") {
      // The two markers the holds already use. Duplicate first, the same
      // precedence `holdReason()` applies for a field that is somehow both.
      const el =
        pane?.querySelector<HTMLElement>("[data-dup-error]") ??
        pane?.querySelector<HTMLElement>("[data-required-empty]");
      if (el) {
        focusField(el);
        moved = true;
      }
    }

    /* A SECTION WITH NOTHING TO TYPE LANDS ON THE FOOTER'S STEP (user
       2026-10-22, Material BOM: "enter key press next tab work aaganum" on
       Requirement, then "trims T&A la enter key kudutha save aaganum"). A
       read-only pane gave the cursor no field, so it fell to the rail and Enter
       re-opened the same section. On the footer's main button Enter is that
       button's own click: Next while a section follows, Save on the last one.
       Only forward landings; a button that is hidden or disabled is skipped. */
    if (!moved && landing !== "last" && pane) {
      const hasField = focusablesIn(pane).some((el) => isFieldLike(el) && !isOffTabPath(el));
      const step = Array.from(
        rootRef.current?.querySelectorAll<HTMLButtonElement>("[data-land-empty]") ?? [],
      ).find((b) => !b.disabled && b.offsetParent !== null);
      if (!hasField && step) {
        step.focus();
        moved = true;
      }
    }

    // Both targeted landings fall back rather than stranding the cursor: a
    // problem the screen knows about may not have painted its marker yet.
    if (!moved) {
      moved = landing === "last" ? focusLastField(pane) : focusFirstField(pane);
    }
    // A section with nothing focusable in it (a pure summary pane) would
    // otherwise strand the cursor on the node we just unmounted — i.e. on
    // <body>, where no key reaches the form at all. Fall back to the rail.
    if (!moved) {
      const btn = railButtons(railRef.current).find(
        (el) => el.dataset.sectionKey === navRef.current.section,
      );
      if (btn) focusField(btn);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(land, 60);
    return () => window.clearTimeout(id);
  }, [open, section, land]);

  /**
   * LIFTED OUT OF THE IMPERATIVE HANDLE so the footer's Next button drives the
   * SAME move a parent's `goToSection` does (`footer.stepper`). It was declared
   * inline inside `useImperativeHandle`, which made it reachable only through
   * the ref — and a second copy for the button would be a second answer to
   * "how does this surface change section", with the landing behaviour the half
   * that would quietly diverge.
   */
  const goToSection = useCallback(
    (key: string, landing: Landing = "first") => {
      landingRef.current = landing;
      // A category row owns no pane — see `resolveSection`.
      key = resolveSection(navRef.current.sections, key);
      // Already on that section: no state change means no effect, so nothing
      // would move. `setTimeout(0)` rather than a direct call because the
      // caller is usually reacting to values that changed in this same commit
      // — a just-appeared duplicate error has no marker in the DOM until
      // React has painted it.
      if (key === navRef.current.section) {
        window.setTimeout(land, 0);
        return;
      }
      setSection(key);
    },
    [land],
  );

  const openNav = useCallback(() => {
    if (!drawer) return;
    setNavOpen(true);
    // Put the keyboard on the row being worked, so Escape and the arrows
    // answer at once.
    window.setTimeout(() => {
      railRef.current
        ?.querySelector<HTMLElement>('[aria-selected="true"]')
        ?.focus();
    }, 0);
  }, [drawer]);

  useImperativeHandle(ref, () => ({ goToSection, openNav }), [goToSection, openNav]);

  /**
   * MOVING PAST THE LAST FIELD OF A SECTION OPENS THE NEXT SECTION — Tab off the
   * last field goes forward, Shift+Tab off the first goes back. Only one section
   * is mounted at a time, so "the next field" lives in a pane that does not exist
   * yet; reaching it used to need the mouse (client 2026-07-30).
   *
   * BOTH forward keys need it, and neither can be handed it directly any more —
   * they are both delivered by the global listener. So it is published ONCE, to
   * lib/focus.ts, by the effect underneath; `cycleTab` and `enterAdvances` each
   * look it up through `registerContentEdge`. One callback, one registry, so the
   * two can never disagree about where a section ends. If they did, Enter off the
   * last field of Identity would save a record that has not reached Address yet,
   * which is the exact premature save Enter-advance exists to remove (client
   * 2026-07-31).
   */
  /**
   * THE FORWARD-STEP GUARD, BEHIND A REF — same reason `navRef` above is.
   * `onContentEdge` is a `useCallback([])` registered once with
   * `registerContentEdge`, so it cannot close over a prop that is a fresh
   * value on every render. Filled just below `stepBlockOf`, which is where
   * the two return shapes are normalised.
   */
  const guardRef = useRef<{
    block: (k: string) => StepBlock | null;
    report?: (reason: string) => void;
  }>({ block: () => null });
  const onContentEdge = useCallback((dir: 1 | -1) => {
    const { sections: list, section: current } = navRef.current;
    /* THE THIRD FORWARD DOOR. Tab off the last field of a sealed section is
       the same move the rail and Next make, so it answers the same way —
       otherwise "block progress to subsequent tabs" would hold at two doors
       out of three and the keyboard would be the way around it.

       `return true` CONSUMES THE KEY WITHOUT MOVING, which is the refusal:
       declining (`false`) would let Tab wrap or escalate, and the operator
       would read a wrap as the seal not working. Backward is untouched. */
    if (dir === 1) {
      const blocked = guardRef.current.block(current);
      if (blocked?.sealRail) {
        guardRef.current.report?.(blocked.reason);
        return true;
      }
    }
    /**
     * SKIP A SECTION THERE IS NOTHING TO TYPE IN (client 2026-08-19,
     * screenshot 2365: "the pack type is on — if user click the tab navigation
     * will move to the section; if not it will directly move to the next
     * section").
     *
     * Pack type(s) is the case. With Pack off it renders one sentence and a
     * "Turn Pack on" button — no fields at all — so Tab handed the operator into
     * a section where the cursor had nowhere to go and `land()` fell back to the
     * rail button. A stop on the typing path that cannot be typed in is not a
     * stop, it is a stall.
     *
     * WHY THE SECTION DECLARES IT rather than the shell measuring: only ONE
     * section is mounted at a time, so the destination does not exist in the DOM
     * until after it has been switched to. Measuring would mean switching,
     * rendering the empty panel, discovering it is empty and switching again —
     * a visible flicker through a section the operator never asked for.
     *
     * A `while`, not an `if`: two switched-off sections in a row must not need
     * two Tabs to cross. Bounded by the list, so an all-skipped tail simply runs
     * off the end and declines, exactly as before — Tab wraps and Enter saves.
     *
     * ONLY THE TYPING PATH IS AFFECTED. The rail still lists the section, the
     * mouse and the rail's own arrow keys still reach it, and its button still
     * works when they get there — which matters, because that button is how the
     * section switches itself back on.
     */
    let next = list.findIndex((s) => s.key === current) + dir;
    // `disabled` IMPLIES `skipTab` — one flag cannot be set without the other
    // taking effect, so a caller marking a section unreachable never has to
    // remember to take it off the typing path as well.
    // A `groupOnly` category has no fields to land in, so the typing path
    // passes over it exactly as it passes over a `skipTab` section: Tab off
    // Detail ▸ Status goes straight into Pay — Statutory, and Shift+Tab off Pay
    // — Statutory goes back to Status rather than into an empty pane.
    while (
      next >= 0 &&
      next < list.length &&
      (list[next].skipTab || list[next].disabled || list[next].groupOnly)
    )
      next += dir;
    // Off the end of the last section: decline. Tab wraps to the section's first
    // field as it would on any other surface, and Enter saves.
    if (next < 0 || next >= list.length) return false;
    landingRef.current = dir === 1 ? "first" : "last";
    setSection(list[next].key);
    return true;
  }, []);

  // Publish the hand-off for the global Enter handler. Keyed on the pane
  // carrying `data-focus-scope`, because that is the element a field's scope
  // resolves to and the one lib/focus.ts walks up from.
  useEffect(() => {
    if (!open) return;
    return registerContentEdge(paneRef.current, onContentEdge);
  }, [open, onContentEdge]);

  // TAB IS NOT HANDLED HERE ANY MORE (2026-08-04). A local listener used to run
  // `cycleTab` over this whole overlay — fields, then the footer, then the ✕ —
  // which made Tab stop on buttons that the arrows and Enter both step over, and
  // made this one of only two surfaces in the app where Tab was ordered at all.
  //
  // Both halves moved to components/shell/keyboard-nav-provider.tsx. The content
  // pane below carries `data-focus-scope`, so the provider resolves it as this
  // editor's scope and as an editor surface, and cycles the SECTION's fields
  // inside it. The section hand-off still comes from `onContentEdge` above — but
  // through `registerContentEdge` alone now, which is what both forward keys read,
  // so Tab and Enter can no longer hold separate copies of where a section ends.
  //
  // Nothing else about Tab changed: it never changes a value, it never refuses
  // because a required field is empty (Enter/Ctrl+S are what validate), and it has
  // exactly ONE refusal — a field showing a live "already exists" duplicate holds
  // the cursor until the value is edited (client 2026-07-31). That guard runs on
  // `window` in the capture phase and stops propagation, so the provider never
  // sees the key, which is also what stops a held Tab from switching section out
  // from under the message.

  /**
   * ONE resolution of "save" for all three entry points: the footer button,
   * Ctrl/⌘+S, and Enter off the last field of the last section (which arrives
   * here because `submitTargetOf` picks the footer's last NON-disabled button).
   *
   * They must not be able to disagree, and they used to. With Ctrl+S carrying
   * its own `canSave` guard and the button carrying `disabled`, a blocked save
   * was two separate silences for two separate reasons — and if the button was
   * disabled, Enter and Ctrl+S resolved to whatever button was last instead.
   */
  /* A lock with an open scope is an AMENDMENT: Save is the way the in-scope
     change reaches the database, so it is not blocked by the lock. */
  const scopedOpen = !!locked && !!locked.open && locked.open.length > 0;
  const blocked = (!!locked && !scopedOpen) || (!footer.canSave && !!footer.onBlockedSave);
  const fireSave = () => {
    if (viewOnly || footer.isPending) return;
    if (locked && !scopedOpen) {
      // THE LOCK OUTRANKS EVERY OTHER ANSWER — a locked record with a blank
      // field is not "fill this in", it is "this cannot be changed".
      toastError(
        typeof locked.message === "string"
          ? locked.message
          : "This record is locked — see the notice at the top.",
      );
      paneRef.current?.scrollTo({ top: 0 });
      return;
    }
    if (footer.canSave) footer.onSave();
    else footer.onBlockedSave?.();
  };

  /**
   * WHY NEXT WOULD REFUSE, read at RENDER time — for the dim only. See
   * `footer.stepGuard`.
   *
   * Only asked while `stepping`, so a screen that supplies a guard and reaches
   * its last section is not paying for a call whose answer nothing reads.
   *
   * THE CLICK RE-ASKS rather than reusing this value. The two can only differ
   * if the guard's inputs changed without a re-render, which React does not
   * permit — so this is not correctness, it is where the rule is written down.
   * The refusal has to be legible at the site it happens, because the one thing
   * that must never happen is the guard migrating into `goToSection` (below).
   */
  /**
   * THE GUARD'S ANSWER, IN ONE SHAPE. A bare string is the original
   * Next-only refusal; the object form can also seal the rail. Normalised here
   * so the four call sites below read one type and a caller can keep passing
   * either — see `StepBlock`.
   */
  const stepBlockOf = (fromKey: string): StepBlock | null => {
    if (reading) return null; // a reader is never sealed out — see `viewOnly`
    const r = footer.stepGuard?.(fromKey);
    if (!r) return null;
    return typeof r === "string" ? { reason: r } : r;
  };

  /* FILLED IN AN EFFECT, DECLARED ABOVE `onContentEdge` — that callback is
     where it is read, and a ref declared after its reader reads as an
     accident. The effect (rather than a bare assignment during render) is
     what `navRef` above already does, and what `react-hooks/refs` requires:
     a ref written during render can be read by a concurrent render that then
     gets thrown away. Nothing can consult it before mount — `onContentEdge`
     is only reachable once `registerContentEdge` has run in its own effect. */
  useEffect(() => {
    guardRef.current = { block: stepBlockOf, report: footer.onStepBlocked };
  });

  const stepBlockedWhy = stepping ? (stepBlockOf(section)?.reason ?? null) : null;

  // Ctrl/⌘+S saves the open editor (checklist keyboard shortcut).
  useRegisterShortcut("save", fireSave, open);

  // Latest onClose behind a stable ref, so the listener registered on open
  // doesn't capture a stale closure when the caller re-renders.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // Escape closes the editor, asking first when there is unsaved work.
  //
  // OVERLAY ONLY, and the omission on a page mount is deliberate rather than an
  // oversight. The provider's window-bound last layer already does
  // `hasOpenModalInDom()` → `confirmDiscard()` → `router.back()`, which is the
  // correct bottom rung of "Escape unwinds one layer per press, down to leaving
  // the page". A second listener here would ask the discard question twice, and
  // the `preventDefault()` below would stop the page ever being left at all.
  useEffect(() => {
    if (!open || mount !== "overlay") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // Anything modal ABOVE us owns Escape: nested picker Sheets stack over
      // this surface by design (see the zIndex note in the header comment), and
      // they are portaled to <body>, so they are not inside our subtree and
      // cannot shield us by containment alone. One Escape must close the picker,
      // not the whole 30-field form behind it.
      if (hasOpenModalInDom()) return;
      if (!confirmDiscard()) return;
      // Say we consumed it. Escape's last layer (keyboard-nav-provider, bound to
      // `window` so it runs after this) leaves the PAGE, and this surface is a
      // bare fixed-inset div that `hasOpenModalInDom` deliberately cannot see —
      // so preventDefault is the only thing that stops one press doing both.
      e.preventDefault();
      onCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, mount]);

  // Lock body scroll behind the overlay (same behavior the customer editor had).
  //
  // OVERLAY ONLY. On a page mount the editor IS the document flow, so locking
  // `body.overflow` would freeze the very page it is rendered on.
  useEffect(() => {
    if (!open || mount !== "overlay") return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open, mount]);

  /**
   * The rail is an ARIA tablist with MANUAL activation: arrows move focus
   * between section items, Enter/Space (native, on a real <button>) switches.
   * Auto-activating on arrow would fire the autofocus effect above and yank the
   * cursor into the form mid-arrow, so the operator could never browse the rail.
   *
   * Both axes are handled because the rail is a vertical list on desktop and a
   * horizontal chip strip on mobile. Every branch preventDefaults, or the global
   * `arrowNavigate` would move spatially and take focus out of the rail.
   */
  function onRailKeyDown(e: ReactKeyboardEvent<HTMLElement>) {
    if (e.defaultPrevented) return;
    const items = railButtons(e.currentTarget);
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (i === -1 || !items.length) return;
    const last = items.length - 1;
    let next: number;
    if (e.key === "Home") next = 0;
    else if (e.key === "End") next = last;
    else if (e.key === "ArrowDown" || e.key === "ArrowRight") next = Math.min(i + 1, last);
    else if (e.key === "ArrowUp" || e.key === "ArrowLeft") next = Math.max(i - 1, 0);
    else return;
    e.preventDefault();
    focusField(items[next]);
    /**
     * AND OPEN IT. Moving the highlight without switching the panel is what the
     * client read as "the arrow key doesn't move me to the next section": the
     * rail looked like it had moved and the form behind it had not.
     *
     * `landingRef = "rail"` is what makes repeated arrows work — without it
     * `land()` drags the cursor into the new section 60ms later and the SECOND
     * arrow press is happening in the fields, not on the rail. Enter and Space
     * still activate natively (the rail row is a button), so nothing is lost for
     * an operator who expects to confirm.
     */
    const raw = items[next].dataset.sectionKey;
    // Arrowing ONTO a category row opens its first child — the same answer a
    // click gives, so the rail's two input methods cannot disagree.
    const key = raw ? resolveSection(navRef.current.sections, raw) : raw;
    if (key && key !== navRef.current.section) {
      landingRef.current = "rail";
      setSection(key);
    }
  }

  // The app's tab strip stays on screen above the overlay (user 2026-10-12,
  // screenshot 120127) — see `useBelowTabStrip`. Dropdowns from the strip portal
  // at z-150 and the search palette at z-100, both above this z-80.
  useBelowTabStrip([rootRef], open && mount === "overlay");

  if (!open) return null;

  const overlay = mount === "overlay";
  const active = sections.find((s) => s.key === section) ?? sections[0];

  /*
   * ONE ✕, PLACED TWICE — never rendered twice. The strip that used to carry it
   * is gone whenever a `header` is present (see below), so the button moves into
   * the identity band; but that band is a grid that stacks on a phone, and a ✕
   * auto-placed there lands on a THIRD row under the actions instead of beside
   * the title. So it is offered in two slots, each hidden at the other's width —
   * `display:none` is not focusable, so exactly one is in the tab order at a
   * time and the "one ✕ per surface" invariant holds.
   *
   * Each slot keeps `data-focus-region="header"` on its wrapper. That attribute
   * is not decoration: `REGION_ORDER` in `lib/focus.ts` is
   * `{content: 0, footer: 1, header: 2}`, so it is the ONLY reason the close
   * button sorts after the fields and the footer rather than into the typing
   * path. Move the button without it and Tab starts landing on ✕.
   */
  const closeButton = (
    <button
      type="button"
      onClick={onClose}
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-muted"
      aria-label="Close"
    >
      <X className="h-5 w-5" />
    </button>
  );

  return (
    <div
      ref={rootRef}
      // Read by the app layout's `<main>` (CSS `:has`) to give back the bottom
      // padding the phone tab bar reserved — the bar stands down while a page
      // editor is open (`useEditorOpen` in mobile-nav.tsx). Same condition as
      // `useEditorPresence` above, so the two cannot disagree.
      data-editor-page={overlay ? undefined : ""}
      className={cn(
        "flex flex-col bg-background",
        overlay
          ? // Below the app's tab strip, not over it — see `useBelowTabStrip`.
            "fixed inset-0 z-[80] md:top-[var(--below-strip-top,0px)] md:left-[var(--below-strip-left,0px)]"
          : /**
             * FILLS ITS SCROLLPORT, rather than sizing to its content.
             *
             * `min-h-[70vh]` was the first cut and it left a dead strip of page
             * below the footer: `sticky bottom-0` can only reach the bottom of
             * its own container, so a container that stops short of the
             * scrollport parks the Save button halfway up the screen with
             * nothing under it (client 2026-08-10).
             *
             * `flex-1 min-h-0` works because the app shell gives it a definite
             * height to divide: `app/(app)/layout.tsx` renders
             * `<main className="flex-1 overflow-y-auto">` inside a
             * `<div className="flex h-screen">`. The host screen's root must be
             * `flex h-full flex-col` for this to resolve — that is the one thing
             * a page mount asks of its caller.
             *
             * `min-h-0` is not optional: a flex item's default `min-height:auto`
             * refuses to shrink below its content, so without it a long record
             * pushes the footer back off the bottom and the gap returns.
             *
             * THE BLEED IS WITHDRAWN (client 2026-08-27, screenshot 2513: "I can
             * see one fine white line for that Next button bar — can we make it
             * curved, plain, without the bar").
             *
             * What stood here, and why it is being reversed rather than tidied
             * away: on 2026-08-14 the card gained `md:-mb-6 md:rounded-b-none
             * md:border-b-0`, so it ate the shell's 24px bottom padding and met
             * the viewport edge with squared corners — "a rounded corner sitting
             * ON the screen edge is what makes a docked panel look dropped
             * rather than docked". That was an answer to a REAL complaint (the
             * footer floating with a strip of page beneath it), and it worked;
             * what it also did was turn the footer into a full-width band welded
             * to the bottom of the window, which is what now reads as a bar.
             *
             * The two complaints pull opposite ways and the client has now seen
             * both, so the later call stands: the card is a card again, rounded
             * on all four corners, and the footer is the last thing inside it
             * rather than a rail across the screen. The 24px of page beneath is
             * the same 24px every other page has, which is what makes it read as
             * a card sitting on the page rather than a panel that fell short.
             *
             * If the footer ever looks detached again, the fix is NOT to bleed it
             * back: it is that the card is not filling its scrollport, which
             * `flex-1 min-h-0` above is what guarantees.
             */
            "min-h-0 flex-1 overflow-hidden rounded-lg border border-border max-md:rounded-none max-md:border-0",
      )}
    >
      {/* topbar — OVERLAY ONLY, and only when NOTHING ELSE NAMES THE RECORD.
          A route already has browser Back, a breadcrumb and the app chrome above
          it, so a second ✕ is chrome for nothing; the page's own header owns
          "← Back to list".

          `!header` IS THE NEW HALF (client 2026-08-27: "there is a top line
          remove that"). With a header band present this strip was a second full
          line whose only content was the record's name — the SAME name, in
          smaller grey type, directly above the band that states it with its
          badge and meta. On Material BOM both read "New material BOM".

          It was reported once as a screen bug and answered twice as one: two
          screens already pass `modeLabel={null}` (Order Amendment, Style) to mute
          the text. That is the tell — a prop being passed to switch off a line
          nobody wanted is a default that is wrong, and it left the empty strip
          behind anyway. So the strip now stands down on its own, and `modeLabel`
          means what it says: the label for a surface that has no other name. */}
      {overlay && !header && (
        <div
          /* `bg-primary-soft`, matching the footer band below (client
             2026-09-04: "can we apply this fro header bar also ... i mean
             this header same globally use same footer color") — see the note
             on the footer's background in `raagam-brand-colours` for why the
             soft tint is the one that stuck. Same token, same reasoning, this
             is just the OTHER identity band (the `header` prop's sibling
             below is the one usually on screen; this strip only renders when
             nothing else names the record). */
          className="flex items-center justify-between gap-3 border-b border-border bg-primary-soft px-4 py-2.5"
          // Tab order is fields → footer → ✕: the close button stays reachable by
          // keyboard but lands last, out of the typing path. See orderedFocusables.
          data-focus-region="header"
        >
          <div className="text-xs text-muted-foreground">{modeLabel}</div>
          {closeButton}
        </div>
      )}

      {/* record header (sticky identity band) — omitted entirely when the host
          route already names the record. See the `header` prop. */}
      {header && (
        <div
          /* `bg-primary-soft`, SAME TOKEN AS THE FOOTER (client 2026-09-04,
             screenshot 094248: "apply this fro header bar also ... this
             header same globally use same footer color"). This is the band
             the screenshot pointed at — avatar, title, status dot, meta line,
             the ✕. Same reasoning as the footer's own note: a light tint on
             an ACTION/IDENTITY band, not a content ground, so it does not
             reopen the five-times-rejected tinted-surface history. */
          className="grid gap-3 border-b border-border bg-primary-soft px-4 py-3 md:grid-cols-[1fr_auto] md:items-center md:px-6"
        >
          <div className="flex min-w-0 items-center gap-3">
            {header.back && <BackLink onBack={onClose} label={header.back} className="max-md:hidden" />}
            {header.avatar ?? (
              <div className="grid h-11 w-11 shrink-0 place-items-center rounded-md bg-primary/10 text-base font-bold text-primary">
                {header.initials ?? "—"}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Truncated className="ty-section-title text-[15px] font-bold tracking-tight text-foreground">
                  {header.title}
                </Truncated>
                {header.badges}
              </div>
              {header.meta && (
                <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                  {header.meta}
                </div>
              )}
            </div>
            {/* Phone slot: beside the title, where a ✕ is looked for. The band
                is one column at this width, so leaving it to the grid would put
                it below the actions. */}
            {overlay && (
              <div data-focus-region="header" className="ml-auto md:hidden">
                {closeButton}
              </div>
            )}
          </div>
          {(header.right || overlay) && (
            <div className="flex items-start gap-2 md:justify-end">
              {header.right && (
                <div className="flex flex-1 flex-col gap-1.5 md:flex-none md:items-end">
                  {header.right}
                </div>
              )}
              {/* Desktop slot: trailing edge of the actions cell — the same
                  top-right corner the removed strip put it in. */}
              {overlay && (
                <div data-focus-region="header" className="hidden md:block">
                  {closeButton}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* THE PHONE BAR for `mobileNav="drawer"`: ☰, where you are, and how
          far along. `md:hidden` — from `md` up the rail is back beside the
          pane and says all of this itself. */}
      {drawer && drawerTrigger === "bar" && (() => {
        const at = sections.findIndex((x) => x.key === section);
        let group: string | null = null;
        for (let i = at; i >= 0; i--) {
          if (!sections[i].sub) {
            if (i !== at) group = sections[i].label;
            break;
          }
        }
        const panes = sections.filter((x) => !x.groupOnly);
        const pos = panes.findIndex((x) => x.key === section) + 1;
        return (
          <div
            data-focus-region="header"
            className="flex shrink-0 items-center gap-3 border-b border-border px-3 py-2 md:hidden"
          >
            <button
              type="button"
              aria-label={`Open ${railHeading}`}
              aria-expanded={navOpen}
              onClick={openNav}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-surface-muted text-foreground"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0 flex-1">
              {group && (
                /* truncate-reveal: exempt -- rail chrome; the menu names it in full */
                <span className="block truncate text-xs text-muted-foreground">
                  {group}
                </span>
              )}
              {/* truncate-reveal: exempt -- rail chrome; the menu names it in full */}
              <span className="block truncate text-base font-semibold text-foreground">
                {sections[at]?.label}
              </span>
            </div>
            {pos > 0 && (
              <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
                {pos} / {panes.length}
              </span>
            )}
          </div>
        );
      })()}

      {/* body: rail + content */}
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col md:grid",
          /* THE RAIL STANDS DOWN WHILE ONE RECORD IS BEING WORKED ON (client
             2026-08-20, screenshot 2402). Material BOM's items are themselves a
             list-plus-editor, so with the rail up the operator faced 192px of
             sections beside 330px of lines before reaching a single field —
             two levels of navigation stacked in front of the work.
             ONLY ON DESKTOP, and only the GRID COLUMN goes: the `<nav>` keeps
             its place in the DOM (below) so the mobile chip strip, the arrow
             keys and a screen reader all still reach the sections. */
          /* 192px, DOWN FROM 228 (client 2026-08-27: "this section make it less
             wider"). A rail item spends ~48px on chrome before the label — two
             10px paddings, a 16px icon, a 10px gap and the border — so the drop
             takes the label from ~180px to ~144px, about 27 characters to 21.

             WHAT THAT COSTS IS NAMED RATHER THAN GUESSED. Of every section
             label in the app the longest are "Garment Process Amendment" (25),
             "Over-budget Confirmation" (24) and "Allowances & Deductions" (23);
             those three already truncated at 228 and simply truncate sooner.
             The band that newly loses characters is 22-27, and it is thin.

             IT MATTERS MORE HERE THAN ELSEWHERE because this rail is exempt
             from truncate-reveal (see the item below) — a clipped label has no
             bubble to recover it, only the click. So this is about as narrow as
             it goes without the rail needing that exemption revisited. */
          railCollapsed
            ? "md:grid-cols-[1fr]"
            : wideRail
              ? "md:grid-cols-[232px_1fr]"
              : fitRail
              ? "md:grid-cols-[200px_1fr]"
              : "md:grid-cols-[192px_1fr]",
        )}
      >
        {drawer && navOpen && (
          <button
            type="button"
            aria-label={`Close ${railHeading}`}
            onClick={() => setNavOpen(false)}
            className="fixed inset-0 z-40 bg-black/45 md:hidden"
          />
        )}
        <nav
          ref={railRef}
          role="tablist"
          // Vertical is the desktop truth (the mobile chip strip is horizontal,
          // but the layout is CSS-driven and reading it during render would risk
          // a hydration mismatch). The keydown handler serves both axes anyway.
          aria-orientation="vertical"
          onKeyDown={(e) => {
            // Escape closes the phone menu first — one layer per press.
            if (drawer && navOpen && e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setNavOpen(false);
              return;
            }
            onRailKeyDown(e);
          }}
          // Chrome, not a field: it sorts with the ✕ at the end of the Tab cycle
          // rather than in the middle of data entry. Tab normally never needs it
          // at all now — Tab off a section's last field opens the next section.
          data-focus-region="header"
          className={cn(
            /* `md:overflow-y-auto` + `md:min-h-0` — THE RAIL SCROLLS ON ITS OWN.

               It was `md:overflow-visible`, which is fine while a rail is
               shorter than the pane beside it and silently loses rows once it
               is not: the card clips at `overflow-hidden`, so on HR Staff
               (24 rows, four nested groups) everything below Work Experience
               was unreachable by mouse — "the left side is not scrolling up or
               down" (client 2026-09-12).

               `min-h-0` is the half that does the work. This is a grid item,
               and a grid item's default `min-height: auto` refuses to shrink
               below its content, so `overflow-y-auto` alone would have changed
               nothing — the same trap the page-mount card's own comment
               records one level up. */
            drawer
              ? /* PHONE: an off-canvas panel from the left (a static literal
                   per state — Tailwind cannot see a computed class). From
                   `md` every one of these is put back to the rail it is on
                   desktop. `invisible` while closed takes the off-screen
                   rows out of the Tab order and the accessibility tree. */
                cn(
                  "scrollbar-none fixed inset-y-0 left-0 z-50 flex w-[19.5rem] max-w-[85vw] flex-col gap-1 overflow-y-auto rounded-r-2xl bg-surface p-3 shadow-xl transition-transform duration-200",
                  "md:static md:z-auto md:w-auto md:max-w-none md:translate-x-0 md:rounded-none md:bg-surface-muted md:shadow-none md:transition-none md:visible md:min-h-0 md:border-r md:border-border",
                  navOpen ? "translate-x-0" : "invisible -translate-x-full",
                )
              : "scrollbar-none flex gap-1.5 overflow-x-auto border-b border-border bg-surface-muted p-2 max-md:items-center max-md:bg-surface max-md:px-3 max-md:py-1.5 md:min-h-0 md:flex-col md:overflow-y-auto md:border-b-0 md:border-r md:p-3",
            /* `md:hidden`, NOT `hidden`: the horizontal chip strip below the
               breakpoint is the only section nav a phone has, and collapsing is
               a desktop answer to a desktop problem. */
            fitRail && "md:p-2",
            railCollapsed && "md:hidden",
          )}
        >
          {/* BIGGER AND BOLDER, and `ty-sidebar-group` had to GO for it to be
              either (client 2026-09-19). That class is set by the compact type
              scale as `html[data-type-scale="compact"] .ty-sidebar-group`,
              which at (0,2,1) outranks any Tailwind utility beside it — so the
              `text-[10.5px] font-bold` written here was never what rendered;
              11px at weight 500 was. Dropping the class is what lets the
              utilities win, rather than piling on an `!important`. */}
          <div className={cn("items-center gap-2 px-2 pb-1.5 pt-1 md:flex", drawer ? "flex" : "hidden")}>
            <span className="text-sm font-bold uppercase tracking-wide text-foreground">{railHeading}</span>
            {/* THE MODULE MENU, ONE CLICK AWAY (user 2026-11-30, artifact "Menu
                Beside Editor", option A): the editor hides the sidebar for its
                width, so this peeks it over the editor (lib/menu-peek.ts).
                Desktop only — a phone has the bottom tab bar. Only where the
                editor actually stood the sidebar down. */}
            {open && (
              /* button-shape: exempt -- a small text chip in the rail heading, not an action button */
              <button
                type="button"
                onClick={openMenuPeek}
                className="ml-auto hidden h-7 items-center gap-1 rounded-control border border-border bg-surface px-2 text-xs font-semibold text-foreground hover:bg-surface-muted md:inline-flex"
                aria-label="Open the module menu"
                title="Module menu"
              >
                <Menu className="h-3.5 w-3.5" aria-hidden />
                Menu
              </button>
            )}
          </div>
          {railRows.map((s) => {
            const isActive = section === s.key;
            const Icon = s.icon;
            const parent = hasChildren.has(s.key);
            return (
              <button
                key={s.key}
                type="button"
                role="tab"
                data-section-key={s.key}
                /* See `disabled` on FullScreenSection: not focusable, not
                   clickable, and filtered out of `railButtons` so the arrows
                   and Home/End step over it too. */
                disabled={s.disabled}
                /**
                 * FORWARD ONLY, AND ONLY WHEN THE GUARD ASKS FOR IT (client
                 * 2026-08-31: "block progress to subsequent tabs").
                 *
                 * THE NOTE ON THE Next BUTTON SAYS "THE RAIL STAYS FREE", and
                 * this does not contradict it — it completes it. That note's
                 * actual argument is about a REPAIR TRIP: an operator blocked on
                 * Quantities "could no longer click BACK to Style(s) to fix the
                 * number that blocked them". Backward is exactly what stays free
                 * here, because the guard is consulted only when the target sits
                 * LATER in the rail. The locked room the note refuses cannot be
                 * built out of a rule that only ever refuses to go on.
                 *
                 * `sealRail` IS OPT-IN PER GUARD, so the Quantities guard keeps
                 * the behaviour its own note reasoned for and the Style(s) guard
                 * gets the one the client asked for. One shell, two reaches,
                 * each declared where its argument lives.
                 *
                 * IT REPORTS AND LANDS rather than refusing in silence. The
                 * operator clicked something that did not happen; empty-and-
                 * explain is the standing rule, and the landing puts the cursor
                 * on the field that owes an answer — the same move a blocked
                 * Save makes.
                 */
                aria-expanded={parent ? groupOpen(s.key) : undefined}
                onClick={() => {
                  /* A PARENT ROW BOTH NAVIGATES AND TOGGLES. The operator asked
                     for the children to appear on clicking the parent and NOT
                     when the editor merely opens on it (client 2026-09-11: "when
                     i click details only other child tabs shows, whenever i click
                     add staff itself it should not show right"). A new record
                     opens with the parent ACTIVE but never clicked, so the
                     derived `groupOpen` is false and the group starts closed —
                     which is the whole distinction being asked for. */
                  if (parent) {
                    /* TOGGLE WHAT IS ON SCREEN, not what was last asked for.
                       Reading `groupOpen` is the whole fix: the old line
                       toggled `openParent` alone, so arriving from a CHILD —
                       where the group is open because you are inside it, not
                       because you opened it — set the flag and the children
                       stayed put. It took two clicks to close what looked open
                       after one (client 2026-09-12: "if i again touch details
                       the childs should slide hidden ... always something is
                       open with the child"). */
                    const showing = groupOpen(s.key);
                    setOpenParent(showing ? null : s.key);
                  }
                  const list = sections;
                  const from = list.findIndex((x) => x.key === section);
                  const to = list.findIndex((x) => x.key === s.key);
                  if (to > from) {
                    const blocked = stepBlockOf(section);
                    if (blocked?.sealRail) {
                      footer.onStepBlocked?.(blocked.reason);
                      landingRef.current = "problem";
                      window.setTimeout(land, 0);
                      return;
                    }
                  }
                  goToSection(s.key);
                  // A pick closes the phone menu; a GROUP row only opens its
                  // children, so the operator can choose one of them next.
                  if (drawer && !parent) setNavOpen(false);
                }}
                aria-current={isActive}
                aria-selected={isActive}
                // Roving tab stop: the whole rail costs ONE Tab stop instead of
                // one per section. The inactive items stay reachable with the
                // arrow keys above (tabIndex={-1} blocks Tab, not .focus()).
                tabIndex={isActive ? 0 : -1}
                className={cn(
                  "ty-sidebar flex shrink-0 items-center gap-2.5 rounded-md border px-2.5 py-2 text-left text-[13.5px] transition-colors md:w-full",
                  // Phone chip strip: a pill, 32px tall (user 2026-10-03, more
                  // room for the form). `drawer` rows keep their 44px below.
                  !drawer && "max-md:rounded-full max-md:py-1.5",
                  // A menu row is a thumb target: full width, 44px tall.
                  drawer && "min-h-11 w-full md:min-h-0",
                  // `min-w-0` so the row — and its active fill — is bounded by
                  // the rail, never widened by its label. See `fitRail`.
                  fitRail && "min-w-0 gap-2 px-2",
                  isActive
                    ? "border-border bg-surface font-semibold text-foreground shadow-sm"
                    : "border-transparent text-muted-foreground hover:bg-surface hover:text-foreground",
                  /* SWITCHED OFF: still listed, visibly not available, and no
                     hover affordance promising a click that cannot happen. The
                     row stays so the operator keeps their map of the document. */
                  s.disabled && "cursor-not-allowed opacity-45 hover:bg-transparent hover:text-muted-foreground",
                )}
              >
                {/* The indent that says "this sits under the row above". A
                    spacer rather than padding on the button, so the focus ring
                    and the hover fill still span the full rail width — an
                    indented HIT AREA reads as a different kind of control. */}
                {s.sub && <span aria-hidden className="w-3 shrink-0" />}
                {/* NO CHEVRON. One was here as the affordance saying a row
                    opens others; the client read the mixed rows as untidy
                    beside the plain ones — "for child fields there is dropdown
                    arrow mark, remove it ... i want neat look" (2026-09-12).

                    What still says a group exists is the INDENT of its children
                    once open, and `aria-expanded` keeps the fact available to a
                    screen reader. The trade is real and was taken knowingly: a
                    closed group is now discoverable only by clicking its row. */}
                {/* A `wideRail` sub-row drops the icon it shares with its parent row, so its
                    name sits under the parent's name and the rail can be narrower (user
                    2026-11-23: "shrink the left bar more"). */}
                {!(wideRail && s.sub) && (
                  <Icon className={cn("h-4 w-4 shrink-0", isActive ? "text-primary" : "text-muted-foreground")} />
                )}
                {/* truncate-reveal: exempt -- rail chrome, not a value. The
                    vocabulary is fixed and short, and clicking the step shows
                    the section whose heading names it again in full. */}
                <span className="min-w-0 flex-1 truncate">{s.label}</span>
                {/* The count REPLACES the done dot rather than sitting beside
                    it: a section with blocking problems is not "done", and two
                    indicators on a 192px rail item is where the label starts
                    truncating.

                    `bg-danger-soft text-danger` is the app's existing danger
                    badge idiom (status-pill.tsx), and it is the theme-safe one —
                    there is no `--danger-foreground` token, so a filled
                    `bg-danger` would need hardcoded white text and `--danger`
                    inverts to a LIGHT red in dark mode.

                    The aria-label rides inside the button, so the rail item's
                    accessible name becomes "Identity 2 problems" — the count is
                    announced with the section rather than as loose chrome. */}
                {s.problems ? (
                  <span
                    className="grid h-4 min-w-4 shrink-0 place-items-center rounded-full bg-danger-soft px-1 text-[10px] font-bold leading-none text-danger"
                    aria-label={`${s.problems} problem${s.problems === 1 ? "" : "s"}`}
                  >
                    {s.problems}
                  </span>
                ) : (
                  <span
                    className={cn(
                      "h-1.5 w-1.5 shrink-0 rounded-full border",
                      s.done ? "border-accent bg-accent" : "border-border bg-transparent",
                    )}
                    aria-label={s.done ? "has data" : "empty"}
                  />
                )}
              </button>
            );
          })}
          {/* No "n / total" counter here. One was tried on the phone strip
              (2026-10-03) and taken out the same day: `sections` counts every
              sub-pane, so Staff read "2 / 35" against the dozen chips the
              operator can see, and it sat over the last visible chip. */}
        </nav>

        <div
          ref={paneRef}
          // IDENTICAL ACROSS BOTH MOUNTS, including the scroller. The pane owns
          // its own scrollbar either way, which is what pins the footer to the
          // bottom of the surface instead of to the end of the content.
          //
          // `data-focus-scope` is what makes `isEditorScope()` true and what
          // `registerContentEdge` keys the section hand-off on, so those two
          // attributes especially must never become conditional on the mount.
          className="min-h-0 flex-1 overflow-y-auto"
          // Field navigation comes from keyboard-nav-provider.tsx; this pane is
          // the navigation boundary because it carries data-focus-scope.
          data-focus-scope
          // ...and the FIELD region of the Tab cycle. Its edges are where "the
          // last field of this section" is, which is what BOTH forward keys turn
          // into a section switch — Tab through the listener above, Enter through
          // the hand-off this pane is registered under.
          data-focus-region="content"
        >
          {/* max-w-3xl (768px) used to cap this pane, which made the whole layout
              contract unreachable here: SectionGrid only goes 2-up at @4xl = 896px,
              so a rail editor was locked into ONE narrow column by construction and
              a 51-field master had no choice but to scroll.

              1440px, NOT the 1180px a `Sheet` uses, and the difference is the rail
              (client 2026-08-17). `max-w` + `mx-auto` is a CENTRING rule wearing a
              width-limit costume: on a Sheet the two are the same thing, but here
              192px of rail eats one side, so whatever the cap leaves over is split
              evenly into a gap AFTER THE RAIL and a gap before the card's right
              edge — dead space on both sides at once, and the operator reads it as
              padding rather than as centring. At 1180 that was 48px a side on a
              1536-wide viewport (a 1920 monitor at Windows' 125%), and it GREW with
              the monitor: 120px a side at 1920 CSS. The old note here reasoned from
              a 1366 laptop, where the cap is never reached and the flaw is
              invisible.

              1440 is chosen so the cap stops biting on every viewport up to
              ~1690 CSS px — every laptop and the common 1920@125% desktop — while
              still catching a 4K or ultrawide, which is the one thing the cap is
              actually for. Fields are a FRACTION of this width (`Field`'s 12-col
              track, field.tsx), so removing the cap entirely would let an `xs`
              field reach 388px on a 2560 monitor, wider than LAYOUT.md §3's
              full-size field.

              `px-4` and not `md:px-6` for the same reason: the pane's own padding
              is the only gutter left once the centring one is gone, and 16px
              matches the shell's `p-4` so the three gaps either side of the card
              read as one rhythm.

              `@container/editor` is the density container — see the twin comment in
              components/ui/sheet.tsx. Widening it moves nothing: the density
              breakpoint is @2xl = 672px and both values clear it.

              THE FOOTER BELOW CARRIES THE SAME CAP, or the primary Save button
              parks itself to the right of the last field it saves — which is
              why `wide` below has to move both. */}
          <div
            ref={contentRef}
            className={cn(
              "@container/editor mx-auto w-full px-4 py-5",
              // Read off the ACTIVE section, so the pane widens for the one
              // section that needs it and narrows again on the way out. A cap
              // set once for the whole editor would stretch every other
              // section's fields to reach a grid the operator may never open.
              //
              // 1720 rather than none: on an ultrawide, an uncapped table with a
              // flexible column would put one picker a foot from its own label.
              active?.wide ? "max-w-[1720px]" : "max-w-[1440px]",
            )}
          >
            {/* THE WAY BACK, and the rail is only allowed to fold because this
                exists. It sits at the top of the content rather than floating,
                so it is in the reading order and in the Tab cycle at the point
                the rail would have been — the operator meets it exactly where
                they would have met the sections. Desktop only: below the
                breakpoint the chip strip never left. */}
            {railCollapsed && onExpandRail && (
              <button
                type="button"
                onClick={onExpandRail}
                className="mb-3 hidden items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground md:inline-flex"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                {railHeading}
              </button>
            )}
            {/* THE RAIL NAMES THE SECTION, SO THE SECTION DOES NOT NAME
                ITSELF — see `SectionNamedByRail`. It is false exactly when the
                rail has folded away, which is the one state where the heading
                is the only thing left saying where the operator is. */}
            {/* The opt-in pane heading — see `paneHeading`. Same type as the
                in-pane group headings it replaced (13px, bold, capitals), so a
                pane that still carries an inner group reads as one hierarchy
                rather than two competing title styles. */}
            {/* THE LOCK NOTICE — every section, above everything, so no pane of
                a locked record can be read without the reason beside it. Text
                only: it is not a field and not a Tab stop. */}
            {locked && (
              <div
                role="status"
                className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-warning bg-warning-soft px-3 py-2 text-sm text-warning"
              >
                <div className="min-w-0 flex-1">{locked.message}</div>
                {locked.action}
              </div>
            )}
            {/* `hidden md:block`: below `md` the rail is the horizontal chip
                strip, which shows the active section's name whole — so the
                heading only repeated it right under the chip (user 2026-10-03,
                Staff ▸ Address read "Address" then "ADDRESS"). The truncation
                `paneHeading` answers is the desktop rail's alone. */}
            {paneHeading && active && (
              <h2 className="ty-subsection mb-4 hidden text-[13px] font-bold uppercase tracking-wide text-foreground md:block">
                {active.label}
              </h2>
            )}
            <SectionNamedByRail.Provider value={!railCollapsed}>
              <LockScope locked={!!locked || viewOnly} open={locked ? locked.open : undefined}>
                {active && locked && locked.open?.includes(active.key) ? (
                  <UnlockScope area={active.key}>{active.content}</UnlockScope>
                ) : (
                  active?.content
                )}
              </LockScope>
            </SectionNamedByRail.Provider>
          </div>
        </div>
      </div>

      {/* The pinned figures — see `summary`. Outside the scrolling pane, so it
          stays put while a long grid scrolls under it, and capped to the same
          width as the pane and the footer so its figures line up with both. */}
      {summary != null && (
        <div className="border-t border-border bg-background px-4 py-2">
          <div
            className={cn(
              "mx-auto w-full",
              active?.wide ? "max-w-[1720px]" : "max-w-[1440px]",
            )}
          >
            {summary}
          </div>
        </div>
      )}

      {/* sticky footer. On a page mount it sticks to the bottom of the viewport
          while the document scrolls behind it, with the safe-area inset Sheet
          already worked out — a short record must not leave the buttons
          orphaned halfway up (client 2026-08-04).

          IT CAN BE HELD BACK UNTIL THE LAST SECTION (`footerOnLastSection`,
          client 2026-08-28: "that batch should show at the last schema which is
          requirement not in the other 2"). Opt-in, so the other 40 screens
          mounting this editor are untouched; Material BOM is the only caller.

          SAFE ONLY BECAUSE THE CONTENT PANE CARRIES `data-focus-scope`. This
          overlay declares no `role="dialog"` (see the `useModalGuard` note
          above), so had the footer been the surface's only editor marker,
          removing it would have made `isEditorScope()` false on the first two
          sections and handed Tab back to the browser — the whole keyboard
          contract off on two screens out of three. The pane's own marker is
          what makes `isEditorScope()` true, so the footer is free to go.
          Checked, not assumed.

          ENTER AND Ctrl+S STILL SAVE from every section, which is deliberate:
          `submitSurface` is handed the nav scope and fires the registered "save"
          shortcut, and the note below already records that this footer is not
          part of that path. The request was about the BUTTON BAR — an operator
          who has filled the first section and presses Ctrl+S should still be
          able to save rather than be told to go and find the last tab. */}
      {(!footerOnLastSection ||
        active?.key === sections[sections.length - 1]?.key ||
        (!!active && !!footerAlsoOn?.includes(active.key))) && (
      <div
        className={cn(
          /**
           * NO TOP BORDER (client 2026-08-27, screenshot 2513) — the "fine white
           * line" is this rule, and dropping it is what turns a bar back into the
           * bottom of a card. Same surface as the pane above, so the two read as
           * one sheet with the buttons resting on it. That reasoning survives the
           * next paragraph unchanged — the footer still needs no border of its
           * own, because its ground is no longer the same colour as the pane.
           *
           * THE SEPARATION IS NOW SPACE, WHICH IS THE HOUSE ANSWER. `--border-strong`
           * records it in globals.css for the row-divider case — "if it ever looks
           * heavy the answer is more SPACE around it, not less contrast in it" —
           * and this is the same trade read the other way: the footer keeps its
           * `py-3`, and the pane above ends on its own `py-5`, so ~32px of white
           * separates the last field from the buttons without a line.
           *
           * WHAT TO WATCH. A line also told the operator that content SCROLLS
           * UNDER the footer. Without it a long section can slide text right up
           * to the buttons with no visual break. That is the cost the client
           * accepted by asking for it plain; if it bites, the answer is a shadow
           * that appears only while the pane is scrolled — not the border back,
           * which is exactly the bar that was objected to.
           */
          /**
           * `bg-primary-soft`, NOT `bg-surface` (client 2026-09-04, screenshot
           * 2700: "this footer bar also have the same white color so the
           * border of the rail looks floating ... use the brand color the bar
           * globally").
           *
           * A SOLID `bg-primary` WAS TRIED FIRST AND REJECTED, same session
           * (screenshot 093253 — the rail's own selected pill, a LIGHT blue
           * fill with blue border and blue text — "i can see some blue in
           * that ... see this button inside color i told"). That pill's fill
           * is `--cell-active`/`--primary-soft`-family, not `--primary`
           * itself, so the ask was always the soft tint, not a solid bar —
           * which also means Save/Next need no colour inversion: a solid
           * blue button already reads fine on a 4%-blue ground, the same way
           * it always read on white.
           *
           * THIS IS STILL BRAND ON A SURFACE, so the `raagam-brand-colours`
           * history applies — five rejections of a tinted ground, most
           * recently the day before (2026-09-03, "remove that green kind of
           * bg color from the ui screen"). What makes this one different
           * (and is why it is called out here rather than silently matching
           * the pattern that keeps failing): every prior rejection was a
           * tint on CONTENT — sidebar, page background, a card. This is the
           * ACTION BAR, and `--primary-soft` is the exact tint already
           * accepted on a CONTROL (the rail's own selected pill uses the same
           * family). If a later instruction reverses this, that reversal
           * governs — the rejections above were not about this band.
           */
          /* `py-2`, down from `py-3` (client 2026-09-05: "that bottom footer
             bar also too much reduce both bar height and width" — global,
             confirmed against all ~40 screens sharing this footer, not a
             one-off for the screen it was reported on). The buttons below
             dropped from `size="md"` to `size="sm"` in the same change, which
             is the "width" half: `sm` is `px-3`/`text-xs` against `md`'s
             `px-4`/`text-sm`, so the bar is shorter AND the button row is
             narrower, not just visually shorter with the same footprint. */
          "bg-primary-soft px-4 py-2",
          /**
           * NO SPECIAL RIGHT GUTTER, and that is a consequence of the root above
           * filling its scrollport rather than a separate decision.
           *
           * `app/globals.css` (its `@media (min-width: 768px)` block) already
           * lifts the Bug Reporter's floating trigger to `bottom: 4.5rem`
           * because "every full-screen master editor and every Sheet drawer's
           * sticky footer places its primary Save button in the same
           * bottom-right corner as the SDK's desktop default".
           *
           * That lift assumes the footer sits at the VIEWPORT bottom. While the
           * page mount was `min-h-[70vh]` its footer sat higher, the lifted
           * trigger landed on top of Save, and this carried a ~96px gutter to
           * dodge it. Now that both mounts end at the same place, the gutter was
           * papering over the geometry rather than the geometry being right —
           * one rule in globals.css covers both surfaces again.
           */
          !overlay && "sticky bottom-0 z-10 pb-[calc(0.75rem+env(safe-area-inset-bottom))]",
        )}
        // Tabbed after the fields, before the ✕. Note this does NOT change what
        // Enter does: `submitSurface` is handed the nav SCOPE (the content pane),
        // which does not contain this footer, so Enter still saves through the
        // registered "save" shortcut exactly as before.
        data-focus-region="footer"
      >
        {/* THE SAME CAP AS THE CONTENT PANE ABOVE, for the same reason `Sheet`
            wraps its footer (sheet.tsx). Uncapped, the footer stayed flush to
            the card while the content was capped and centred, so Save sat 48px
            to the RIGHT of the last field on screen — a misalignment that was
            invisible on a laptop and grew with the monitor, because it WAS the
            centring gutter. Change one of these two widths and change both.

            `flex` lives here now rather than on the band, so `flex-1` below
            still pushes the buttons to the right edge of the capped row. */}
        {/* SAME CAP AS THE CONTENT, including the `wide` one: a section that
            widens its pane and leaves the footer at 1440 puts Save a couple of
            inches left of the last column it is saving. */}
        <div
          className={cn(
            "mx-auto flex w-full items-center gap-2",
            // A label never breaks inside its button: on a phone "Save as
            // Draft" and "Save fabric BOM" each wrapped to two lines.
            "[&_button]:whitespace-nowrap",
            active?.wide ? "max-w-[1720px]" : "max-w-[1440px]",
          )}
        >
          {/* PLAIN `text-muted-foreground` AGAIN. The soft 4%-blue ground
              (`bg-primary-soft`) is close enough to white that the grey tuned
              for `bg-surface` still reads the same — no inversion needed, only
              on a SOLID `bg-primary` bar would this go illegible (tried and
              reverted, see the note on the bar above). */}
          {footer.status && (
            <span className="min-w-0 text-xs leading-tight text-muted-foreground">{footer.status}</span>
          )}
          <div className="flex-1" />
          {/* A VIEWER'S FOOTER IS ONE BUTTON — see `viewOnly`. Filled, not
              outline: it is the surface's primary (and only) action, so it is
              also what Enter off the last field and `submitTargetOf` resolve
              to, and nothing else can be. */}
          {reading ? (
            <Button onClick={footer.onCancel}>
              Close
            </Button>
          ) : (
          <>
          {!stepping && footer.extra}
          {/* PREV — a step BACK, on a `skip` footer (HR person editor), on every
              section but the first, the last one included. A MOVE like Next:
              never guarded, nothing saved, the cursor lands in that section's
              first field as a rail click would. */}
          {!reading && footer.stepper && footer.skip && prevSectionKey && (
            <Button variant="outline" onClick={() => goToSection(prevSectionKey, "first")}>
              Prev
            </Button>
          )}
          {stepping && footer.skip ? (
            /* SKIP — see `footer.skip`. Outline, so Next stays the primary
               action that Enter and `submitTargetOf` resolve to. Never
               consults `stepGuard`: skipping past the check is its job. */
            <Button
              variant="outline"
              onClick={() => goToSection(nextSectionKey!, "first")}
            >
              Skip
            </Button>
          ) : (
            /* NOT ON A PHONE (2026-10-03, phone audit). Every surface already
               has its way out at the top — the overlay's ✕, a page editor's ←
               — plus Escape and the system Back, and on a 390px footer Cancel
               was the button that pushed Save onto two lines. Same handler as
               the ✕, so nothing is lost. */
            <Button variant="outline" onClick={footer.onCancel} className="max-sm:hidden">
              Cancel
            </Button>
          )}
          {/*
            NEXT, WHILE THERE IS A SECTION AFTER THIS ONE — see `footer.stepper`.

            It goes through `goToSection(..., "first")`, the same call the rail
            makes, so stepping forward lands the cursor in the next section's
            first field exactly as clicking the rail row does. A bare
            `setSection` would switch the pane and leave the cursor on this
            button, and the next Tab would start from the footer.

            NOT gated on `canSave` or on this section's problems. Next is a
            MOVE, and a section is routinely left half-filled on the way past —
            an operator who cannot get to Logistic until Order Info is perfect
            has a wizard that traps them on step one. Save still refuses at the
            end, and `onBlockedSave` still brings them back to the field.

            THE ONE EXCEPTION IS `footer.stepGuard`, and it lives HERE, at the
            click site, rather than inside `goToSection`. That placement is the
            whole design and not a convenience:

            `goToSection` is also what the RAIL rows call, and what the
            parent's imperative handle calls for `revealFirstProblem`. Put the
            guard inside it and an operator blocked on Quantities could no
            longer click back to Style(s) to fix the number that blocked them —
            the only cell that can satisfy the rule would be behind the rule.
            That is not a guard, it is a locked room, and it is the reason this
            is not a `canLeave` on the section either: a section-level "may I
            leave" cannot tell a forward step from a repair trip. THE RAIL STAYS
            FREE. Only Next is refused, and only forward.

            AND NEXT STAYS ENABLED — dimmed, `data-blocked`, but carrying
            neither `disabled` nor `aria-disabled`, exactly as Save does a few
            lines below and for the same reason spelled out there: it DOES
            something when clicked (it reports why), so announcing it as
            unavailable would be a lie about a control that acts. A greyed
            control with no reason beside it is the failure AGENTS.md names
            under the nominated-vendor rule — empty-and-explain, never
            empty-and-silent. `disabled` would also hand Enter and Ctrl+S to the
            button before it, which is the 2026-07-25 `submitTargetOf` bug; on a
            stepping section that button is Cancel.
          */}
          {stepping && (
            <Button
              // Where a section with no fields lands the cursor — see `land`.
              data-land-empty=""
              data-blocked={stepBlockedWhy ? true : undefined}
              className={cn(stepBlockedWhy && "opacity-60")}
              onClick={() => {
                const blocked = stepBlockOf(section);
                if (blocked) {
                  footer.onStepBlocked?.(blocked.reason);
                  return;
                }
                goToSection(nextSectionKey!, "first");
              }}
            >
              Next
            </Button>
          )}
          {!stepping && nextSectionKey && footer.nextOn?.includes(section) && (
            <Button
              variant="outline"
              // Ahead of Save in the DOM, so a section with nothing to type lands
              // HERE and Enter steps on (user 2026-10-22, Fabric Plan: "enter
              // key press panna next kku poganum") — see `land`.
              data-land-empty=""
              onClick={() => goToSection(nextSectionKey, "first")}
            >
              Next
            </Button>
          )}
          {!stepping && footer.onSaveDraft && (
            <Button
              variant="outline"
              disabled={footer.isPending || !footer.canSave || !!locked}
              onClick={footer.onSaveDraft}
            >
              {footer.draftLabel ?? "Save as Draft"}
            </Button>
          )}
          {/* Dimmed but ENABLED while blocked, and deliberately NOT `aria-disabled`
              — it does something when clicked (reveals the first problem), and
              telling a screen reader it is unavailable would be a lie about a
              control that acts. The reason is announced by the screen's toast in
              `onBlockedSave`.

              Staying undisabled is also load-bearing for the keyboard:
              `submitTargetOf` takes the footer's last non-disabled button, so a
              disabled Save silently hands Enter and Ctrl+S to "Save as Draft". */}
          {!stepping && footer.submit && (
            <Button data-land-empty="" disabled={footer.isPending || !!locked} onClick={footer.submit.onClick}>
              {footer.submit.label}
            </Button>
          )}
          {!stepping && (
            <Button
              variant={footer.saveQuiet ? "outline" : "primary"}
              // Where a section with no fields lands the cursor — see `land`.
              data-land-empty=""
              disabled={footer.isPending || (!footer.canSave && !blocked)}
              data-blocked={blocked || undefined}
              className={cn(blocked && "opacity-60", footer.submit && "hidden")}
              onClick={fireSave}
            >
              {footer.isPending ? "Saving…" : footer.saveLabel}
            </Button>
          )}
          </>
          )}
        </div>
      </div>
      )}
    </div>
  );
}

/**
 * IS THE ACTIVE SECTION ALREADY NAMED BY THE NAVIGATION?
 *
 * True inside a `MasterFullScreen` whose rail is up — which is every screen but
 * one — and it is what lets `SectionBody` stop drawing a heading the operator
 * can already read two inches to the left.
 *
 * FALSE IS THE DEFAULT, so a `SectionBody` rendered anywhere else keeps its
 * visible title. Nothing does that today (all 64 call sites across 17 files are
 * rail editors), and the default is still this way round deliberately: a
 * heading that fails to appear is a section with no name at all, and the safe
 * direction for a context nobody provided is the one that shows it.
 *
 * REACT CONTEXT, SO IT FOLLOWS THE RENDER TREE — the same mechanism, and the
 * same caveat, as `RequiredScope`. `active.content` is BUILT by the screen but
 * RENDERED by this component, inside the provider, which is why a value set
 * here reaches a `SectionBody` the screen wrote.
 */
const SectionNamedByRail = createContext(false);

/**
 * A titled content block inside the editor's content pane.
 *
 * THERE IS NO `hint` (client 2026-08-17). Every section carried a sentence
 * beside its title — "Order Info · Who this order is for, and the styles it
 * covers" — and 51 of them were the same shape: the section's own name
 * expanded into prose, naming the fields that were already on screen
 * underneath. The operator reads the fields, not the sentence about the fields.
 *
 * The prop was defended once, and the defence is worth keeping because it
 * shows what actually changed. This heading is "the most redundant thing on
 * screen — the rail already names the active section two inches to the left";
 * the title survived only because dropping it would have taken the hint with
 * it, "the only place a section explains itself". That last clause was the
 * weak one. A section that needs explaining has a labelling problem, and the
 * one hint that carried real information carried it CONDITIONALLY (Style ▸
 * Components said "Add coordinates first" while the Coordinate picker had
 * nothing to offer) — which is a state message, and state messages belong
 * beside the control whose state they describe, not in a slot that must be
 * filled on every screen whether or not there is anything to say.
 *
 * So a section that genuinely needs a line writes one, in its own body, where
 * it can be conditional. `title` is the whole contract here.
 *
 * REMOVED, NOT DEPRECATED. Leaving `hint` accepted-and-ignored would have been
 * one edit instead of fifteen, and it is exactly the "dead config that reads as
 * live" this repo warns about elsewhere: 51 strings that look maintained, that
 * a future reader would keep writing, and that render nothing.
 *
 * ## AND ON 2026-09-03 THE TITLE FOLLOWED THE HINT — VISUALLY
 *
 * Client, on the Fabric BOM: "I can see each tab inside the page title like
 * that tab name — no need, it's showing the tab same look duplicated, so remove
 * it from page."
 *
 * THE 08-17 NOTE ABOVE HAD ALREADY CONCEDED THE POINT. It records the title as
 * "the most redundant thing on screen — the rail already names the active
 * section two inches to the left", and says it survived only because dropping
 * it would have taken `hint` with it, "the only place a section explains
 * itself". `hint` went; nothing was left holding the title up but that spent
 * argument.
 *
 * IT IS `sr-only`, NOT DELETED, and the difference is not a hedge:
 *
 *  - **A screen reader still gets the heading.** The content pane would
 *    otherwise have none at all, and "the rail says which one is current" is an
 *    answer about a `<nav>`, not about the region it controls.
 *  - **It comes BACK, VISIBLY, when the rail folds away.** `railCollapsed`
 *    (Material BOM, and only Material BOM) removes the desktop rail column, so
 *    on that screen there is nothing left naming the section but a "Sections"
 *    back-button. `md:not-sr-only` is scoped to desktop for the matching
 *    reason: the mobile chip strip is untouched by the fold, so below `md` the
 *    section IS still named and the heading would duplicate again.
 *
 * So `title` is a live prop with a narrow trigger, not dead config: every call
 * site keeps passing it, one screen keeps showing it, and every screen keeps
 * announcing it.
 */
export function SectionBody({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const namedByRail = useContext(SectionNamedByRail);
  return (
    <div>
      <h2
        className={cn(
          "ty-section-title text-[15px] font-bold tracking-tight text-foreground",
          namedByRail
            ? "sr-only"
            /* `md:mb-4` ALONE, not the old `@2xl/editor:mb-3` density tweak
               stacked under a media variant. A container query and a media
               query on one utility is a class this repo has been bitten by
               before — `bg-muted` and friends compiled to nothing here — and a
               1px margin is not worth a rule that fails silently. */
            : "sr-only md:not-sr-only md:mb-4",
        )}
      >
        {title}
      </h2>
      {/* Space the section's cards apart. A section often holds more than one
          `DetailSection` — Address + Communication, Currencies + Shipping —
          and two bordered cards as direct siblings meet flush, reading as one
          card with a rule through it (found on applicant/notify/courier after
          their rail conversion, 2026-07-29).
          Costs nothing where a section has a single child: `space-y` sets a top
          margin on every child EXCEPT the first, so one child is untouched. That
          is why this is safe to put here rather than at each call site, and why
          the screens that already wrap their own cards do not double up. */}
      <div className="space-y-4">{children}</div>
    </div>
  );
}
