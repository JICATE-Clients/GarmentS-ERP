# Knitting Reports — plan and what was built (2026-11-19)

Spec: client "Ultra-Pro Knitting Report Module". Sub-module: **Process ▸ Knitting Reports**, each report its own child (user 2026-11-19)
— `/process/knitting-reports/<view>`, hub at `/process/knitting-reports`, permission `stores:view`. Read-only — no migration.

## Decisions
- **Nine screens, one filter toolbar.** Every view is a projection of one grain — the
  Knitting Order FABRIC LINE (`process_order_knit_fabrics`) — so a filter narrows every report alike
  and a KO's Summary row always equals its Detailed lines.
- **The spec's SQL view is not used.** It named tables this app never had (knitting_programs,
  yarn_dc_items, fabric_receipt_items, yarn_rates). Mapped to the real sources:
  | Spec | Real source |
  |---|---|
  | Yarn issued | `dc_line_items.sent_qty` on DCs that have left, via the yarn row's `process_order_line_id` (0832), less yarn moved to another KO (`transferred`) |
  | Fabric received | `knitting_receipt_fabrics.net_kg` (fabric receipts) |
  | Yarn returned / used / written off | `knitting_receipt_yarns` by `kind` |
  | Yarn rate | `stock_ledger` value ÷ qty of the DC's `transfer_out` rows — the lot rate at dispatch |
- **Pending yarn = issued − used − returned − written off**, NOT the spec's issued − (fabric + returned):
  that counts the knitting loss as yarn still lying at the knitter. Same rule as `listYarnAtKnitter`.
- **Loss / gain = yarn used − fabric received**, % of yarn used (negative = gain, 0881 cap).
- **On-time %** (Abstract) = of the knitter's finished orders (Received / Completed) with a delivery
  date, the share whose last fabric receipt is on or before it.
- By-Vendor yarn (0857) is never issued, so it is never valued.

## Views
Operational: Pending Knitting Receipt · Knitting Order Register (drafts + cancelled included) ·
Knitting Cancellation · Pending in Knitting Order. Analytical: Analysis Detailed · Analysis Summary ·
Analysis Abstract. Valuation: Yarn Pending in Knitting by Knitter · by KO / RE.

Filters (spec §5): Knitter, Group Type, Order Type, Buyer → RE No (cascading), Category, Status,
KO Date range, and a search over KO / RE / IWO / knitter / buyer / fabric. Excel / PDF / Print come
from the shared `ReportView` (export gated by `reports:export`).

## Files
`lib/process/knitting-report-types.ts`, `lib/process/knitting-report-service.ts`,
`components/process/knitting-reports.tsx`, `components/process/knitting-report-page.tsx`, `app/(app)/process/knitting-reports/**` (hub + 9 one-line pages), one group in
`lib/nav/module-groups.ts`.

## Not done / open
- No cancellation **reason code** list exists — the free-text `cancel_reason` is shown.
- No yarn rate on record → that line's value is 0 and the strip says how many lines are unvalued.
- Not registered in the Reports module catalog (`lib/reports/catalog.ts`) — lives in Process.
