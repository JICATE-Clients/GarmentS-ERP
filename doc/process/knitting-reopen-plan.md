# Knitting — receipt edit lock, yarn return reopens the RE, cancel when partly received

Client spec 2026-11-19 (pasted "Fabric Receipt Edit Controls / Yarn Return Re-Issuance / KO
Cancellation"). Decisions by the user the same day, all three the recommended option.

## Decisions

| # | Item | Decision |
|---|------|----------|
| D1 | Yarn Return | **A return shrinks its KO.** Every posted Yarn Return lowers that KO's placed kg by the matching fabric kg and the RE's To Program balance rises by the same. The old KO no longer owes that yarn — **reverses 0848** ("returned yarn is owed again while the KO is open"). No new field, no new screen. |
| D2 | Fabric Receipt edit | **A real Edit.** Pencil on a Fabric Receipt opens it filled; Save reverses the old posting and posts the new one in ONE transaction, keeping the document's code. Allowed only while the receipt's fabric has not moved downstream (the same test 0873's LIFO delete uses). Otherwise the pencil is greyed with the reason naming the Processing DC to reverse first. |
| D3 | KO Cancel | **Cancel = stop + release**, allowed when partly received. Received fabric is kept. If yarn is still at the knitter, Cancel is refused with "post a Yarn Return first". Unsent / draft DCs are cancelled. RE balance reopens by program − fabric received. **A Closed KO also counts only fabric received.** |

## The one rule all three hang on — "placed kg" of a KO fabric line

Today (0847) `placed_kg` = `programmed_kg` of every non-draft, non-cancelled KO line
(`knitting-service.ts` `loadKnitCandidates`, `listKnitBalancesToProgram`; `knitBalanceProblem` in
`knitting-actions.ts`). New:

| KO status | placed kg of a fabric line |
|-----------|----------------------------|
| draft | 0 (unchanged — a draft is not placed) |
| open (issued / in_process / partially_received / received) | `programmed_kg − returned_fabric_equiv_kg` (floor at fabric received) |
| closed, cancelled | fabric received (net kg, QC-failed kg excluded once 0882 lands) |

`returned_fabric_equiv_kg` = Σ yarn returned on that line's yarns (knitting_receipt_yarns kind
`returned`, posted) × `programmed_kg / Σ required_kg of the line's yarns`. A yarn **moved** to
another KO at the knitter (kind `transferred`, 0833) counts the same way — it left this KO.

RE To Program balance = BOM kg − Σ placed kg (short-close unchanged).

## Status (2026-11-19)

- **0884_knitting_reopen_cancel — APPLIED.** process_dc_dispatch without 0848's re-owe; knitting_order_cancel
  allowed when partly received (pending-QC check reads `qc_status` dynamically, so it works before 0882).
- **0892_knitting_receipt_edit — APPLIED** (after peer 0882 + 0896; rebased on the live delete, per-dia kept).
  `knitting_receipt_delete` is now a wrapper over `knitting_receipt_reverse(id, 'delete'|'edit')` —
  **future re-creates patch `knitting_receipt_reverse`**. Edit screen holds QC failed/pending, bin-split and
  multi-row lines as posted (`held` in knit-fabric-grn.tsx) until the create screen has QC / split controls.
- App side built (uncommitted): `lib/production/knit-placed.ts`, knitting-service/actions/editor,
  receipts register pencil, `/process/knitting-receipts/new?edit=<id>`.

## Lanes

1. **DB (one migration, number taken at apply time — re-check folder + ledger).** Built from the
   LIVE bodies (`pg_get_functiondef`) AFTER peer 0882 is applied:
   - `process_dc_dispatch`: stop netting returned/transferred yarn back into the send cap (undo 0848).
   - `knitting_order_cancel`: allow receipts; refuse while yarn is at the knitter
     (sent − used − returned − moved − written off > 0.0005 kg); cancel draft DCs; undo sent DCs
     only when nothing came back (today's path); status cancelled + reason.
   - `knitting_receipt_edit(p_receipt_id uuid, p_header jsonb, p_fabrics jsonb)` (or the GRN-level
     twin if a receipt belongs to a multi-order `knitting_grns`): delete-test → reverse (the
     `knitting_receipt_delete` body) → post (the `knitting_receipt_post` body) → same code/id
     where possible. `revoke all … from public, anon`.
   - Optional SQL twin of "placed kg" only if a DB guard needs it.
2. **App (after raagam-9c releases knitting-service.ts / knitting-editor.tsx and raagam-6d releases
   knit-fabric-grn.tsx):** placed-kg rule in service + actions; editor/list `leftToSend` stop netting
   `back_kg`; Cancel enabled on partly received with the refusal sentence; Fabric Receipt pencil +
   edit mode + lock reason.

## Not done here

No new screens. Party Stock moves (0833) unchanged. Processing (dyeing) receipts untouched.
