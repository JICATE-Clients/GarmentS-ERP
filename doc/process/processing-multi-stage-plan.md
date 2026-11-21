# Processing — per-step rates, stage-by-stage loss, QC + bin split, linked route

Status (2026-11-20): **BUILT + APPLIED** — 0921 (ledger 20261120093904) + 0922 (20261120094129), smoke
test T1–T7 passed, rolled back. Not covered: fail AFTER pass, fail at receipt, replacement action, pass
on a bill past draft, close-only chain line. Processing bills still carry GST 0 (pre-existing gap).
Analysis LIST has no route column (sheet only). Source: client spec "Processing Submodule (Dyeing,
Stentering & Compacting)" [400–412], pasted 2026-11-20. Builds on 0864 (stage on stock, chains),
0873 (LIFO delete), 0874/0915 (sub-process, shade), 0875 (rate_line_id), 0877 (processing store).

## What already existed (not rebuilt)

| Spec | Built |
|---|---|
| Mode 1 single process | Processing Delivery `chain_type='single'` |
| Mode 2 one vendor, N steps, ONE DC, ONE GRN | `chain_type='multiple'` + `process_order_chain_steps (sno, process_id, sub_category_id, loss_pct)`; GRN receives at the last step's stage; allowed loss compounds |
| Basic + GST → Net | one Basic Rate per LINE + one GST % per DC; Net = Basic × (1 + GST) |
| Bin on receipt | one store·bin per receipt line (`ProcessReceiptForm`, shared with Stores ▸ Process DC) |

## Decisions (user, 2026-11-20)

- **D1 Step rates — per step, summed.** A chain line carries a Basic Rate PER STEP (each filled from that
  step's process rate card, amber once typed over). The line's stored `rate` = Σ step basics, so every
  existing reader (bill, rate_line_id, budget check) is unchanged. One GST % per DC stays. The editor shows
  the spec's grid: Step · Basic · GST % · Net, with a TOTAL row.
- **D2 Stage weights — per DC line × step.** On the GRN of a chain DC each line gets one row per step:
  Vendor Received, Vendor Delivered, Stage Loss kg, Loss %, Status (OK / OVER vs that step's `loss_pct`).
  Step 1 Received = the line's used (sent) kg; step k+1 Received = step k Delivered (derived, read-only);
  the LAST step's Delivered = the line's received kg into stock. Single-process DCs keep today's form.
- **D3 Multi-vendor — via our store, linked route.** No vendor-to-vendor hand-off. Each vendor = its own
  Processing Delivery + GRN (already works, stage-gated). The ROUTE is DERIVED from the lot carried through
  (GRN 1's lot is what DC 2 sends) — no new column — and Processing Analysis shows the end-to-end chain
  (Dyeing → Stenter → Compact) with per-hop loss and the cumulative %.
- **D4 QC — reuse the knitting GRN QC (0882 / 0791).** Per receipt line `qc_status passed | pending |
  failed`; pending = no stock / no bin / no bill until decided; failed = Rejection store + draft
  rejection/replacement DC; bin split per line (`bins: [{bin_id, rolls, net_kg}]`, kg sums to the line).

## Schema contract (migrations 0921 + 0922 — RE-CHECK folder AND ledger before writing; renumber if taken)

**0921_processing_step_rates.sql**
- `process_order_line_step_rates (id, line_id → process_order_lines on delete cascade, sno int,
  process_id, sub_category_id null, basic_rate numeric(12,3) not null default 0, rate_auto bool,
  unique(line_id, sno))` — RLS follows the document (`lv_process_orders` through the line's order), the
  0864 `pocs_*` policy shape; line-table delete policy = edit OR delete (AGENTS.md, 0678 lesson).
- Trigger: on a chain order, the line's `rate` = Σ step basic_rate (keeps 0875's `rate_line_id` derivation
  honest — a summed rate matches no single card line, so `rate_line_id` stays null for chains; say so).

**0922_processing_receipt_stages_qc.sql**
- `<processing receipt line table>_stages (receipt_line_id, sno, process_id, received_kg, delivered_kg,
  unique(receipt_line_id, sno))` — loss is computed, never stored.
- QC + bins on processing receipt lines exactly as 0882 did for knitting: `qc_status / qc_action /
  qc_reason / qc_decided_at / qc_decided_by`, a `…_bins` table, and `processing_qc_decide(line, decision,
  bins, action, reason)`.
- The receipt RPC (re-create FROM THE LIVE BODY — `pg_get_functiondef`, never from 0787) takes per line
  optional `stages: [{sno, received_kg, delivered_kg}]`, `qc_status`, `bins`. It REFUSES a chain line
  whose stages are missing, out of order, whose step-1 received ≠ used kg, whose step k+1 received ≠ step
  k delivered, or whose last delivered ≠ received kg. Pending lines: no stock, no bin, no bill.
- View `processing_route_hops`: per lot, the ordered processing hops (order, vendor, process, sent kg,
  received kg, loss) joined through the lot so Analysis can show a multi-vendor route.
- LIFO delete (0873) and fabric-return (0877) must still pass — stage rows / bins cascade with the line.

## TS contract (lib/process/processing-types.ts — DB teammate adds these FIRST)

```ts
export type ChainStepRate = { sno: number; process_id: string; sub_category_id: string | null; basic_rate: number; rate_auto: boolean };
export type ReceiptStage = { sno: number; process_id: string; process_name: string; received_kg: number; delivered_kg: number; loss_pct_allowed: number };
export type ProcessingQcStatus = "passed" | "pending" | "failed";
export type ReceiptBin = { bin_id: string; rolls: number | null; net_kg: number };
export type RouteHop = { lot_no: string; hop: number; order_id: string; order_code: string | null; vendor_name: string | null; process_name: string; sent_kg: number; received_kg: number; loss_kg: number };
```
Draft lines gain `step_rates?: ChainStepRate[]`; save payload lines gain the same.

## Ownership (no two teammates edit one file)

| Teammate | Files |
|---|---|
| **db** | `supabase/migrations/0921_*`, `0922_*`, `lib/process/processing-types.ts` (additions only), `lib/process/processing-service.ts` (readers: step rates on the draft, stages on the receipt sheet, route hops) |
| **delivery** | `components/process/processing-delivery-editor.tsx` (step-rate grid), `lib/process/processing-actions.ts` (save step rates) |
| **receipt** | NEW `components/process/processing-receipt-form.tsx` + stage-loss grid + QC/bin split, `app/(app)/process/processing-receipts/receive/[dcId]/page.tsx`, a Processing QC Pending screen (copy `knitting-qc-pending`), `components/process/processing-analysis-list.tsx` + `app/(app)/process/processing-analysis/[id]` (route view), new `lib/process/processing-receipt-actions.ts` |

`app/(app)/stores/process-dc/_components/process-receipt-form.tsx` stays the general Job Work form —
processing stops using it, nothing else changes.

## Gates

`npx tsc --noEmit` + eslint on own paths, `npm run check:hooks`, `check:grid-budget`, `check:pick-once`,
`check:grid-cells`. Migrations are WRITTEN, not applied — the lead asks the user before applying.
Shared tree: never `git add -A` / `git stash`; another session has uncommitted edits in
`processing-delivery-editor.tsx` — re-read before every edit, keep hunks small.
