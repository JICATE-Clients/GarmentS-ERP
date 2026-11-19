# Processing Delivery — Sub-Process and Shade No (plan, 2026-11-19)

Source: client recording `record-1794992687784.wav`, as summarised by the user.
Status: **BUILT 2026-11-19 (0874 applied)** except step 4 (print / register / analysis columns). Decisions: D1 (a) Shade master · D2 optional · D3 no sub-process rates.

## What exists today (checked, not assumed)

| Thing | Where | State |
|---|---|---|
| Sub-process | `process_sub_categories` (0227) | Already a master: DYEING ▸ WITH BIOWASH, WASHING ▸ BIOWASH / HOTWASH |
| Sub-process on the Fabric BOM | `order_fabric_bom_processes.sub_category_id` (0583) | Stored per route step; reports print "DYEING [WITH BIOWASH]" |
| Requirement grouping | `yarnFabricRequirementReport().stageBreakdown` (`lib/orders/fabric-bom/reports.ts` ~2955) | Groups by **process only**. Sub-category is folded into the label and dropped from the lines, and two sub-categories of one process merge into one section |
| RE No list on Processing Delivery | `getKnitOrderOptions()` | **Not filtered by process at all.** Every open RE is listed, and a wrong one shows "The Fabric BOM routes no fabric of this RE through …" only after picking |
| Candidates for an RE | `getProcessingCandidates(reId, processId)` | Matches `processId` only, so DYEING and DYEING [WITH BIOWASH] lines are mixed together |
| Delivery header | `process_orders.process_id`, chain in `process_order_chain_steps` | No sub-category column on either |
| Shade | Line `shade_group` (five Rate-Confirmation groups, 0859) | Picked per line. `shadeMemory` remembers colour → group. **No Shade No anywhere**, and no lab-dip shade code table |
| Dyeing rate | `confirmedShadeRateFor(shade_group, RE)` | Keyed on shade group; stays that way |

Note: the recording's example lists Compacting and Stentering as Dyeing's sub-processes.
In this app they are **separate processes**, run as steps of a *Multiple Process* chain.
The plan keeps them separate. A sub-process is a variant of one process (Dyeing with
Biowash), not the next process in the route.

## Part 1 — Sub-process, and RE No filtered by it

1. **Header field `Sub Process`**, right after Process. Its options are that process's
   `process_sub_categories`, and it is hidden when the process has none. On a chain,
   each step gets its own Sub Process select.
2. **DB (one migration):**
   - Add `sub_category_id uuid null` (FK `process_sub_categories`) to `process_orders` and
     `process_order_chain_steps`.
   - Add a SQL function `processing_re_options(p_process_id, p_sub_category_id)` that returns
     the open REs whose **current** Fabric BOM has a route step with that process and
     sub-category (null = the plain process). It is one query, not one report per RE.
     It must pick the "current BOM" exactly as `currentFabricBom()` does, and is
     checked against it on 3 REs before being trusted.
   - Update `processing_delivery_save` and the 0869 draft replace to store the field.
     Both get re-created from their live bodies.
3. **Report:** each `stageBreakdown` line carries `subCategoryId`, and the report keeps
   grouping by `processId` so the Budget is unchanged. `getProcessingCandidates` takes
   `subCategoryId` and keeps only matching lines.
4. **RE No pill** lists only `processing_re_options(...)`, re-read when Process or Sub
   Process changes. An RE already picked that falls out is kept, flagged "not routed
   through this process", so a draft never loses a line silently.
5. **Placed kg** (already on another delivery) is counted per process **and**
   sub-category, so a Biowash delivery does not eat the plain Dyeing program.
6. Stage filtering ("Process Only Show") is unchanged, because `process_fabric_stages`
   already decides what stock the process may take.

## Part 2 — Shade No, mapped to Shade Group for the rate

1. **Each dyeing line gets a `Shade No`** before Shade Group. The operator types or
   picks the Shade No, and **Shade Group fills itself** from it. That fires the
   existing `confirmedShadeRateFor` lookup unchanged, so rate confirmation needs no change.
2. Shade Group stays visible and still editable, the same way the "remembered" group
   works today. It shows as auto-filled, and the operator can change it for a lot that
   differs.
3. **DB:**
   - Add a `shade_no text` column to `process_order_lines`.
   - Add a source for the Shade No → Shade Group mapping. D1 decides which.
4. Mandatory on a dyeing line: Shade No **and** Shade Group (today only the group is
   mandatory). Old deliveries keep a blank Shade No, and nothing re-saves them.
5. The DC print, the register and Processing Analysis show the Shade No beside the colour.

## Open decisions

- **D1 — where a Shade No's group comes from.**
  - (a) **Shade master** (Master Data): Shade No, Shade Group, colour name, optional buyer.
    The line's picker has "+ Add Shade" opening that form (the picker-add rule).
    Clean and reportable, but each new shade must be added once. *Recommended.*
  - (b) **Learned from entry**: Shade No is typed free. The first time, the operator
    picks the group, and the app remembers it for that Shade No, as it does for
    colours today. Nothing to set up, but a typo creates a new shade.
- **D2 — is Sub Process mandatory** when the process has sub-categories? Recommended:
  no. Blank means the plain process, which is what every existing BOM route without a
  sub-category already means.
- **D3 — do rates differ by sub-process?** For example, Washing ▸ Biowash vs Hotwash
  at one processor. Today, process-wise Rate Confirmation is per process. Recommended:
  **not in this change**. Raise it with the client, and add a sub-category key to rate
  lines later if they say yes.

## Order of work

1. Migration: the two `sub_category_id` columns, `shade_no`, the D1 table if (a), and
   `processing_re_options`. Applied only after the user's go-ahead.
2. Report and service: `subCategoryId` on breakdown lines, candidate filter, placed-kg key.
3. Editor: the Sub Process field(s), the RE pill fed by the RPC, and the Shade No column with group auto-fill.
4. Print, register and analysis columns.
5. Checks: `check:hooks`, `check:grid-budget` (the line grid gains a column), `build:check`.
