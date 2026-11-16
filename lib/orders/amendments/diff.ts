import type { SeededAmendmentChildren } from "./order-seed";
import { orderUnitLabel } from "./types";
import { layoutLabel } from "@/lib/orders/cad-lifecycle/types";

/**
 * Orders ▸ Garment Order Amendment — what actually changed.
 *
 * An amendment restates the order (a DOCUMENT model) rather than recording the
 * change to it (a DELTA model — that is `order_amendments` + `order_revisions`,
 * 0006). So the delta has to be COMPUTED: seed the tabs from the order
 * (`seedAmendmentFromOrder`), let the operator edit, then diff the two.
 *
 * Deliberately pure — no `server-only`, no Supabase, no React. It runs on the
 * client to drive a "3 changes" badge beside a tab while the operator types,
 * and on the server to build the approval queue's summary from the same code.
 * One implementation, so the badge and the summary can never disagree.
 *
 * ── Row matching ────────────────────────────────────────────────────────────
 * Rows are matched on a natural key, not on database id, because a seeded row
 * has no id yet and a re-typed row would otherwise read as "removed + added".
 * The key is normalised the way `styleKey` normalises — trim + upper-case —
 * since values are stored in capitals (AGENTS.md "CAPITALS") but rows saved
 * before that rule are not.
 *
 * Where a tab has no natural key at all — a dyeing, a print, a structure are
 * each just a value — the VALUE is the key. Those tabs therefore report only
 * added / removed, never changed, which is the honest reading: changing a
 * colour from Navy to Black is removing Navy and adding Black.
 */

export type ChangeKind = "added" | "removed" | "changed";

export interface FieldChange {
  field: string;
  label: string;
  before: string;
  after: string;
}

export interface RowChange {
  kind: ChangeKind;
  /** The matching key, for de-duping and for a stable React key. */
  key: string;
  /** What to call this row in a summary — usually the style ref. */
  label: string;
  /** Empty for added / removed rows; one entry per differing field otherwise. */
  fields: FieldChange[];
}

export interface TabDiff {
  tab: string;
  label: string;
  rows: RowChange[];
}

/** A tab's shape, as far as diffing needs to know it. */
interface TabSpec<T> {
  tab: string;
  label: string;
  /** Natural key. Rows sharing one are matched pairwise in order. */
  key: (r: T) => string;
  /** Human name for the row in a summary line. */
  rowLabel: (r: T) => string;
  /**
   * The fields a "changed" verdict is allowed to rest on.
   *
   * `format` TURNS A STORED CODE INTO THE WORD THE OPERATOR SAW. Order Unit is
   * stored 'piece' / 'set' and read PCS / SET on screen (0471), and an
   * amendment line saying "Order Unit: piece -> set" describes a field nobody
   * has ever seen — the approver has to translate it to check it. Same argument
   * `creatorName()` makes about printing a uuid in an audit column.
   *
   * Optional, and the default stays `display()`: a field whose stored value IS
   * the word needs no second spelling, and giving every entry a formatter would
   * invite one that quietly disagrees with the screen.
   */
  fields: {
    field: keyof T & string;
    label: string;
    format?: (v: unknown) => string;
  }[];
}

const norm = (v: unknown): string =>
  typeof v === "string" ? v.trim().toUpperCase() : "";

/** How a value reads in a summary. Never "null", never "undefined". */
export function display(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") return String(v);
  return String(v).trim();
}

/**
 * Two values are the same when they READ the same. `null` and `""` are both
 * empty, `"NAVY"` and `"navy "` are one colour, and `0` and `"0"` are one
 * quantity — a seeded row comes off `numeric` columns as a string in some
 * PostgREST responses and as a number in others, and a false "changed" on
 * every single row would make the whole diff useless.
 */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") {
    const na = Number(a ?? 0);
    const nb = Number(b ?? 0);
    if (!Number.isNaN(na) && !Number.isNaN(nb)) return na === nb;
  }
  if (typeof a === "boolean" || typeof b === "boolean") return !!a === !!b;
  return display(a).toUpperCase() === display(b).toUpperCase();
}

/**
 * Bucket rows by key, keeping duplicates in order. Two price rows for the same
 * style and type are legitimate, and collapsing them would hide one of them.
 */
function bucket<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const list = m.get(k);
    if (list) list.push(r);
    else m.set(k, [r]);
  }
  return m;
}

function diffTab<T>(spec: TabSpec<T>, before: T[], after: T[]): TabDiff {
  const b = bucket(before, spec.key);
  const a = bucket(after, spec.key);
  const rows: RowChange[] = [];

  for (const [key, afterRows] of a) {
    const beforeRows = b.get(key) ?? [];
    const n = Math.max(beforeRows.length, afterRows.length);
    for (let i = 0; i < n; i++) {
      const bef = beforeRows[i];
      const aft = afterRows[i];
      if (!bef && aft) {
        rows.push({ kind: "added", key: `${key}#${i}`, label: spec.rowLabel(aft), fields: [] });
        continue;
      }
      if (bef && !aft) {
        rows.push({ kind: "removed", key: `${key}#${i}`, label: spec.rowLabel(bef), fields: [] });
        continue;
      }
      if (!bef || !aft) continue;
      const fields = spec.fields
        .filter((f) => !same(bef[f.field], aft[f.field]))
        .map((f) => ({
          field: f.field,
          label: f.label,
          before: f.format ? f.format(bef[f.field]) : display(bef[f.field]),
          after: f.format ? f.format(aft[f.field]) : display(aft[f.field]),
        }));
      if (fields.length) {
        rows.push({ kind: "changed", key: `${key}#${i}`, label: spec.rowLabel(aft), fields });
      }
    }
  }

  // Keys present before and gone after — the loop above never visits them.
  for (const [key, beforeRows] of b) {
    if (a.has(key)) continue;
    beforeRows.forEach((r, i) =>
      rows.push({ kind: "removed", key: `${key}#${i}`, label: spec.rowLabel(r), fields: [] }),
    );
  }

  return { tab: spec.tab, label: spec.label, rows };
}

// ---- the eight tabs -------------------------------------------------------

type Children = SeededAmendmentChildren;
type StyleRow = Children["styles"][number];
type DyeRow = Children["dyeings"][number];
type PrintRow = Children["prints"][number];
type StructureRow = Children["structures"][number];
type ComboRow = Children["combos"][number];
type PriceRow = Children["priceDetails"][number];
type QtyRow = Children["approvalQtys"][number];
type QuantityRow = Children["quantities"][number];
type PackTypeRow = NonNullable<Children["packTypes"]>[number];
type StyleSizeRow = NonNullable<Children["styleSizes"]>[number];
type StyleComponentRow = NonNullable<Children["styleComponents"]>[number];
type StyleCoordinateRow = NonNullable<Children["styleCoordinates"]>[number];
type CountryRow = NonNullable<Children["countrySizes"]>[number];
type TaActivityRow = NonNullable<Children["taActivities"]>[number];

const styleName = (r: { style_ref_no: string | null }) => r.style_ref_no?.trim() || "(no style)";

const STYLES: TabSpec<StyleRow> = {
  tab: "styles",
  label: "Style(s)",
  key: (r) => norm(r.style_ref_no),
  rowLabel: styleName,
  fields: [
    /*
     * `style_id` LEFT THIS LIST ON 2026-08-25, and it is the one removal here
     * that is not a loss. The Style is typed now (client: "allow it manual entry
     * now, unwire that style mapping"), so the column is NULL on every line this
     * screen writes — a field that can only ever compare null to null reports
     * nothing while looking like coverage, which is worse than an honest gap.
     *
     * THE STYLE IS STILL DIFFED, by `key` directly above: the ref no IS the
     * style now, so re-typing it reads as one row leaving and another arriving
     * rather than as a changed cell. That is the truthful shape — every child
     * keyed on that text moves with it (`settleStyleRef`), so it really is a
     * different line, not the same line with a different name.
     */
    /*
     * BOTH UNIT COLUMNS ARE OFF THE SCREEN AND STILL IN THE DIFF (2026-08-11).
     *
     * They are frozen `uoms` FKs — Plan Unit was withdrawn and Order Unit became
     * PCS/SET read off the style's `unit_kind`, which is DERIVED and so has no
     * column here to compare. The rows are still written (`pickStyle` seeds them
     * from the style's `unit_id`), and a column that is written but not diffed is
     * a change an amendment silently fails to report — so they stay.
     *
     * THE LABELS SAY "STOCK UNIT", NOT "ORDER UNIT". Whatever these two once
     * were, neither is the Order Unit an operator now sees; a diff line reading
     * "Order Unit: nos -> kg" beside a screen showing PCS would describe a field
     * that is not there.
     *
     * `unit_kind` IS REPORTED NOW, AND USED NOT TO BE. This note used to say it
     * "cannot appear here at all — changing it changes the STYLE, which is
     * reported as a Style change on the row above", and that was right while
     * the value was resolved through `style_id` off the master: swapping the
     * style was the only way to change it, so the Style line already said so.
     *
     * 0471 made it a column ON this line, typed by the operator, precisely
     * because the master's answer went away when the Style became manual entry.
     * A field the operator can now change on its own and an approver cannot see
     * change is a hole in the amendment record, so it is listed — formatted to
     * the PCS / SET the screen shows, never the stored 'piece' / 'set'.
     */
    { field: "unit_kind", label: "Order Unit", format: (v) => orderUnitLabel(v as string | null) },
    /* LAYOUT TYPE (0628) — typed on the line and read by the CAD approval, so a
       change an approver cannot see is a hole in the record (unit_kind's
       argument above). Worded as the screen shows it. */
    { field: "layout_type", label: "Layout Type", format: (v) => (v ? layoutLabel(v as string) : "") },
    { field: "order_unit_id", label: "Stock Unit (order)" },
    { field: "plan_unit_id", label: "Stock Unit (plan)" },
    { field: "po_qty", label: "PO Qty" },
    { field: "description", label: "Description" },
    /*
     * THE STYLE MASTER'S HEADER FIELDS, MERGED ONTO THE LINE (0461).
     *
     * They are editable on the ORDER now, so a change to any of them is an
     * amendment an approver has to see — the same sentence the two frozen unit
     * columns above earn their place with. Before the merge these could only
     * change on the master, where it is not an amendment at all.
     *
     * `style_category_id` AND NOT `style_category`: the text is a display cache
     * written from the picker's own event, so diffing both would report one
     * change twice — "Style Category: <uuid> → <uuid>" beside "Style Category:
     * KNITTED → WOVEN". The id is the field that decides; the label below says
     * what the operator calls it.
     */
    { field: "approved_sample_id", label: "Approved Sample No (legacy)" },
    /* THE APPROVED SAMPLE COSTING the line is based on (0850): re-basing an
       approved order on a different quote is a change an approver must see. */
    { field: "sample_cost_sheet_id", label: "Approved Sample No" },
    { field: "style_category_id", label: "Style Category" },
  ],
};

// A dyeing has no key but its own value, so section+colour IS the key and the
// tab reports only added / removed. `dye_type` rides along in the key for the
// same reason — a different type on the same colour is a different row.
//
// The colour is now the TYPED NAME (0403), normalised like every other text in
// this key — the id stays in the key beside it so a pre-0403 row, whose colour
// lives only in `color_id`, still keys as itself rather than collapsing into
// every other id-only row of the same section.
const DYEINGS: TabSpec<DyeRow> = {
  tab: "dyeings",
  label: "Color/Print — Dyeing",
  key: (r) => `${r.section}|${norm(r.dye_type)}|${norm(r.color_name)}|${r.color_id ?? ""}`,
  rowLabel: (r) => (r.section === "yarn" ? "Yarn dyeing" : "Fabric dyeing"),
  fields: [],
};

const PRINTS: TabSpec<PrintRow> = {
  tab: "prints",
  label: "Color/Print — Prints",
  key: (r) => r.print_id ?? "",
  rowLabel: () => "Print",
  fields: [],
};

/**
 * Structures.
 *
 * THE FIRST FIELD THIS TAB HAS EVER REPORTED (0415). It was `fields: []`, which
 * was complete while the row held nothing but its own identity: a structure was
 * added or removed and there was nothing about it that could change. It now
 * carries the Fabric Type, and a Type edited from Solid to Printed on a fabric
 * the order already lists is exactly the kind of change an amendment document
 * exists to record — left off, it would diff as no change at all.
 *
 * The KEY stays `structure_id` alone, deliberately. Putting the Type in the key
 * (as `DYEINGS` does with its colour, having nothing else to key on) would turn
 * every Type edit into a remove-and-add pair and lose the fact that it is the
 * same fabric being re-described.
 */
const STRUCTURES: TabSpec<StructureRow> = {
  tab: "structures",
  label: "Color/Print — Structures",
  key: (r) => r.structure_id ?? "",
  rowLabel: () => "Structure",
  fields: [{ field: "item_sub_type", label: "Fabric Type" }],
};

/**
 * Combos.
 *
 * KEYED ON THE COLOURWAY AS WELL AS THE STYLE (0408). It was `style|style`,
 * which was right only while a combo row carried nothing but the style's
 * identity — one row per style was all the table could express. A style now
 * legitimately has a WHITE and a NAVY combo, and keying on the style alone
 * would bucket them together: adding NAVY would read as an edit to WHITE, and
 * deleting one of the two would report a change to whichever landed second.
 */
const COMBOS: TabSpec<ComboRow> = {
  tab: "combos",
  label: "Combos",
  key: (r) => `${norm(r.style_ref_no)}|${norm(r.style)}|${norm(r.combo)}`,
  rowLabel: (r) => (r.combo?.trim() ? `${styleName(r)} · ${r.combo.trim()}` : styleName(r)),
  fields: [
    { field: "article_no", label: "Article No" },
    { field: "combo_description", label: "Combo Description" },
  ],
};

/**
 * Combos ▸ Structure Details (0408) — FLATTENED out of the tree to be diffed.
 *
 * The tree is nested on the document because a structure cannot outlive its
 * combo; a DIFF has no use for that nesting — it needs one comparable row per
 * thing that can change, keyed by everything that identifies it. So the two
 * levels are flattened here, and the key carries the whole path.
 *
 * WITHOUT THIS THE TREE SAVES AND IS NEVER REPORTED. A child grid that is
 * written but not diffed is a change an amendment silently fails to make
 * visible to whoever approves it — the same argument that kept the two frozen
 * unit columns in STYLES above, and the reason the tab count in
 * `check-amendment-diff.mts` is asserted rather than assumed.
 */
type FlatStructure = {
  style_ref_no: string | null;
  combo: string | null;
  structure_id: string | null;
  fabric_type: string | null;
  composition_id: string | null;
  gsm: number | null;
  gsm_tolerance: number | null;
  item_sub_type: string | null;
  /** A STRING, not the stored `text[]` — see `joinYarnColours`. */
  yarn_colors: string | null;
};

/**
 * The yarn colours of one structure as ONE COMPARABLE STRING (0480).
 *
 * `display()` and `same()` are SCALAR comparators — `String(v).trim()`, then
 * upper-cased — and there is deliberately no array branch in either. An array
 * reaching them would be compared as `String(["WHITE","BLUE"])`, i.e. by
 * `Array.prototype.toString`: it would happen to work, by accident rather than
 * by design, and it would print "WHITE,BLUE" at the approver. Flattening at the
 * boundary is what keeps every field of every tab going through one comparator
 * instead of growing a second kind of sameness beside it.
 *
 * SORTED BEFORE JOINING, AND THAT IS THE POINT OF DOING IT HERE. The column
 * preserves the operator's own tick order (see `amendmentComboStructureInput`),
 * so unsorted, dragging WHITE below BLUE would report
 * "BLUE / WHITE → WHITE / BLUE" as a change to what the cloth is made of.
 * Re-ordering a tick list is not a change anybody approving an amendment needs
 * to read. Sorting in the STORE instead would fix the diff and lose the order
 * the dropdown is picked in, so the two halves live apart on purpose.
 *
 * EMPTY IS `null`, NOT `""`. `display()` then prints "—" — the same em dash a
 * cleared colour or a blank GSM prints — and `same(null, [])` is true, so a
 * fabric that never had yarn colours does not report a change on every save.
 */
function joinYarnColours(v: readonly string[] | null | undefined): string | null {
  if (!v?.length) return null;
  return [...v].sort().join(" / ") || null;
}

function flattenStructures(combos: ComboRow[]): FlatStructure[] {
  const out: FlatStructure[] = [];
  for (const c of combos) {
    for (const st of c.structures ?? []) {
      out.push({
        style_ref_no: c.style_ref_no,
        combo: c.combo,
        structure_id: st.structure_id,
        fabric_type: st.fabric_type,
        composition_id: st.composition_id,
        gsm: st.gsm,
        gsm_tolerance: st.gsm_tolerance,
        item_sub_type: st.item_sub_type,
        yarn_colors: joinYarnColours(st.yarn_colors),
      });
    }
  }
  return out;
}

const COMBO_STRUCTURES: TabSpec<FlatStructure> = {
  tab: "comboStructures",
  label: "Combos — Structures",
  // The structure is part of the KEY, not a field: changing which structure a
  // row names is a different structure, not an edited one — the same reading a
  // recoloured dyeing gets. What remains as fields are the things that can
  // genuinely change ABOUT a given structure on a given combo: its GSM, its
  // tolerance, and which composition it is made of.
  key: (r) => `${norm(r.style_ref_no)}|${norm(r.combo)}|${r.structure_id ?? ""}`,
  rowLabel: (r) =>
    [r.style_ref_no?.trim() || "(no style)", r.combo?.trim()].filter(Boolean).join(" · "),
  fields: [
    { field: "fabric_type", label: "Type" },
    // The label has read "Composition" throughout, across all three columns
    // this field has had (0408 `composition_id` → 0430 `fabric_item_id` → 0434
    // `composition_id` again). That is the point of a diff: it reads to the
    // person who signed the amendment, and to them the thing that changed is
    // the composition, whatever the schema called it that month.
    { field: "composition_id", label: "Composition" },
    { field: "gsm", label: "GSM" },
    { field: "gsm_tolerance", label: "Tolerance" },
    { field: "item_sub_type", label: "Fabric Type" },
    // 0480, and it belongs here for the reason stated above this tab: a child
    // grid that is WRITTEN but not DIFFED is a change the amendment silently
    // fails to show whoever approves it. This one restates what the cloth is
    // made of — a different set of pre-dyed yarns is a different purchase and a
    // different price, so an approver signing "no material change" on a fabric
    // whose yarn colours were re-picked has been misled by omission.
    { field: "yarn_colors", label: "Yarn Colours" },
  ],
};

/**
 * Prices.
 *
 * Price type discriminates: one style legitimately carries an FOB and a CMT
 * rate, and keying on the style alone would read the second as a change to the
 * first.
 *
 * THE COLOUR AND THE SIZE ARE IN THE KEY TOO (0416), and without them the tab
 * silently under-reports. A Color-wise style now holds one row per colourway —
 * same style, same price type — so `style|type` buckets every colourway of a
 * style together: re-pricing NAVY would read as a change to WHITE, and the
 * approver would be shown one row where the operator edited another. Exactly
 * the collision 0408 fixed for Combos, arriving one tab later.
 *
 * They are KEY, not fields, for the same reason `structure_id` is on the combo
 * spec: changing which colourway a rate belongs to is not an edit to that rate,
 * it is a different rate. The mode change that produced it is visible anyway —
 * `price_type` is in the key, so switching modes reads as the old rows going and
 * the new ones arriving, which is what actually happened.
 */
const PRICES: TabSpec<PriceRow> = {
  tab: "prices",
  label: "Prices",
  key: (r) =>
    `${norm(r.style_ref_no)}|${norm(r.price_type)}|${norm(r.combo)}|${r.size_id ?? ""}`,
  rowLabel: (r) =>
    [
      `${styleName(r)}${r.price_type ? ` (${r.price_type})` : ""}`,
      r.combo?.trim(),
    ]
      .filter(Boolean)
      .join(" · "),
  fields: [
    { field: "unit", label: "Unit" },
    { field: "price", label: "Price" },
    { field: "article_no", label: "Article No" },
  ],
};

/**
 * Approval Qty (0413 · 0435).
 *
 * KEYED ON style + combo + SIZE, and the widening is a fix, not bookkeeping.
 * The key was `style_ref_no` alone, from when the tab held one row per style.
 * 0413 split it by colour and 0435 by size, so a style now carries dozens of
 * rows — and under the old key every one of them landed in the same bucket.
 * The failure is the one the Quantities spec below already describes in full:
 * rows collapse, and a change to RED / 4 YEARS is reported as an edit of
 * WHITE's line. It reads as a real, specific change to a row nobody touched,
 * on a document someone signs.
 *
 * `qty` IS DELIBERATELY NOT A FIELD. It is derived from the Quantities
 * assortment tree since 0435, so a quantity change is already reported against
 * the tab where it was actually made; listing it here as well would print the
 * same edit twice under two headings. `approval_qty` is the only number this
 * tab owns.
 */
const APPROVAL_QTYS: TabSpec<QtyRow> = {
  tab: "approvalQtys",
  label: "Approval Qty",
  key: (r) => `${norm(r.style_ref_no)}|${norm(r.combo)}|${r.size_id ?? ""}`,
  /* The COLOUR joins the label, the size does not — the same split `PRICES`
     above makes, and for the same reason. `diff.ts` takes no database, so a
     size could only be printed as its raw uuid, which identifies the row to
     nobody reading the amendment. The key still separates the rows, so the
     count and the buckets are right; what a size-level reader gets is "RED,
     Approval Qty 0 → 5" without which size. Fixing that means resolving size
     names before the diff, which is a change to every id-valued column on this
     document, not to this one spec. */
  rowLabel: (r) => [styleName(r), r.combo?.trim()].filter(Boolean).join(" · "),
  fields: [{ field: "approval_qty", label: "Approval Qty" }],
};

/**
 * Quantities (0398).
 *
 * KEYED ON ref no + sno, not on ref no alone. Every other tab has at most one
 * row per style, so `styleKey` is a unique key there — this tab exists precisely
 * to SPLIT a style across countries, consignees and dates, so several rows share
 * a ref. Keying on the style alone would make the second row look like an edit
 * of the first, and "Delivery Dt 30/09 → 15/10" would appear on an approval
 * queue for a row nobody touched.
 *
 * The uuid columns are diffed as ids rather than names: `diff.ts` takes no
 * database, and an id that changed IS a change even when the label reads the
 * same. `display` renders a null as "—".
 */
const QUANTITIES: TabSpec<QuantityRow> = {
  tab: "quantities",
  label: "Quantities",
  key: (r) => `${norm(r.style_ref_no)}#${r.sno}`,
  rowLabel: styleName,
  fields: [
    { field: "po_qty", label: "PO Qty" },
    { field: "delivery_date", label: "Delivery Dt" },
    { field: "earlier_shipment_date", label: "Earlier Shipment Dt" },
    { field: "country_id", label: "Country" },
    { field: "consignee_id", label: "Consignee" },
    { field: "assortment_type_id", label: "Assortment Type" },
    { field: "warehouse_id", label: "WareHouse" },
    { field: "discharge_port_id", label: "Discharge Port" },
  ],
};

/**
 * Pack type(s) (0399).
 *
 * NO `fields`, deliberately — this is the third tab where the VALUE IS THE KEY,
 * alongside Dyeings and Prints, and here it is not a simplification but the
 * whole row: there is nothing about a pack method to change except which one it
 * is. So swapping a method reads as one removed and one added, which is the
 * honest summary and the one an approver can act on. Giving it a `fields` entry
 * would need a key to hang it off, and the only candidate is `sno` — a row's
 * POSITION, which changes whenever an earlier row is deleted, so re-ordering
 * the list would report changes nobody made.
 */
const PACK_TYPES: TabSpec<PackTypeRow> = {
  tab: "packTypes",
  label: "Pack type(s)",
  key: (r) => norm(r.pack_type),
  rowLabel: (r) => r.pack_type?.trim() || "(no method)",
  fields: [],
};

/**
 * Style(s) ▸ sizes (0407) — ADDED / REMOVED ONLY, and it can be nothing else.
 *
 * A size row holds no field but the size itself, so the size IS the key and
 * there is nothing left to report a change TO — the same shape PRINTS,
 * STRUCTURES and PACK_TYPES above have, for the same reason. Changing "M" to
 * "L" on a line is one size removed and one added, which is exactly what
 * happened; calling it "Size: M -> L" would need a key to hang it off, and the
 * only candidate is `sno`, a row's POSITION — so re-ordering a list would
 * report changes nobody made.
 *
 * KEYED ON THE STYLE AS WELL AS THE SIZE. Two styles on one PO both offering M
 * is normal, and keying on the size alone would collapse them into one row —
 * dropping M from the first style would then read as no change at all, because
 * the second still has it. That is the same trap QUANTITIES documents.
 *
 * The style is `norm`'d, matching `styleKey` (trim + upper-case) — rows saved
 * before the CAPITALS rule are not upper-cased in the database.
 */
const STYLE_SIZES: TabSpec<StyleSizeRow> = {
  tab: "styleSizes",
  label: "Style(s) — Sizes",
  key: (r) => `${norm(r.style_ref_no)}|${r.size_id ?? ""}`,
  rowLabel: styleName,
  fields: [],
};

/**
 * Order Info ▸ Styles Details ▸ Components (0457) — ADDED / REMOVED ONLY.
 *
 * IT IS IN THE DIFF BECAUSE IT IS NOW EDITABLE ON THE ORDER. Before the merge a
 * component list could only be changed on the Style master, where it is not an
 * amendment at all; now a PO can drop a pocket or move a collar to a contrast
 * fabric, and an approver reading the amendment has to see it. A column that is
 * written but not diffed is a change an amendment silently fails to report —
 * the sentence the two frozen unit columns above already earn their place with.
 *
 * NOTHING LEFT TO REPORT A CHANGE *TO*, which is why `fields` is empty. THE KEY
 * IS THE UNIQUE INDEX, column for column (`uq_goa_style_components_part`): a
 * part is identified by its style, its coordinate, its component AND its
 * fabric, because the same FRONT BODY in single jersey and in 1x1 rib is two
 * legitimate rows. With the fabric in the key there is no field that can change
 * without becoming a different part — so "jersey → rib" reports as one removed
 * and one added, which is exactly what happened.
 *
 * KEYING ON THE PAIR AND CALLING THE FABRIC A FIELD WAS THE TEMPTING VERSION
 * and it is wrong for the reason STYLE_SIZES records: a key narrower than the
 * data collapses two real rows into one, and dropping the jersey front body
 * would then read as no change at all because the rib one still matches.
 *
 * `comp_type` and `item_id` are deliberately absent. Both are hidden on both
 * screens and `comp_type` is DERIVED from the fabric already in the key, so a
 * line reporting it would restate the row it hangs off.
 *
 * The style is `norm`'d, matching `styleKey` — rows saved before the CAPITALS
 * rule are not upper-cased in the database.
 */
const STYLE_COMPONENTS: TabSpec<StyleComponentRow> = {
  tab: "styleComponents",
  label: "Style(s) — Components",
  key: (r) =>
    `${norm(r.style_ref_no)}|${r.coordinate_id ?? ""}|${r.component_id ?? ""}|${r.fabric_category_id ?? ""}`,
  rowLabel: styleName,
  fields: [],
};

/**
 * Order Info ▸ Styles Details ▸ Coordinates (0461) — ADDED / REMOVED ONLY.
 *
 * A coordinate row holds no field but the coordinate itself, so the coordinate
 * IS the key and there is nothing left to report a change TO — the same shape
 * STYLE_SIZES, PRINTS, STRUCTURES and PACK_TYPES have, for the same reason.
 * Swapping TOP for BOTTOM on a line is one removed and one added, which is
 * exactly what happened; calling it "Coordinate: TOP → BOTTOM" would need a key
 * to hang it off, and the only candidate is `sno`, a row's POSITION — so
 * re-ordering a list would report changes nobody made.
 *
 * KEYED ON THE STYLE AS WELL, for the trap STYLE_SIZES documents: two styles on
 * one PO both listing TOP is normal, and keying on the coordinate alone would
 * collapse them — dropping TOP from the first would then read as no change at
 * all, because the second still has it.
 */
const STYLE_COORDINATES: TabSpec<StyleCoordinateRow> = {
  tab: "styleCoordinates",
  label: "Style(s) — Coordinates",
  key: (r) => `${norm(r.style_ref_no)}|${r.coordinate_id ?? ""}`,
  rowLabel: styleName,
  fields: [],
};

const COUNTRY_SIZES: TabSpec<CountryRow> = {
  tab: "countrySizes",
  label: "Country/Sizewise",
  key: (r) => norm(r.style_ref_no),
  rowLabel: styleName,
  fields: [{ field: "countrywise", label: "Countrywise" }],
};

/**
 * T&A (0481) — the order's Time & Action ladder.
 *
 * ## THE ONLY TAB WITH A REAL, STABLE KEY
 *
 * Every other spec in this file opens by explaining which natural key it had to
 * assemble, because "a seeded row has no id yet and a re-typed row would
 * otherwise read as removed + added". This tab has `row_uid` — minted
 * client-side, immutable, round-tripped, and the anchor the writer merges
 * completions by. So a row that swaps its activity is genuinely the SAME ladder
 * step being re-described, and reporting it as one changed row is the truthful
 * reading rather than the convenient one.
 *
 * ## `target_date` IS NOT A FIELD, AND IT IS THE MOST TEMPTING ONE
 *
 * It is stored, so it looks exactly like every other column an approver ought to
 * see. It is also entirely DERIVED — from `days_required`, which is right here,
 * and from the anchor, which is `earlier_shipment_date` on the Quantities tab
 * and is already reported there. Listing it would print one edit twice under two
 * headings (`APPROVAL_QTYS` refuses `qty` on exactly this test), and worse:
 * moving the shipment date by a week would fill this tab with ten "changed"
 * rows nobody touched, burying the one Days edit that was actually made.
 *
 * ## `actual_date`, `status` AND `notes` ARE NOT FIELDS EITHER, AND THIS IS A
 * ## REAL EXCEPTION TO A STANDING RULE
 *
 * "A column that is written but not diffed is a change an amendment silently
 * fails to report" is the sentence that keeps the two frozen unit columns in
 * `STYLES` and put the component list in `STYLE_COMPONENTS`. It does not reach
 * these three, because they are not amendments: they are entered on the T&A
 * DASHBOARD, days or weeks later, by someone in another department, and
 * `amendmentTaActivityInput` has no field for them at all — this document
 * cannot change them, so there is no change of this document's to report. An
 * amendment that announced "Status: pending → done" would be reporting the
 * factory's progress as if the merchandiser had amended the order.
 *
 * ## THE ROW LABEL IS A POSITION, HONESTLY
 *
 * `diff.ts` takes no database, so the activity can only be printed as its raw
 * uuid — which identifies the row to nobody reading the amendment, and is what
 * `creatorName()` refuses to do in an audit column. `APPROVAL_QTYS` makes the
 * same call about sizes and states the fix: resolving names before the diff is a
 * change to every id-valued column on this document, not to this one spec. So
 * the label is the ladder position, which is right at the moment it is read and
 * shifts if a step is inserted above it. The KEY is unaffected — it is the
 * anchor, not the position — so buckets, counts and verdicts are all correct;
 * only the wording of the line is approximate.
 */
const TA_ACTIVITIES: TabSpec<TaActivityRow> = {
  tab: "taActivities",
  label: "T&A",
  key: (r) => r.row_uid ?? "",
  rowLabel: (r) => `Step ${r.sno}`,
  fields: [
    { field: "activity_id", label: "Activity" },
    { field: "days_required", label: "Days" },
  ],
};

/**
 * The whole amendment, tab by tab. Tabs with nothing changed are KEPT with an
 * empty `rows` array rather than dropped, so a caller can render a stable set
 * of badges without re-listing the tabs itself.
 */
export function diffAmendment(
  before: SeededAmendmentChildren,
  after: SeededAmendmentChildren,
): TabDiff[] {
  return [
    diffTab(STYLES, before.styles, after.styles),
    diffTab(STYLE_SIZES, before.styleSizes ?? [], after.styleSizes ?? []),
    diffTab(STYLE_COORDINATES, before.styleCoordinates ?? [], after.styleCoordinates ?? []),
    diffTab(STYLE_COMPONENTS, before.styleComponents ?? [], after.styleComponents ?? []),
    diffTab(DYEINGS, before.dyeings, after.dyeings),
    diffTab(PRINTS, before.prints, after.prints),
    diffTab(STRUCTURES, before.structures, after.structures),
    diffTab(COMBOS, before.combos, after.combos),
    diffTab(COMBO_STRUCTURES, flattenStructures(before.combos), flattenStructures(after.combos)),
    diffTab(PRICES, before.priceDetails, after.priceDetails),
    diffTab(APPROVAL_QTYS, before.approvalQtys, after.approvalQtys),
    diffTab(QUANTITIES, before.quantities ?? [], after.quantities ?? []),
    diffTab(PACK_TYPES, before.packTypes ?? [], after.packTypes ?? []),
    diffTab(TA_ACTIVITIES, before.taActivities ?? [], after.taActivities ?? []),
    // The tab was withdrawn from the SCREEN on 2026-08-10; the seed still
    // produces these rows and check-amendment-diff.mts still asserts on them.
    diffTab(COUNTRY_SIZES, before.countrySizes ?? [], after.countrySizes ?? []),
  ];
}

/** How many rows a tab changed — the number for a badge. */
export function changeCount(diff: TabDiff[]): number {
  return diff.reduce((n, t) => n + t.rows.length, 0);
}

/**
 * One line per changed row, for the approval queue and the audit entry.
 * Reads "Prices · TSH-001 (FOB): Price 4.50 → 4.90".
 */
export function summarise(diff: TabDiff[]): string[] {
  const out: string[] = [];
  for (const tab of diff) {
    for (const r of tab.rows) {
      if (r.kind === "added") out.push(`${tab.label} · ${r.label}: added`);
      else if (r.kind === "removed") out.push(`${tab.label} · ${r.label}: removed`);
      else
        out.push(
          `${tab.label} · ${r.label}: ` +
            r.fields.map((f) => `${f.label} ${f.before} → ${f.after}`).join(", "),
        );
    }
  }
  return out;
}
