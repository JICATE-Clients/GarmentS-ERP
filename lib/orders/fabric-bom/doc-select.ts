import type { FabricBom } from "./types";

/**
 * ONE FABRIC PLAN, AS A DOCUMENT — the select and the shaping, in one place (2026-12-01).
 *
 * Moved here verbatim from `listFabricBoms` so the server loaders (service.ts) and
 * `scripts/check-fabric-bom-open-one.mts` share it; a plain module, not `server-only`,
 * precisely so that check can import it.
 *
 * WHY THE SCREEN NO LONGER READS EVERY PLAN (client 2026-12-01: "every child is getting
 * loading … previously it worked properly"). Fabric Plan read EVERY plan with all twelve
 * child tables on every visit — only to open one, or to list Copy-from sources. It grows
 * with every order. A plan is now read when it is opened or copied from; the Copy-from
 * menu reads a light list (`listFabricBomCopySources`).
 */
export const FABRIC_BOM_DOC_SELECT =
  "*, garment_order:garment_order_amendments(id, code, po_no, amend_date, delivery_date, " +
  "excess_pct, rejection_rule_id, customer:customers(id,code,name), " +
  "sales_order:sales_orders(id,order_number)), " +
  "lines:order_fabric_bom_lines(*), " +
  /* THE MANUAL ENTRIES, with their components and sizes nested (0494).
     A TOP-LEVEL CHILD, unlike 0491's size rows which hung off a line: an
     entry groups several components at one combined weight, so it belongs
     to the BOM and not to any one line. Its own children nest because they
     are keyed on `entry_id` and there is no way to fetch them beside the
     entries and re-associate them without repeating this join. */
  "manualEntries:order_fabric_bom_manual_entries(*, " +
  "components:order_fabric_bom_manual_components(*), " +
  /* THE COLOURWAY SET (0567) — a third grandchild beside the panels and
     the sizes, keyed on `entry_id` like both of them, so it nests here
     for the same reason they do. One FK to one parent, so the bare embed
     is unambiguous (AGENTS.md, "A SECOND FK BREAKS EVERY EXISTING
     EMBED"). */
  "combos:order_fabric_bom_manual_combos(*), " +
  "sizes:order_fabric_bom_manual_sizes(*)), " +
  "requirements:order_fabric_bom_requirements(*), " +
  "dias:order_fabric_bom_dias(*), " +
  /* THE ROUTE ROWS (0492), embedded FLAT under the header rather than
     under their line — the shape `requirements` above already takes, and
     for the same reason: one select, and one delete per table in
     `writeLines`. The screen re-associates them by `line_id` while it maps
     the lines onto fresh keys. */
  "processes:order_fabric_bom_processes(*), " +
  /* THE TWO SPLIT TOGGLES (0528) — a plain top-level child, same shape
     as `processes` above and for the same reason (a fabric's toggles
     must persist even with zero route rows). */
  "processScopes:order_fabric_bom_process_scope(*), " +
  /* THE YARN ROWS AND THEIR TREATMENTS (0493 · 0504). Nested, because a
     stage hangs off a yarn row that exists nowhere else — there is
     nothing to re-associate them by if they are fetched apart from it.
     The same shape a line's Manual sizes take, and for the same reason. */
  "yarns:order_fabric_bom_yarns(*, stages:order_fabric_bom_yarn_stages(*)), " +
  /* YARN DYED DETAILS (0512) — the [Detail] overlay's two TYPED panels,
     flat under the header like `dias` and for the same reason: they are
     addressed by the fabric GROUP they describe, by value, and reference
     no line. Mixing Details is absent because it is DERIVED — see
     `mixingDetailRows` in yarn-dyed.ts. */
  "ydRepeats:order_fabric_bom_yd_repeats(*), " +
  /* THE NESTED COLOR BREAKDOWN (0560) — a plain child of the
     combination's own `id`, unlike the group-addressed panels beside
     it, so it nests here rather than joining them as a flat sibling. */
  "ydCombinations:order_fabric_bom_yd_combinations(*, " +
  "colors:order_fabric_bom_yd_combination_colors(*))";

/** A plan row as PostgREST returns it, with its children put in `sno` order. */
export function shapeFabricBom(r: FabricBom): FabricBom {
  return {
    ...r,
    lines: [...(r.lines ?? [])].sort((a, b) => a.sno - b.sno),
    /* THE GRANDCHILDREN ARE SORTED TOO, for the reason stated below. A size
       row is read back by matching `size_id`, so an out-of-order embed cannot
       put a weight on the wrong size — but `sno` is what the grid renumbers
       from, and an unsorted read would have the sizes change places every time
       the document is reopened. The components carry no sno and are a SET, so
       they are left as they come. */
    manualEntries: [...(r.manualEntries ?? [])]
      .sort((a, b) => a.sno - b.sno)
      .map((e) => ({
        ...e,
        components: e.components ?? [],
        /* A SET, like the components beside it — no `sno` to sort by, and
           order carries no meaning in a multi-select. */
        combos: e.combos ?? [],
        sizes: [...(e.sizes ?? [])].sort((a, b) => a.sno - b.sno),
      })),
    requirements: [...(r.requirements ?? [])].sort((a, b) => a.sno - b.sno),
    /* SORTED HERE, NOT ORDERED IN THE QUERY. PostgREST makes no ordering
       promise for an embedded child, which is the same trap the combo tree
       records: a mis-ordered pair puts one fabric's GSM on another's row. */
    dias: [...(r.dias ?? [])].sort((a, b) => a.sno - b.sno),
    /* Sorted for the reason stated above, and here it decides the ROUTE's
       order — knitting before dyeing. An unsorted embed does not look broken,
       it looks like a route somebody entered backwards. */
    processes: [...(r.processes ?? [])].sort((a, b) => a.sno - b.sno),
    /* BOTH LEVELS SORTED. The parent matters least — the screen re-derives
       the yarn order from the compositions and sorts by NAME — but the STAGES'
       order is the planner's own sequence, and an unsorted read would show a
       yarn dyed after it was wound. */
    yarns: [...(r.yarns ?? [])]
      .sort((a, b) => a.sno - b.sno)
      .map((y) => ({
        ...y,
        stages: [...(y.stages ?? [])].sort((a, b) => a.sno - b.sno),
      })),
    /* THE COMBINATION ROWS THEMSELVES CARRY NO `sno` (unsorted, as before);
       only their nested Color breakdown (0560) needs one, for the same
       "PostgREST makes no ordering promise" reason as every other embed
       above. */
    ydCombinations: (r.ydCombinations ?? []).map((c) => ({
      ...c,
      colors: [...(c.colors ?? [])].sort((a, b) => a.sno - b.sno),
    })),
  };
}
