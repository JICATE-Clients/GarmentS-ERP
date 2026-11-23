# Knitting Fabric Receipt — QC status + bin split (plan, 2026-11-19)

User decisions (2026-11-19): QC per fabric line is **Passed / Pending / Failed**.

- **Pending** means no stock until a decision is made. The bin is chosen at the QC decision (same as Purchase 0791, `/stores/qc-pending`).
- **Failed** is never billed. **Rejection** reopens the Knitting Order balance and raises a Rejection DC. **Replacement** raises a Replacement DC.
- A debit note is raised only if the bill was already passed.

DB: migration **0882** (`knitting_receipt_fabrics.qc_status / qc_action / qc_reason / qc_decided_at / qc_decided_by / vendor_return_id`, `store_id` now nullable, table `knitting_receipt_fabric_bins`, `knitting_qc_decide`). The wire types are in `lib/production/knitting-qc-types.ts`.

## Built (new files, uncommitted)

| File | What |
|---|---|
| `lib/production/knit-bin-split.ts` | Pure split rules. Kg = Purchase's `lib/purchase/bin-split.ts` rule. **Rolls must sum to the line's rolls** when the line has a roll count (kept deliberately, even though the DB only checks kg). `knitBinsProblem` / `knitBinValuesProblem` are shared by the screen and the server action. |
| `components/process/knit-bin-split.tsx` | `KnitBinRows` (Bin · Rolls · Kg rows), `KnitBinSplitSheet` (the `[Split]` sub-detail: `sm`, `alignToPane`, `origin`, `SubSheetFooter` with `blockedReason`), `knitBinSummary`. |
| `components/process/knit-qc-failed.tsx` | `KnitQcFailedSheet`: reason plus Rejection / Replacement cards. Fails the whole line, with no qty. |
| `lib/production/knitting-qc-service.ts` | `listKnitPendingQcLines()` |
| `lib/production/knitting-qc-actions.ts` | `passKnitQc`, `failKnitQc`. Both require `stores` edit, write audit and revalidate. Each acts on **PENDING lines only**. |
| `app/(app)/process/knitting-qc-pending/` | Process ▸ Knitting ▸ Pending QC. Registered in `lib/nav/module-groups.ts`. |

**0882 is applied** (knit-db, 2026-11-19). Three additions to the contract:

- A receiving store may not be a Rejection store. Pending QC's store list (`getGrnStoresAndBins`, material/purchase types only) already excludes them.
- `knitting_receipt_delete` refuses when a failed line's Rejection / Replacement DC, its debit note or its QC-time bill has gone past draft.
- DB error texts are plain English. The actions show `sqlerrm` as-is.

**Not built, by decision:** failing an already-passed line (a defect found late). The DB allows it while the stock is still all in its bins. Do not build it until asked.

## Wired 2026-11-19

The steps below are done for a **new GRN**, along with the `knitting-service.ts` failed-kg filter, `KnitGrnInput` and the receipt view. An edit has no QC or split controls: a line posted with QC or a bin split is carried as posted (`editLineGroups` / `asPosted`, 0892). **Still open:** `lib/process/knitting-report-service.ts` (~line 124) sums `net_kg` without the failed filter. That file was in another session's hands when this was wired.

## Wiring (as planned)

These files belong to other sessions. Do this once they are released.

### `app/(app)/process/knitting-hub/_components/knit-fabric-grn.tsx`

1. **Imports**
   - `KnitBinSplitSheet`, `knitBinSummary` from `@/components/process/knit-bin-split`
   - `KnitQcFailedSheet`, `type KnitQcFailChoice` from `@/components/process/knit-qc-failed`
   - `knitBinsProblem`, `knitBinRowsFrom`, `type KnitBinValue` from `@/lib/production/knit-bin-split`
   - `type KnitQcStatus`, `type KnitQcAction` from `@/lib/production/knitting-qc-types`
   - `type SheetOrigin` from `@/components/ui/sheet`
2. **`Typed` and `Row`:** add these fields:
   - `qc: KnitQcStatus`, default `"passed"`
   - `qcAction: KnitQcAction | null`
   - `qcReason: string`
   - `bins: KnitBinValue[]`, default `[]`

   Add the same defaults in two places: the fallback object inside `set()`, and where rows are built from `typed` (next to `receivedBefore: f.received_kg`).
3. **New QC column before Store:** a Passed / Pending / Failed select.
   - Width `FIELD_WIDTH_CSS.hug`, with the comment `// pick-once: exempt -- every line has its own QC`.
   - Choosing **Failed** opens `KnitQcFailedSheet`. Hold `{key, seq}` in local state, render it only while open, and key it by `seq`.
     - Confirm sets `qc: "failed", qcAction, qcReason`.
     - Cancel leaves the line Passed.
   - Choosing **Pending** clears `bins`.
4. **Store and Bin cells**
   - **Failed:** show muted text "Rejection DC" or "Replacement DC". No Store or Bin control.
   - **Pending:** Store is optional. The Bin cell shows muted "at QC".
   - **Passed:** keep `storeSelect`.
     - While `bins.length <= 1`: the Bin select, plus a "+ Split" text link with the comment `// button-shape: exempt -- inline text link opening the bin split`.
     - The link captures `e.currentTarget.getBoundingClientRect()` and opens:
       `<KnitBinSplitSheet key={seq} origin={rect} storeId={r.storeId} bins={bins} value={r.bins} kg={n(r.weight)} rolls={r.rolls ? Math.trunc(n(r.rolls)) : null} description={r.fabric} parent="GRN" onDone={(v) => { set(r.key, { bins: v, binId: v.length === 1 ? v[0].bin_id : "" }); close(); }} onClose={close} />`
     - Once split (more than one bin), the cell is a button showing `knitBinSummary(r.bins, bins)` that reopens the sheet.
   - Changing store, weight or rolls **clears `bins`**, so a stale split cannot survive. The DB refuses bins outside the chosen store.
5. **`canSave`**
   - Replace `!typedRows.some((r) => !r.storeId)` with `!typedRows.some((r) => r.qc === "passed" && !r.storeId)`.
   - Add `!typedRows.some((r) => r.qc === "failed" && (!r.qcAction || !r.qcReason.trim()))`.
   - Add `!typedRows.some((r) => r.qc === "passed" && r.bins.length > 1 && !!knitBinsProblem(knitBinRowsFrom(r.bins), n(r.weight), r.rolls ? Math.trunc(n(r.rolls)) : null))`.
6. **`save()` mapping:** add
   - `qc_status: r.qc`
   - `qc_action: r.qc === "failed" ? r.qcAction : null`
   - `qc_reason: r.qc === "failed" ? r.qcReason.trim().toUpperCase() : null`
   - `bins: r.qc === "passed" && r.bins.length > 1 ? r.bins : []`

   Send `store_id` / `bin_id` only for passed lines and for pending lines that have a store. Send `null` for failed lines.
7. **Close & Completion is greyed while any line is Pending.** The DB refuses to close a KO that has a pending QC line, including the GRN's force-close.
   - Pass `disabled={!docs.length || anyPending}` to the `Toggle` and say why beside it: "Decide Pending QC first".
   - If a line turns Pending while the toggle is already on, call `setCloseAll(false)`.
8. **Gain and balance:** a Failed line's weight must not count toward `receivedBefore + n(r.weight)` in the Balance column or toward the gain cap. Pending lines do count.
9. **Success toast:** mention any lines sent to Pending QC, for example "2 lines to Pending QC — not in stock until passed".
10. **Re-run `npm run check:grid-budget`.** It must list `grnFabricColumns` as `ok`. Trim Lot or Balance if the new QC column breaks the budget.

### `lib/production/knitting-types.ts`

- `KnitGrnInput.orders[].fabrics` changes from `KnitReceiptInput["fabrics"]` to `KnitGrnFabricInput[]` (imported from `knitting-qc-types.ts`). `store_id` becomes nullable.
- `receiveKnittingGrn` (`knitting-actions.ts`) passes the new fields through unchanged.

### `lib/production/knitting-service.ts`: failed kg never counts

"Received" for a KO = passed + pending kg. **Add `qc_status` to each select and skip `'failed'` wherever `net_kg` is summed.** Line numbers are as of 2026-11-19:

- **~342 `getKnittingOrder`:** `fabrics:knitting_receipt_fabrics(knit_fabric_id, rolls, net_kg)`. This feeds `received_kg` (~462), and through it the Balance, To come and gain cap on the GRN screen.
- **~982 `getKnitAnalysisSheet`:** `knitting_receipt_fabrics(knit_fabric_id, received_dia, rolls, net_kg)`. This feeds the analysis fabric total (~1080).
- **~1197 `listKnittingReceipts`:** `fabrics:knitting_receipt_fabrics(rolls, net_kg)`. The register's totals should show failed kg separately or exclude it.
- **Anything else summing `knitting_receipt_fabrics.net_kg`:** grep before closing this item. Check reports and the KO list balance too.

Pending lines hold no stock, so they must never appear as available stock.

### `getKnittingReceiptDoc` (~1257) and `knit-receipt-view.tsx`: show the split and the QC

- Add `qc_status, qc_action, qc_reason` and `bins:knitting_receipt_fabric_bins(bin_id, rolls, net_kg, sort_order, bin:bins(bin_code))` to the `fabrics:knitting_receipt_fabrics!receipt_id(...)` embed.
- Keep the line's own single bin hinted as `bin:bins!bin_id(bin_code)`.
- In the view:
  - A split line lists its bins in `sort_order`.
  - A Pending line reads "Pending QC" (status tone from `statusTone`).
  - A Failed line shows its action, its reason and its DC.
