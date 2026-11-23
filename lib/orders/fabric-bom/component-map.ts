import { isInactive, type Deactivatable } from "@/lib/masters/inactive";
/**
 * Orders ▸ Fabric BOM ▸ Components — the panel-to-fabric mapping rules (0495).
 *
 * The client's three association rules, stated 2026-09-01, in one module because
 * they are one question asked three ways: **which panels may this fabric be
 * mapped to?**
 *
 *   2. "The dropdown list of components must be filtered based on the fabric
 *      structure … when configuring a Single Jersey fabric, Neck is completely
 *      irrelevant and must be hidden."
 *   2b. "When a structured fabric like Rib is selected, its component should
 *      automatically default to Neck."
 *   3. "Once a component has been assigned to a fabric structure, it must be
 *      removed from the available selection list for subsequent Add Part
 *      actions on that style … If all parts of a style have already been
 *      mapped, the selection list should display as empty."
 *
 *
 * ## RULE 2 IS DATA, NOT A RULE, AND WRITING IT AS A RULE WOULD BE WRONG
 *
 * "Rib means Neck" is true of the tee in screenshot 2585 and false of the next
 * style that ribs a cuff. The association is already declared, per style, on the
 * order:
 *
 *     garment_order_amendment_style_components
 *       (style_ref_no, coordinate_id, component_id, fabric_category_id)
 *
 * — 0457's table, the order's own copy of what the Style master calls the
 * component-to-fabric mapping. `fabric_category_id` is a `categories` row, which
 * is the SAME thing `order_fabric_bom_lines.structure_id` holds (0409 moved
 * both), so the filter is a join and not a lookup table someone maintains.
 *
 * NECK IS NOT HIDDEN BY A RULE ABOUT NECKS. It is absent because this style
 * declares NECK against the 1X1 LYCRA RIB category and not against SINGLE
 * JERSEY. A style that declares it against both gets it in both lists, which is
 * correct and which a hard-coded rule could not express.
 *
 * The same join answers 2b for free: a filter returning exactly ONE panel is a
 * panel with nothing to choose, so it is filled in. That is this repo's
 * `soleFabricIn` / `compositionForStructure` shape — **derive only where the
 * answer is unambiguous**, never "take the first".
 *
 *
 * ## RULE 3'S SCOPE IS THE STYLE, AND THAT IS NOT THE HELPER WE ALREADY HAVE
 *
 * `componentsTakenUnder` (lib/orders/styles/rules.ts) excludes a panel already
 * spoken for UNDER ONE COORDINATE, on one grid. The client's rule here is wider:
 * across every fabric of the style. It has to be, or rule 4 cannot work —
 *
 *     "Map Front Body and Back Body to the Solid Single Jersey fabric. Click
 *      Add Fabric to select Melange Single Jersey. Map only the Sleeve
 *      component to this Melange Single Jersey fabric."
 *
 * — Sleeve is the only thing left to offer precisely BECAUSE Front and Back were
 * taken on a different fabric. A per-coordinate or per-fabric exclusion would
 * offer Front Body under the Melange too, and a garment panel cut from two
 * fabrics is not a thing.
 *
 * So it is its own function rather than a widened one. Widening
 * `componentsTakenUnder` would change what the Style(s) grid and the Combos
 * overlay both mean by "taken", which is a different and narrower claim on those
 * screens.
 *
 *
 * ## THE COLOURWAY AXIS MUST NOT COUNT AS "TAKEN"
 *
 * This is the trap, and it is invisible until there are two colourways.
 * `order_fabric_bom_lines` is one row per (style, colourway, structure, panel) —
 * so a WHITE tee and a BLACK tee of one style produce TWO lines naming FRONT
 * BODY, legitimately. An exclusion set built by walking the lines and adding
 * every `component_id` it sees would therefore report Front Body as taken while
 * the operator is still mapping it, and the second colourway's list would come
 * back empty on a garment nobody had finished.
 *
 * The set is of COMPONENT IDS, deduped — never of lines — and the caller passes
 * the row's own siblings, never the whole grid. Both halves matter and the
 * second is the one `componentsTakenUnder`'s doc already warns about: "a row
 * must never filter itself out of its own list."
 */

import { styleKey } from "@/lib/orders/amendments/style-key";

/**
 * Open or Tubular — legacy's "Type" on a colour row, and the client's Point 5
 * ("a specific, mandatory field on this tab").
 *
 * LOWERCASE VALUES, matching 0495's CHECK and every other text vocabulary on
 * this table. `open` is UNCHANGED — the label below is the only thing the
 * 2026-09-04 cleanup spec asked to rename ("rename the column selector 'Open'
 * to 'Open Width'"), and the CHECK constraint, every save payload and every
 * comparison against `l.fabric_form === "open"` all read the value, never the
 * label. Renaming the stored word too would be a migration, not a wording fix.
 *
 * STILL NOT `LAYOUT_TYPE_OPTIONS` BELOW, even though the two labels now read
 * identically ("Open Width" / "Tubular"). This is `fabric_form`
 * ('open'/'tubular'), the Components tab's own colourway-row field, entered
 * AFTER the panel's Component is already chosen; `LAYOUT_TYPE_OPTIONS` is
 * `layout_type`/`width_form` ('open_width'/'tubular'), the declared-per-style
 * fact 0527 built to GATE a Component picker on the Manual tab. Matching
 * words on screen does not make them one column — see 0527's own header for
 * why the two were kept spelled apart at the data layer.
 *
 * NOT `knit_type` (0490), which is Circular / Flat / Woven. That says how the
 * cloth is MADE; this says how the roll reaches cutting. A circular knit is the
 * one that can be either, which is exactly why both columns exist.
 */
export const FABRIC_FORM_OPTIONS = [
  { value: "open", label: "Open Width" },
  { value: "tubular", label: "Tubular" },
] as const;

export type FabricForm = (typeof FABRIC_FORM_OPTIONS)[number]["value"];

export const fabricFormLabel = (v: string | null | undefined): string =>
  FABRIC_FORM_OPTIONS.find((o) => o.value === v)?.label ?? "";

/**
 * The single distinct value among a group of lines, or "(mixed)".
 *
 * ABSTAINS RATHER THAN PICKING THE FIRST. A summary row stands for N lines, and
 * showing one line's fabric as though it were the group's would be a confident
 * lie on exactly the rows where the operator needs to look. Blank values are
 * ignored, so a half-filled group reads as its filled half rather than as
 * "(mixed)" against nothing.
 *
 * IT LIVES HERE BECAUSE IT HAS TWO READERS (2026-09-03). It was written for the
 * Components tab's panel row, which rolls up its colourways; the Fabric Process
 * tab's fabric row rolls up its lines' structure type and roll form the same
 * way. Two copies of a rule about abstaining is how two surfaces come to abstain
 * differently — and the difference would only ever show on the rows that
 * disagree, which are the rows the rule exists for.
 */
export function rollUp(values: readonly string[]): string {
  const seen = [...new Set(values.map((v) => v.trim()).filter(Boolean))];
  if (seen.length === 0) return "";
  return seen.length === 1 ? seen[0] : "(mixed)";
}

/**
 * Open Width or Tubular — the "Fab Rail" Layout Type (0527), the same two
 * words `order_fabric_bom_manual_entries.width_form` already uses. NOT
 * `FabricForm` above: that is `fabric_form` ('open'/'tubular'), the
 * Components tab's own colourway-row field, spelled differently on purpose —
 * see 0527's header. Comparing a Manual entry's `width_form` against a
 * declaration's `layout_type` needs no translation because both use this
 * spelling.
 */
export const LAYOUT_TYPE_OPTIONS = [
  { value: "open_width", label: "Open Width" },
  { value: "tubular", label: "Tubular" },
] as const;

export type LayoutType = (typeof LAYOUT_TYPE_OPTIONS)[number]["value"];

export const layoutTypeLabel = (v: string | null | undefined): string =>
  LAYOUT_TYPE_OPTIONS.find((o) => o.value === v)?.label ?? "";

/**
 * One row of the order's own panel-to-fabric declaration
 * (`garment_order_amendment_style_components`, 0457).
 *
 * `fabric_category_id` is a `categories` row and is what a BOM line calls
 * `structure_id`. Named as the table names it, so a reader tracing the join is
 * not translating on the way.
 */
export type StyleComponentDecl = {
  style_ref_no: string | null;
  coordinate_id: string | null;
  component_id: string | null;
  fabric_category_id: string | null;
  /** The FABRIC ITEM the order states for this panel, when it states one —
   *  Order Entry stores it when a style is based on an approved sample whose
   *  structure + yarn mix identify exactly one fabric (2026-11-16,
   *  `fabric-item-match.ts`). Optional: older fixtures omit it. */
  item_id?: string | null;
};

/** A BOM line, as far as these rules need to see it.
 *
 *  `coordinate_id` is OPTIONAL only so a line that predates 0495 (or a fixture
 *  that does not care) can omit it; absent and null mean the same thing — a
 *  panel whose coordinate was never stated. */
export type MappedLineLike = {
  style_ref_no: string | null;
  structure_id: string | null;
  coordinate_id?: string | null;
  component_id: string | null;
};

/** One panel a fabric may be mapped to. */
export type PanelOption = {
  coordinate_id: string | null;
  component_id: string;
};

/**
 * A PANEL IS A (COORDINATE, COMPONENT) PAIR — its identity, as one string.
 *
 * A Set item declares one component under TWO coordinates: TOP's ALL BODY and
 * BOTTOM's ALL BODY are two panels, cut separately, that happen to wear one
 * `components` row. Every place the Components tab keyed a panel on
 * `component_id` alone collapsed them — the taken-set withdrew BOTTOM's the
 * moment TOP's was picked, the picker drew two identical rows sharing one id,
 * and `options.find(component)` stamped TOP on whichever was chosen (client
 * 2026-09-18: "if user give set it will get multiple coordinate like top
 * bottom, now only top coordinate listing"). Manual got the same fix in 0569;
 * this is its Components-tab half.
 *
 * "" for an unstated coordinate, the same join `declaredPanelsFor` already
 * dedupes on. Coordinate ids are uuids, so the pipe cannot be forged.
 */
export function panelKey(p: { coordinate_id?: string | null; component_id: string }): string {
  return `${p.coordinate_id ?? ""}|${p.component_id}`;
}

/**
 * WHICH PANEL ROW A LINE BELONGS TO — the pair where a component is picked, the
 * client-side `panel_uid` while it is still blank. The ONE definition the sheet's
 * grouping and the screen's `inScope` both read: they disagreeing is a patch that
 * lands on a different set of lines than the row it was typed on.
 */
export function panelGroupKey(l: {
  coordinate_id: string | null;
  component_id: string | null;
  panel_uid: string;
}): string {
  return l.component_id ? panelKey({ coordinate_id: l.coordinate_id, component_id: l.component_id }) : l.panel_uid;
}

/** A held value as the rules read it — a bare id is a panel with no coordinate. */
type HeldPanel = string | { coordinate_id: string | null; component_id: string | null } | null;

function heldPair(held: HeldPanel): { coordinate_id: string | null; component_id: string } | null {
  if (!held) return null;
  if (typeof held === "string") return { coordinate_id: null, component_id: held };
  return held.component_id ? { coordinate_id: held.coordinate_id, component_id: held.component_id } : null;
}

/**
 * THE OPTION A HELD PANEL RESOLVES TO, or null.
 *
 * The exact pair first. A held panel with NO coordinate — a line saved before
 * 0495, or by the seed before its coordinate was carried — resolves to its
 * component's option only when that is unambiguous: on a single-coordinate
 * style it is plainly that panel, and on a Set it could be TOP's or BOTTOM's,
 * and a guessed coordinate reads on screen exactly like a chosen one.
 */
export function heldOption(options: readonly PanelOption[], held: HeldPanel): PanelOption | null {
  const h = heldPair(held);
  if (!h) return null;
  const exact = options.find((o) => panelKey(o) === panelKey(h));
  if (exact) return exact;
  if (h.coordinate_id !== null) return null;
  const same = options.filter((o) => o.component_id === h.component_id);
  return same.length === 1 ? same[0] : null;
}

/**
 * RULE 2 — the panels this STYLE declares against this FABRIC CATEGORY.
 *
 * Deduped on (coordinate, component), because the order's own grid may name the
 * pair once per colourway and this list is offered once.
 *
 * AN EMPTY RESULT IS A REAL ANSWER and the caller must say so rather than fall
 * back to every component in the master. A style that has declared no panel
 * against this fabric is a style whose Components tab cannot be filled in yet,
 * and the fix is on Order Entry — "empty and explain, never a silent fallback"
 * (AGENTS.md, Nominated vendors). A fallback here would teach the operator that
 * the order's own mapping need not be filled in, which is the whole failure that
 * rule exists to prevent.
 */
export function declaredPanelsFor(
  decls: readonly StyleComponentDecl[],
  styleRefNo: string | null,
  structureId: string | null,
): PanelOption[] {
  if (!structureId) return [];
  const want = styleKey(styleRefNo);
  const seen = new Set<string>();
  const out: PanelOption[] = [];

  for (const d of decls) {
    if (!d.component_id) continue;
    if (d.fabric_category_id !== structureId) continue;
    /* A BLANK style on the DECLARATION cannot match: `styleKey` returns "" for
       an unnamed row and callers treat that as unkeyed, never as a style named
       "". A blank style on the LINE is the same — it means "every style" on the
       Fabric Lines grid, and "every style's panels" is not a set this rule can
       honestly produce. Both fall out of comparing the keys directly. */
    if (styleKey(d.style_ref_no) !== want) continue;

    const key = panelKey({ coordinate_id: d.coordinate_id, component_id: d.component_id });
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ coordinate_id: d.coordinate_id, component_id: d.component_id });
  }
  return out;
}

/**
 * WHICH RAIL GROUP A PANEL IS LISTED UNDER — its coordinate, or one of the two
 * states that have none yet.
 *
 *  · `coordinate` — the panel names a component and states its coordinate.
 *  · `unstated`   — a component with no coordinate: a line saved before 0495,
 *                   or one the order never paired. Listed, never hidden.
 *  · `pending`    — "+ Add part" pressed and no component picked yet.
 */
export type PanelSection =
  | { kind: "coordinate"; key: string; coordinate_id: string }
  | { kind: "unstated"; key: "unstated" }
  | { kind: "pending"; key: "pending" };

export function panelSection(p: { coordinate_id: string | null; component_id: string | null }): PanelSection {
  if (!p.component_id) return { kind: "pending", key: "pending" };
  if (!p.coordinate_id) return { kind: "unstated", key: "unstated" };
  return { kind: "coordinate", key: `c:${p.coordinate_id}`, coordinate_id: p.coordinate_id };
}

/**
 * THE COMPONENTS RAIL'S ORDER — every TOP panel, then every BOTTOM panel
 * (client 2026-09-18, approved from the "Components by Coordinate" artifact).
 *
 * The rail used to list panels in LINE order, which is the order the lines were
 * made — and "fill from the order" makes them one fabric STRUCTURE at a time, so
 * a Set came out TOP ALL BODY, BOTTOM ALL BODY, TOP NECK TAPE… with the two
 * coordinates interleaved.
 *
 * THE ORDER IS THE ORDER'S OWN, never alphabetical:
 *  1. coordinates in the sequence the style first declares them (`sno`, which
 *     is the order `getOrderStyleComponents` returns); a coordinate a line holds
 *     but the style no longer declares comes after the declared ones;
 *  2. within a coordinate, panels in their declaration order — whichever fabric
 *     each is cut from; an undeclared pair after the declared ones;
 *  3. then `unstated`, then `pending`, so a fresh "+ Add part" sits at the foot
 *     and moves up under its coordinate once a component is picked.
 *
 * STABLE: ties keep the input order, so two undeclared panels never swap places
 * between renders. Pure; returns a new array.
 */
export function sortPanelsByCoordinate<
  P extends { coordinate_id: string | null; component_id: string | null },
>(panels: readonly P[], decls: readonly StyleComponentDecl[], styleRefNo: string | null): P[] {
  const want = styleKey(styleRefNo);
  const coordRank = new Map<string, number>();
  const pairRank = new Map<string, number>();
  for (const d of decls) {
    if (styleKey(d.style_ref_no) !== want) continue;
    if (d.coordinate_id && !coordRank.has(d.coordinate_id)) coordRank.set(d.coordinate_id, coordRank.size);
    if (d.component_id) {
      const k = panelKey({ coordinate_id: d.coordinate_id, component_id: d.component_id });
      if (!pairRank.has(k)) pairRank.set(k, pairRank.size);
    }
  }
  /* Undeclared coordinates rank after every declared one, in the order the
     panels first bring them up. */
  for (const p of panels) {
    if (p.component_id && p.coordinate_id && !coordRank.has(p.coordinate_id)) {
      coordRank.set(p.coordinate_id, coordRank.size);
    }
  }

  const BIG = Number.MAX_SAFE_INTEGER;
  const rankOf = (p: P): [number, number] => {
    const s = panelSection(p);
    if (s.kind === "pending") return [BIG, 0];
    if (s.kind === "unstated") return [BIG - 1, pairRank.get(panelKey({ coordinate_id: null, component_id: p.component_id! })) ?? BIG];
    return [
      coordRank.get(s.coordinate_id) ?? BIG - 2,
      pairRank.get(panelKey({ coordinate_id: p.coordinate_id, component_id: p.component_id! })) ?? BIG,
    ];
  };

  return panels
    .map((p, i) => ({ p, i, r: rankOf(p) }))
    .sort((a, b) => a.r[0] - b.r[0] || a.r[1] - b.r[1] || a.i - b.i)
    .map((x) => x.p);
}

/**
 * RULE 3 — the component ids already mapped anywhere in this style.
 *
 * SIBLINGS, NOT THE WHOLE GRID. The caller excludes the row being edited, for
 * the reason `componentsTakenUnder` states one module along: a row that filters
 * itself out of its own list renders filled-then-empty and blanks the FK on the
 * next save — the "Disabled rows" data loss, arriving through a dropdown.
 *
 * A SET OF PANELS, NOT OF LINES. One panel is one row PER COLOURWAY, so the
 * same panel legitimately appears many times; counting lines would make a
 * two-colourway order report every panel as taken twice over.
 *
 * AND A PANEL IS A PAIR — `panelKey`, never the bare component. Keyed on the
 * component, picking TOP's ALL BODY withdrew BOTTOM's too, and a Set item could
 * only ever map its first coordinate. A line with no coordinate contributes
 * `"|component"`, which `isTaken` reads as a claim under EVERY coordinate — it
 * cannot say which one it meant, so it may have meant any.
 */
export function panelsTakenInStyle(
  siblings: readonly MappedLineLike[],
  styleRefNo: string | null,
): Set<string> {
  const want = styleKey(styleRefNo);
  const taken = new Set<string>();
  for (const l of siblings) {
    if (!l.component_id) continue;
    if (styleKey(l.style_ref_no) !== want) continue;
    taken.add(panelKey({ coordinate_id: l.coordinate_id, component_id: l.component_id }));
  }
  return taken;
}

/**
 * IS THIS DECLARED PANEL TAKEN — the exact pair, or its component claimed with
 * no coordinate (a claim under every coordinate). An option that itself states
 * no coordinate is taken by its component under any coordinate, for the same
 * reason read the other way round.
 */
function isTaken(taken: ReadonlySet<string>, p: PanelOption): boolean {
  if (taken.has(panelKey(p))) return true;
  if (taken.has(panelKey({ coordinate_id: null, component_id: p.component_id }))) return true;
  if (p.coordinate_id === null) {
    const tail = `|${p.component_id}`;
    for (const k of taken) if (k.endsWith(tail)) return true;
  }
  return false;
}

/**
 * TODO(you) — the one decision this module leaves open, and the only place the
 * three rules meet.
 *
 * Compose `declaredPanelsFor` (rule 2) and `panelsTakenInStyle` (rule 3) into
 * the list a Component picker actually offers. Roughly:
 *
 *     const declared = declaredPanelsFor(decls, styleRefNo, structureId);
 *     const taken    = panelsTakenInStyle(siblings, styleRefNo);
 *     return declared.filter(...);
 *
 * Four real choices in those few lines:
 *
 *  · **THE HELD VALUE MUST SURVIVE, ALWAYS.** `held` is the component this row
 *    already names. It is by definition "taken" — by this very row — so a naive
 *    `!taken.has(id)` drops it, the cell renders empty over a real FK, and the
 *    next Save writes that emptiness. This is AGENTS.md's "Disabled rows" rule
 *    ("the one row that survives is the one the record already holds") arriving
 *    through rule 3 rather than through an inactive flag. Passing siblings
 *    rather than the whole grid is *half* the guard; keeping `held` is the other
 *    half, and the two protect against different mistakes — decide whether you
 *    want both belts or trust the caller.
 *
 *  · **AND IT MUST SURVIVE RULE 2 AS WELL.** A line mapped last week to a panel
 *    the order has since re-declared against a different fabric is not a line to
 *    silently blank — it is one to show, so somebody can look at it. Whether it
 *    is shown plainly or tagged (the `diaOptionsFor` shape in
 *    `fabric-bom-screen.tsx` appends `sublabel: "not declared"`) is your call:
 *    tagging is more honest, and it is one more branch.
 *
 *  · **THE COORDINATE DOES NOT NARROW IT.** `PanelOption` carries one, and the
 *    Combos overlay's `scopedComponents` does filter by it — but there the
 *    operator picks the Coordinate first and the Component second. Here they are
 *    mapping a PANEL to a fabric ("map only the Sleeve component to this Melange
 *    Single Jersey fabric"), and the coordinate is a fact ABOUT the panel that
 *    the declaration already carries. So every declared coordinate's panels are
 *    offered and the coordinate fills itself in FROM the chosen panel. That is
 *    one pick instead of two for an answer that was never ambiguous — the
 *    declaration pairs them.
 *
 *  · **EMPTY IS THE CALLER'S TO EXPLAIN.** The client asked for an empty list
 *    once everything is mapped, so empty is a SUCCESS state here — but it is
 *    indistinguishable from "the order declared nothing against this fabric",
 *    which is a problem to fix on Order Entry. Same shape of trap as the empty
 *    report under AGENTS.md's cascading-filter rule: the failure reads exactly
 *    like a legitimate result. This function does not try to encode the
 *    difference in its return value — `declaredPanelsFor(...).length === 0` is
 *    the test, it is one call the caller already has the arguments for, and a
 *    tagged union here would make every call site destructure a discriminator to
 *    reach a list.
 *
 * ## ITS SIBLING IS `takenComponentIds` IN `./manual.ts`, AND THEY ARE TWO
 *
 * The client stated one sentence — a panel belongs to exactly one thing — about
 * two different surfaces, and they resolve to different sets. Manual's is across
 * the BOM's manual ENTRIES, keyed by entry, because entries are its counting
 * unit and their sum is the garment. This one is across a STYLE's allocation
 * LINES, because a panel is cut from one cloth. Neither subsumes the other and
 * folding them would need a scope parameter that is really a second function.
 *
 * They must not drift on the part that IS shared, and that part is the
 * exclusion-of-self: both take the rows to compare against rather than the whole
 * grid, so a row can never filter itself out of its own list. Change one and
 * read the other.
 *
 * Contract: pure, total, never throws; the returned order is `declared`'s order,
 * which is the order's own `sno`.
 */
export function availablePanels(input: {
  decls: readonly StyleComponentDecl[];
  siblings: readonly MappedLineLike[];
  styleRefNo: string | null;
  structureId: string | null;
  /** The panel this row holds. A bare id is a component with no coordinate
   *  (legacy lines, and fixtures); pass the pair wherever the row has one, or a
   *  Set item's BOTTOM panel is read as "ALL BODY, coordinate unknown". */
  held: HeldPanel;
}): PanelOption[] {
  const declared = declaredPanelsFor(input.decls, input.styleRefNo, input.structureId);
  const taken = panelsTakenInStyle(input.siblings, input.styleRefNo);
  const held = heldPair(input.held);

  /* A held pair keeps its own option; a held panel with NO coordinate keeps
     every option of its component, since it cannot say which one it is. */
  const isHeld = (p: PanelOption) =>
    !!held &&
    p.component_id === held.component_id &&
    (held.coordinate_id === null || p.coordinate_id === held.coordinate_id);

  const out = declared.filter((p) => isHeld(p) || !isTaken(taken, p));

  /* THE HELD PANEL SURVIVES RULE 2 AS WELL, and this is the branch that is easy
     to leave out. `out` above only rescues it from rule 3. A line mapped last
     week to a panel the order has since re-declared against a DIFFERENT fabric
     falls out of `declared` entirely — so without this the cell renders empty
     over a real FK and the next Save writes that emptiness. That is AGENTS.md's
     "Disabled rows" data loss arriving through a cascading filter rather than
     through an inactive flag, and it is the same shape `diaOptionsFor` in
     fabric-bom-screen.tsx already guards one section along.

     APPENDED, NOT INSERTED IN ORDER, and untagged here: this module returns ids,
     and "not declared" is a LABEL. The caller that renders the option list owns
     the tag, the same way `diaOptionsFor` attaches its own `sublabel`. Keeping
     the survivor last is what makes it visible to a caller that wants to say so. */
  if (held && !out.some(isHeld)) {
    /* ITS OWN COORDINATE, never the first declaration's. `decls.find(component)`
       was what stamped TOP on a Set item's BOTTOM panel. A held panel with no
       coordinate stays without one — inventing it is a guess wearing an FK. */
    out.push({ coordinate_id: held.coordinate_id, component_id: held.component_id });
  }

  return out;
}

/**
 * RULE 4 — RETIRED 2026-09-05, along with the per-style Layout Type
 * declaration it read (`garment_order_amendment_style_components.layout_type`,
 * 0527's "Fab Rail" field, removed from Order Info ▸ Style(s) ▸ Components by
 * client instruction). This is where `componentsHiddenForLayout` was.
 *
 * IT WAS ALREADY A NO-OP ON ITS OTHER CALLER before this removal:
 * `component-map-sheet.tsx`'s own comment records that the Components tab's
 * Layout Type CELL (0530) was pulled the same day it was added ("remove the
 * # 1 column cell and layout type", 2026-09-04), so `p.layout_type` had been
 * null on every new panel since — the rule never fired there again. Removing
 * the STYLE declaration this function read completes the same retirement on
 * its other caller, Fabric BOM ▸ Manual: both pickers are back to offering
 * everything rules 2/2b/3 (and Manual's own `takenComponentIds`) allow,
 * unfiltered by Layout Type, which is what every order has actually seen
 * since 09-04 in practice.
 *
 * Bringing it back needs a place to declare a per-style Layout Type again —
 * there is none today — before this function has anything to read.
 */

/**
 * RULE 2b — the panel to fill in by itself, or null.
 *
 * "When a structured fabric like Rib is selected, its component should
 * automatically default to Neck."
 *
 * UNAMBIGUOUS ONLY, and that is the whole of it. Exactly one panel available
 * means there is nothing to choose and the operator would only be confirming it;
 * two or more means a guess, and a guessed FK reads on screen exactly like a
 * chosen one. This is `compositionForStructure`'s stated shape and
 * `soleFabricIn`'s before it.
 *
 * NULL MEANS "LEAVE THE CELL ALONE" — never "clear it". Overwriting a panel the
 * operator picked because the list has since grown is auto-populate turning into
 * data loss (`componentTypeForCategory` records the same rule in as many words).
 */
export function solePanel(available: readonly PanelOption[]): PanelOption | null {
  return available.length === 1 ? available[0] : null;
}

/**
 * THE FABRIC A [Detail] SHEET IS SCOPED TO — (style, structure, fabric).
 *
 * NOT the colourway. The client's Point 1 is that this tab must not re-ask what
 * earlier screens already know, and mapping FRONT BODY to a fabric is a fact
 * about the garment, not about the colour it is dyed — so asking it once per
 * colourway would be the duplicate entry they complained about, on the screen
 * they complained about it on.
 *
 * One group is therefore N lines (one per colourway), which is why "+ Add part"
 * writes N rows and why removing a panel removes N. That fan-out is the cost of
 * keeping `component_id` on the line, accepted deliberately (client 2026-09-01)
 * so that consumption stays per PANEL — a sleeve and a front body genuinely
 * consume different amounts of one cloth, and 0491's manual size rows hang off
 * that grain.
 *
 * A CONTROL CHARACTER JOINS THE PARTS, so a style ref containing the separator
 * cannot forge another group's key — the same reasoning, and the same character,
 * as `SEP` in `./requirement.ts`. Written as an ESCAPE, never as a raw byte: a
 * literal NUL makes git treat the file as binary, with no diff and no three-way
 * merge, and that has already happened to two screens in this repo.
 */
const SEP = "\u0000";

export function fabricGroupKey(l: {
  style_ref_no: string | null;
  structure_id: string | null;
  item_id: string | null;
  /** YD PART (0596) — optional so every caller that predates it still builds
   *  the key a part-less row always had. */
  yd_part?: string | null;
}): string {
  return [styleKey(l.style_ref_no), l.structure_id ?? "", l.item_id ?? "", ydPartKey(l.yd_part)].join(SEP);
}

/**
 * WHICH ALLOCATION OF A YARN-DYED FABRIC — the fourth part of its address (0596).
 *
 * A Top and a Bottom may be knitted from the SAME yarn-dyed cloth to different
 * stripe ratios (client ticket 2026-09-19), so the cloth alone no longer says
 * which Yarn Dyed Details a line, a piece weight or a shade belongs to. The
 * operator names each allocation — TOP, BOTTOM — and this is how every reader
 * compares those names: trimmed and upper-cased, with blank (and NULL, which
 * is every row written before 0596) meaning "the fabric's only part".
 *
 * ONE FUNCTION FOR EVERY READER — the screen's allocation key, the Yarn Dyed
 * address, the engine's shade match and the save path — so "no part" cannot be
 * spelt two ways and quietly split one allocation into two.
 */
export const ydPartKey = (p: string | null | undefined): string => (p ?? "").trim().toUpperCase();

/**
 * THE FABRIC ITEM THE ORDER STATES FOR ONE SEEDED PANEL (2026-11-16) — the
 * Style's component declaration for the same style, structure, coordinate and
 * component, when exactly one item is named there. Order Entry writes it when
 * the style is based on an approved sample whose structure + yarn mix identify
 * one fabric (`lib/orders/sample-link/fabric-item-match.ts`).
 *
 * A declaration naming no coordinate matches any coordinate (the 0569 reading
 * of "unstated"); a seed row with no component (a structure declared with no
 * parts) takes the item only when every declaration of the structure agrees.
 * Two different items is no answer — the operator picks. PURE.
 */
export function declaredFabricItem(
  decls: readonly StyleComponentDecl[],
  styleRefNo: string | null,
  structureId: string | null,
  coordinateId: string | null,
  componentId: string | null,
): string | null {
  if (!structureId) return null;
  const key = (v: string | null | undefined) => (v ?? "").trim().toUpperCase();
  const items = new Set(
    decls
      .filter(
        (d) =>
          !!d.item_id &&
          key(d.style_ref_no) === key(styleRefNo) &&
          d.fabric_category_id === structureId &&
          (!componentId || d.component_id === componentId) &&
          (!coordinateId || !d.coordinate_id || d.coordinate_id === coordinateId),
      )
      .map((d) => d.item_id as string),
  );
  return items.size === 1 ? [...items][0] : null;
}

/**
 * MAY A SEEDED LINE TAKE THIS ITEM? Only an ACTIVE fabric filed under the line's
 * own structure (`FabricOption.category_id`) — anything else is ignored and the
 * Fabric cell stays blank for the operator, never a cloth of another structure.
 */
export function seedFabricItemOk(
  itemId: string | null | undefined,
  structureId: string | null,
  fabrics: readonly ({ id: string; category_id: string | null } & Deactivatable)[],
): itemId is string {
  if (!itemId || !structureId) return false;
  const f = fabrics.find((x) => x.id === itemId);
  return !!f && !isInactive(f) && f.category_id === structureId;
}
