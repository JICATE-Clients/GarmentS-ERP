# Processing Delivery (Dyeing & Processing) — build plan

Status (2026-11-17): **BUILT** — decisions S1 stamp the stage · S2 redirect Process Orders · S3 keep
Rate Confirmation's five shade groups. 0864 (stage on stock + order process / chain + back-fill),
0865 (line RE / program / targets; owner + budget per line). Screens: Process ▸ Processing ▸ Processing
Delivery (DC) · Fabric Receipt (GRN) · Processing Analysis. Verified end to end in the database (rolled
back): greige in → DC out GREIGE, owner RE → receipt back DYED, owner RE → balances DYED 57 / GREIGE 40.
**Follow-ups built the same day:** Receive opens inside the module (`/process/processing-receipts/receive/<dc>`)
and returns to the GRN list; the GRN page is one table with a Waiting / Received switch; the Job Work DC
print shows a processing delivery's process / chain, each line's RE, Colour · Shade and Target GSM · Dia;
the order page offers **Delivery Now** on a saved delivery (draft, or approved by the MD) and **Close
delivery…** (0866 `processing_order_close`: the balance at the processor written off with a reason, DCs
and order closed — tested end to end, rolled back).

Original status: **PLAN** (2026-11-17). Source: client spec "Dyeing & Processing Delivery Module Developer
Specification" (pasted 2026-11-17). Research: three read-only sweeps the same day (process DC / receipt
machinery, fabric stock stages, Knitting Order screen reuse). Builds on Rate Confirmation 0859–0863
(`doc/process/rate-confirmation-plan.md`).

## 0. What exists (build on it, never beside it)

| Spec asks for | Already here | Gap |
|---|---|---|
| Processing order + DC | `process_orders` (process_type dyeing/printing/washing/finishing/embroidery/other), `process_order_lines` (rate, color_name, shade_group, process_id — 0861/0862), Process DC = `delivery_challans` dc_kind='process' + `dc_line_items`, `process_dc_dispatch` (0786→0848: bin/lot stock checks, transfer to the unit's Processing store, stock owner = RE) | One order per non-knitting DC; no `process_id` on the ORDER (compacting / heat-setting are not process types) |
| Fabric Receipt (GRN) | `process_receipt_post` (0787): used qty out of Processing, output into a store·bin, loss vs `allowed_loss_pct`, draft payable | Ledger rows carry no lot; one output item per line; nothing closes a non-knitting order |
| Knitting-Order-style screen | `knitting-editor.tsx`: pill row, per-RE blocks, rate fill + amber + budget strip, In Stock + FIFO bin auto-pick, Delivery Now (save → issue → `saveProcessDc`) | The yarn explosion is knitting-only; a "what this RE needs processed" candidate list does not exist |
| Program Weight from RE | Fabric BOM routes `order_fabric_bom_processes` (stage_id GREIGE/DYED/WASH/PRINT, process_id, combo, loss_pct, sno = sequence); `yarnFabricRequirementReport(bomId).stageBreakdown` = per process × fabric × colour planned weight; Budget reads it already | — |
| Shade group rates, MD over-budget | 0859–0863: Colour-wise / Process-wise confirmations, `dyeing_budget_rate`, `process_budget_rate`, `process_rate_gate` + MD sheet | — |
| "Process Only Show" (stock by STAGE) | `process_fabric_stages` (0563) says which stages a process runs in | **Stock has no stage.** Greige and dyed fabric are the SAME item; a ledger row knows store·bin·lot·owner only |
| Stock On Hold | `process_dc_dispatch` refuses more than the bin / lot holds | Not per RE + stage |
| Multi-process chain on one DC | Fabric BOM route order (`sno`); Material BOM `prev_row_uid` (trims) | No chain on an order / DC |
| Processing Analysis | Knitting Analysis report (`[orderId]/report`), `process-loss` / `stock-at-vendor` reports | — |

## 1. Design

**Home:** a new **Process ▸ Processing** sub-module beside Knitting: Processing Delivery (DC) · Fabric
Receipt (GRN) · Processing Analysis. A Processing Delivery IS a `process_orders` row + its Process DC,
raised from one screen as the KO is.

**Stage on stock (needs decision S1).** Stamp `fabric_stage_id` (config_lookups `fabric_stage`) on every
`stock_ledger` row by a BEFORE INSERT trigger, the 0790 / 0802 stamping pattern:
knitting receipt → GREIGE; a processing receipt → the stage its process is the base of
(`process_fabric_stages.is_base`, else the process type's stage); DC send / issue / transfer → the stage of
the layer it draws. Balance views group by it. "Process Only Show" = the RE's stock at the stages the
picked process runs in (`process_fabric_stages`). Existing rows stay stage-less ("Unstaged") — shown under
every process until consumed, never hidden.

**The order.** `process_orders.process_id` (the primary process) and `chain_type` single | multiple;
`process_order_chain_steps (order, sno, process_id, loss_pct)` for a chain. Lines: the RE's fabric slices
that the RE's Fabric BOM routes through the picked process — Program Weight = the plan's weight for that
process (`stageBreakdown`), Dispatch Weight typed, Available = RE stock at the right stage, colour (planned
colours) + shade group for dyeing, rate from the confirmation (0860–0862), Net, budget (0862/0863), target
GSM / dia-width, line status Stock Available / Stock On Hold (shortfall kg).

**Delivery Now** = save → issue (over budget → MD, 0863) → dispatch the DC. **Hard block** in
`process_dc_dispatch`: a processing line may not send more than the RE holds at the allowed stages (the
same rule in the database, not only the button).

**Chain:** one DC carries the chain; fabric stays at the vendor through the steps; the GRN receives at the
FINAL stage and the loss is the cumulative loss across steps (allowed loss = the chain's compounded %).

**GRN:** `process_receipt_post` extended: lot carried through, the receipt stamps the output stage, the order
closes when fully received or short-closed.

**Analysis:** per order — sent, received, loss vs allowed (per step for a chain), bill, as the Knitting Analysis.

## 2. Phases
1. Stage on stock (S1) + balance views + backfill "Unstaged".
2. Processing Delivery screen (single process) + candidates from the Fabric BOM + stock-on-hold DB block + Delivery Now.
3. Chains (multiple process) on the order and DC.
4. Fabric Receipt (GRN) for processing (lot, stage, close) + Processing Analysis.
5. Nav: Process ▸ Processing; Stores ▸ Processing ▸ Process Orders decided by S2.

## 3. Decisions needed
- **S1** stage on stock — stamp it (recommended) or infer it.
- **S2** the old Stores ▸ Processing ▸ Process Orders screen once Processing Delivery exists.
- **S3** shade group names — the spec's §5.1 five differ from Rate Confirmation's locked D4 five.
