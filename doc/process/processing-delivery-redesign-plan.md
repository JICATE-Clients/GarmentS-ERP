# Processing Delivery (DC) — screen redesign plan

Status (2026-11-20): **Phase 1 BUILT** (screen only, no migration) — pill row Group → Order Type → Buyer →
Processor → Order No, processor narrows orders by its confirmed cards, RE block lists its routed processes
(click to pick) instead of "Pick the process", problems line only after the first Save, Multi-vendor
guidance option, Remarks & Transport panel (Vehicle No + Transporter, both existing DC columns).
**Phase 2 BUILT + 0925 APPLIED** — step card is a rate grid (Step · Sub · Basic · GST · Net · Loss %, TOTAL);
non-dyeing steps priced once on the card (typed, else processor's card for the first RE), lines inherit,
a line's fold override still wins; dyeing step "by shade". Rolls column; LR No + Driver Phone on the DC.
Fixed in passing: the non-dyeing fold row's colSpan was one short.
**U1 REVISED same day (user, picked from three mock-ups): STEPS AS ROWS UNDER EACH FABRIC.** No separate rate
table: the Process Steps bar holds only the order, sub-process and loss %; every chain line shows its steps
as sub-rows in the fabric table's own columns — kg left after each step's loss (derived, ←) under Dispatch,
the step's Basic (processor's card unless typed, amber when different) under Basic, its Net under Net; the
line's Basic = Σ. The per-line fold and the 0925 card-level rate input are gone from the screen
(`process_order_chain_steps.basic_rate` is still written = the processor's card for the first RE).
**Phase 3 BUILT + 0926 APPLIED** — flat-knit lines (item fabric structure `flat_knit`) open their BOM sizes
as rows beneath (Size · planned pcs · Kg under Dispatch · Pcs under Rolls); Dispatch kg = Σ sizes; a flat
line with no BOM sizes types its pieces in the Rolls cell; the save refuses a flat line without pieces and
sizes whose kg do not add up. `process_order_lines.pieces`, `process_order_line_sizes`. Phases 4–5 not built.
**PROCESS STEPS = A COLUMN, EACH LINE ITS OWN (user 2026-11-20, screenshot 4282 + choice; 0927 APPLIED).** No
steps section and no header field: the fabric table gains a "Process Steps" multi-select per line (pick order
= step order); the line's steps sit as rows beneath it with their own Loss % and Basic. Stored as the line's
`process_order_line_step_rates` rows (+ `loss_pct`); the order's `process_order_chain_steps` is DERIVED on save
as the union of the lines' steps. `process_line_steps(order, line)` (internal) feeds `process_receipt_post`,
patched in place by anchors, so each GRN line weighs its own steps; the receipt form takes `lineSteps`.
Limit: the stage stamped on received stock still reads the order union (`stock_stage_for`).
**PROCESS LEFT THE HEADER (user 2026-11-20, screenshot 4284, mock-up confirmed; 0929 APPLIED).** No Process /
Process Chain fields. Picking an RE lists every fabric its BOM routes (`loadAllProcessingCandidates`,
`getProcessingCandidates(re, null)` → `bom_route`); each line's **Process** cell (multi-select) starts from that
route narrowed to the steps the processor has confirmed rates for, else the BOM's first step. One step = the
Basic is typed on the line; several = Σ with step rows beneath. The delivery's process = first line's first
step, Multiple when any line has 2+ steps or routes differ — derived on the client AND re-derived in
`saveProcessingDelivery`. Colour / Shade columns show when any line dyes ("—" on lines that don't); 0929
lets the draft save keep them whatever the first process. Processor list = shade + process vendors; the
processor narrows REs by ANY of its cards; REs need an approved BOM. Multi-vendor guidance option removed.
Editing a draft cannot change its first line's first step (the saved delivery keeps its process).
**PROCESS TYPE switch (user 2026-11-20, screenshot 4285)** beside Allowed Loss %: Single (default) = each line's
Process cell is one dropdown and routes are cut to one step; Multiple = a one-line multi-pick ("2 steps
selected", no chips) with the step rows beneath. Switching to Single keeps each line's first step. UI only —
the save still derives single/multiple from the lines.
**DRAFT BUDGET RATE (user 2026-11-20, screenshot 4286; 0928 APPLIED).** 12 REs had only a Draft / Rejected budget,
so the line read "No Budget" though rates were typed (e.g. RE 0037, budget 30: Compacting ₹11, Dyeing [Biowash]
₹110). `processing_budget_hint()` returns the latest non-approved budget's rate + status; the Net · Budget cell
reads "Draft budget ₹11.00" (amber, tooltip says why). User chose: still goes to the MD — unchanged MD rule.
**MODE 3 MULTI-VENDOR (client spec pasted 2026-11-20).** Process Type = Single · Multiple · Multi-vendor. In
Multi-vendor each line's route is ONLY the BOM steps the picked processor has a confirmed card for (none = an
empty cell "Not this processor's step", so it cannot be sent there); the Process options are that processor's
own; a title line says "This DC: <vendor> — DYEING → …". In EVERY mode a line's Available kg / Stock On Hold /
DC draw count only stock at a stage its FIRST step takes (+ unstaged) — so GRN-01's dyed fabric is what DC-02's
Compacting line sees. Server: `dispatchFromStock` lines carry `stages`; deliver-later reads each line's step 1.
**UI PLAN APPLIED (artifact "Processing Delivery UI plan", user "apply it", 2026-11-20).** 14 → 9 columns:
Fabric · Category | Process | Colour · Shade (dyeing) | Program / Available | Dispatch kg | Rolls / Pcs | Basic |
Net · Budget | GSM · Dia. Status folded into Available ("0 at GREIGE · 495 at DYED") + "On hold · short N" under
Dispatch. Rate shape follows the STEP COUNT (1 → Basic on the line; 2+ → on step rows, line = Σ read-only);
step rows carry no Net/GST. Multi-vendor Process cell is LOCKED to the processor's steps. Header "Loss %" typed
on Single, read-only compounded figure otherwise (saved as allowed_loss_pct). "This DC:" banner removed. BUDGET
= Σ of the line's steps' budget rates (per-step cache keyed RE|fabric|process|sub|colour; approved, else 0928
draft hint) — fixes multi-step lines being weighed against the first step only.
**GROUPED HEADER (user 2026-11-20, screenshot 4289 → picked from two mock-ups).** The in-cell Colour · Shade and
GSM · Dia read as one value (sheet cells hide input borders, the app shows no placeholders). Now a two-row
Excel header: "Colour · Shade" over Colour | Shade No | Group, "Target" over GSM | Dia; every value in its own
one-line column. A non-dyeing line reads "not dyed" across the three. 12 columns with dyeing, 9 without.
**PROCESSING GRN FLAT KNIT (0930 APPLIED, 2026-11-21).** The third leg after the knitting GRN (0923) and the
delivery (0926): a flat-knit DC line (item fabric structure `flat_knit`) comes back in pieces AND kg by the
sizes its delivery sent — a "Pieces by size" section under the receipt grid (Size · Sent pcs · Pcs · Kg);
Received = Σ size kg; one pieces box when the DC had no sizes. `dc_receipt_lines.pieces`,
`dc_receipt_line_sizes`; process_receipt_post patched by anchor: Σ kg must equal received, a flat line with
fabric back and no pieces is refused. Live data: 0 items are Flat Knit yet — the master must be set first.
**FILTER ROW + NAMES (client spec 2026-11-21).** Process Type moved from the header into the filter row after
Order No, renamed Single Process · Multi-Process · Multi-Vendor. New **Process** filter (every BOM step of the
picked REs): shows only fabrics routed through it and starts each untouched line ON it (its route from that step);
new **Colour** filter: enabled only for a DYEING process — the planned colours with their remembered shade group;
"N/A (finish stage)" otherwise. A line the filters hide is not sent. Expected Return defaults to today. The
spec's "process fetching mismatch" (by-name matching) does not apply here — steps match exactly on
process + sub (0915) in BOM order. Source: client review of Screenshot 4281 + recordings
`record-1795151312516.wav`, `record-1795156998454.wav` (pasted analysis 2026-11-20). Builds on
`processing-multi-stage-plan.md` (0921/0922) and 0924 (Shade No typed).

## What the client flagged, against what the screen does today

| # | Client point | Today (`components/process/processing-delivery-editor.tsx`) | Action |
|---|---|---|---|
| 1 | Basic Rate on every process step | Step card has Process · Sub · Loss % only; per-step rates live in a fold under each fabric LINE (0921) | **Move to the step card** (U1) |
| 2 | Filters Group → Order Type → Buyer → Processor → Order No | Pills: Order Type → Buyer → Orders → Processor | **Re-order + Group pill + vendor narrows orders** (U2, U3) |
| 3 | Vehicle No beside Remarks, with LR No + Driver Phone | Vehicle No in the header grid; DC has `vehicle_no`, `transporter`; no LR / driver columns | **Transport panel** (new columns) |
| 4a | Fabric grid instead of a "Pick the process" text | Each RE block says "Pick the process" until a process is chosen | **Grid shows at once** |
| 4b | Circular knit: Kg + Rolls | Kg only | **Add Rolls** |
| 4c | Flat knit: inline per-size rows, Pcs + Kg, no popup | Kg only, no sizes | **Size rows** (U4) |
| 4d | Gauge & Loop Length off this grid | Already absent — nothing to do | — |
| 5 | Red banner fires before the form is filled | `problems` shown from the first render | **Show only after the first Save / Delivery Now** |
| — | Multi-vendor prompt | No such option | **Third Process Chain choice, guidance only** |

## Decisions (user, 2026-11-20)

- **U1 Step rates on the step card; lines inherit.** Each step row: Process · Sub · Basic Rate (filled from
  that processor's confirmed card) · GST % (the DC's one %) · Net Rate · Expected Loss % · 🗑, plus a TOTAL
  row (Σ Basic, Σ Net, compounded max loss) and "+ Add Step". Every line takes the card's step rates — the
  per-line fold from 0921 goes. **Exception: a Dyeing step** is priced by each line's Shade Group, so on the
  card it reads "by shade" (min–max of the lines) and the line keeps its own dyeing rate in its Basic cell.
  Single-process DCs are unchanged (rate per line, as today).
- **U2 Group = Order group:** Garment Order · Sample · IWO. Order Type then narrows inside it.
- **U3 Processor narrows Order No:** after the Processor is picked, Order No lists only REs this process
  routes AND for which that processor has an in-force confirmed rate for this process — a card line with
  `sales_order_id` = the RE, or a general one (null = every order). Picking the Processor never clears Buyer;
  an RE already chosen that falls out of the list stays, marked "no rate from this processor".
- **U4 Flat knit pieces are recorded on the DC, stock stays in kg.** A flat-knit line (item's
  `fabric_structure` = flat_knit) opens size rows inline, pre-filled from what the knitting GRN received
  for that RE · fabric (0923 `knitting_receipt_fabric_sizes`); the operator types Pcs + Kg per size;
  Σ kg = the line's dispatch kg. Stock On Hold still checks kg only.

## Target layout

1. **Header** — DC No · DC Date · Process · Process Chain (Single / Multiple — one vendor / Multi-vendor —
   separate DCs) · GST % · Expected Return. Vehicle No and Allowed Loss % leave the header (Allowed Loss
   becomes the step card's TOTAL for a chain, stays in the header for single).
   *Multi-vendor* is not a new kind of document: choosing it shows "Multi-vendor routes need a separate DC
   per vendor — this DC is for the first one (Dyeing). Raise the next from the GRN'd stock." and the screen
   behaves as Single (decision D3 of the multi-stage plan).
2. **Filter row** — Group → Order Type → Buyer → Processor → Order No (several). Each narrows the next.
3. **Process Steps & Rate grid** (chain only) — U1 above, a `ChildGrid` (sheet cells, `tableFrom="5xl"`,
   widths from `FIELD_WIDTH_CSS`), 6 columns.
4. **Fabric lines, one block per RE** — shown as soon as an RE is picked: the RE's Fabric BOM fabrics; once
   the Process is picked, only those the BOM routes through it (today's rule). Columns: Fabric · Colour ·
   Shade No · Shade Group (dyeing) · Width/Form · Program · Available · Dispatch Kg · **Rolls** (circular) ·
   Basic · Net·Budget · GSM · Dia · Status. A flat-knit line shows "per size ▾" in Dispatch/Rolls and its
   size rows (Size · Pcs · Kg) directly beneath it — no popup.
5. **Remarks & Transport panel** — Vehicle No · LR / Lorry No · Transporter · Driver Phone · Remarks.
6. **Footer** — Total outward: `1,000.00 kg · 25 rolls · 1,500 pcs` · Cancel · Save · Delivery Now (today's
   buttons; one filled per AGENTS.md "Buttons"). The problems line appears only after a Save attempt.

## Data changes (one migration, next free number — re-check folder AND ledger)

- `process_order_chain_steps`: `basic_rate numeric(12,3)`, `rate_auto boolean` — the card's step rate.
  `process_order_line_step_rates` (0921) stays the per-line record the bill reads; the save writes each
  line's steps FROM the card (dyeing step from the line), so 0921's Σ trigger and every reader are unchanged.
- `process_order_lines`: `rolls integer`, `pieces integer`.
- `process_order_line_sizes (line_id → cascade, size_id → config_lookups, pieces int > 0, net_kg > 0)` —
  RLS follows the document (`lv_process_order_lines`), line-table delete = edit OR delete.
- `delivery_challans`: `lr_no text`, `driver_phone text` (`vehicle_no`, `transporter` exist).
- `processing_draft_replace` re-created FROM ITS LIVE BODY (0924) to write chain step rates, rolls, pieces,
  sizes; the new-delivery insert in `saveProcessingDelivery` the same. `revoke … from public, anon`.
- Readers: candidate lines carry `is_flat_knit` and the received size rows; a new
  `processingReIdsForVendor(process, sub, vendor)` for U3; Group needs Sample / IWO candidates (below).

## Phases

1. **Screen only, no DB** — filter order + vendor→orders (U3), grid visible before the process, banner
   after first Save, Multi-vendor guidance option, Vehicle No moved into a Transport panel (existing column).
2. **Migration + step card** — U1 rates on the card, Rolls, LR No / Driver Phone, draft replace.
3. **Flat knit sizes** — U4 size rows, pieces + sizes saved, printed on the DC.
4. **Group = Sample / IWO** — the pill ships in phase 1 with Garment Order; Sample and IWO need their own
   "fabrics routed through this process" readers (sample costing / IWO fabric BOM) before they list
   anything. Until then they show greyed "not routed for processing yet" — never an empty list that reads
   as "nothing to send".
5. **Print + register** — DC print and the delivery register gain Shade No, Rolls, Pcs/size, LR No, Driver.

## Gates

`tsc`, eslint on touched files, `check:hooks`, `check:grid-budget` (the lines grid is at its width limit —
Rolls must replace or narrow a column, re-measured), `check:pick-once` (size column unique per line),
`check:grid-cells`, `check:button-plan`, `check:nav`. Migration written first, applied only on the user's
go-ahead, verified from the catalog, dry-run in a rolled-back block.

## Open risks

- The lines grid is ~1128px of 1155px already; Rolls + Width/Form need a column cut (candidate: move GSM/Dia
  under the fabric name as a second line).
- A general rate card (no RE) admits every routed RE in U3 — correct by the card's own meaning, but the
  narrowing will look like "nothing happened" for a processor with only general rates.
- Another session edits this editor (No Budget, sub-process). Build in small hunks and tell it first.
