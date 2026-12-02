/**
 * THE CLIENT'S 22-ROW ATTRIBUTE LIST, mapped onto the axis sets this engine
 * actually produces.
 *
 * ## WHY THIS FILE EXISTS
 *
 * The client hands over a numbered list of Attribute options; the screen offers
 * `producibleGrains()`; and until now NOTHING related the two. So the same
 * conversation kept happening — "we missed adding these" — and it could only be
 * answered by re-deriving the mapping by hand, which is how a row gets declared
 * missing when it is really the same grain under a different name (#1 "Order No"
 * IS "Whole order") or declared present when it cannot be built at all (#19
 * "Pack Ref No" has no column anywhere).
 *
 * The table below is that mapping, written down once and ASSERTED by
 * `check-bom-explosion.mts`, so "which of the client's rows do we serve?" is a
 * question you answer by running a script rather than by reading a chat log.
 *
 * ## EVERY ROW IS SELECTABLE (client, 2026-08-26: "enable all")
 *
 * Thirteen produce rows. NINE REFUSE, and they are offered anyway, because the
 * engine's contract is empty-and-explain: `slicesForAxes` refuses each with a
 * sentence naming what to go and fix, and the Requirement section prints it. An
 * operator who picks "Pack Ref No" is told the order carries no packing
 * reference — more use than an option they can neither click nor ask about.
 * Asserted: every refusing row must REFUSE rather than quietly return rows.
 *
 * ## IT DECLARES NO NEW AXIS AND NO NEW PLAN
 *
 * Every `axes` value uses axes `AXES` already defines, and nothing here adds a
 * capability — it names what the client asked for in terms the engine can answer
 * one way or the other.
 *
 * ## THE FIVE "COMBINATION" ROWS PRODUCE, AND DO NOT DIVIDE
 *
 * They were first written down here as blocked, and that was WRONG — corrected
 * the same day against `check-bom-explosion`, which already asserted the real
 * rule: *"trim_colour does not divide the order ... so it produces the same
 * rows"*. `orderAxesOf` strips the token and `colourSplits` applies the panels
 * per BOM LINE, because dividing at both levels would divide the trim colour
 * twice. See `downstream` on the row type for what that costs.
 *
 * ## THE NINTH GRAIN IS NOT IN THE CLIENT'S LIST AND IS KEPT ANYWAY
 *
 * `{style_ref, colour, size, country}` — the old matrix's #16 — is built,
 * vectored and serving, and the 22-row list omits it. The client confirmed on
 * 2026-08-26 that the omission is a typo and the grain STAYS. `EXTRA_SERVED`
 * below records that, and the vectors assert it, so a later tidy-up that makes
 * the dropdown match the client's list cannot quietly delete a working grain.
 */

import type { Axis } from "@/lib/orders/bom-explosion/exploder";

/**
 * Why a client row cannot be produced. Codes, not free text, so a reason cannot
 * be reworded into disagreement with the one beside it — the same argument
 * `AXIS_LABELS` makes for labels.
 *
 * `combination_downstream` is NOT here. It was, and it was a mistake: those five
 * rows produce. The reason a code was reserved for them is the reason they are
 * easy to get wrong — they look unbuildable because `ORDER_AXES` excludes
 * `trim_colour` — so the correction is recorded in the header rather than left
 * as a silently deleted union member.
 */
/* `colour_needs_style` WAS HERE and was retired on 2026-08-27, when the client's
   #26 decision landed and `COARSENED` in `compose.ts` began serving #3/#4/#15/#17
   on a multi-style order too. Removed rather than left unused: an unreachable
   code is a reason nobody can ever read, and `BLOCKED_REASONS` would keep a
   sentence claiming the engine refuses a split it now makes. The ARGUMENT it
   carried is not lost — it is correct about production targets and is preserved
   in `COARSENED`'s header, which explains why a purchase may sum where a target
   may not absorb. */
export type BlockedReason = "order_no_constant";

/**
 * The sentence an operator reads. Written in the operator's vocabulary, not the
 * engine's: they have never seen the words "axis", "grain" or "ORDER_AXES", and
 * the column on their screen is called Attribute.
 */
export const BLOCKED_REASONS: Record<BlockedReason, string> = {
  order_no_constant:
    "One BOM covers one order, so Order No cannot split it — this is the whole order",
  /* `pack_no_data` WAS HERE until 2026-12-02, when Pack Ref No began reading the
     Pack Type on each Quantities row (`refineByPack`, compose.ts). An order with
     none typed is now refused by the engine itself (`NO_PACK_TYPE`). */
};

/**
 * THE SAME REASON, SHORT ENOUGH FOR A DROPDOWN ROW.
 *
 * A second wording of one fact, which this codebase normally refuses — so it is
 * keyed off the SAME `BlockedReason` union rather than written beside it. Adding
 * a code without a short form is a type error, which is what stops the two
 * drifting into disagreement. The long form is what a refusal prints; this is
 * what fits after a label in an option row.
 */
export const BLOCKED_SHORT: Record<BlockedReason, string> = {
  order_no_constant: "one BOM is one order",
};

/** One row of the client's list. */
export type ClientGrainRow = {
  /** The client's own S.No, so a conversation about "#19" resolves here. */
  sno: number;
  /** The client's own words, verbatim — never re-worded to match ours. */
  label: string;
  /** The axes it means. ALWAYS real — `blocked` says whether they can be built,
   *  not whether the row can be expressed. */
  axes: Axis[];
  /** Why the engine cannot produce it, or null when it can. */
  blocked: BlockedReason | null;
  /**
   * TRUE where the row names `trim_colour` — the client's "Combination".
   *
   * These PRODUCE, and they produce the same ORDER rows as the same grain
   * without the token, because `orderAxesOf` strips it and `colourSplits`
   * applies the panels per BOM LINE downstream. That is asserted in
   * `check-bom-explosion` ("trim_colour does not divide the order ... so it
   * produces the same rows") and it is deliberate: dividing at both levels
   * would divide the trim colour twice.
   *
   * So the Attribute records the operator's INTENT and the line does the work.
   * The consequence worth knowing is that "Style / Combination" and "Style"
   * yield identical order rows, differing only in what the stored grain says —
   * five of the client's 22 pair off with five others this way.
   */
  downstream?: boolean;
  /**
   * THE S.No OF THE ROW THIS ONE IS THE SAME GRAIN AS — so it is NOT offered.
   *
   * The client's list distinguishes "Pack" from "Pack Ref No"; this schema has
   * ONE `pack` axis and no pack-TYPE axis, so both mean `{pack}` and both
   * serialize to the same option value. Two options with one value is not a
   * cosmetic problem: the menu is keyed by value, so React reported
   * *"Encountered two children with the same key, `g:pack`"* and warns that
   * children may be **duplicated or omitted** — which is how a click on one
   * option can land on another, several rows away.
   *
   * So the duplicate is folded rather than listed, and the row stays in the
   * matrix because the client's list has it and because the moment `pack` gains
   * a real column these are the two rows to split apart.
   *
   * Reported by the client 2026-08-26 with the console error attached, after I
   * documented the collision as harmless and did not act on it. It was not
   * harmless: nothing that makes a menu drop or swap its rows is.
   */
  foldedInto?: number;
};

/**
 * THE MAPPING. Verbatim labels on the left, this engine's grains on the right.
 *
 * #16 reads "Country / Country Size" in the client's list. Every other row says
 * "Order Size", there is no size that belongs to a country, and the neighbouring
 * rows make the intent plain — so it is read as Order Size. The client's literal
 * words are preserved in `label` rather than silently corrected, because a typo
 * that gets tidied away is a typo nobody ever confirms.
 *
 * #18 "Pack" and #19 "Pack Ref No" BOTH map to `{pack}`, because the schema has
 * one pack axis and no pack-TYPE axis. They store the same value and refuse
 * identically. Left as two rows because the client's list has two and neither is
 * buildable anyway; if `pack` ever gains data, splitting them is the first job.
 *
 * The five `downstream` rows likewise pair off with five others at ORDER level —
 * #10 "Style / Combination" produces exactly what #6 "Style" produces. The
 * difference is what the stored grain RECORDS, not what the explosion does.
 */
export const CLIENT_GRAIN_MATRIX: ClientGrainRow[] = [
  { sno: 1, label: "Order No", axes: [], blocked: null },
  { sno: 2, label: "Order No / Order Size", axes: ["size"], blocked: null },
  { sno: 3, label: "Order No / Order Color", axes: ["colour"], blocked: null },
  { sno: 4, label: "Order No / Order Color / Order Size", axes: ["colour", "size"], blocked: null },
  { sno: 5, label: "Order No / Combination", axes: ["trim_colour"], blocked: null, downstream: true },
  { sno: 6, label: "Style", axes: ["style_ref"], blocked: null },
  { sno: 7, label: "Style / Order Color", axes: ["style_ref", "colour"], blocked: null },
  { sno: 8, label: "Style / Order Size", axes: ["style_ref", "size"], blocked: null },
  { sno: 9, label: "Style / Order Color / Order Size", axes: ["style_ref", "colour", "size"], blocked: null },
  { sno: 10, label: "Style / Combination", axes: ["style_ref", "trim_colour"], blocked: null, downstream: true },
  { sno: 11, label: "Style / Combination / Order Color", axes: ["style_ref", "colour", "trim_colour"], blocked: null, downstream: true },
  { sno: 12, label: "Style / Combination / Order Size", axes: ["style_ref", "size", "trim_colour"], blocked: null, downstream: true },
  { sno: 13, label: "Style / Combination / Order Color / Order Size", axes: ["style_ref", "colour", "size", "trim_colour"], blocked: null, downstream: true },
  { sno: 14, label: "Country", axes: ["country"], blocked: null },
  { sno: 15, label: "Country / Order Color", axes: ["colour", "country"], blocked: null },
  { sno: 16, label: "Country / Country Size", axes: ["size", "country"], blocked: null },
  { sno: 17, label: "Country / Order Color / Order Size", axes: ["colour", "size", "country"], blocked: null },
  { sno: 18, label: "Pack", axes: ["pack"], blocked: null, foldedInto: 19 },
  { sno: 19, label: "Pack Ref No", axes: ["pack"], blocked: null },
  { sno: 20, label: "Pack Ref No / Order Color", axes: ["colour", "pack"], blocked: null },
  { sno: 21, label: "Pack Ref No / Order Size", axes: ["size", "pack"], blocked: null },
  { sno: 22, label: "Pack Ref No / Order Color / Order Size", axes: ["colour", "size", "pack"], blocked: null },
];

/**
 * GRAINS THE ENGINE SERVES THAT THE CLIENT'S LIST DOES NOT NAME.
 *
 * Retained by explicit client decision (2026-08-26). Listed rather than left
 * implicit so the vectors can assert that `producibleGrains()` is exactly the
 * matrix's served rows PLUS these — which is what makes a silent deletion fail
 * a check instead of a purchase order.
 */
export const EXTRA_SERVED: { axes: Axis[]; why: string }[] = [
  {
    axes: ["style_ref", "colour", "size", "country"],
    why: "The old matrix's #16. Omitted from the 22-row list by mistake, kept by client decision 2026-08-26 — it is built, vectored and serving.",
  },
];

/** The rows the engine can actually build. Keyed off `blocked`, never off
 *  `axes` — every row has axes now, and reading the wrong field is how this
 *  would silently report all 22 as producible. */
export function servedRows(): ClientGrainRow[] {
  return CLIENT_GRAIN_MATRIX.filter((r) => r.blocked === null);
}

/** The rows it will refuse, each with the reason this module records. */
export function blockedRows(): (ClientGrainRow & { reason: string })[] {
  return CLIENT_GRAIN_MATRIX.filter((r) => r.blocked !== null).map((r) => ({
    ...r,
    reason: BLOCKED_REASONS[r.blocked as BlockedReason],
  }));
}

/**
 * THE ONE OPERATOR-FACING NAME FOR A GRAIN (client, 2026-08-26: drop the
 * brackets, "standardise both the select dropdown and the read-only Attribute
 * cell to render a single, clean, operator-facing name").
 *
 * The menu briefly showed both names — "Order No (Whole order)" — so that the
 * dropdown and the read-only cell could not disagree while one used the client's
 * words and the other used `labelFor`. That fixed the disagreement by printing
 * it, and on the four-token rows it ran to 60 characters inside a grid cell.
 *
 * So the two are standardised on the CLIENT'S name instead, and this is the one
 * function that resolves it. `labelFor` is deliberately NOT changed: it is the
 * ENGINE's naming, it appears inside refusal sentences ("Style / Country
 * is not a split this order can be exploded by yet"), and several vectors assert
 * those strings exactly. Two names for two audiences, one lookup each, neither
 * guessing at the other.
 *
 * FALLS BACK to `labelFor` for a grain the client's list does not name — the
 * ninth grain, and any stored value from before this table. Never blank: a grain
 * with no name would render an empty Attribute cell on a line that has answered.
 *
 * ## IT IS FOR A STORED GRAIN, NOT FOR THE MENU
 *
 * The menu iterates the matrix and prints each row's OWN `label`, because two
 * rows can share one axis set: #18 "Pack" and #19 "Pack Ref No" are both
 * `{pack}`, so resolving the menu through here would print "Pack" twice and lose
 * "Pack Ref No" entirely. Caught by probe rather than by reading.
 *
 * The same collision has one unavoidable consequence in the other direction: a
 * STORED `{pack}` reads back as "Pack", whichever of the two was picked. That is
 * as good as it gets while the schema has one pack axis, it costs nothing today
 * (both refuse, so neither can reach a saved requirement), and splitting them is
 * the first job if `pack` ever gains data.
 */
export function clientLabelFor(axes: readonly Axis[], labelFor: (a: readonly Axis[]) => string): string {
  const key = [...axes].sort().join("+");
  const hit = CLIENT_GRAIN_MATRIX.find((r) => [...r.axes].sort().join("+") === key);
  return hit ? hit.label : labelFor(axes);
}

/**
 * THE COMBINATION RULE, IN ONE SENTENCE EACH WAY.
 *
 * The Attribute cell explains the rule and the Combination button explains its
 * own refusal, and those are the same fact told from two places — so they are
 * declared once here rather than typed twice on a screen. A tooltip that says
 * "pick a Combination attribute" while the button refuses for some other reason
 * is worse than no tooltip: it sends the operator to change a field that was
 * already right.
 *
 * `namesCombination` is the ONE test. The screen's gate and the tooltip both
 * call it, so neither can decide the question differently — the same "one
 * derivation, two consumers" rule the Attribute gate itself is built on.
 */
export function namesCombination(axes: readonly Axis[] | null | undefined): boolean {
  return !!axes && axes.includes("trim_colour");
}

/** Shown while the chosen Attribute does NOT name a Combination — and it is what
 *  the disabled Combination button says too. */
export const COMBINATION_LOCKED_HINT =
  "Pick an Attribute with Combination in it to map panel colours";

/** Shown while it does. It says what to do NEXT rather than restating the state:
 *  the operator can see which Attribute they picked, and what they cannot see is
 *  that a button three cells along has just become live. */
export const COMBINATION_UNLOCKED_HINT =
  "Combination is on — use the Combination button on this row to map panel colours";

/**
 * THE ROWS THE ATTRIBUTE MENU ACTUALLY OFFERS.
 *
 * The matrix minus the folded duplicates. A function rather than a note on the
 * screen, because "remember to skip #18" is exactly the kind of rule that
 * survives one reader: the menu is keyed by option value, and two rows sharing a
 * value made React report `g:pack` twice and warn that children may be
 * duplicated or omitted — a menu that can silently drop or swap a row.
 *
 * `check-bom-explosion` asserts that what this returns has no repeated value, so
 * a future collision fails a check instead of a dropdown.
 */
export function menuRows(): ClientGrainRow[] {
  return CLIENT_GRAIN_MATRIX.filter((r) => r.foldedInto === undefined);
}
