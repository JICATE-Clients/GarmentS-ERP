# Rate Confirmation + Knitting Over-Budget Approval — plan

Status (2026-11-17): **D1–D6 LOCKED** by the client spec "Rate Confirmation & Over-Budget Approval
System" — D1 no MD approval on a confirmation · D2 the three Price Confirmation validities · D3 KO
override allowed, amber · **D4 five shade groups: White/Bleach, Light/Pastels, Medium/Brights,
Dark/Extra Dark, Special/Melange**, assigned on the Colour master · D5 Net = Basic × (1 + GST %), budget
compared on Net · D6 both ₹ variance and per-RE margin. **One rule changed from this plan:** an
unbudgeted line counts its WHOLE amount (kg × net) as variance, not zero (spec §3.3).
**Phase 1 BUILT** (0858 `knitting_rate_approval_summary`, `lib/approvals/knitting-rate-cards.ts`,
`components/approvals/knit-rate-sheet.tsx`). The spec's §7 SQL / REST names are mapped onto this repo's
tables (`master_vendors`, `profiles`, `categories`, `config_lookups` fabric_color) and server actions.
**Phase 2 BUILT** (0859 `process_rate_confirmations` / `_lines` — carrying all three modes —
`knitting_confirmed_rates`; Process ▸ Rate Confirmation ▸ Rate Confirmations,
`components/process/rate-confirmation-screen.tsx`, `lib/process/rate-confirmation-*`; the KO fills
Basic Rate from it, refills on a knitter change, amber when overridden). The rate card is
company-wide (no unit), gated by `stores` like every Process screen.
**Phase 3 BUILT, reshaped by the user (2026-11-17):** the rate card prices all three modes (Colour-wise
lists the five shade groups as fixed rows). A dyeing process order line takes its COLOUR from the RE's
PLANNED colours (current Fabric BOM, `order_fabric_bom_lines.color_name`) and its SHADE GROUP picked
on the line ("pick it on the dyeing line") — the dyer's rate for that group fills the line
(0860 `dyeing_confirmed_rates`; 0861 `process_order_lines.color_name / shade_group`). The
colour → shade master of 0860 (`colour_shade_groups` + its screen) was REMOVED the same day ("why
here extra one, remove it, use planned colour").
**Phase 4 BUILT** (0862): a finishing process order line (printing / washing / finishing /
embroidery / other) names its PROCESS; the processor's Process-wise rate fills its Rate
(`process_confirmed_rates`), and the RE's approved budget rate for that process
(`process_budget_rate`, one distinct per-unit rate, narrowed to the line's item) is shown beside it,
red when the Net Rate is above it.
**MD approval extended to dyeing & finishing (0863, user 2026-11-17).** A process order FOR AN RE with a
line whose Net Rate (rate × (1 + the order's GST %)) is above the RE's approved budget rate — or with no
budget rate — cannot be issued (`trg_proc_rate_gate`); Issue sends it to the MD as a `process_rate` run
("Process Rate — default", Purchase Order default's steps). A dyeing line's budget is the RE's dyeing
rate for its colour (`dyeing_budget_rate`); a finishing line's is `process_budget_rate`. The MD's sheet
is Phase 1's (`process_rate_approval_summary`, same json as 0858): per line, ₹ variance, per-RE margin.
A process order for NO RE is general work and is not checked. Tested end to end (rolled back).

Original status: **PLAN, for review — nothing built** (2026-11-17). Source: client spec pasted 2026-11-17
("Rate Confirmation Screen (Category-Wise, Color-Wise, Process-Wise)" and "§6 Knitting Over-Budget
Approval Workflow"). Research: three read-only sweeps of the repo and the live schema the same day.

---

## 0. What already exists (so we build on it, not beside it)

| Thing | Where | State |
|---|---|---|
| Vendor price confirmation **for purchased items** — vendor, validity (this order / until a date / until further notice), budget · quoted · confirmed · previous rate | `0361_price_confirmations.sql`, `lib/purchase/price-confirmation-*.ts`, `/purchase/price-confirmations` | **Live.** The closest model for this screen. Items only — no processes. |
| Process RFQ & "Rate Confirmation" per sales order (`process_rfqs`, `process_rfq_quotes`), rate amendments | `0111`, `0112` | **Dormant** — no code uses them; free-text, per order, FK to the old `vendors` table. |
| Order pricing confirmation (`price_confirmations`, `pc_processes`) | `0330`, `/orders/price-confirmation` | Live, but it is the ORDER's costing (text-keyed), a different job. |
| Process master `processes` — `is_knitting`, `is_dyeing`, `is_print`, `standard_rate` | `0227`, `0557`, `0564`, `0734` | Live. **No flag for compacting / finishing / ironing** (0788 guesses from the name). |
| Vendor ↔ process (`master_vendor_processes`) | `0370` | Live — how a vendor is "a knitter" / "a dyer". **No rate column.** |
| Fabric categories (Single Jersey, 1x1 Rib … are fabric-class `categories`) | `0223`, `0405`, `0409` | Live. Every KO fabric candidate already carries `category_id`. |
| Colour master | `config_lookups` kind `fabric_color` (`0415`) | Name only. **Shade groups were dropped in 0382** and never rebuilt; 0521 records the client's "dark colours dye at a higher rate" as deliberately not built — this spec now asks for it. |
| KO Basic Rate | `knitting-editor.tsx` `pickFabric()` | **Typed by hand**; nothing defaults it. |
| Process orders (dyeing etc.) | `/stores/process-orders`, `process_order_lines.rate` | Rate typed by hand; process order has **no `process_id`**; Processor picker lists every vendor. |
| Budget process rates | `order_budget_lines` (source `fabric_process`, basis process/fabric/**color**) | Typed by hand on purpose (`rate: null` — "a budget that priced itself is a budget nobody checked"). Not touched by this plan. |
| KO over-budget flag | `0845` `rate_approval` + `knitting_rate_gate` + `knitting_rate` run; `0857` Net Rate (basic + GST) vs budget | **Live** — the trigger and the request already work. |
| What the MD sees for a `knitting_rate` request | `/approvals` inbox | **Only the KO number, who, when.** No rates, no money. The run's `context` is never shown. |
| Reusable approval parts | PO card's "reduces order net profit by ₹X" + "rate vs budget" lines (`poBudgetImpact`); `BudgetTiles` / `MarginTile` (margin X% → Y%, 15 % line) from the Sample → Order matrix; `loadProfitability` (RE profit from its approved budget) | Live. |

---

## PART A — Rate Confirmation screen

### A1. One screen, three ways to price

**Process ▸ Rate Confirmation** — a new sub-module of the Process module, beside Knitting (not inside it:
it serves dyeing and finishing too). Listing → editor, the Price Confirmation shape.

One confirmation = **one vendor, one kind of pricing, a validity**, and its rate lines:

| Kind | Who | A line is priced by | Example |
|---|---|---|---|
| **Category-wise** | a knitter | fabric **category** (structure) | Single Jersey ₹9.00/kg · Derby Rib ₹10.50/kg |
| **Colour-wise** | a dyer | **shade group** — irrespective of construction | Light/White ₹32 · Dark/Black/Navy ₹40 /kg |
| **Process-wise** | a finisher | the **process** itself — flat, any fabric, any colour | Compacting ₹4 · Ironing ₹2 /kg |

Header: Vendor (only vendors who do that kind of process — `master_vendor_processes`), Kind, Confirmed On,
**Validity** (copied from Price Confirmation: *this order only* / *until a date* / *until further notice*),
Remarks. Lines: the key (category / shade group / process), **Basic Rate**, **GST %**, **Net Rate**
(computed, as on the KO), UOM (kg), and — read-only — the **previous confirmed rate** for the same vendor
and key, so a rise is visible.

A later confirmation for the same vendor + key **supersedes** the earlier one from its date (a revision is
how a rate changes — the dated-master exemption in AGENTS.md "Duplicates").

### A2. Data (one migration)

- `process_rate_confirmations` — header (vendor → `master_vendors`, kind `category|shade|process`,
  confirmed_on, applicability, valid_until, sales_order_id when "this order only", remarks, location,
  created_by/at). Code series `PRC-…` is taken (knitting receipts) → **`RTC/26-27/0001`**.
- `process_rate_confirmation_lines` — exactly one of `category_id` / `shade_group_id` / `process_id`
  (a check constraint per kind), basic_rate, gst_rate_pct, uom; unique per confirmation + key.
- **`shade_groups`** master (Light/White · Medium · Dark/Black/Navy — the client's words; editable) and a
  `shade_group_id` on the colour master (`config_lookups` fabric_color) so each colour belongs to a group.
- **Process kind for finishing** — an `is_finishing` flag (compacting, ironing, raising…) on `processes`, so
  "Process-wise" lists the right processes instead of guessing from names (0788 does `like '%compact%'`).
- `confirmed_process_rate(vendor, kind, key, on_date, sales_order)` → the line in force (latest confirmed,
  valid on that date, this-order lines winning for their order). One function; every consumer reads it.
- **The dormant 0111/0112 tables are left alone** (not revived — per order, free text, old vendor FK) and
  noted for a later drop.

### A3. Where a confirmed rate is used

1. **Knitting Order** — picking a fabric fills **Basic Rate** from the knitter's confirmed rate for that
   fabric's category (and refills when the Knitter changes, for rows not typed over). Under the cell:
   "Confirmed ₹9.00 (RTC/…/0003)". A typed rate that differs reads amber. *(see decision D3)*
2. **Process orders (dyeing / finishing)** — phase 4: the form gains the process and, for dyeing, the
   colour; the line rate then defaults from the dyer's shade-group rate or the finisher's process rate.
   This needs `process_id` on process orders (today it has only a free `process_type`).
3. **Not the Order Budget.** Budget rates stay typed by hand, as the budget module decided deliberately.
   The budget may *show* the confirmed rate as a hint (`lastRateFor` already does this for history).

---

## PART B — Knitting over-budget approval: what the approver sees

The trigger is already live (0845 / 0857): a Net Rate above the RE's budget Knitting rate — or no budget
rate — makes Issue send the KO to the MD as **Pending Rate Approval**. What is missing is the screen.

### B1. The approval sheet for a `knitting_rate` request

```
KO/26-27/0004 · ROJA FAB · raised by Thirugnanam P, 17/11/2026          [Approve] [Reject]

  Fabric                      RE              Program   Budget   Requested   +/kg    Cost variance
  SOLID SINGLE JERSEY 34s     HO/RE/26-27/13   500 kg   ₹10.00    ₹10.50    +0.50      + ₹250.00
  DERBY RIB 30s               HO/RE/26-27/13   300 kg   ₹12.00    ₹12.60    +0.60      + ₹180.00
                                                                   Total cost variance  + ₹430.00

  Approving this reduces HO/RE/26-27/13's budgeted profit by ₹430.00
  Margin  18.4 %  →  18.1 %   (−0.3 pts)     [ring: 15 % target line]
```

- **Rates are the Net Rate (basic + GST)** on both sides — the basis the check already uses (0857).
  Basic and GST show under the requested rate.
- **Cost variance** = (Requested − Budget) × Program Qty, per line; summed per RE and for the KO.
- **Margin** per RE from its latest approved budget (`loadProfitability`): profit − variance over sales.
  Drawn with the existing `MarginTile` / `BudgetTiles` (the Sample → Order "X % → Y %" tiles), and the PO
  card's red "reduces order net profit by ₹X" box. **No new chart components.**
- A KO whose fabrics come from **several REs** (0836) shows one margin row per RE.
- **No baseline → said, not invented**: a line whose RE has no approved budget (or a colour-basis budget
  with two rates for the fabric) reads "No approved budget rate" and its margin row reads "Cannot be
  computed — no approved budget"; the rupee total counts only lines that have a baseline.
- **One budget covering several orders** cannot be split per RE (`loadProfitability` refuses it): show the
  rupee impact, and say the margin is shown for the whole budget instead.
- Phone (`approvals-phone-view.tsx`): the card face reads "Knitting rate · +₹430 · margin −0.3 pts".
- The approver's **reject reason** goes back to the KO banner (already: `rate_approval_note`).

### B2. Data fixes it needs

- `knitting_rate_lines` returns **`programmed_kg` and the line's `sales_order_id`** (today it does not).
- An **approver-side reader** without the unit filter — today `knitting_rate_lines` returns nothing to an
  MD whose current unit is not the KO's. A `SECURITY DEFINER` reader allowed to whoever holds the open
  approval step for that KO (the same gate `approval_my_queue` uses).
- **Live, not a frozen copy.** A KO cannot be saved while its rate is with the MD (0845 refuses it), so
  the requested rates cannot drift. The budget can; the sheet therefore shows the budget **as approved
  now**, which is the figure the decision must protect.

### B3. Wiring (no registry exists — each workflow is wired by hand)

`app/(app)/approvals/page.tsx` gains a `koRateCards` loader (an enrichment: failing returns `{}`, never
blocks the inbox); `approvals-inbox-screen.tsx` a `knitting_rate` branch in the decision sheet;
`approvals-phone-view.tsx` a `faceOf` / `familyOf` entry; `PAGE_NAME` a label; `notify.ts` a message that
names the KO and the variance.

---

## Phases

| # | What | Size | Depends on |
|---|---|---|---|
| **1** | **Approval impact sheet** (Part B) — the lines, variance, margin per RE, phone face | small–medium | nothing; trigger is live |
| **2** | **Rate Confirmation — Category-wise** + shade-group/finishing masters' tables, the lookup function, KO Basic Rate default | medium | — |
| **3** | **Colour-wise** — shade groups master, colour → group mapping, dyer confirmations | small–medium | 2 |
| **4** | **Process-wise** + process orders use confirmed rates (`process_id` on process orders, colour on dyeing lines) | medium | 2, 3 |

Phase 1 can be built now and alone. Each phase ends with `npm run build:check` green and `check:nav`
listing the new sub-module.

---

## Decisions for the client / user

- **D1. Does a Rate Confirmation itself need approval?** (a) No — it is the purchase team's record;
  the KO's budget check still catches an over-budget rate. (b) MD approves a confirmation whose rate is
  above the budget rates in force. *Recommended (a): the over-budget gate already sits on the KO, where
  the order and its margin are known; a rate card has no order to compare against.*
- **D2. Validity choices** — keep Price Confirmation's three (this order / until a date / until further
  notice)? *Recommended yes — one vocabulary across both confirmation screens.*
- **D3. On the KO, may the operator type a rate different from the confirmed one?** (a) Yes, amber, and
  the budget check decides as today. (b) No — locked to the confirmed rate; change it by a new
  confirmation. *Recommended (a).*
- **D4. Shade groups** — exactly which groups (Light/White · Medium · Dark/Black/Navy?), and who maps each
  colour to its group (Master Data ▸ Colour)?
- **D5. GST on the confirmation** — Basic + GST % per line (Net computed), as the KO now does?
  *Recommended yes.*
- **D6. The approval sheet's margin** — margin per RE from the approved budget, as above, or only the
  rupee variance? *Recommended per-RE margin — it is what the spec asks ("impacting the order profit
  margin").*

---

## PHASE 5 — Lock a used rate card; change it by Revision (REV-01, REV-02 …)

Status: **PLAN, decisions LOCKED 2026-11-19 (user): R1 (a) order gate decides · R2 (a) a sent DC locks ·
R3 (a) Effective From today or later.** Step 4 (revision approval) is therefore NOT built. Source: client
note pasted 2026-11-19 ("Category Rate Locking & Revision Rules").

### 5.0 What is true today (read from the code and the live schema, 2026-11-19)

| Fact | Consequence for this phase |
|---|---|
| A KO / processing line **copies** the rate number (`process_order_knit_fabrics.rate_per_kg`, `process_order_lines.rate`) | Past DCs are *already* pinned to the old rate — editing a card never re-prices them. |
| The copy keeps **no link** to the confirmation line it came from | "DC usage count" cannot be answered. **The link is the first thing to build.** |
| `saveRateConfirmation` rewrites a card by **deleting every line and inserting them again** | Once documents link to lines, that save would orphan the links — the editor must stop doing it on a used card. |
| The lookups (`knitting_ / dyeing_ / process_confirmed_rates`) take the latest card by Confirmed On, then entry | A revision dated from its effective date is picked up by **new** documents with no change to the lookups. |
| D1 (client, locked 2026-11-17): a confirmation needs no MD approval; the over-budget gate sits on the **order** at Issue (0845 KO, 0863 dyeing/finishing) | The spec's "revision above budget → MD" is already enforced at Issue for every order that uses it. See decision R1. |
| 3 cards exist (RTC/26-27/0001–0003, all 18/11) | Backfill is small; see 5.2. |

**Why lock at all, if rates are copied?** Because the card is the record of *what was agreed*. Edit it after a
DC went out and the DC's ₹ no longer matches any card — the audit trail ("this DC was billed at the rate
confirmed on RTC/…/0001") is gone, and so is the "previous rate" the screen shows to make a rise visible.

### 5.1 The rule

- A confirmation is **in use** once any of its lines is linked from a line of an order that has a **sent DC**
  (status not draft / cancelled). That is the spec's "DC Usage Count > 0".
- In use → **read-only**: no change to vendor, mode, validity, RE, dates or any line; no delete. Remarks stay
  editable (they price nothing).
- To change a rate on a card in use → **Revise**: a new card `RTC/26-27/0001-REV-01` copied from it, with
  its own **Effective From** date; the operator edits the rates and saves. The original is untouched.
- **New** KOs / deliveries pick the revision from its effective date (the lookups already do this). **Past**
  ones keep the rate they copied, and their link still points at the original line.
- Not in use → edited directly, as today.

### 5.2 Data (one migration)

1. **The link.** `rate_line_id uuid references process_rate_confirmation_lines(id)` on
   `process_order_knit_fabrics` and `process_order_lines`. Set when the rate is filled from a card; cleared
   when the operator types over it (D3's amber override = not from the card).
2. **The lookups return the line id.** `knitting_ / dyeing_ / process_confirmed_rates` gain `line_id` (a
   return-type change → drop and re-create from the live bodies; grants re-applied).
3. **Revision columns** on `process_rate_confirmations`: `revision_of uuid` (the ROOT card), `rev_no int`
   (0 = original), `superseded_at`. Code: root code + `-REV-01`. `confirmed_on` IS the effective-from date.
4. **`rate_confirmation_usage(id)`** → the DC codes standing on a card (for the banner and the refusal).
5. **The lock is a trigger**, not only the screen: `refuse_used_rate_confirmation` on UPDATE / DELETE of the
   header (any column but remarks) and of its lines — "RTC/26-27/0001 is used on DC-0021, DC-0024 — revise
   it instead". Same reason as every lock in this repo: data-io, a stale tab or a second window must be
   refused too.
6. **`rate_confirmation_revise(id, effective_from)`** — copies header + lines as REV-n+1 in one call, returns
   the new id. Effective From may not be before the card it revises.
7. **Backfill**, honest only: link an existing order line to a card line only where vendor + key + rate match
   the card that was in force on the order's date. Anything else stays unlinked (unknown, not guessed).

### 5.3 Screens

- **Rate Confirmation list**: a **Rev** column (`—`, REV-01 …) and a **Used on** count; the pencil and bin
  GREYED with the reason on a card in use (AGENTS.md "Row actions"), and a **Revise** icon beside them.
- **Rate Confirmation editor** on a card in use: read-only, banner "Used on DC-0021, DC-0024 — rates are
  locked. **Revise** to change them." Revise opens the copy with Effective From = today.
- A revision's editor shows each line's **rate on the card it revises** beside the new one (the existing
  "previous rate" slot), so a rise reads at a glance.
- **KO editor / Processing Delivery editor**: the fill records `rate_line_id`; the "Confirmed ₹9.00
  (RTC/…)" note names the revision when it came from one.

### 5.4 Steps

| # | What | Size |
|---|---|---|
| 1 | **BUILT 2026-11-19 (0875)** — link column, DERIVED by trigger (not passed by the editors: three SQL writers + data-io set these rates, and a link each must remember is one they forget). Rule = the screens' fill rule: the card line in force for vendor + key (+ this-order RE first) whose Basic Rate equals the line's rate; typed over → null. Recomputed only when rate / key / RE / vendor change, so a later revision never re-points an old line. Backfill: KO/26-27/0001 → RTC/0001, PROC-0011 → RTC/0003; PROC-0012/0013 have no process-wise card → unlinked | done |
| 2 | **BUILT 2026-11-19 (0876)** — `rate_confirmation_usage(_all)`, lock triggers on header + lines (remarks-only passes), `rate_confirmation_save` updates lines IN PLACE by key | done |
| 3 | **BUILT 2026-11-19 (0876 + rate-confirmation-screen.tsx)** — `rate_confirmation_revise` → `<root>-REV-nn`; Rev / Used on columns, greyed pencil + bin, Revise sheet, read-only locked editor with banner, "Revised From" rates. Remarks on a used card are read-only on screen (the DB would allow them) | done |
| 4 | Revision approval — only if R1 = (b) | medium |

Each step ends with `npm run build:check` green and the lock tested by being made to FAIL first (edit a
used card through SQL → refused).

### 5.5 Decisions

- **R1. Does a revision above budget need the MD before it becomes active?** (a) **No — the order gate
  decides**, as today: a new KO / delivery whose rate (from the revision) is above its RE's budget is sent
  to the MD at Issue (0845 / 0863). A card has no RE to compare against, so this is the only place the
  margin is known (keeps D1). (b) Yes — a revision that raises any rate is "Pending MD" and the lookups skip
  it until approved; the order gate still runs too (two approvals for one rise). *Recommended (a).*
- **R2. What counts as "used"?** (a) **A sent DC** — the spec's words; a KO issued but not yet sent can still
  be re-priced on the KO itself. (b) Any order past draft. *Recommended (a).*
- **R3. Effective From** — (a) **today or later only**; (b) may be backdated to the revised card's date.
  *Recommended (a): a backdated revision would change which rate a back-dated new order picks, silently.*
