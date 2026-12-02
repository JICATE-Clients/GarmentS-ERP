import {
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useMemo,
  type ReactNode,
} from "react";
import { Label } from "@/components/ui/label";
import type { FieldSize, FieldWidth } from "@/lib/ui/sizes";
import { cn } from "@/lib/utils";

/**
 * What a `Field` tells the control inside it. Exactly one thing today, and it
 * exists so that `required` is declared ONCE.
 *
 * The `*` is drawn by `Field`, but the cursor hold has to live on the focusable
 * element — and `Field` cannot reach it: `children` is any ReactNode, and the
 * `skipTab` clone below already documents why touching it is only safe for a
 * single element. Two props (`<Field required>` for the star, `<Input required>`
 * for the hold) would be two declarations free to disagree, and a `*` that does
 * not hold — or a hold with no `*` — is the worst of both.
 *
 * So the control reads it from context. `<Field required>` alone is enough.
 */
type FieldMeta = {
  required: boolean;
  /** The field's label, when it is a plain string, for the hold's message.
   *  A ReactNode label (an icon + text) has no sensible short form, so the
   *  message falls back to "This field". */
  label: string | null;
};

const FieldCtx = createContext<FieldMeta>({ required: false, label: null });

/**
 * Declare "the control inside here is mandatory" for something that is not a
 * `Field` — a child-grid CELL, whose header is its only label and whose content
 * is an arbitrary node the grid cannot reach into.
 *
 * Same context, so a grid cell and a form field hold the cursor by the same
 * mechanism and there is only ever one of these to keep working.
 */
export function RequiredScope({
  required,
  label,
  children,
}: {
  required?: boolean;
  label?: string | null;
  children: ReactNode;
}) {
  return (
    <FieldCtx.Provider value={{ required: !!required, label: label ?? null }}>
      {children}
    </FieldCtx.Provider>
  );
}

/**
 * Read the enclosing `Field`'s declaration. Returns the marker props a control
 * should spread when its value is empty — `{}` when there is nothing to say, so
 * a control outside a `Field`, or one whose field is optional, is untouched.
 *
 * `empty` is the CALLER's judgement because only it knows what empty means: a
 * `<Select>` is its value being "", a picker its id being null.
 */
export function useRequiredHold(
  empty: boolean,
  /**
   * For controls that render their OWN label and therefore own a `required`
   * prop of their own — `DataPicker`, `LookupDialogPicker`. ORed with the
   * context rather than overriding it, so wrapping such a picker in a
   * `<Field required>` cannot silently un-require it.
   */
  own?: { required?: boolean; label?: string | null },
): { "data-required-empty"?: string } {
  const ctx = useContext(FieldCtx);
  const required = ctx.required || !!own?.required;
  // `||`, NOT `??`. `label=""` means "draw no label" — a control wrapped in a
  // `<Field label="Category">` that already draws one passes it to suppress the
  // second copy — and an empty string is not nullish, so `??` let that
  // suppression win over the context and the hold announced " is required." with
  // no field name at all (Material Attributes ▸ Category, 2026-08-11). No
  // VISIBLE label is not no NAME: fall through to the one the field declared,
  // and only then to the generic.
  const label = own?.label || ctx.label || null;
  if (!required || !empty) return {};
  return { "data-required-empty": `${label ?? "This field"} is required.` };
}

/**
 * "EVERYTHING INSIDE HERE IS LOCKED" — a record whose data may be read and not
 * changed (Phase 5, 2026-09-18: an order whose budget is APPROVED is read-only
 * in Order Entry, Fabric BOM and Material BOM until the budget is reopened).
 *
 * ONE DECLARATION AT THE SURFACE, READ BY EVERY PRIMITIVE. The alternative is a
 * `readOnly={!editable}` threaded through every cell of three editors — ~20
 * grids on Order Entry alone — and the one cell somebody forgets is a field the
 * lock does not cover. Same shape as `RequiredScope` above, for the same reason.
 *
 * THE DATABASE IS THE LOCK; THIS IS THE COURTESY. Triggers refuse the write
 * whatever the screen does (0576). A locked field shows the operator the answer
 * before they type rather than after they press Save.
 *
 * NOT RESET AT A PORTAL BOUNDARY, unlike `RequiredScope`. Requiredness belongs
 * to one field, so a quick-create sheet opened from a mandatory cell must not
 * inherit it (trap #13). A lock belongs to the whole RECORD: a sub-sheet of a
 * locked order — its breakup, its [Detail] — edits that same record and is
 * locked with it. Resetting it there would leave a door open one click away.
 *
 * Default UNLOCKED, so nothing outside a `LockScope` changes at all.
 */
/**
 * `locked` is the record's lock; `open` is the ONE exception to "a lock only
 * ever adds" — the AREAS an open Amendment Entry names (0604 · 0616). Outside
 * an amendment `open` is empty, so nothing about any existing screen changes.
 */
type LockState = { locked: boolean; open: ReadonlySet<string> };
const NO_AREAS: ReadonlySet<string> = new Set();
const LockCtx = createContext<LockState>({ locked: false, open: NO_AREAS });

export function LockScope({
  locked,
  open,
  children,
}: {
  locked: boolean;
  /**
   * The areas a nested `UnlockScope` may lift the lock in — the frozen scope
   * of the open Amendment Entry, resolved on the SERVER and handed down, never
   * derived in the browser. Only read when `locked`.
   */
  open?: readonly string[];
  children: ReactNode;
}) {
  // A lock only ever ADDS: an unlocked scope inside a locked one stays locked,
  // so no nested surface can quietly re-open a record its parent has closed.
  // The `open` set is the amendment's and belongs to the surface that declares
  // the lock — an inner LockScope inherits it rather than resetting it.
  const outer = useContext(LockCtx);
  const openSet = useMemo(() => (open ? new Set(open) : null), [open]);
  const value = useMemo<LockState>(
    () => ({
      locked: outer.locked || locked,
      open: openSet && !outer.locked ? openSet : outer.open,
    }),
    [outer, locked, openSet],
  );
  return <LockCtx.Provider value={value}>{children}</LockCtx.Provider>;
}

/**
 * THE ONE EXCEPTION TO "A LOCK ONLY EVER ADDS": an area the open Amendment
 * Entry names. Lifts the lock for its children only when `area` is in the
 * surface's `open` set — a set the server resolved from the entry's frozen
 * scope, so the fields the operator sees as editable are the fields the
 * trigger will accept. Outside an amendment (empty set) it is a no-op.
 */
export function UnlockScope({ area, children }: { area: string; children: ReactNode }) {
  const outer = useContext(LockCtx);
  const value = useMemo<LockState>(
    () => (outer.locked && outer.open.has(area) ? { locked: false, open: outer.open } : outer),
    [outer, area],
  );
  return <LockCtx.Provider value={value}>{children}</LockCtx.Provider>;
}

/**
 * A PART OF A SECTION THAT ANSWERS TO ITS OWN AREA KEY under a scoped lock.
 *
 * `MasterFullScreen` lifts a lock per SECTION (`UnlockScope area={key}`), so a
 * section that holds two areas — Order Entry's "Order & Style Info" carries the
 * header (`orderinfo`) and the style lines (`styles`), merged 2026-12-01 — would
 * otherwise open or shut both as one. Inside a scoped lock (an open revision or
 * override: `open` is non-empty) this makes the children follow `area` exactly:
 * open when it is in the set, locked when it is not, whatever the section
 * around it was given. Outside a scoped lock it changes nothing — an unlocked
 * record stays unlocked, a plainly locked one stays locked.
 */
export function AreaScope({ area, children }: { area: string; children: ReactNode }) {
  const outer = useContext(LockCtx);
  const value = useMemo<LockState>(
    () => (outer.open.size === 0 ? outer : { locked: !outer.open.has(area), open: outer.open }),
    [outer, area],
  );
  return <LockCtx.Provider value={value}>{children}</LockCtx.Provider>;
}

/**
 * A SURFACE THAT WRITES A DIFFERENT DOCUMENT, hosted inside a locked one.
 *
 * The one deliberate exception to "a lock only ever adds". Order Entry ▸ CAD
 * (doc/order/cad.md, 0628) shows the order's CAD lifecycle inside the order
 * editor, but the CAD records are their OWN documents: 0576 left the CAD tables
 * outside the order lock on purpose, and a buyer's rework can arrive after the
 * order is approved. Without this, an approved order's LockScope would render
 * every field in the CAD sheets read-only — a refusal the database would not
 * make.
 *
 * It does NOT re-open the order: nothing the order's Save writes may sit
 * inside it. Use it only around a surface whose writes go through their own
 * actions and are guarded by their own database rules; the caller decides
 * whether the surface is editable at all (the Eye's read-only view hides the
 * CAD actions instead). Same shape as `Sheet` resetting `RequiredScope` at its
 * portal boundary.
 */
export function SeparateDocumentScope({ children }: { children: ReactNode }) {
  const value = useMemo<LockState>(() => ({ locked: false, open: new Set<string>() }), []);
  return <LockCtx.Provider value={value}>{children}</LockCtx.Provider>;
}

/** True inside a locked record — the control renders read-only / disabled. */
export function useLocked(): boolean {
  return useContext(LockCtx).locked;
}

/** Is this area open under the current lock? For a section header to say so. */
export function useAreaOpen(area: string): boolean {
  const ctx = useContext(LockCtx);
  return !ctx.locked || ctx.open.has(area);
}

/**
 * A labelled form field that owns its own WIDTH.
 *
 * Every control primitive here is `w-full` (input.tsx, select.tsx,
 * combobox.tsx), so a field's width was entirely whatever grid cell it landed
 * in — a 3-character "Mixing %" inherited the same ~490px box as a free-text
 * Name (client 2026-07-24 #3). `Field` makes width a property of the field
 * instead, sized to the data it holds.
 *
 * Spans are of 12 and only apply inside a `<DetailSection cols={12}>`, which
 * establishes the `@container/section` these query. Outside one they simply do
 * not match, and the field takes the full width of whatever grid cell it landed
 * in — a safe fallback, not a broken layout.
 *
 * They are container queries rather than `sm:` breakpoints for two reasons.
 * First, `sm:col-span-2` was already spoken for: ~80 children across the masters
 * use it to mean "full width of a 2-col section", the exact opposite of "one
 * sixth of a 12-col row". That collision is why this file had a single importer
 * — migrating any screen to `cols={12}` would silently shred those 80 fields.
 * Second, a field should size to the SECTION it sits in, not the viewport: the
 * same section is ~560px wide in one column of a `SectionGrid` and ~1150px wide
 * when it spans the row, at an identical viewport width.
 *
 * The classes are a static lookup, never interpolated — Tailwind v4 scans source
 * text, so a computed `@lg/section:col-span-${n}` would produce no CSS at all.
 */
/**
 * Declared in `lib/ui/sizes.ts` and re-exported here, so the ~90 call sites that
 * import it from this file are untouched — and so a DESCRIPTOR can name a width
 * without dragging a `.tsx` module into an import graph that plain Node has to
 * be able to load. The reasoning is in that file; the SPAN map below is the half
 * that stays here.
 */
export type { FieldSize, FieldWidth };

/**
 * The 12-col track that the spans below query. Exported so `DetailSection` and
 * `FieldGrid` cannot drift apart — they are the same track by construction.
 *
 * A literal constant, not a template: Tailwind v4 scans source text, and it
 * reads a plain string fine. Interpolate anything into it and the CSS vanishes.
 */
export const FIELD_TRACK =
  "grid gap-x-3 gap-y-2 @2xl/editor:gap-y-1.5 @lg/section:grid-cols-12";

/**
 * A FOURTEEN-column variant of the track above, for a section the client wants
 * on ONE row that twelve cannot hold.
 *
 * 12 is the house track and stays the default. 14 exists because the smallest
 * span is `xs` (2), so a 12-col row tops out at SIX fields — and Orders ▸ Style
 * ▸ Style Details was asked for SEVEN on one line (client 2026-08-17). 7 x 2 =
 * 14 exactly, which is the whole reason the number is 14 and not 13 or 16: the
 * fields keep the existing `xs` span rather than needing a new size.
 *
 * A SEPARATE LITERAL, never `grid-cols-${n}`. Tailwind v4 scans source text, so
 * an interpolated class produces no CSS at all — the same warning `FIELD_TRACK`
 * carries, and the reason these are two constants instead of one function.
 *
 * REACH FOR IT ONLY WHEN A ROW IS SPECIFIED. A field on this track is ~155px
 * against LAYOUT.md §3's ~280px, so it is narrower than the one-width rule
 * anywhere else in the app — legible for a date, a code or a Select, tight for
 * free text. It is the client's call per section, not a new default.
 */
export const FIELD_TRACK_14 =
  "grid gap-x-3 gap-y-2 @2xl/editor:gap-y-1.5 @lg/section:grid-cols-14";

/**
 * A THIRTY-TWO-column variant, for ELEVEN fields on one row AT THREE WIDTHS.
 *
 * Same mechanism as 14 above — the track widens, the fields keep sizes that
 * already exist — but this one is not a uniform row, and that is the point.
 * Material BOM's item line was asked for all eleven columns on one row (client
 * 2026-08-19), which is legacy's own grid row and twelve columns tops out at
 * six. It shipped as 22 columns of one `xs` each, and the client came straight
 * back: the three Uom cells hold a THREE-LETTER CODE — CONE, DZN, PCS — and were
 * as wide as the Material picker beside them, which was clipping at "BUTTO…".
 *
 * 32 IS WHAT MAKES THE THREE EXISTING SIZES ADD UP. `xs` is 2, `sm` is 3, `md`
 * is 4, so:
 *
 *   4 narrow  (3 Uoms + MOQ)                        xs   4 x 2 =  8
 *   4 medium  (Type, Attribute, Supply Type, Comb.) sm   4 x 3 = 12
 *   3 wide    (Category, Material, Vendor)          md   3 x 4 = 12
 *                                                              -----
 *                                                                32
 *
 * At ~1504px of editor width that is **~83px** narrow, **~130px** medium,
 * **~178px** wide — against LAYOUT.md §3's ~280px everywhere else, and against
 * the flat ~126px that 22 gave every cell. The wide ones gained 41%; the Uoms
 * lost a third they never used.
 *
 * A SEPARATE LITERAL, never `grid-cols-${n}`. Tailwind v4 scans source text, so
 * an interpolated class produces no CSS at all — the warning both constants
 * above carry. (Verified rather than assumed: `repeat(22,minmax(0,1fr))` was
 * confirmed in the emitted CSS before this constant replaced it, because a
 * class that compiles to nothing would silently drop the row back to two.)
 *
 * ## `items-end` IS LOAD-BEARING, NOT TIDINESS
 *
 * At 83px "Consumption Uom" wraps to two lines, and a two-line label pushes its
 * control ~17px BELOW every control beside it (client 2026-08-19, screenshot
 * 2383: "align it clearly"). This is the same fault `label=""` already guards
 * from the other direction — an ABSENT label collapsing its row and lifting the
 * control ~16px above its neighbours (client 2026-08-11) — so it gets the same
 * answer: the row is what aligns, not the label.
 *
 * `items-end` bottom-aligns each cell box, and the control is each box's last
 * child, so the controls line up whatever the labels do. It fixes the wrap
 * rather than forbidding it, which is why no label here has to be abbreviated
 * or truncated to keep the row straight.
 *
 * ## WHAT IT IS NOT is a horizontal scrollbar
 *
 * The operator had those removed on 2026-08-10 ("the row wraps instead") and the
 * layout skill makes it standing; legacy fits twelve columns on a line by
 * scrolling, and this fits eleven by making them narrower. The fields shrink;
 * the row never moves sideways. Nothing overflows either: `Field` sets
 * `min-w-0` on every cell and these are `minmax(0, 1fr)` tracks, so a long value
 * clips inside its cell instead of widening the row — and no control in this app
 * declares a `min-w-*` of its own, checked before the first of these tracks was
 * added, because one that did would push the row back out.
 *
 * A clipped value stays readable: every picker trigger carries `text-ellipsis`
 * plus the hover / press-and-hold bubble (AGENTS.md, "Truncated values"). An
 * ellipsis with no way to read past it would not be acceptable at any width.
 */
/*
 * `gap-x-2`, NOT the `gap-x-3` every other track uses, and the reason is
 * arithmetic rather than taste (2026-08-28).
 *
 * A 32-column track has THIRTY-ONE gaps, and a gap is a fixed px value that
 * does not scale with the pane. At `gap-x-3` that is 372px of every row spent
 * before a single field is drawn, and because the subtraction happens BEFORE
 * the division — a track is `(W - 372) / 32` — a pane that narrows 9% narrows
 * every field in it by about 13%. That is what put the Material BOM row's
 * labels into a ragged two-height band at 110% zoom while every control beneath
 * them stayed level.
 *
 * `gap-x-2` hands back 124px per row. It is NOT sufficient on its own at laptop
 * widths and was never claimed to be — eleven cells in a ~912px pane is ~83px
 * each however the spans are arranged — but it is free, it is in the right
 * direction, and it is the only one of the three available levers that is not a
 * client decision (the other two are the header WORDING and the 268px master
 * list).
 *
 * SCOPE IS TWO SCREENS, checked rather than assumed: `cols={32}` has exactly two
 * consumers repo-wide — the Material BOM items grid and the Order Amendment
 * screen. Both are crowded Orders grids that want the width. The 12- and
 * 14-column tracks keep `gap-x-3`, where 11 or 13 gaps cost little and the
 * looser rhythm is what the masters forms were signed off on.
 */
export const FIELD_TRACK_32 =
  "grid items-end gap-x-2 gap-y-2 @2xl/editor:gap-y-1.5 @lg/section:grid-cols-32";

/**
 * A `FieldSize`'s span on the track above. Exported for the same reason
 * `FIELD_TRACK` is — so nothing has to retype `col-span-2` and mean "xs".
 *
 * `ChildGrid`'s `across` mode is the consumer: it lays one record per grid cell
 * along `FIELD_TRACK`, so it needs a span per item, and a hand-written 2 there
 * would be a second opinion about what "xs" is. Aliased below as `SPAN` because
 * that is what every reference in this file already calls it.
 */
export const FIELD_SPAN: Record<FieldSize, string> = {
  xs: "@lg/section:col-span-2", // 2-4 chars — %, qty, a small count
  sm: "@lg/section:col-span-3", // short codes — HSN, count, shade
  md: "@lg/section:col-span-4", // the default — most pickers and lookups
  lg: "@lg/section:col-span-6", // long free text — names, addresses
  /**
   * NOT a field width — the same category as `full` below, for the case where
   * the wide thing SHARES its row instead of standing alone.
   *
   * `full` covers a child grid or textarea that takes the row; there was
   * nothing for a child grid sitting BESIDE a field, because the map jumped
   * 6 → 12. Material ▸ Fabric ▸ Composition is the case that asked for it: a
   * stacked Using / Direct Purchase cell at `md` (181px) with the mixing grid
   * next to it. At `lg` the grid got 278px and its Yarn picker ~150px, which
   * the client read as squeezed (2026-08-05); 4 + 8 gives it 374px and the
   * picker ~250px, and still sums to 12.
   *
   * Do not reach for this to make a FIELD wider. LAYOUT.md §3 fixes a field at
   * ~280px and the sizes above are how you hit it; this one exists because a
   * table is not a field.
   */
  xl: "@lg/section:col-span-8",
  /**
   * STANDS ALONE ON ITS ROW — grids, textareas, a chip line under a dense row.
   *
   * `col-span-full` (`grid-column: 1 / -1`), NOT `col-span-12`, since 2026-09-03.
   * Twelve was the same thing while twelve was the only track; on `cols={14}` it
   * spans 12 of 14 and leaves a two-column notch at the right, and on `cols={32}`
   * it is barely a third of the row — so the one span whose whole meaning is
   * "the entire row" was the one span that stopped meaning it as soon as the
   * wider tracks arrived. `1 / -1` is track-count-agnostic and says what the
   * name says.
   *
   * SAFE TO CHANGE RATHER THAN ADD BESIDE: on the 12-track the two are
   * identical, and `size="full"` had no caller inside a 14- or 32-column track
   * (checked across every `cols={14}` / `cols={32}` block in app/ and
   * components/ before the edit), so nothing that renders today moves.
   */
  full: "@lg/section:col-span-full",
};

/**
 * A `FieldWidth`'s class. The vocabulary and its reasoning live in
 * `lib/ui/sizes.ts`; this is the rendering half, split exactly as
 * `FieldSize`/`FIELD_SPAN` are and for the same reason.
 *
 * STATIC LITERALS, never `w-[${n}]`. Tailwind v4 scans source text, so an
 * interpolated width compiles to no CSS at all — the identical warning
 * `FIELD_TRACK` and `FIELD_TRACK_14` both carry.
 *
 * These are NOT container queries. A span has to be one, because it means "a
 * share of this section" and the section's width varies; a width means the same
 * 72px in a 1180px sheet, a 1440px pane and a 440px picker dialog. That
 * invariance IS the point — it is what a fraction could never give.
 */
export const FIELD_WIDTH: Record<FieldWidth, string> = {
  num: "w-[4.5rem]", // 72px
  /**
   * 88px — the label floor (`lib/ui/sizes.ts`). An explicit rem literal, the
   * shape `num` above and `party` below both take, so the number in the class is
   * the number in the comment and in the other table.
   */
  hug: "w-[5.5rem]", //  88px
  range: "w-28", //     112px
  code: "w-36", //      144px — the width `across="compact"` already settled on
  term: "w-44", //      176px
  /**
   * 200px. A STATIC ARBITRARY LITERAL, the same shape `num` above takes, because
   * 12.5rem is not on Tailwind's own `w-*` scale between `w-44` and `w-48` — and
   * `w-48` is 192, which is under the 200 the client measured.
   */
  party: "w-[12.5rem]", //  200px
  name: "w-72", //      288px
};

/**
 * THE SAME SEVEN WIDTHS AS A CSS LENGTH — for the places that cannot take a class.
 *
 * A `ChildGridColumn.width` is written into `style` and onto a `<col>`, so it
 * needs `"11rem"` where a `Field` needs `"w-44"`. Until this existed a screen
 * putting a grid column beside a field had to retype the number, and the two
 * were kept equal by a COMMENT — Zone ▸ Edit said "`11rem` — `term`, as
 * FIELD_W.zone_name" and was true only for as long as nobody edited one half
 * (client 2026-09-10: "zone name input box size same to area input box").
 * A comment is a note the next reader finds afterwards, not a guarantee.
 *
 * WHY THIS IS A SECOND TABLE AND NOT A DERIVATION. `FIELD_WIDTH` above cannot be
 * built from these values — Tailwind v4 scans SOURCE TEXT, so `w-[${rem}]` emits
 * no CSS — and these cannot be parsed out of the classes, because half of them
 * are scale names (`w-44`) rather than lengths. So the pair is edited together
 * or not at all: **a step added or changed above must be added or changed here
 * in the same edit**, and the px comments on the two maps are what a reviewer
 * checks them against.
 *
 * Reading a value out of this map is Tailwind-safe for the same reason
 * `FIELD_WIDTH` is: nothing here becomes a class name.
 */
export const FIELD_WIDTH_CSS: Record<FieldWidth, string> = {
  num: "4.5rem", //   72px
  hug: "5.5rem", //   88px
  range: "7rem", //  112px
  code: "9rem", //   144px
  term: "11rem", //  176px
  party: "12.5rem", //  200px
  name: "18rem", //  288px
};

/**
 * THE STEP A GRID COLUMN WAS SIZED WITH — `FIELD_WIDTH_CSS` read backwards.
 *
 * A `ChildGridColumn.width` is one of the seven lengths above, and below the
 * grid's `tableFrom` the same column renders as a labelled `Field` in a card.
 * That card must give the field the SAME step the table gave the column: the
 * Budget cost grids drew their cards with `FieldGrid` + `size="sm"` (a quarter
 * of the pane each), so the moment a pane fell under the threshold a four-digit
 * Reqd box was ~280px wide and thirteen of them stacked four to a row (user
 * 2026-09-21, "field width issue in budget all the tab"). Reading the step off
 * the column is what keeps the two renderings one declaration.
 *
 * `undefined` for a column with no width, or a literal `"5rem"` outside the
 * vocabulary — the caller falls back to its own default rather than guessing.
 */
const FIELD_WIDTH_STEP: ReadonlyMap<string, FieldWidth> = new Map(
  (Object.entries(FIELD_WIDTH_CSS) as [FieldWidth, string][]).map(([step, css]) => [css, step]),
);
export function fieldWidthStep(css: string | undefined): FieldWidth | undefined {
  return css ? FIELD_WIDTH_STEP.get(css) : undefined;
}

/**
 * A row of fields laid out by their WIDTHS instead of by twelfths.
 *
 * `FieldGrid` divides the row into 12 equal columns, so shrinking the control
 * inside a cell leaves the CELL at its old width and the value floating in dead
 * space — the "surplus reads as a HOLE rather than as room" failure
 * `amendment-screen.tsx` already recorded when it tried a wider track. Nothing
 * short of leaving the fractional track can make a row genuinely compact.
 *
 * So this is `flex-wrap`, left-aligned: each field takes the width its data
 * needs, the row ends where its content ends, and a row too long for the pane
 * wraps rather than scrolling sideways (the operator's rule 4). It is the same
 * shape `ChildGrid`'s `across="compact"` uses — `repeat(auto-fill, 9rem)`,
 * client-approved 2026-08-18, screenshot 2335 — generalised so the next screen
 * does not invent a fifth constant.
 *
 * **The sums-to-12 rule does not apply here and is not being broken.** "A row is
 * settled when it sums to 12" (LAYOUT.md §3, 2026-08-17) is a statement about a
 * FRACTIONAL track, where leftover columns read as page padding because every
 * field visibly shares one ruler. A content-width row has no twelfths to leave
 * over: it simply ends. Do not "settle" one by stretching a field.
 *
 * Use `FieldGrid` for a row of text fields — that is still the house layout and
 * the one-width rule still governs it. Use this where the row is mostly values
 * with known maxima and the fractional track has nothing narrow enough to offer.
 */
/**
 * A ROW OF FIELDS ALIGNS ON ITS CONTROLS, NOT ON ITS LABELS
 * (`items-end`, client 2026-08-19, screenshot 2374).
 *
 * `items-start` looks equivalent right up to the first label that does not fit
 * its box. `FieldRow` sizes each field by `w`, so a `w="num"` cell is 72px wide
 * and its LABEL is stuck with the same 72px: "NoOf Cartons" has a space, wraps
 * to two lines, and pushes its input a line lower than the nine boxes beside it.
 * On the Assortments grid that was one box sitting visibly below the row.
 *
 * Bottom-aligning moves the slack to where nobody reads for alignment. A
 * two-line label now starts higher and every control still sits on one line —
 * which is what an operator means by "aligned", because the boxes are what the
 * eye tracks along a row.
 *
 * The trade is real and narrow: a field carrying a `hint` bottom-aligns on the
 * HINT, so its control would ride high. No `FieldRow` in the app uses one, and a
 * row of width-sized controls is the wrong place for helper text anyway — but if
 * one ever needs it, that is the case to handle rather than a reason to go back
 * to top alignment, which misaligns on the far more common long label.
 */
const FIELD_ROW_BASE = "flex flex-wrap gap-x-3 gap-y-2 @2xl/editor:gap-y-1.5";

export const FIELD_ROW = `${FIELD_ROW_BASE} items-end`;

/**
 * The wrapping row, TOP-ALIGNED — same choice as `FIELD_ROW_NOWRAP_TOP` below,
 * and read the long note there for how to pick between the two.
 *
 * It exists because the hazard it answers is not a property of wrapping. Customer
 * ▸ General wraps (seventeen fields never fit one line) and still has a field
 * rendering a `DuplicateError` under its control — GST No — so bottom alignment
 * lifts that box out of its line the moment a duplicate GSTIN is typed. Offering
 * `items-start` only to `nowrap` rows would have meant hand-rolling a flex row
 * here, which is the thing `FieldRow` exists to stop.
 */
export const FIELD_ROW_TOP = `${FIELD_ROW_BASE} items-start`;

/**
 * ONE LINE, NEVER FOLDED — `FIELD_ROW` with the wrap taken out.
 *
 * `FIELD_ROW` above is `flex-wrap` on purpose and that is still the default: a
 * row of fields folding its tail onto a second line is how this app avoids
 * sideways scrolling, which the layout contract prefers in almost every case.
 *
 * THE EXCEPTION IS A ROW OF EXPLICITLY-SIZED NARROW FIELDS read as one band —
 * Customer ▸ Identity (client 2026-09-09: eight fields "tightly on a single
 * horizontal row"). There the fold is the defect rather than the graceful
 * degradation: at ~990px the row fits any normal pane, and a window narrow
 * enough to fold it drops ONE field to a second line, which reads as a stray
 * rather than as a wrapped row.
 *
 * Three parts, and each answers a different failure:
 *
 * - `flex-nowrap` and `[&>*]:shrink-0` together. Nowrap alone still lets flex
 *   compress every child below its stated width, so the pixel widths the caller
 *   asked for would silently become suggestions and the values inside them would
 *   clip with no visible cause.
 * - `gap-x-2.5` (10px) rather than `gap-x-3`. Tighter, because a band of 85-170px
 *   controls at 12px apart reads as separated rather than grouped.
 * - `overflow-x-auto` on the OUTER container, so the one case that genuinely
 *   cannot fit scrolls inside its own box instead of pushing the page sideways.
 *   Safe with the pickers on this row because `DataPicker` PORTALS its panel and
 *   `LookupDialogPicker` opens a dialog — an in-flow popup would be clipped by
 *   this, so check that before using `nowrap` on a row with a new control.
 *
 * `items-end` is unchanged and is what keeps this usable: a label too long for
 * its own 85px box wraps to two lines and its control still sits on the row's
 * line with the others.
 */
/* `max-sm:flex-wrap`: "never folded" is a DESKTOP promise. On a phone a
   field takes its own line (see the `max-sm:w-full` on `Field`), and a row
   that still refused to fold would push every field past the screen edge. */
const FIELD_ROW_NOWRAP_BASE =
  "flex flex-nowrap max-sm:flex-wrap gap-x-2.5 gap-y-2 [&>*]:shrink-0";

/** The nowrap row, bottom-aligned — the same axis `FIELD_ROW` uses. */
export const FIELD_ROW_NOWRAP = `${FIELD_ROW_NOWRAP_BASE} items-end`;

/**
 * THE NOWRAP ROW, TOP-ALIGNED — `align="start"` (client 2026-09-09: every input
 * box on "the exact same horizontal line", labels top-aligned, and Name's helper
 * text not pushing the others down).
 *
 * ## THE TWO ALIGNMENTS ANSWER DIFFERENT QUESTIONS, AND BOTH ANSWERS ARE RIGHT
 *
 * `items-end` exists for a LABEL that outgrows its box: at 72-112px "NoOf
 * Cartons" wraps to two lines, and bottom-aligning is what keeps its control on
 * the row's line with the nine beside it (screenshot 2374). Read that note above.
 *
 * `items-start` exists for CONTENT BELOW THE CONTROL — a `hint`, a
 * `DuplicateError`, a `SpellSuggestHint`. Bottom alignment measures from the
 * BOTTOM of all that, so the field's input rides up out of the row the moment a
 * duplicate name is typed: the row visibly jumps while the operator is still in
 * it. `FIELD_ROW`'s own note names this as the case to handle rather than a
 * reason to abandon `items-end`, and this is that handling.
 *
 * **Pick by which hazard the row actually has.** Customer ▸ Identity has the
 * second and not the first: its labels are `text-xs` and every one of the eight
 * fits its stated width on one line ("In-house Unit ID", the longest, is ~96px in
 * a 110px box), while Name carries all three kinds of sub-control content. A row
 * with wrapping labels must stay `items-end`, because top-aligning there drops
 * that one control a line below its neighbours — which is the fault this whole
 * pair of constants exists to avoid, arriving from the other side.
 *
 * A row that has BOTH hazards is not solvable by an alignment: it needs its label
 * band given a uniform height, and that is worth building the day one turns up.
 */
export const FIELD_ROW_NOWRAP_TOP = `${FIELD_ROW_NOWRAP_BASE} items-start`;

export function FieldRow({
  children,
  className,
  nowrap = false,
  align = "end",
  gap,
}: {
  children: ReactNode;
  className?: string;
  /** One line, never folded — see `FIELD_ROW_NOWRAP` above for the three parts
   *  and for the portal caveat on pickers. */
  nowrap?: boolean;
  /**
   * THE GAP, WHEN THE ROW'S OWN DEFAULT IS THE WRONG ONE FOR IT. Omit it and
   * each constant keeps the gap it argues for above — `gap-x-3` (12px) wrapping,
   * `gap-x-2.5` (10px) nowrap.
   *
   * `FIELD_ROW_NOWRAP_BASE` tightens to 10px for a stated reason: "a band of
   * 85-170px controls at 12px apart reads as separated rather than grouped."
   * That reasoning is about a BAND — Customer ▸ Identity's eight fields, where
   * the row has to read as one object. It does not carry to a row of TWO
   * controls, which cannot read as a band however they are spaced, and where the
   * only question left is whether the pair matches the 12px rhythm every other
   * row on the screen uses. Zone ▸ Edit is that row (client 2026-09-10, one
   * compact row at gap-3).
   *
   * `"pack"` is `gap-x-2` (8px), the third and tightest (client 2026-09-10, Our
   * Bank ▸ Details: eight fields "into a single, compact horizontal row …
   * gap-2"). It is for the densest case this app has — a `nowrap` band of eight
   * or more explicitly-sized cells — and its 8px is not a new number either:
   * `FIELD_TRACK_32` above already spends exactly that, and for the neighbouring
   * reason, that a fixed gap repeated many times is width the fields never get
   * back. On a row of two controls it would be wrong for the same reason
   * `"tight"` is: too close to read as separate objects.
   *
   * `"wide"` is `gap-x-4` (16px), and it is `"pack"`'s mirror image (client
   * 2026-09-10, Zone ▸ Edit: "clean spacing between the columns (gap-4)"). The
   * three steps above all answer "these controls should read as ONE object" and
   * differ only in how hard they say it; this one answers the opposite question.
   * Zone ▸ Edit is a name field beside a one-column grid — two DIFFERENT things
   * that happen to share a line, where 12px reads as a single wide control split
   * by a seam. Widening is what says they are two columns.
   *
   * So this states the gap and nothing else, and the four steps are picked by
   * the SAME question rather than by feel:
   *
   *   `pack`  8px   a nowrap band of eight or more sized cells — one object
   *   `tight` 10px  a band of a few sized cells — one object
   *   `row`   12px  the house gap; the wrapping row's own
   *   `wide`  16px  two or three controls that must read as separate columns
   *
   * A FIFTH STEP MEANS THE GAP HAS BECOME A PER-SCREEN DECISION, which is the
   * failure `lib/ui/sizes.ts` names for widths and which applies here unchanged.
   * Four is already the point at which the next request should be answered by
   * reaching for one of these, not by adding to them.
   */
  gap?: "row" | "tight" | "pack" | "wide";
  /**
   * Which edge the fields line up on. `"end"` is the default and the house rule
   * (a wrapping label must not drop its control); `"start"` is for a row whose
   * fields render a hint or an error BELOW the control. `FIELD_ROW_NOWRAP_TOP`
   * below explains how to choose, and it applies to a wrapping row as well —
   * the hazard is the field's own sub-content, not the wrapping.
   */
  align?: "end" | "start";
}) {
  // Two elements, not one, for the reason `FieldGrid` documents below: a size
  // container query does not apply to its own container, so any `@lg/section:`
  // class on this div would resolve against an ANCESTOR named `section`.
  return (
    <div
      className={cn(
        "@container/section",
        nowrap && "overflow-x-auto",
        className,
      )}
    >
      <div
        className={cn(
          nowrap
            ? align === "start"
              ? FIELD_ROW_NOWRAP_TOP
              : FIELD_ROW_NOWRAP
            : align === "start"
              ? FIELD_ROW_TOP
              : FIELD_ROW,
          // `cn` is tailwind-merge, so this REPLACES the base's `gap-x-*` rather
          // than racing it in the stylesheet — the two classes would otherwise be
          // decided by source order in the built CSS, which no call site can see.
          gap === "row" && "gap-x-3",
          gap === "tight" && "gap-x-2.5",
          gap === "pack" && "gap-x-2",
          gap === "wide" && "gap-x-4",
        )}
      >
        {children}
      </div>
    </div>
  );
}

/** See `FIELD_SPAN` above — this is the name the rest of this file uses. */
const SPAN = FIELD_SPAN;

/**
 * A WARNING SITS UNDER THE FIELD IT IS ABOUT (STANDING, user 2026-09-18: "it
 * should only show below the exact field").
 *
 * The one rendering of a field's message — `Field`'s `error`, and this for a
 * table cell that has no `Field` around its control. Same markup as
 * `DuplicateError` (`ty-error mt-1 text-xs text-danger`, `role="alert"`), so
 * every message a field can carry reads as one kind of thing wherever it is.
 *
 * NEVER IN A NEIGHBOURING CELL, A TOAST OR A HOVER `title`. The Budget printed
 * "Enter a rate" in the AMOUNT column, two cells from the Rate box it was
 * about; a blocked Save said it in a toast that vanished before the operator
 * found the field; a refused quantity hid in a `title` nobody hovers. A message
 * that is not beside its field is a message the operator has to go looking for,
 * and the looking is the bug.
 *
 * It WRAPS inside its cell rather than widening it — a table's column widths are
 * a budget (`check:grid-budget`), and an error must not spend it.
 *
 * `id` should be the control's id + "-error", and the control should carry
 * `aria-describedby` pointing at it (`Field` does that wiring itself).
 */
export function FieldError({ id, children }: { id?: string; children: ReactNode }) {
  if (children == null || children === false || children === "") return null;
  return (
    <p id={id} role="alert" className="ty-error mt-1 whitespace-normal break-words text-xs text-danger">
      {children}
    </p>
  );
}

export function Field({
  label,
  labelSuffix,
  size = "md",
  w,
  required,
  hint,
  error,
  htmlFor,
  skipTab,
  offTabPath,
  className,
  children,
}: {
  /**
   * Omit for an unlabelled cell that still participates in the span grid.
   *
   * Pass `""` for an unlabelled cell that also KEEPS THE LABEL ROW, so its
   * control lines up with the labelled fields beside it. The two are different
   * on purpose: a row where nothing is labelled wants the space back, and a
   * lone button beside a labelled field wants to line up with it.
   */
  label?: ReactNode;
  /**
   * A derived annotation AFTER the required star — "Tolerance * (175 - 185)".
   *
   * IT EXISTS SO `label` CAN STAY A STRING. `RequiredScope` below reads
   * `typeof label === "string" ? label : null`, and that string is what
   * `useRequiredHold` announces: pass a `<>Tolerance ({range})</>` node instead
   * and the hold on a blank mandatory field degrades from "Tolerance is
   * required." to "This field is required." — on exactly the fields where the
   * cursor is being held and the operator most needs the name. So the label and
   * the thing appended to it are two props, not one node.
   *
   * ORDER IS THE POINT: this renders after the `*`, which is a position the
   * `label` prop cannot reach because the star is drawn between them. Style it
   * at the call site — it is chrome on a label, so it usually wants
   * `font-normal text-muted-foreground`.
   *
   * NOT `hint`, which renders BELOW the control: on an `items-end` row that
   * makes the field taller than its neighbours and rides its label ~26px above
   * theirs (client screenshot 2397). A suffix stays on the label's own line.
   */
  labelSuffix?: ReactNode;
  size?: FieldSize;
  /**
   * A fixed WIDTH instead of a share of the track — for a value with a known
   * maximum (a GSM, a count, a size label). Wins over `size` when both are set.
   *
   * Only meaningful inside a `FieldRow`: in a `FieldGrid` the surrounding CELL
   * still takes its column, so the control would shrink and leave a hole beside
   * it. Vocabulary and reasoning: `lib/ui/sizes.ts`.
   */
  w?: FieldWidth;
  required?: boolean;
  /** Small helper text under the control. */
  hint?: ReactNode;
  /**
   * THIS FIELD'S WARNING, rendered directly under its control — see
   * `FieldError`. When set and the child is a single element, the control is
   * given `aria-invalid` and `aria-describedby` (merged with any it already
   * carries) so a screen reader reads the message with the field. Pass nothing
   * when there is nothing wrong: an empty field is not an error until the
   * operator has had the chance to fill it.
   */
  error?: ReactNode;
  htmlFor?: string;
  /**
   * Auto-generated or derived value (a computed Age, an auto-built name) — Tab
   * skips it, a click still reaches it. LAYOUT.md §8 states this as a global
   * rule, but until now the only implementation was `SimpleField.skipTab` in the
   * descriptor engine, so the ~60 bespoke screens each hand-typed
   * `tabIndex={-1}` — or forgot to.
   *
   * It has to be a real `tabIndex` on the CONTROL, which is why this clones the
   * child rather than marking the wrapper.
   *
   * IT TAKES THE FIELD OFF EVERY KEY, not just Tab: `FOCUSABLE_SELECTOR`
   * (lib/focus.ts) excludes `[tabindex="-1"]` on every branch, so the field also
   * leaves ↑↓←→, Enter-advance and the focus trap. Right for a value the operator
   * cannot type into — wrong for one they must still be able to reach. For a live
   * control that should merely be OFF THE TYPING PATH, the marker is
   * `data-focus-optional`, which Tab and Enter step over while the arrows and the
   * mouse still land on it.
   *
   * (This note used to say Tab was native and that nothing in `lib/focus.ts`
   * could take a control out of the Tab order. That was true under the v3
   * contract and has not been since 2026-08-04 — `cycleTab` claims Tab on any
   * `isEditorScope` surface, and `tabAlongRow` claims it inside a child grid.)
   * See `.claude/skills/raagam-keyboard-contract`.
   */
  skipTab?: boolean;
  /**
   * OFF THE DEFAULT TYPING PATH, BUT STILL A LIVE FIELD — `data-focus-optional`
   * (lib/focus.ts). Tab and Enter step over the cell; ↑↓←→ and the mouse still
   * land in it, and typing there works normally.
   *
   * NOT `skipTab`, and the difference is what the operator can still do. `skipTab`
   * writes `tabIndex={-1}`, which `FOCUSABLE_SELECTOR` excludes from every walk —
   * the field leaves the arrows and the focus trap too, which is right for a value
   * that cannot be typed into (a derived name, the RE No) and wrong for one the
   * app merely filled in.
   *
   * IT MARKS THE WRAPPER, NOT THE CONTROL, and that is the only shape that works
   * for every control. The attribute has to be readable from the focusable node,
   * and a clone would put a React PROP on `<RecordPicker>` / `<Select>` /
   * `<Toggle>`, none of which spread it — a dead prop, which is worse than a
   * missing one because the call site reads as correct. `isOffTabPath` walks
   * ancestors for exactly this reason; see its note.
   *
   * PAIR IT WITH `required` THROUGH ONE CONDITION. A cell that is off the Tab path
   * *and* mandatory-and-blank holds a cursor Tab can never deliver — an
   * unsatisfiable cage. `autoFilledField()` in lib/focus.ts derives both flags from
   * one boolean so they cannot disagree.
   */
  offTabPath?: boolean;
  className?: string;
  children: ReactNode;
}) {
  // Only a single element can carry the attribute. A caller passing a fragment
  // or several controls is doing something this prop can't express, so it is
  // left untouched rather than silently half-applied to the first child; an
  // explicit `tabIndex={-1}` at the call site is the escape hatch. An existing
  // tabIndex always wins — the caller is being more specific than we are.
  const hasError = error != null && error !== false && error !== "";
  const errorId = hasError && htmlFor ? `${htmlFor}-error` : undefined;
  let control: ReactNode = children;
  if (isValidElement<{ tabIndex?: number; "aria-describedby"?: string }>(children)) {
    const extra: Record<string, unknown> = {};
    if (skipTab && children.props.tabIndex == null) extra.tabIndex = -1;
    if (hasError) {
      extra["aria-invalid"] = true;
      // MERGED, never replaced: a control may already point at a hint or a
      // duplicate message, and dropping that would silence it.
      if (errorId) {
        extra["aria-describedby"] = [children.props["aria-describedby"], errorId]
          .filter(Boolean)
          .join(" ");
      }
    }
    if (Object.keys(extra).length > 0) control = cloneElement(children, extra);
  }

  return (
    /**
     * `w` WINS OVER `size`, which is what this prop has always claimed and had
     * never done (found 2026-08-19).
     *
     * `FieldWidth` and `FIELD_WIDTH` were added on 2026-08-18 for the client's
     * "quantity fields usually only require three or four digits", the prop was
     * threaded through this signature and documented as winning over `size` —
     * and the render never read it. Six call sites on the Combos ▸ Structure
     * Details row passed `w="num"` / `w="name"` and got `SPAN["md"]`, the
     * DEFAULT size, because `size` was left unset beside them. So the narrowing
     * that request asked for shipped as a no-op, and it looked deliberate: the
     * vocabulary existed, the call sites used it, the audit had nothing to say.
     *
     * A dead prop is worse than a missing one. A missing prop makes a call site
     * fail to compile; this one accepted the instruction and dropped it.
     */
    <div
      // `data-field` names the label + control pair so a SURFACE can re-lay it
      // — the lines style puts the label BESIDE the line instead of above it
      // (globals.css). A marker, not a prop: the screen still declares nothing.
      data-field
      /* A WIDTH STEP IS A DESKTOP WIDTH; ON A PHONE THE FIELD TAKES THE LINE
         (2026-09-24, Order Info at 390px: Deli.Dt and Received Date at `code`
         144px printed "31-12-202…" — a phone's date box needs ~150px at the 16px
         it must use to stop iOS zooming, so the YEAR was the part cut off).
         `max-sm:` only, so nothing at 640px and up moves — including every
         desktop dialog, which is what the "same 72px everywhere" note on
         `FIELD_WIDTH` protects. On the Field, not in that map: 22 call sites
         read `FIELD_WIDTH` directly as matrix column widths, and a full-width
         column would wreck those tables instead of freeing a field.

         AND A HAND-WRITTEN WIDTH TOO (2026-10-03, phone audit): Fabric BOM's
         header sizes its fields by `className="w-[145px]"`, which the rule
         above never reached, so its Date box cut "03-10-2026" under the
         calendar icon. `max-sm:w-full` now rides with every Field; twMerge keeps
         it beside a caller's unprefixed `w-[…]` (different variant), so the
         caller's width still holds from `sm` up. Inside a grid cell it is the
         cell's width, i.e. no change. */
      className={cn(w ? FIELD_WIDTH[w] : SPAN[size], "min-w-0 max-sm:w-full", className)}
      // `"" : undefined` rather than a boolean: React drops an `undefined`
      // attribute entirely, and `[data-focus-optional]` matches an empty value —
      // so the cell is either marked or carries nothing at all. `false` would
      // render `data-focus-optional="false"` and STILL match the selector.
      data-focus-optional={offTabPath ? "" : undefined}
    >
      {label != null && (
        <Label
          // `data-field-label` is the FIELD'S OWN label, told apart from any
          // other `<label>` in the cell. `Toggle` renders a `<label>` as its
          // root, so a selector as loose as `> label` matched the control too:
          // under the lines style every toggle grew a stray " :" of its own and
          // took the label column (client 2026-09-16, the Languages pane).
          data-field-label
          htmlFor={htmlFor}
          // Nothing to announce when there is no label text, and a screen
          // reader reading out a blank one is worse than silence.
          aria-hidden={label === "" || undefined}
        >
          {/* `label=""` RESERVES THE ROW — it does not draw an empty one.
              `Label` is a `block`, so with no children it has no line box at
              all: it collapses to 0 and its control rises ~16px above the
              labelled fields beside it. That is what put "Fill sizes" a row
              above the Size Group select it belongs to (client 2026-08-11).

              The spacer is a non-breaking space THROUGH THE REAL `Label`, so
              the reserved row carries that component's exact metrics —
              including the `@2xl/editor` line-height and margin it swaps in on
              a desktop editor. A hand-built spacer div would be a second copy
              of those numbers and would drift the first time they changed. */}
          {label === "" ? "\u00A0" : label}
          {required && <span className="ml-0.5 text-danger">*</span>}
          {labelSuffix}
        </Label>
      )}
      {/* The same `required` that draws the star above reaches the control
          through here, so the two can never disagree. See FieldCtx. */}
      <RequiredScope
        required={required}
        label={typeof label === "string" ? label : null}
      >
        {control}
      </RequiredScope>
      {hasError && <FieldError id={errorId}>{error}</FieldError>}
      {hint && <p className="ty-helper mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/**
 * The field track WITHOUT the bordered, titled card — everything
 * `<DetailSection cols={12}>` gives you except the chrome.
 *
 * `Field`'s spans only resolve inside `@container/section`, and until this
 * existed `DetailSection` was the only thing that established one. So a
 * `ChildGrid` card body — which already sits inside a card and must not draw a
 * second one — had no way to use `Field` at all, and hand-rolled its own
 * `grid-cols-2 sm:grid-cols-4` instead. That is how the Material Attribute
 * cards ended up laid out by VIEWPORT breakpoints while the sections around
 * them responded to their own width.
 *
 * The container and the track are deliberately two elements. A size container
 * query does not apply to its own container, so `@lg/section:grid-cols-12` on
 * the same div would resolve against the nearest ANCESTOR named `section` —
 * silently, and wrongly. `DetailSection` splits them the same way.
 */
export function FieldGrid({
  children,
  className,
  cols = 12,
}: {
  children: ReactNode;
  className?: string;
  /**
   * How many columns the track has. `12` is the house default and every existing
   * caller takes it.
   *
   * `14` and `32` are the wider tracks — see `FIELD_TRACK_14` / `FIELD_TRACK_32`
   * for what earns one. Both exist so a row SPECIFIED BY THE CLIENT can hold
   * seven or eleven fields without inventing a new `FieldSize`; the track is
   * what widens, and on 32 the fields then take THREE of the existing sizes so
   * a Uom code and a Material name are not the same width. `DetailSection`
   * takes the same numbers for the same reason, so a section and a card body
   * cannot lay fields out differently.
   */
  cols?: 12 | 14 | 32;
}) {
  return (
    <div className={cn("@container/section", className)}>
      {/* `data-field-grid` names the track so a SURFACE can re-lay it — the
          staff editor's `data-field-style="lines"` turns every grid into two
          columns of one-per-line fields (globals.css). A marker, not a prop:
          the screen still writes no `grid-cols-*` of its own. */}
      <div
        data-field-grid
        className={
          cols === 32
            ? FIELD_TRACK_32
            : cols === 14
              ? FIELD_TRACK_14
              : FIELD_TRACK
        }
      >
        {children}
      </div>
    </div>
  );
}
