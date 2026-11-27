# AI-assisted Sample Costing: implementation plan

Status: **plan agreed 2026-11-27** (user: order A → C → B → D, "write this up as a plan page first").

- **Part A: built** (uncommitted). It needs `ANTHROPIC_API_KEY` on the deployment to read.
- **Part C: rate alerts built** (0944). The loss warning waits for D.
- **Part B: target panel built** (no AI needed; `check:target-levers`).
- **Part D: audited.** One gap fixed (Direct costings in Fabric BOM fill); one known limit noted.

This plan builds on three things already in Raagam:

- **Upload Buyer PO** (`lib/orders/po-import/`, `doc/order/digitalisation-plan.md` §2) already sends a buyer's PDF or image to Claude and gets back a checked, structured draft.
- **The Direct costing** (0941 `cost_sheets.costing_mode`) is one screen of typed values: grams per size, one Price / Kg per fabric, CMT, trims and overheads. It is the natural target for a pre-filled draft.
- **Style files** (`sample_style_files`) already hold each style's tech pack and garment images, uploaded on Sample Entry or from the costing's Files button.

The rules every part keeps:

- **AI fills a DRAFT, never a saved record.** Nothing is written until the merchandiser presses Save. Every value it fills can be overwritten.
- **It never overwrites what a person typed.** It fills blank cells only. A cell that already has a value is left alone and listed as "kept yours".
- **Every Claude call is logged** in `ai_usage` (0942) through `recordAiUsage`, because the client is billed from that log.
- **No AI on the keystroke path.** Rate alerts (C) and target balancing (B) are arithmetic over the company's own data, so they are instant and cost nothing per use.
- **One project only:** Supabase `xcidbfgujrxginrgvbjw`.

---

## Part A: tech pack → costing draft

**Goal:** on a new costing, one click reads the style's tech pack and fills the components' grams, the trims with their consumption, and the embellishments. The merchandiser checks the figures and saves. This replaces typing the whole sheet.

### UI entry point

- On the costing header row, beside **Files**: a **Read tech pack** button (sparkle icon), shown only while the sheet can be edited and a Style is picked.
- It opens a small panel listing the style's files that can be read (PDF, JPG, PNG, WEBP). The Tech Pack is pre-selected; the garment image comes second. **Add file** is there too, the same control as the Files panel.
- **Read** shows a spinner (a long PDF can take up to a minute). Then the panel shows what was found, in three groups:
  - **Filled:** the grams, trims and processes written into the sheet.
  - **Kept yours:** cells that already had a value, and so were left alone.
  - **Not matched:** names in the tech pack with no master to match, for example "Woven label 2×5 cm". These are listed, never invented as master rows.
- The sheet behind the panel already shows the filled figures. Price build and the FOB update as usual. **Save** is the merchandiser's.

### API flow

1. `POST /api/sales/costing-read` `{ styleId, storagePath }`. It is a route, not a server action, for the same reason as the PO reader: a read can take most of a minute, and server actions queue behind each other.
2. `lib/sales/costing-read/service.ts`:
   - checks `sales:edit`;
   - checks that the path is one of that style's `sample_style_files` rows;
   - downloads the file from `sample-docs` with the session client, so the bucket policies apply;
   - sends it to Claude through `request.ts` / `anthropic.ts`, which copy the PO reader: same model, structured output against the Zod schema below, `never throws`, a "not set up" answer when `ANTHROPIC_API_KEY` is missing;
   - logs usage as feature `costing_read`.
3. The browser applies the answer to its unsaved draft with `applyTechPack(draft, extract, options)` (`lib/sales/costing-read/apply.ts`). It is a pure function, so it is tested without the API by `scripts/check-costing-read.mts`.

### Schema (what Claude returns)

```ts
techPackSchema = {
  style_name: string | null,
  sizes: string[],                         // the size run printed, e.g. ["S","M","L","XL"]
  components: [{                           // a panel / part of the garment
    name: string,                          // "Front body", "Sleeve", "Hood lining"
    fabric: string | null,                 // as printed: "Single jersey 180 GSM"
    gsm: number | null,
    grams: number | null,                  // one weight for every size, when that is what is printed
    grams_by_size: [{ size: string, grams: number }],   // when it is size-wise
  }],
  trims: [{ name: string, qty_per_garment: number | null, unit: string | null }],
  processes: [{ name: string, kind: "embellishment" | "cmt" }],   // print, embroidery, wash…
  rates: [{ what: string, rate: number, unit: string | null }],    // only when the document prints a price
  uncertain: string[],                     // paths the reader is not sure of
  notes: string | null,
}
```

### How names are matched (apply.ts)

- **Components** match `options.components` with the PO reader's `normName` / `coreName`. A matched component gets a weight row. Its fabric is the style's fabric of that structure when one matches, else the row is left for the merchandiser to pick.
- **Grams:** size-wise when the tech pack prints sizes that match the style's sizes. This switches **Size-wise** on. Otherwise one "All sizes" figure, the average.
- **Trims** match `options.trims` (the item master). The quantity goes in as consumption, and the rate stays blank.
- **Processes** match `options.garmentProcesses` by name and kind, and become CMT or embellishment lines on the piece. A master's `standard_rate` fills the rate, as it does when the line is picked by hand.
- **Printed rates** fill a matching blank rate only. They never overwrite one.

### Database

- **0943** widens `ai_usage.feature` to allow `costing_read`. The file and the `AiFeature` type belong to the 0942 AI-billing work. It is a one-line addition, made in the same change.
- No new table: the extract is not stored. The filled draft is what gets saved, through the normal Save.

### Done when

- [ ] Read tech pack on a new Direct costing fills grams, trims and processes, and the Price build follows.
- [ ] A cell already typed is never changed, and is listed under "Kept yours".
- [ ] With no API key the button says the reader is not set up, and nothing else breaks.
- [ ] `ai_usage` gets one `costing_read` row per read.
- [ ] `check:costing-read` passes: the matching vectors, size-wise vs all-sizes, and never overwriting.

---

## Part C: historical rate alerts

> **Built 2026-11-27:**
> - 0944 `costing_rate_benchmarks` is security invoker, because `cost_sheets` has no unit, so it reads through the caller's own RLS. It is revoked from public and anon.
> - `lib/sales/sample-costing/benchmarks.ts` holds `benchAlert`. `getRateBenchmarks` is the server action.
> - The amber `rateHint` appears under five rate boxes: the Direct Price / Kg, the Calculated direct rate, the process rate, the trim rate and the trim pack price (per unit).
> - `npm run check:rate-alerts` was seen failing first.
> - The unit scoping described below was dropped, because the table has no unit.

**Goal:** while a rate is typed, say quietly when it is far from what this company usually pays, before a low-ball quote goes out.

- **Data:** one SQL function, `costing_rate_benchmarks(p_kind, p_ids uuid[])`. It returns the median, minimum, maximum, latest and count of past rates per fabric (Price / Kg), trim item, garment process and CMT operation. It reads saved sample costings from the last 12 months, excluding drafts. It is `SECURITY DEFINER`, scoped to the caller's unit (`current_location()`) and revoked from `anon` (AGENTS.md "Function grants").
- **UI:** an amber line under the rate when it is more than 25 % below or above the median of at least 3 past costings, for example "Usual ₹ 480 – 560 (12 costings, last ₹ 529)". It is advisory: it never holds the cursor and never blocks Save.
- **Loss warning:** a second line, "Costed at this rate on HOODY-4, which closed 6 % under budget". It needs the sample-to-order link (D) to know which costings became orders, so it ships after D's audit.

## Part B: reaching the buyer's target

> **Built 2026-11-27:**
> - `lib/sales/sample-costing/target-levers.ts` holds `targetLevers`. It shares `targetBasis` with `solveTarget` in `calc.ts`.
> - The amber `tgt-panel` shows above the Cost & Quote / Direct tables while the calculated FOB is above the buyer's target.
> - Margin and rejection carry a Try. Fabric ₹/kg, fabric grams, CMT and trims are shown as the size of the change.
> - `npm run check:target-levers` applies each lever to `costingSummary` and asserts the FOB lands on the target. It was seen failing first.

**Goal:** when the quote is above the buyer's target, show what it would take to meet it.

- **A panel under the FOB card,** only while Quoted FOB is above Buyer target. Each lever is worked out with the costing's own formulas:
  - margin down by how many points;
  - fabric ₹/kg down by how much;
  - grams down by what %;
  - wastage / rejection down by how many points;
  - the CMT rate change needed.
- Each lever is shown alone, not combined, with a **Try** link that puts the value in the field. The merchandiser can still undo it.
- No AI is needed for the numbers. A one-sentence summary from Claude can come later, if wanted.

## Part D: sample costing → bulk budget

> **Audit 2026-11-27: already built (0850 / 0851, 2026-11-16):**
> - **Order Entry** ▸ style line ▸ Fetch from Approved Sample: stores `sample_cost_sheet_id` and pre-fills blank fields (`lib/orders/sample-link/service.ts`).
> - **Material BOM** ▸ Fill from Approved Sample: every trim that names a material, with its consumption (`bom-fill.ts`).
> - **Fabric BOM** ▸ Fill from Approved Sample: panels, grams per size, measurements and the process route (`fabric-bom-fill.ts`).
> - **Order Budget:** blank rates are filled from the sample and marked "from sample". A typed rate, a BOM's rate or an approved rate is never touched (`rates.ts`).
> - **Budget approval:** the MD sees Sample Quote vs Order Budget by cost head (`baseline-calc.ts`).
>
> **Gap found and fixed:** a **Direct** costing (0941) marks every fabric `is_direct` so it is priced by the typed ₹/kg. The Fabric BOM fill read that flag as "bought as a finished roll", and told the planner to add a purchase step to fabric knitted in-house. The fill now reads the costing's mode. A Direct costing's fabric gets "priced as one ₹/kg on a Direct costing, so the sample has no route for it". Vectors 6i–6k in `check:sample-fabric-fill` were seen failing first.
>
> **Known limit, left as is:** the MD comparison files a Direct costing's whole fabric figure under the Fabric head, because one all-in ₹/kg cannot be split into yarn and knitting / dyeing. The total is right, but the Fabric and Process heads read differently from the budget's split. Budget rate defaults behave the same way: a Direct costing offers its ₹/kg only to a purchased-fabric line, and leaves yarn and knitting lines blank (`rates.ts` abstains on a figure in another unit).


**Goal:** make sure an approved sample costing flows into the order's budget with one review step.

- **Audit first:** what 0850/0851 (`lib/orders/sample-link/`) already carry from the costing into the order's BOM, rates and budget baseline. Then list what still has to be typed.
- **Then close the gaps found,** and add a "From sample costing CST/…" note on the budget lines it filled, so the MD can see where each figure came from.

---

## Order of work

| Step | What | Size |
|---|---|---|
| A | Tech pack reader → Direct draft | Largest: route, Claude request, apply + check script, panel, 0943 |
| C | Rate benchmarks + alerts | One SQL function + one hint line per rate field |
| B | Target panel | Screen only, using existing formulas |
| D | Costing → budget audit + gap fixes | Audit first, then size the fixes |

---

## Next: making the readers harder to fool (research, 2026-11-27)

Studied from the public pages of procol.ai ("Clara" agents for procurement), with Peakflo, Spendflo and V7 for detail.

**What procol.ai's own pages say:**
- Fields the agent is unsure of, and any mismatches, are **sent to a reviewer, not guessed**.
- Every invoice is matched against the PO, the GRN and the vendor's history.
- Budgets have soft limits and hard stops.
- Every approval and edit is logged.
- Pilots start with people checking results; automation widens only as it proves itself.
- Their pages do not describe how the agents themselves are prompted.

**What the other vendors add:** a confidence score per match, price-variance bands (pass, approve, escalate), learning from approvers' corrections, and linking each extracted value to the exact spot in the source document.

**Our readers already:**
- fill a draft and never save it;
- never overwrite a typed value;
- match names to masters, and list what doesn't match instead of inventing it;
- list `uncertain` fields;
- log every call.

**Proposed next steps, in order of value:**

| # | Step | Improves |
|---|---|---|
| 1 | **Unsure fields in amber.** Show the reader's `uncertain` paths on the filled cells, and let Save ask for a confirmation tick on each. | PO reader, tech pack reader |
| 2 | **Cross-check the totals.** PO: line qty × rate = amount, lines add up to the printed total, sizes add up to the style qty. Tech pack: component grams add up to the stated garment weight. A failed check is a named exception, never a silent fix. | PO reader, tech pack reader |
| 3 | **Learn names from corrections.** When a merchandiser maps an unmatched name ("SJ 160 GSM" → SINGLE JERSEY), save it as an alias per customer, and use it on the next read. | PO reader, tech pack reader |
| 4 | **Show where each value came from.** Ask the reader for the page or snippet of each value, and show it on hover. | PO reader, tech pack reader |
| 5 | **Banded rate alerts.** Within ±10 % passes; ±10–25 % asks for a short reason on Save; beyond 25 % needs it. A first-time item with no history is flagged for a look. | Rate alerts |
| 6 | **A per-read record.** Store the document, the reader's answer and the merchandiser's changes, to measure how often a read needed no correction. | All |

---

## Trained on a real tech pack (2026-11-27)

The user's sample: **1000143743 CLCC327 RAMONE TS L** (AARSAN AMERICAS LLC, a buyer PLM export, 14 pages: cover, Design BOM by section, construction, label placement, artwork, graded measurements). The PDF is the buyer's confidential document and is **not** in the repo. `scripts/fixtures/tech-pack-clcc327.json` holds what a correct read returns.

**What the document showed, and what changed:**

| Finding | Change |
|---|---|
| The BOM prints Weight/unit, Yield and Price as **0.00 / $0.0** everywhere: empty template cells | Prompt: a 0 is "not printed", never a value. `applyTechPack` also ignores a zero weight, quantity or price. |
| No consumption anywhere; a full **graded size chart** (inches, sample M) instead | The reader copies the chart. `estimate.ts` works the grams out with the formula (L + Tol) × (W + Tol) × GSM ÷ 10,000: body = 2 panels + 2 sleeves; neck rib folded; Tol = 2.5 cm. Every line says ESTIMATED and shows its working. |
| The buyer's part names (MAIN BODY, RIB 1X1, BNT AND HALF MOON) aren't ours | The reader gives each component a **role**. `vocab.ts` maps role → our masters (body → ALL BODY, neck_rib → NECK, neck_tape → NECK TAPE). |
| Our component masters keep their name in `short_name`, with the description blank | Matching uses short name when the description is blank. Before this, it matched nothing. |
| CARE LABEL vs our "LABEL / WASHCARE LABEL"; MAIN LABEL fits 3 of our label items | Word matching with trade synonyms (CARE → WASHCARE, PRINT → PRINTING…). Several fits are listed as candidates, never guessed. |
| GSM printed as a range (310–320) | Read as the midpoint and flagged as uncertain. |
| Artwork shown, technique not stated | Kept as "ARTWORK (technique not stated)". Never turned into screen print. |
| Construction notes (coverstitch, chainstitch tape) | Kept as notes "for the CMT rate". Our CMT masters are factory operations, not stitch types. |
| The header says CLCC327; the artwork page says CLCC227 | The reader reports contradictions in `notes`. They show first, under **Check**, with the wrong-file check (tech pack product vs the costing's style) and the reader's unsure fields. |

**Measured on the fixture** (`npm run check:costing-read`, §2, seen failing first): MAIN BODY → ALL BODY at 252 / 284 / 317 / 351 g for S / M / L / XL. RIB → NECK at 12.6 g. Not one 0 g value. The wrong style is caught.

**Training loop:** `ANTHROPIC_API_KEY=… npx tsx scripts/try-tech-pack.mts <tech pack> scripts/fixtures/tech-pack-clcc327.json` sends the real PDF to Claude, scores the answer against the fixture, and writes it next to the file. For each new buyer format: add a fixture, run, fix `request.ts` / `vocab.ts`, run again.

### Second tech pack: 1000143660 TSE327 WDY SS PRM T (youth tee, 19 pages, 2026-11-27)

Same buyer PLM format, with the same 0.00 template cells. Six new lessons (fixture `scripts/fixtures/tech-pack-tse327.json`, checks §3 in `check:costing-read`, each seen failing first):

| Finding | Change |
|---|---|
| One BOM line names two parts ("Main Body, BNT") | Prompt: return one component per part. BNT is its own NECK TAPE and doesn't get the body's weight. |
| Sleeve length "FROM CB NECK – 3PT" (13.5″ at 7/8) | New kind `sleeve_length_cb`. The sleeve = that length − ½ across-shoulder (7.0″). Without this the body came out at 145.3 g instead of 120.1 g. |
| No bicep on the chart | New kind `armhole`. The sleeve is 2 × armhole wide. |
| Youth sizes 2 … 13/14 vs our 5/6YRS, 7/8YRS | `sizeMatchKey` drops YRS / YR / Y. Without it, no youth size matched at all. |
| "HEAT TRANSFER MAIN LABEL", "PIXAR Copyright label", "Thread" | Prompt: a heat-transfer label is a trim, not a print. Brand words don't block a match (PIXAR COPYRIGHT LABEL → LABEL / COPYRIGHT LABEL). A name that fits nothing gets "closest" suggestions. THREAD fits 4 thread items, so they're listed. |
| Neck rib called "Neck Band", with a "NECK BAND HEIGHT" point | Already handled by role. Now fixed in a test. |

Result at the sample size 7/8: Main Body → ALL BODY 120.1 g (body + 3-point sleeves); Neck Band → NECK 9.0 g.
