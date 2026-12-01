import type { MaterialBomAmendment } from "./types";

/**
 * ONE ACCESSORIES PLAN, AS A DOCUMENT — the select and the shaping, in one place.
 *
 * Shared by the server loaders (service.ts: one plan by id, and the full list it was
 * cut from) and by `scripts/check-mba-open-one.mts`, which proves on the live database
 * that a plan read on its own is identical to the same plan read in the full list. It
 * is a plain module, not `server-only`, precisely so that check can import it.
 *
 * WHY THE SCREEN NO LONGER READS EVERY PLAN (client 2026-12-01: "every child is getting
 * loading … previously it worked properly"). The Accessories Plan page used to read EVERY
 * plan with EVERY child row on every visit — 35 plans, 508 lines, 1,210 slices, 1,196
 * requirement rows, ~0.5 MB raw by 2026-12-01 — only to find the one plan the operator
 * opened. It grew ~4 plans a week, so the page slowed with every plan, and the embed
 * intermittently hit the statement timeout and came back empty. The list the screen
 * shows is `listMaterialBomTasks`; a plan is now read when it is opened.
 */
export const MBA_DOC_SELECT =
  "*, garment_order:garment_order_amendments(id, code, po_no, amend_date, delivery_date, " +
  "excess_pct, rejection_rule_id, customer:customers(id,code,name), " +
  "sales_order:sales_orders(id,order_number)), " +
  "customer:customers(id,code,name), " +
  // THE CHILD IS EMBEDDED, and `(*)` does NOT pull nested relations — so a
  // table that is typed, validated and carried in form state stays
  // invisible without a line here, reading as "the operator entered none"
  // rather than as an error. `material_bom_amendment_item_components` sat
  // in exactly that state from 0436 until 2026-08-22: declared everywhere,
  // selected nowhere. It is the line below; do not lose it again.
  //
  // THE ITEM'S OWN COLUMNS ARE `(*)`, so `send_out` (0466) and `is_foc`
  // (0474) arrive without an edit here. Worth stating because the reverse
  // is this repo's quietest failure — AGENTS.md records 143 list functions
  // whose hand-written select named a column's neighbour and not the
  // column, reading as correct with nothing to resolve. If this ever
  // becomes a named list, both booleans have to be in it.
  "items:material_bom_amendment_items(*, " +
  "components:material_bom_amendment_item_components(*), " +
  "slices:material_bom_amendment_item_slices(*)), " +
  "processes:material_bom_amendment_processes(*), " +
  /* THE CHALLANS RAISED FROM THIS BOM (0446), so the Processes tab can say
     which rows have already gone out and stop offering to send them twice.
     Reached by `dc_line_items.mba_amendment_id`, the FK that migration
     added for exactly this. */
  "dc_lines:dc_line_items(mba_process_row_uid, sent_qty, returned_qty, " +
  "delivery_challan_id, challan:delivery_challans(code, dc_date, status, stock_posted_at)), " +
  "requirements:material_bom_amendment_requirements(*)";

/** A plan row as PostgREST returns it, with its children put in `sno` order. */
export function shapeMba(r: MaterialBomAmendment): MaterialBomAmendment {
  return {
    ...r,
    // The overrides carry their own `sno` and PostgREST makes no ordering
    // promise on an embed — the same reason the three children are sorted.
    items: [...(r.items ?? [])]
      .sort((a, b) => a.sno - b.sno)
      .map((it) => ({
        ...it,
        // The Combination sheet's row order is the requirement's row order —
        // `colourSplits` is insertion-ordered on purpose — so the panels are
        // sorted for the same reason the overrides beside them are: PostgREST
        // makes no ordering promise on an embed.
        components: [...(it.components ?? [])].sort((x, y) => x.sno - y.sno),
        slices: [...(it.slices ?? [])].sort((x, y) => x.sno - y.sno),
      })),
    processes: [...(r.processes ?? [])].sort((a, b) => a.sno - b.sno),
    requirements: [...(r.requirements ?? [])].sort((a, b) => a.sno - b.sno),
  };
}
