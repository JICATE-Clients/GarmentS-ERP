# T&A Hub (2026-11-25)

The client's T&A review asked for five things:
- one place for every milestone;
- system dates;
- a capacity alert;
- one-click Done / Delayed with a reason;
- no order moving on without a T&A.

Built as **Orders ▸ Order Management ▸ T&A Hub** (`/orders/ta-hub`).

## What it reads (nothing is copied)
| Group | Source |
|---|---|
| Office | `order_work_flow_milestones` (0607), trigger-stamped |
| Order & production | `garment_order_amendment_ta_activities` (the Order Entry ladder) |
| Buyer approvals | `garment_order_amendment_ta_approvals` |
| Fabric 6–11 | `getFabricTa` grouped ladder (document-derived) |
| Trims 12–17 | `getTrimTa` → `summariseByClass` (document-derived) |

## Decisions (user, 2026-11-25)
- **Capacity:** each sewing line has a `pcs_per_day` (0938).
  - A unit's capacity is the sum of its lines.
  - Each open order's SEW window spreads its quantity over the window's working days.
  - A day loaded past capacity flags every order sewing on it.
  - A unit with no figures never alerts.
  - Figures are set from the hub's "Line capacity" sheet.
- ~~**The tabs stay.**~~ Reversed 2026-11-26, see "T&A is entered on the hub" below.
- **Gate at budget submit:**
  - `taSubmitProblem` refuses a budget whose order has no T&A ladder rows.
  - Order save is NOT held; that stays advisory since 2026-08-31.
- **Delayed:** asks for a revised date (after planned, not past) and a reason: Staff, Buyer, Material supplier or Line capacity. A note is optional.
  - Later milestones in the same chain move by the same number of working days.
  - This is the "Expected" column. Planned dates are never rewritten.
  - A step that recovers brings the chain back to plan.

## T&A is entered on the hub (user, 2026-11-26)
"We need to enter all the T&A in the separate T&A hub, not inside the entries" (screenshot 4343). This reverses the 25 Nov meeting's "don't touch the entry screens yet".
- **An open order has four tabs** (`?open=<id>&tab=`):
  - All milestones: the read-across, Done / Delayed.
  - Order T&A: Work Flow · Activity · Approval. This is Order Entry's own T&A section, embedded with `taOnly` and never copied.
  - Fabric: `FabricTaTab`, steps 6–11.
  - Trims: `TrimTaSection`, steps 12–17.
- **Save T&A** = `saveOrderTa` (lib/orders/amendments/actions.ts).
  - It writes only the two T&A tables, through the same `taActivityRows` / `taApprovalRows` merge, so completions survive by `row_uid`.
  - T&A is outside the approval lock (0576), so it saves on approved and amending orders. Order Entry's Save never could.
  - The PP-approval mode is a header column: written only when the order is writable, and its control is disabled otherwise.
- **The entry screens point here.** Order Entry, Fabric BOM and Material BOM keep their T&A rail row, showing one line and a link to this order's hub tab (`TaHubPointer`).
- **Order Entry's Save no longer rewrites T&A** once a ladder exists (`writeChildren(…, "if-empty")`). A stale Order Entry tab would otherwise wipe what was entered on the hub.
  - A NEW order still stores the buyer's template on its first save (client guide O6).

## Departures from the client's proposal
- **No new `order_time_action_plans` table.** The milestones already live in five places; a sixth copy would drift.
  - Delays live in `order_ta_delays` (0938), keyed by order + source + milestone key.
  - They are kept out of the ladder table because the order save deletes and re-inserts the ladder rows.
- **Not built:**
  - SMV / operator-based capacity;
  - line-by-line allocation;
  - per-process supplier lead times (the `processes` table has no lead days);
  - auto-adding route steps (KNIT / DYE) to the ladder.
- **Done in the hub only for order-ladder rows.** The other groups are completed by their own documents or screens (POs, GRNs, DCs, TA Followup, Work Flow triggers), and the hub links to them.
- **Holidays:** the holiday master is used for the hub's projection. The ladder's stored planned dates are still Sunday-only, as the order save computes them (a separate change).

## Checks
- `npx --yes tsx scripts/check-ta-hub.mts`: 28 vectors. They were made to fail first (3 mutations caught).
- The `check:ta-hub` npm script is not yet added to `package.json`.
