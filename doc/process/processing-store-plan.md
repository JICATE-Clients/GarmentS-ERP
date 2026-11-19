# Processing Store — Opening Stock, Transfer, Adjustment, Return for fabric (plan, 2026-11-19)

Source: the user's pasted brief ("replicate the Purchase Store screens under Processing").
Status: **BUILT 2026-11-19 (0877 applied).** User "go" on P1 shared screens · P2 statuses unchanged · P3 Fabric Returns now, debit note later. Nav: the three shared screens are `external` ↗ cards (a `cardOnly` card cannot cross modules).

## The finding: the four screens already exist on the ONE stock ledger

A copy into `processing_opening_stock` / `processing_stock_transfers` / … tables would be a
second ledger. Stock Statement, FIFO, Processing Delivery's "Process Only Show" and the
knitting flows all read `stock_ledger`, so stock entered on a copy would be invisible to
every one of them. Also, everything below is already in place:

| Brief | Already built | Notes |
|---|---|---|
| Opening stock, RE or GEN STACK | Opening Stock 0801 / 0812: Group RE · IWO · SWO · General | General = owner null (0802), not a "GENSTK" order |
| General→RE, RE→RE, bin→bin, store→store | Stock Transfer 0802–0804, 0809, 0813 | RE→RE needs Remarks (user 2026-11-03) |
| Greige/Dyed stage on transferred stock | `stock_stage_for` (0864) | `transfer_in` reads the stage from the FROM store's lot |
| Increase/Decrease, reason codes, rate untouched | Stock Adjustment 0805 | Moisture · Recount · Damage · Other, at the lot's own rate; stage inherited by lot |
| Rejection DC, Replacement | Delivery Challan (Rejection / Replacement tabs) | |
| Stock usable on a Processing DC at once | Yes, because it is the same ledger | |

## The real gaps for fabric

1. **Opening Stock has no Fabric Stage.** An opening fabric line posts with no stage, so
   0864 calls it **Unstaged**. Dyeing and Compacting both offer it, and Stock Statement
   can't say whether it is greige or dyed. Fix: a **Fabric Stage** column on fabric lines
   (Greige · Dyed · Wash · Print, from `fabric_stage` lookups), required on a fabric line
   and hidden on yarn and trims. Post writes it to `stock_ledger.fabric_stage_id`
   explicitly; the trigger keeps a stated stage.
2. **The stage is not shown when choosing a lot.** Transfer's and Adjustment's lot pickers
   list lot · bin · qty but not Greige/Dyed, so two lots of one fabric look alike. Fix: show
   the stage beside the lot, on screen only.
3. **Adjustment has no "Process Loss" reason.** Add it to the reason list (`stock_adjustment_lines.reason` check).
4. **Unprocessed fabric coming back from a processor has no screen.** Knitting has Yarn
   Returns; processing does not. Today the leftover can only be written off by Close.
   Fix: **Process ▸ Processing ▸ Fabric Returns**. It is chosen against a Processing DC,
   takes back kg still at the processor, and puts it into a store/bin **at the stage it was
   sent at** (greige stays greige, never the process's output stage). It lowers "at
   vendor" in Processing Analysis. Same shape as Knitting Yarn Returns.
5. **Where the operator finds them.** A **Processing Store** group under Process, with
   four cards: Opening Stock, Stock Transfer, Stock Adjustment, Fabric Returns. The first
   three open the SAME Purchase Store screens with Item Class = Fabric pre-picked
   (`cardOnly`, the cross-list rule in AGENTS.md, so no screen gets two sidebar rows).

## Not built, and why

- **QC Pending / On Hold as an opening status.** Opening Stock posts `accepted /
  rejected / replacement`. In this app "Pending QC" is a GRN line not yet inspected,
  and stock being counted for opening has been seen. Adding it would make opening stock
  that no screen can ever pass. (P2)
- **Rejection debit note to a processor.** A Rejection DC exists. A debit note is a
  Payables document, not a store one, so it is left for a separate change. (P3)

## Open decisions

- **P1 — Shared screens with a fabric lens (recommended), or separate copies?** Copies
  mean two Opening Stock screens that can disagree, and a fix made twice.
- **P2 — Opening statuses: keep Accepted / Rejected / Replacement (recommended)**, or
  add On Hold / QC Pending? Those would need an inspect step built for opening stock.
- **P3 — Build Fabric Returns now (recommended). Leave the processor debit note** to
  the Payables work?

## Order of work (after P1–P3)

1. Migration: opening line `fabric_stage_id`, post stamps it, the Process Loss reason,
   and Fabric Returns (return doc + lines + post function; the stage is stated, never derived).
2. Opening Stock editor: the Stage column for fabric lines.
3. Lot pickers on Transfer and Adjustment show the stage.
4. Fabric Returns screen (list, new, view, DC print via the report strip).
5. Nav: Processing Store group + `cardOnly` cards; `check:nav`, `build:check`.
