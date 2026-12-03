<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# GarmentS ERP — what this repo is (STANDING — CRITICAL)

**GarmentS ERP is a COPY of Raagam ERP** (`JICATE-Clients/Raagam-exports`), created
2026-12-02. It shares Raagam's code but has its **own Supabase project, its own
deployment, and its own AI features**. Everything below this section was written
for Raagam and still applies to the code; where it names Raagam's Supabase project
(`xcidbfgujrxginrgvbjw`, "Raagam Roja"), that project is NOT this repo's.

## ONE Supabase project only — GarmentS's own

- **Project ref: `oxgqrffsrrcfahjevwsb`** — given by the user 2026-12-02 and wired
  into `.mcp.json` (Supabase hosted MCP, `project_ref` pinned in the URL, project
  scope). Any other ref appearing in a tool, env file or error is a mistake: STOP.
- **Raagam's project `xcidbfgujrxginrgvbjw` is SCHEMA-READ-ONLY from this repo**
  (user 2026-12-02). It may be read for its SCHEMA ONLY — the catalog, a
  schema-only dump — for the one-time copy into GarmentS and later schema syncs.
  **No data rows, no writes, no keys** (never its service-role key, DB password or
  anon key in any GarmentS file). It is another client's live database; anything
  beyond a schema read — or a tool, env file, doc or error pointing GarmentS's app
  at it — STOP and ask the user.
- **Writes to `oxgqrffsrrcfahjevwsb` go through the PROJECT-scoped `supabase`
  server in `.mcp.json`** (locked to the ref), never the account-wide Supabase
  plugin.
- Every Supabase MCP call names `oxgqrffsrrcfahjevwsb` and nothing else; never
  create, pause, restore, delete or modify any other project; a database write
  (migration, data-changing `execute_sql`, branch merge) needs the user's go-ahead.
- Secrets live in `.env.local` (git-ignored) and in the deployment's settings —
  never in a tracked file. (Raagam tracks an `env.local` with live keys; it was
  removed here on day one.)

## Code flows ONE WAY: Raagam → GarmentS (STANDING)

- `upstream` = Raagam-exports, **fetch only** (`git remote set-url --push upstream
  DISABLED`). `origin` = GarmentS-ERP.
- Take Raagam's work with `git fetch upstream` then merge `upstream/master` into a
  branch here, and open the PR on GarmentS. **Never push to Raagam and never open
  a PR from this repo into Raagam** — GarmentS's AI work must not reach Raagam.
- Each Raagam migration that arrives by merge must ALSO be applied to GarmentS's
  own database (with the user's go-ahead). The file arriving is not the column
  existing.

## AI features are GarmentS-only, and kept apart (STANDING)

- New AI code lives in its own places — `lib/ai/`, `components/ai/`,
  `app/(app)/ai/` — so merges from Raagam rarely touch it. Where a shared Raagam
  screen needs an AI entry point, add ONE small call into those folders rather
  than editing the screen heavily.
- Every AI feature is gated by `aiFeaturesEnabled()` (`lib/ai/feature-flag.ts`,
  env `AI_FEATURES=on`), set only in GarmentS's deployment.
- AI provider keys go in `.env.local` / the deployment settings only.
- **GarmentS-only migrations are numbered from 5000** (`5000_ai_….sql`).
  Raagam's own run below that (0953 on 2026-12-01) and keep growing, so the two
  repos never produce two different files with one number.
- Raagam's existing AI (AI costing, tech-pack reader, AI usage billing) came over
  with the copy. New GarmentS AI is built BESIDE it, not by rewriting it, so
  Raagam's versions still merge in cleanly.

## The app is called Garment ERP, with dummy branding (STANDING)

GarmentS is a demo (user 2026-12-03): no Raagam name, logo or photo where a person can see
it. **After every merge from Raagam run `npm run rebrand`**; `npm run check:brand` (inside
`build:check`) fails if the name is back. It leaves comments, variable names and storage keys
(`raagam-theme`) alone on purpose, so merges stay clean. All artwork is drawn by
`scripts/generate-pwa-icons.mjs` — keep ours if a merge touches `public/brand` or `public/icons`.

# Project conventions

## Hooks above every early return (STANDING)

**A screen that returns early declares EVERY hook above that line.** React counts
hooks by position, so a hook below a branch runs on one render and is skipped on
the next: the component throws "Rendered more hooks than during the previous
render", `app/(app)/error.tsx` swallows the route, and the operator gets "This
screen couldn't load" with no digest and nothing to search for.

`garment-order-screen.tsx` is where this lives — it returns at
`if (mode === "list")` and renders the 19,000-line editor beneath — and it has
now recorded the rule **five times in its own comments, once per occurrence**.
The fifth (2026-09-02) put two `sqOptions` hooks 1,300 lines under the branch and
took `/orders/garment-orders` down in production. A comment written by the last
person to be bitten is not a guard; it is a note the next person reads afterwards.

**ESLint named it correctly every single time** — `react-hooks/rules-of-hooks`,
"React Hook "useState" is called conditionally". Detection was never what was
missing. Three things kept the answer off the screen, and all three are now shut:

- **`next build` does not lint** (Next 16 dropped it) and `npm run build:check`
  is this repo's gate, so the gate and the check had nothing to do with each
  other. `build:check` now runs `check:hooks` first.
- **`npm run lint` was unusable in exactly the state that follows a build.**
  `.next-verify` — the dist dir `build:check` itself writes — was the one
  alternate dist dir missing from `eslint.config.mjs`'s ignores, so a full lint
  died with ENOENT on Next's own cleaned-up output. Two halves of one bug.
- **A full lint is minutes long**, most of it type-aware rules, which is long
  enough to get skipped. `check:hooks` runs that ONE rule with no type
  information, over ~1,280 files, in about 20 seconds.

`npm run check:hooks`, verified by being made to FAIL first against the deployed
2026-09-02 build before being trusted. It is deliberately narrow and is not a
replacement for `npm run lint` — it is the part of it that must never be skipped.

**The fix is always to MOVE the hook up, never to silence the rule.** Where the
hook only memoised a cheap pass over the order's own rows, drop the memo and make
it a plain `const` — `orderStructureIds`, `declaredComboOptions` and `orderVal` in
that file are each a `useMemo` deleted for this reason, and each says so.

## Auto-reload guard (STANDING)

A new deploy reloads the user's tab **automatically and silently** — no banner, no
button (`components/pwa/silent-updater.tsx`). The only thing stopping that reload from
destroying half-typed work is `lib/reload-guard.ts`, so every screen must declare itself:

- Any screen holding editable local state → `useUnsavedGuard(dirty || isPending)`.
  Include `isPending`: a reload landing mid-server-action loses the success toast and
  leaves the user unsure whether the save committed.
- Any hand-rolled overlay (a `fixed inset-0` div rather than `Sheet` / `MasterFullScreen`)
  → `useModalGuard(open)`. The guard's DOM scan only sees `role="dialog"` /
  `aria-modal`, so a bare div is invisible to it.

`Sheet`, `MasterFullScreen`, `SimpleMasterScreen` and `useFormDraft` already register,
so anything built on those is covered without doing anything.

## Tab lands on fields (STANDING)

**Tab moves between FIELDS and nothing else** — not a ✕, not a child row's Remove, not
Save or Cancel. One implementation, `cycleTab` in `lib/focus.ts`, delivered by the single
`document` listener in `components/shell/keyboard-nav-provider.tsx`, so every surface
answers the key identically and a new screen is correct without doing anything.

"A field" is `isFieldLike()` — the same predicate Enter-advance uses, and the same axis
`ROW_FIELDS` (`child-grid.tsx`) declares for the arrows. **All three movement keys read
one definition**, because when they disagreed the disagreement was visible inside a single
grid row: tabbing along it stopped on the Remove ✕ that ↑↓←→ and Enter both stepped over.

That bug is the whole reason this is written down. It was fixed once with `tabIndex={-1}`
on `ChildGrid`'s three layouts (2026-08-01) — and came straight back three days later,
because **~22 screens hand-roll a grid row instead of using `ChildGrid`**. A per-component
fix for a contract-level rule always leaves a remainder. **Never answer a keyboard
complaint with a per-screen or per-component patch**; fix `lib/focus.ts` and the whole app
changes at once.

The actions that left the Tab path each keep a key, and the shortcuts sheet says so:

- **Save** — Enter off the last field, or Ctrl+S.
- **Cancel / close** — Escape, one layer per press.
- **Delete a grid row** — **Ctrl+Del** on any cell (`gridKeyNav`). It drives the row's own
  ✕ with `.click()`, found by `[data-row-remove]` or an `aria-label` starting "Remove", so
  the 22 hand-rolled grids get it without being edited.
- **Add a grid row** — **Enter or Tab off the last row LANDS ON the "+ Add" button, and a
  second Enter is what adds** (client 2026-08-19: "enter key automatically creating the new
  section … instead need to move to that add button, then on that button need to create").
  **This reverses two of the rules above and does so deliberately.** Enter used to add the
  row outright, and the "+ Add" button was deliberately kept OFF the Tab path — so reaching
  the last field and pressing Enter conjured a new block the operator had not asked for,
  and there was no key that reached the button at all. A row now costs two deliberate keys
  instead of one automatic one: an operator entering ten sizes presses Enter twice per
  size, and in exchange nothing is created by a keystroke aimed at moving. Do not
  "optimise" it back without asking.
  The button is a Tab stop via `isRowAdd` (`lib/focus.ts`), which is deliberately NOT
  folded into `isFieldLike` — that predicate means "a value can be typed here" and is read
  by the arrows, `focusFirstField`, `ROW_FIELDS` and both cursor holds; a button joining it
  would put ↑↓←→ on the button and make it holdable. Enter ON the button needs no code:
  `enterAdvances` stands down on anything that is not an input/select/trigger, so the
  browser's native click fires. **Since 2026-10-21 (user, option D) that Enter waits 0.5 s
  first** (`enterOnRowAdd`, `lib/focus.ts`): a bar drains under the button and then the row
  is added; **Enter Enter inside the gap adds nothing and moves to the next table** (Yarn
  Dyeing → Fabric Dyeing), or the next pane. A "+ Add" with nothing after it adds at once.
  **`gridKeyNav` no longer takes an `addRow` callback** — 18
  call sites were passing a function that could never run again; the decline-and-bubble it
  carried is now `ownAddControl` returning null (a grid with no reachable "+ Add" declines
  the key so it reaches the parent grid or Save).
  **Every grid that can grow must mark its button `data-row-add`** — the marker used to be
  needed only for a nested grid, and is now what Enter steers by. The eleven hand-rolled
  grids were swept on 2026-08-19; three of them (Attendance, GRN) legitimately cannot grow
  and pass nothing.
- **A table may keep a blank end row INSTEAD of a "+ Add" button** (Costing 5, user
  2026-10-21: "no more add row concept, using only the Enter key"). The row is always there
  (`withTrailingRows`, `lib/sales/sample-costing/trailing-rows.ts`), typing into it makes it a
  line and a fresh blank appears under it, and it is marked `data-row-tail` while untouched —
  **Enter on a `data-row-tail` row skips its other cells and lands on whatever follows the
  table** (`enterAdvances`). So Enter still never creates a row by itself, and the 2026-08-19
  complaint stays fixed. Opt-in per table by the marker and the blank row; every other grid
  keeps "+ Add". The save must drop the blank (it does for every cost-sheet table).
  **`ChildGrid` takes it as `tailRow={isBlank}`** (Order Entry, user 2026-10-23): no "+ Add",
  one blank end row kept by calling `onAdd` (or `onTail`), the marker, and the blank row's
  cells not held as mandatory. A grid that renders its own row (`renderMobileRow`) must
  release its own `required` on that row. "Blank" means nothing the operator TYPED — and
  where the factory pre-fills a value the server keeps (a style, a date), the save strips
  the row itself (`withoutTail` in `garment-order-screen.tsx`).
- **Either way the cursor lands in the new row** (`landOnAddedRow`, one document
  listener). Only the
  keyboard half was ever built: the button added the row and kept the caret on itself, and
  because a "+ Add" is the LAST node of its section, the next Tab wrapped, hit the content
  edge and handed over to the NEXT SECTION — the row the operator had just asked for was
  skipped (client 2026-08-14). The landing finds the row by DIFFING the fields in the
  grid before and after, which is what makes it one rule for every shape: `ChildGrid`
  renders its "+ Add" as a sibling of `data-grid-body` and a hand-rolled grid keeps it
  inside, so pairing button to grid would need a rule each. A declining grid (`addSize`
  while the last size is blank) adds no field, so nothing moves — the refusal stays
  visible instead of being papered over by a cursor jump.
- Everything is still on the mouse, and still in screen-reader focus order — the ✕ is
  *reordered out of the typing path*, never removed from the document.

Three things that look like details:

- **Tab does not escape the surface.** It wraps inside the editor's field region, or hands
  to the next section of a rail editor (`registerContentEdge`, the one callback Enter also
  reads). On an overlay that is the focus trap; on a page form it is what makes the two
  behave the same. `Sheet` and `MasterFullScreen` no longer carry Tab handlers of their own.
- **Tab is claimed only on an editor** (`isEditorScope`: a dialog, a `data-focus-scope`
  pane, or a surface with a footer region). A list page, a filter bar and the app chrome
  keep native tab order — deliberately NOT gated on `canSubmitSurface`, whose
  "any form with a submit button" branch would cage the operator inside a search form
  (98 of the 99 unmarked forms in this repo have one).
- **Inside a child grid the GRID owns Tab** (`tabAlongRow`, `child-grid.tsx`): along the
  row's fields, on to the next row, declining at the last cell so Tab can still leave.
  That is the same exception the grid already has for ↑↓←→ and Enter, and it is what covers
  the **page-level** screens the gate above excludes — TA Plan / TA Style / TA Department
  Assign are page forms with hand-rolled grids, and they were three of the ~22.
- **A ROW'S NESTED GRID IS PART OF THE ROW**, and this is the one place Tab and the arrows
  read different axes on purpose. The arrows use `ownDescendants` — scoped to the nearest
  `data-grid-row`, because a nested panel's fields counting as columns of the outer row is
  what made ↓ from "End Value" land on the 2nd value of the *next* line (2026-07-25). Tab
  fell out of that same query and so **skipped the panel entirely**: on Material Attributes
  the values under a row were reachable only with the mouse (client 2026-08-05). Tab now
  walks `tabFieldsIn` — every field in the row in DOM order, its own cells then the panel
  beneath — and ↑/↓ still cross the boundary the way they always did, through
  `gridKeyNav`'s `fromChildGrid` hand-off.
- **An empty nested grid is entered by OPENING its first row** (`enterNestedGrid`). Its only
  affordance is an "+ Add" button, and Tab lands on fields, so there was nothing to tab into
  and nothing to stand on and press Enter — the FIRST value of a Material Attribute was
  mouse-only. Tab stepping off the row's last cell clicks the grid's `data-row-add` control
  and lands in the box it opens. Mark that button, the same way a row's ✕ carries
  `data-row-remove` for Ctrl+Del; forward only, and only while the nested grid holds no
  fields at all, so it can never stack blanks. The lesson underneath it: **replacing a
  grid's permanently-open blank row with a button removes the keyboard's only way in** —
  "Enter off the last value opens the next box" needs the operator to already be inside.

**Known remainder, enumerated not guessed:** a page-level editor that declares no marker
keeps native Tab *outside* its grids (~51 screens: the `planning/*-detail` family, the
`*-assign-screen` masters). `--check tab-page-form` lists them; each needs one
`data-focus-scope` on its form wrapper — a marker, never a handler.

**AND THE ENUMERATION IS NOT THE WHOLE SET — `--check tab-page-form` HAS A FLOOR.** Its
discriminator for "this is an editor" is `useUnsavedGuard` / `useFormDraft`, chosen because
widening it to "a `<form>` with a submit button" would cage the operator inside every filter
bar (98 of the 99 unmarked forms have one). That is the right gate and it costs a class of
screen: a hand-rolled `<form>` page editor that ALSO skips the auto-reload guard is invisible
to it, and to `--check unsaved-guard` beside it, whose own scope is `Sheet` /
`MasterFullScreen` / `SimpleMasterScreen`. **Two checks, one hole, and a screen missing both
rules falls through it** — which is not a hypothetical: the whole **Logistics** module sat
there, eleven `<form>` editors across ten files (shipments, LC, proforma, EPCG, incentives,
export/order categories), each with a submit button, none with a marker, none in either
listing. All eleven carry `data-focus-scope` since 2026-09-08. They still declare no
`useUnsavedGuard`, so the reload-guard rule above is unmet there and they remain invisible to
the check — fixing that is what would put them back inside the enumeration, and it is the
reason to do it. Until then: **a module absent from `--check tab-page-form` has not been
cleared by it.**

Tab refuses to move in exactly two cases — a live duplicate-name error, and a blank
mandatory field (below). Full contract, reasoning and the accessibility trade-off in the
`raagam-keyboard-contract` skill; checked by
`python .claude/skills/raagam-keyboard-contract/scripts/audit_keyboard.py . --check tab-fields`.

## Pick once (STANDING)

**A grid column that picks master data decides, in writing, whether a value may repeat
across rows** (user 2026-11-02: "globally don't allow duplicates in any entry in the
application"). Where the picked value IS the row — the T&A activity, the style's coordinate,
the customer's nominated vendor, the bin of a split — the same value twice is a duplicate,
not data. Where it is an attribute of the row — a UOM, a stage, a department, the same
material in two colours — repeats are normal and blocking them would refuse real entries
(the user chose "block, except real repeats").

- **Declare it on the column:** `unique: (row) => row.item_id`. `ChildGrid` gathers that
  column's values over EVERY row and hands them to the cell through `PickOnceScope`
  (`components/ui/pick-once.tsx`); `DataPicker` (and every adapter on it) and `Combobox`
  (and the `<Select>` on it) grey a value another row holds as "(already added)". A row
  always keeps its own value. Nothing is wired per cell.
- **Or say why not:** `// pick-once: exempt -- <reason>` inside the column.
- **`npm run check:pick-once`** (inside `build:check`) fails a picker column that says
  neither. Verified by being made to FAIL first. 109 columns decided on 2026-11-02: 25 unique
  (9 by the new prop, 16 already passing `usedIds` by hand), the rest exempt with reasons.
- **Reset at every portal:** `Sheet` and the `DataPicker` panel open a clean scope, as for
  `RequiredScope` — a quick-create sheet opened from a unique cell is not blocked by it.
- **Its floor:** it sees `ChildGrid` columns only. A hand-rolled grid row (~22 screens) and
  split rows inside one cell (the GRN bins) pass `usedIds` to their picker by hand.

## Mandatory fields (STANDING)

**A field the record cannot be saved without HOLDS THE CURSOR while it is blank**
(client 2026-08-04). Tab, Shift+Tab, Enter and the arrows all refuse; the operator fills
it in or presses Escape. This is the legacy RP-Software behaviour, and it reversed the
earlier rule — the contract used to say a blank required field must let Tab straight
through, so a change that "fixes" it back is undoing this deliberately.

**One declaration, four enforcers, and they cannot drift apart.** `required` is stated
once — `<Field required>`, a picker's own `required` prop, or `ChildGridColumn.required` —
and from that one prop come the red `*`, the `data-required-empty` marker that holds the
cursor (`useRequiredHold` in `components/ui/field.tsx`), the Save button, and the server
action. Never stamp the marker by hand, and never key a hold off `aria-invalid`: that is
live for a half-typed GSTIN as well as an empty box, so it would cage an operator on a
value they are getting right.

**Requiredness is often a property of the field FOR A CASE, not of the column.** Count is
mandatory on a Yarn and meaningless on a General, so it cannot live in the Zod field types
— and the schema only sees `item_class_id`, a uuid, not the class code that decides it.
`missingRequiredMaterialFields(input, classCode)` in `material-types.ts` is the shape:
one exported function the screen, the Save button and both actions call. It can also be a
property of the field FOR A STATE — Fabric's Using is mandatory until Direct Purchase is
ticked, at which point the screen hides it, and **requiring a hidden field is a record that
cannot be saved with nothing on screen to say why**. That lives in the same function
(`stateRequired`), never in a second rule beside it.

**A PORTALED SURFACE STARTS WITH A CLEAN REQUIRED SCOPE.** `RequiredScope` is React
context, so it follows the RENDER tree — and a quick-create sheet is rendered by the picker
that opened it. Put that picker in a mandatory `ChildGrid` cell (the grid wraps every cell
in a scope) and every empty field *inside the sheet* inherited "required", stamped
`data-required-empty`, and held the cursor: on New Yarn, opened from Fabric ▸ Composition ▸
Yarn \*, the **optional** Purity refused to let Tab past and announced "Yarn is required"
(client 2026-08-06). `Sheet` and the `DataPicker` panel each reset the scope at their
portal boundary, so this is fixed for every sheet at once — never per screen, and never by
marking the inner field optional, which is not a thing the context can express.

**A GRID THAT RENDERS ITS OWN ROW MUST DECLARE `required` TWICE.** `ChildGrid`'s
stacked-cards layout calls `renderMobileRow(row, i)` *instead of* the `columns.map()` that
wraps each cell in `RequiredScope` — so on such a grid `ChildGridColumn.required` never
reaches the control. With `forceCards` there is no width at which it starts working again.

The trap is not that it does nothing; it is that it does **half**. `c.required` still draws
the header `*`, so a screen that declares it and forgets the control ships **a star with
nothing behind it** — the exact star/hold divergence the "one declaration" rule above exists
to make impossible, arriving through the one prop that is supposed to guarantee it. It is
invisible to `--check required-star`, which looks for a hand-typed asterisk; here the
declaration is real and the star is legitimate.

So declare it on the control inside the row as well — `<Field required={c.required}>` around
each cell, or `required` on a hand-rolled `<Input>`. **Every screen doing this today already
gets it right, and that is the point**: four of them (Order Amendment, MBA, Attribute,
Material Attribute) each rediscovered the rule independently and each left a comment warning
the next reader. Four hand-written workarounds for one gap is what a missing check looks
like. It cannot be fixed in the primitive — a per-COLUMN declaration is not something the
grid can route into a row the screen renders itself — so it is enforced instead, by
`python scripts/audit_layout.py . --check grid-required-mobile` (verified by being made to
FAIL first, against a screen with the control's `required` removed). Opt out per file with a
`// grid-required-mobile: exempt -- <reason>` comment.

**A HOLD REFUSES MOVEMENT AND NEVER REFUSES CHOOSING.** This is the half that is easy to
get wrong and fatal when you do: refusing a key the control uses to *pick a value* does not
make the rule stricter, it makes it **unsatisfiable** — the operator can neither fill the
field nor leave it, and the only way on is the mouse. It shipped that way once. The first
cut exempted ↓-opens-a-list and nothing else, so on a held Item Class you could open the
list, walk down it, and **Enter would not pick anything** (client 2026-08-04).

`keyFills` in `lib/focus.ts` is the rule, with vectors in `scripts/check-keyboard-holds.mts`:

- **an OPEN list owns ↑ ↓ and Enter** — moving the highlight and picking are both filling;
- **a CLOSED list opens on ↓** — the only keyboard route to reaching a value;
- **a native `<select>` fills on ↑ ↓** — it has no popup, the arrows *are* the value;
- **an `<input type="date">` fills on ALL FOUR ARROWS** (client 2026-09-03, Order
  Info) — same reason one step further: no popup and no caret either, so ↑ ↓ step
  the focused segment and ← → move between dd, mm and yyyy. Without the branch a
  blank mandatory date refused ↓ and → while `keyMovesBackward` let ↑ and ←
  through, so the box counted up and would not count down. Allowing them costs
  the hold nothing: `ownsArrowKeys` already claims the date family, so no arrow
  moves focus off one of these fields in the first place. Two exclusions come
  off that same test: `type="number"` is not in the family (its arrows really do
  move to the next field), and the family stands down inside a `data-grid-row`,
  where `gridKeyNav` claims ↑/↓ for the row and ←/→ for the column — there
  nothing is stepped, so allowing them would only let ↑/↓ walk out of a held
  cell;
- **Tab is in none of those branches** — leaving an open list without choosing is exactly
  the departure being refused, so an open list must never become an escape hatch.
- **Ctrl+Del still removes a child-grid row.** A blank mandatory cell in a row the operator
  should not have added is otherwise a dead end: they cannot fill it, leave it, or reach
  its ✕, which Tab has not visited since it began landing on fields only.

Do not confuse `keyFills` with `ownsArrowKeys` beside it. That one asks "does this control
handle ↑/↓ itself?", and a **child-grid row answers yes** — but moving a row is still
moving, so a hold that reused it would let ↑/↓ walk straight out of a held cell.

Escape, the mouse and every other Ctrl/⌘ shortcut stay live too, as under the duplicate
hold. **A `readOnly` field never holds** — it has no exit, which is why a composed name
(Material's) requires its *sources* instead and fills itself.

**Marking a field `required` is no longer cosmetic.** The test is not "should this usually
be filled?" but "must the record be unsaveable without it?" — the `*` now stops the
operator dead. `lib/data-io` imports are the one door this does not reach: they write
straight to Postgres, so an entity whose importable `fields` cannot express a complete
record still lets a half-filled row in (see the note on `materials` in
`lib/data-io/entities.ts`).

## Editable sub-tables open with a row (STANDING)

**An editable table, child grid or dynamic list never renders empty** — not on a new
record, and not after a fetch that came back with nothing. An editable grid is a typing
surface, not a list of results, and an operator opening one expects a caret rather than a
"+ Add" button to find first. The legacy RP screens they are migrating from all open with a
row standing ready.

Three statements, and the third is the one screens forget:

- **Initial state carries one row**, seeded from a blank-row factory, never `[]`.
- **`[]`, `null` and `undefined` all mean "no lines yet"** and fall back to that same one
  row — so an EXISTING record with no children opens ready to type too, not only a new one.
- **Opening the editor for a new record runs the factory again.** A `useState` initialiser
  fires once per mount and these editors do not remount between records, so a screen that
  seeds only at init shows the *previous* record's rows the second time New is pressed.

**`ChildGrid`'s `seedRow` is the primitive answer, and it is not always the right one.** It
seeds once per empty spell rather than once per mount, which is what makes it correct across
a switch from a record with lines to one without. But it seeds by CALLING `onAdd` from an
effect — so on a screen whose add handler sets a dirty flag, every record opens reading
"Unsaved changes" and `useUnsavedGuard` holds off the silent auto-reload on work nobody
touched. There, seed the STATE in the open handlers instead, before their `setDirty(false)`.
`customer-master-screen.tsx`'s Marking grid says so in its own comment; Department, Work
Timing and the process grids pass `seedRow` because their handlers touch no such flag.

**THE SEEDED ROW IS SAVED UNLESS THE SAVE SIDE DROPS IT.** So every key the factory stamps
must be `""`, `null` or `false`, and the save path owes a blank-row filter testing only
fields the operator has to type. A "helpful" default — a type, a UOM, a supply type — turns
its clause in that OR-chain into **the constant `true` wearing the shape of evidence**, and
an untouched row is then inserted as a phantom line. That is what happened twice in Material
BOM and why `scripts/check-blank-row-filter.mts` exists; `normalizeMarkings` in
`customer-actions.ts` is the shape to copy.

Two things that follow from the rules above rather than needing their own: `keepOne` is
already the default, so the last row cannot be deleted and the grid cannot be emptied back
to a bare button; and a seeded row's cells are marked `required` only where the record truly
needs a line, or the cursor is held in a grid the operator has not read yet.

Exempt: a read-only table, a grid that cannot grow, and a grid whose rows are DERIVED from
another document, where a seeded row would sit beside computed ones and look like data. Say
which with a `// default-row: exempt -- <reason>` comment. Full rules in the
`erp-table-default-row` skill.

## Folds are accordions (STANDING)

**Where sections fold, one is open at a time, and working in a section opens it**
(user 2026-09-30, Access Control: "if user work on the section open it and then move to
the next submodule close the previous … add this kind of action globally"). Tab or
click into another section and it unfolds while the one behind folds.

This is the THIRD time it was asked for — Combos ▸ Structure Details (2026-08-18,
`ChildGrid`'s `openRowKey`), Material BOM Amendment's combination bands (2026-08-27,
`openGroups`), and now the permission editor — and each screen had grown its own copy,
which is why a new screen kept arriving multi-open. **`useAccordion`
(`lib/ui/use-accordion.ts`) is the one implementation**: a fold holds ONE key or null,
never a `Set` of open keys, so "two open" cannot be written. Spread `focusProps(key)` on
the section wrapper — React's `onFocus` bubbles, so Tab arriving on any field claims it —
and give the header `toggle(key)`. The hook already absorbs the focus-then-click race
(a click on a shut header focuses it, which opens it, before the click would shut it).

Three things that are NOT this rule, so do not "fix" them into it:

- **A section held open for a reason of its own** — a blank mandatory field is never
  hidden (Mandatory fields) — is `isOpen(k) || blank` at render, never a second key.
- **A search opens everything** it matched, so no hit sits behind a fold.
- **Material BOM Amendment's slice grids** open by default on a recorded client decision
  (2026-08-20, in that file); they sit under a master-detail line, so only one is ever
  on screen anyway. Changing their default needs a new client decision.

Converted 2026-09-30: the permission editor and PO detail's delivery schedules. Already
single-open before this and left as they are: `ChildGrid` (`foldRows`), the section rail
(`openParent`), `bom-slice-grid`, `process-fold-list`, Approval Qty, the yarn process
grid. **Not yet enforced by a script** — a new `useState<Set<string>>` of open keys is the
shape to catch in review.

## Pagination (STANDING)

**Every listing pages itself, and there is ONE "Rows per page" for the whole app**
(user, 2026-09-22: "add global pagination option for our application"). A
`<DataTable>` shows one page of the operator's chosen size with a `PaginationBar`
beneath, and the size is a single localStorage preference (`lib/page-size.ts`) —
written by the "Rows" picker under any list and by the **Rows per page** section of
the topbar "T" menu, which are the same control. Before this, 18 lists paginated by
hand with a `useState(10)` each (pick 50 on Customers, open Vendors, back on 10) and
~190 printed every row.

**IT LIVES IN THE PRIMITIVE, AND THE PRIMITIVE CANNOT BE A CLIENT COMPONENT.** 58
server pages call `<DataTable>` with `cell` FUNCTIONS in `columns`, and a function
cannot cross the server→client boundary — but a rendered element can. So
`data-table.tsx` stays server-safe, renders every `<tr>` and stacked card as it always
did, and hands the finished elements to `DataTableFrame` (`"use client"`), which holds
the page and slices both layouts by one index. No call site changed to get paged; a
new listing is paged without knowing the rule exists. The same lesson the mobile-cards
fallback in that file already records: a per-screen fix leaves a remainder.

- **A table that is PART OF A DOCUMENT passes `paginate={false}`** — a PO's lines, a
  GRN's lines, the T&A milestone grid, a report's print area. A 15-line GRN shown as
  10 + Next is a document with lines hidden. The line is the one "Created Date /
  Created User" already draws by path: `[id]` routes, tab panels and report views
  are documents, everything else lists them. 84 tags in 46 files were swept on
  2026-09-22: every `[id]` route, plus `tna-data-grid`, `report-view` and
  `ioc-costing-tabs`.
- **A screen that slices its own rows also passes `false`** (`MasterListShell` and
  the 15 masters that render `rows={pg.paged}`): it owns its pager, and the inner
  one would only ever see a single page anyway. Say so rather than rely on it.
- **`usePagination(rows)` is global; `usePagination(rows, n)` is pinned.** The bare
  form reads and writes the app-wide size. `ChildGrid` is the one pinned caller — a
  grid's `pageSize` prop is part of that grid's layout, not what the operator meant
  by choosing 50 on a listing. Never pass `10` to pin a listing back to a local size.
- **A page's MAIN LISTING always shows the bar; anything else only past one page**
  (user 2026-10-16, screenshots 3575 / 3576: "the sample entry table and pagination
  over all application"). Sample Entry (12 rows) had the full-height card and footer
  pager while Plan Approval (7 rows) had neither, so two lists looked like two designs.
  `useIsListing` in `data-table-frame.tsx` decides it in the browser: not in a dialog or
  an editor (`isEditorScope`'s markers), not `bare`, and the only table in its pane. A
  table inside a sheet, a dashboard card or an editor section keeps the old rule, which
  is still `ChildGrid`'s (bar only past one page).
- **No "1–5 of 5" count** (user 2026-11-03: "this kind of word no need, remove it
  globally"). `PaginationBar` no longer prints the range — the bar is the Rows picker,
  and Prev · Page n of m · Next past one page. This withdraws the 2026-08-04 "1–1 of 1
  explains the one visible row"; restoring the count needs a new client decision.
- **A listing is FULL WIDTH** (same day): never wrap one in `w-fit`. Columns may still
  hug (`HUG`), so the extra width goes to the one name column — Sample Entry's shape.
  This reverses erp-table-fit's 2026-09-28 "as wide as its columns" for LISTINGS only;
  a table inside an editor section (Material BOM's requirement table) keeps it.
  **Enforced by `npm run check:listing-width`** (inside `build:check`): a listing tag
  under a shrinking wrapper (`w-fit`, `inline-*`, fixed `w-…`, `max-w-…`, any breakpoint,
  followed through `const table = …; {table}`), and `data-table-frame.tsx` losing
  `useIsListing`. Verified by being made to FAIL first — all 9 pre-fix sites. Opt out with
  `listing-width: exempt -- <reason>`. **Its floor:** a list hand-written as `<table>`.
- **It is a display slice, not a query.** The server still fetches every row it did
  before; a list of 3,000 rows is now 3,000 rows in the RSC payload showing 10.
  Server-side (keyset) paging is the next step for a listing that grows past what one
  fetch should carry, and it belongs in the SERVICE (`lib/**/service.ts`), keyed on
  the `created_at` order "Listings in ENTRY order" already fixes — not in the table.

**Not yet enforced by a script.** A new `[id]`-route table that forgets
`paginate={false}` pages a document. Until `audit_layout.py` gains a
`--check paginate-document`, a detail page gets this right by reading this section.

## Status colours come from one table (STANDING)

**A status word draws the same colour on every screen** (2026-10-16). Before
this, `StatusPill` mapped a TONE to a colour and nothing mapped a STATUS to a
tone, so about 140 places each wrote their own: Draft was grey on seven screens and
amber on five, Cancelled red on five and grey on three, Inactive red across
Master Data and grey everywhere else.

- **`statusTone(status, overrides?)`** in `lib/ui/status-tone.ts` is the rule;
  `activeTone(flag)` and `draftTone(flag)` cover the two booleans. A module's
  `xxxStatusTone()` may stay as a NAME for its callers, but its body delegates.
- **Exact match, never substring.** `normalizeStatus` folds only case and
  separators; "Not Approved" and "Partially Approved" are their own keys, and an
  unknown word is neutral — never a guess.
- **A genuine difference is a named override**, passed as
  `statusTone(s, NAME)` and declared beside it with the reason: a CAD sheet's
  Submitted is its finished state (success), a requisition's Approved still
  waits on issue. `TASK_PROGRESS` names the commonest one — "pending" on a T&A
  step means not started (neutral), on an approval it means waiting (warning).
- **Cancelled is danger and Inactive is neutral, everywhere** — the two calls
  the sweep standardised rather than preserved.

`npm run check:status-tone` (inside `build:check`) asserts the table and each
module's override through its own function, and fails any `case "approved":
return "success"` or `{ approved: "success" }` that is not a named override.
Verified by being made to FAIL first. Opt out with
`// status-tone: exempt -- <reason>` (a progress bucket, a chart slice, a queue
CARD state). Three files open in a parallel session on the day are listed in
its `EXEMPT` as PENDING MIGRATION. Live reference: Administration ▸ System ▸
Design Reference.

## Row actions: icons, no ⋮ (STANDING)

**A listing row's actions are inline icons — never a `⋮` menu** (client
2026-09-29 on the Orders register; the user extended it the same day to every
module except Master Data). Three statements:

- **No ⋮.** `RowActions`' `menu` items render INLINE as icon buttons
  (`RowIconAction`), left of Edit/Delete so the pencil and bin stay aligned down
  the column. Give every item an `icon`; one without renders as a small text
  button rather than a guessed glyph.
- **Report takes the eye's slot** on a record that has reports: pass it as
  `lead={<RowIconAction … icon={FileText} />}` with `view={false}`. The RE No /
  name link is how the record is opened (read-only when locked).
- **A locked record keeps its pencil and bin, GREYED, saying why** —
  `editDisabledReason` / `deleteDisabledReason`, never `canEdit={!locked}`.
  **Hiding is for missing PERMISSION only**: that is a fact about the operator,
  not the record, and an absent icon cannot tell the two apart. This reverses
  the Orders queues' 2026-09-24 "eye instead of pencil, no bin" deliberately.

**MASTER DATA KEEPS ITS ⋮.** `MasterListShell` defaults `actions.menuAs` to
`"dropdown"` (its Block/Unblock item), and its collapsed `TableRowActionsMenu`
variant (client 2026-09-11) is a separate renderer. A NON-master screen that
borrows the shell passes `menuAs: "icons"` (CAD Lifecycle does).

**ONE NON-MASTER EXCEPTION: Internal Work Orders** (user 2026-10-26, "apply D",
after six loose icons per row). Its row is the next step (Issue / Mark
complete) as an icon, the pencil, and a ⋯ holding Open BOM, Open Budget,
Cancel and Delete — `menuAs="dropdown"` + `deleteInMenu`, which keeps Delete
confirmed in the row. A chosen exception for that list, not a new default. Not yet
enforced by a script — a new `canDelete={r.status === "draft"}` is the shape
to catch in review.

## Created Date / Created User (STANDING)

**Every listing of records shows who made the row and when** — two columns, in that
order, last before Status and the row actions. Wording, order, formatting and the uuid
guard live in `components/ui/created-columns.tsx` and nowhere else.

Six screens grew their own before that file existed and no two agreed: "Created Dt" vs
"Created Date" vs plain "Created", `created_by_name` vs raw `created_by` vs
`creator.full_name`, `fmtDate` on five and `fmtDateTime` on the sixth, one that put the
User first — and **four that printed a 36-character uuid at the operator**. `creatorName()`
refuses to return anything uuid-shaped; that is the regression the file exists to prevent.

- `MasterListShell` and `SimpleMasterScreen` splice it in themselves, so anything built on
  them is already correct.
- A raw `<DataTable>` asks for it in one call: `columns={withCreatedColumns(columns, rows)}`.
  **It is safe to add anywhere** — `hasCreatedInfo` returns false when the rows carry no
  `created_at`, so a list whose service does not select the column is left unchanged rather
  than growing a column of dashes. It also STRIPS a hand-rolled Created column, deliberately.
- The same record shown three ways uses the same three helpers: `createdColumns` /
  `withCreatedColumns` (desktop table), `createdMeta` (mobile card, one muted line —
  *appended* to the screen's own meta, never substituted for it), `createdSection`
  (`RecordViewSheet`, which drops the User line when it is unknown because the sheet hides
  empty pairs; a table cell has to show the dash).

**The data half is `withCreators()`** (`lib/created-by.ts`), called on the list return in the
service. Not a PostgREST embed: `profiles_read_own` lets a user select only their OWN
profile row, so `creator:profiles!created_by(full_name)` resolves to null for every record
made by anyone else — it looked right only while `created_by` was NULL everywhere.
`creator_names()` is `SECURITY DEFINER` and returns nothing but id + name.

**THE COLUMN CHECK PASSING MEANS NOTHING ON ITS OWN.** `creatorName()` refuses to print
anything uuid-shaped, so a service that hands back a raw `created_by` gives you the right
column, correctly wired, with a dash in every row — not an error, not a missing column,
just empty (client 2026-08-05). It was true of **143 list functions across 74 files**: the
column half was swept app-wide on 2026-08-04 and the data half only in `masters`. Two ways
to be wrong, and the second is the one that hides:

- the list return is not wrapped in `withCreators()`;
- a **hand-written `select()` names `created_at` but not `created_by`** — the call is there,
  the code reads as correct, and `withCreators` has nothing to resolve. Five services were
  in exactly that state (Material HSN, Process HSN, TCS, Customer GST, Vendor GST), and the
  sales registers were worse: they **rebuild** each row field by field, so the column has to
  be selected *and* copied across. A re-mapped row drops a column as silently as a select
  that never asked for it.

Both are checked by `python scripts/audit_layout.py . --check created-by-data`, over `list*`
functions in a server service. A `get*` that returns ONE record has no array to resolve; an
options feeder, a work queue and the audit log itself are genuinely exempt and say so with a
`// created-by: exempt -- <reason>` comment.

**Nothing recovers a row created before the column existed.** 154 tables carry `created_by`
and every one now defaults to `auth.uid()` (0383 · 0388), but only 5 tables hold any values —
everything else predates the default and reads "—" for as long as those rows exist. That is
0383's stated rule, not a bug to chase: inventing a creator is a lie in an audit column.

`created_by` holds three different things and all three must keep working: a `profiles`
uuid (106 tables), a uuid that is always NULL (26 tables from 0333/0334, declared with no
default), and a **verbatim legacy username** on the 7 `text` tables — "SELVARAJ", "admin"
(0290, deliberate: those are not Auth accounts). They fail the uuid test, are never sent to
the RPC, and reach the screen unchanged.

**Line-item tables are exempt** — a PO line has no creator worth a column; the document
above it does, and its detail page shows that. The exemption is by path (`[id]` routes,
tab panels, report views), so it cannot rot into "whatever a screen felt like".
Checked by `python scripts/audit_layout.py . --check created-columns`.

## CAPITALS (STANDING)

Field **values** are stored in capitals — stored, not merely displayed. Two halves, both
required: the keystroke is uppercased *and* a CSS transform fixes rows saved before the
rule (a value loaded from the DB and never re-typed cannot be reached by a keystroke
handler).

**CAPITALS ARE THE DEFAULT, AND THAT REVERSED ON 2026-08-18.** `Input` and `Textarea`
capitalise unless a call site passes `uppercase={false}`; before that date `uppercase` was
opt-IN, and a screen got capitals only if its author remembered.

The reversal is the client's, and the measurement is why it went in the primitive rather
than across the screens: **873 of 968 `<Input>` under `app/(app)` carried no `uppercase`**
(client 2026-08-18, screenshot 2348: "make it like how masterdata module"). The proof that
a per-call-site rule cannot hold sat inside ONE file — `amendment-screen.tsx` had it on
Pack Description and not on Styles Details ▸ Description. Never answer this with a sweep of
call sites: a screen written next month has to be correct without knowing the rule exists.

**THE `<Textarea>` EXEMPTION IS WITHDRAWN**, deliberately. This section used to list
"`<Textarea>` free text" as exempt by construction, and the reasoning was sound — a
paragraph in block capitals is harder to read, and prose is not a value anything matches
on. The client was shown that argument and chose capitals anyway. The later instruction
wins, so a reader who finds the old rule quoted elsewhere is holding something this
supersedes; restoring it needs a new client decision, not a tidy-up.

The write-side transform belongs in the **Zod schema** — `capsName()` / `capsTextNullable()`
in `lib/validation/formats.ts` — never only in the server action. `lib/data-io` parses
imports with the same `*Input` schemas and writes straight to Postgres, so an action-level
`.toUpperCase()` silently misses every spreadsheet import. **That half is still MASTERS-ONLY
by design**: `lib/data-io/entities.ts` describes master entities and nothing else, so orders
and planning have no import path for a schema transform to defend. Adding one to ~800
schemas would guard a door that does not exist — but the moment an entity is added to
data-io, its text fields need the transform in the same change.

**Exempt, and now each exemption has a mechanism rather than a memory.** The primitive
exempts by `type` (`email`, `url`, `password`, `search`, `tel`, the date/number family, the
non-text controls) and whenever the field is `readOnly` — a derived `(auto)` value was not
typed, and re-casing it misreports what is stored. `ValidatedInput` is immune by
construction because it always passes an explicit flag, which is what keeps every
`format="email"` / `format="website"` master field safe; to capitalise one of those you edit
its FORMAT SPEC, not its call site.

What still needs a hand-written opt-out, each carrying a `caps-input: exempt -- <reason>`
comment: a **website box not typed `url`** (a URL path is case-sensitive, so capitals break
the link), an **email box not typed `email`**, a **hand-typed uuid**, a **search box** (a
query is not a stored value — including the one in `data-picker.tsx`, which sits behind ~160
pickers), and **LC / PO terms**, the client's own carve-out: those clauses are read by a
bank and by suppliers, where capitals change how the text reads rather than how a value is
stored. Addresses and the company document footer were offered the same carve-out and the
client declined it. **The buyer's PO number** joined it on 2026-09-30 (client,
`doc/order/budgetupdate.md` §2: "accept all cases without auto-converting"): the header's
PO No is `format="po_ref"` (kept as typed, any visible character) and the multi-PO row's
is `uppercase={false}` with its exemption comment. POs saved before then stay in capitals.

Full rules and reasoning in `doc/ui/LAYOUT.md` §11; checked by
`python scripts/audit_layout.py . --check caps-input`, which since the flip asks the
INVERSE question — not "which field forgot to opt in" but "which field opted OUT without
saying why".

## Disabled rows (STANDING)

A master row switched off is **not offered for selection anywhere**. Not greyed — gone
from the list, and from search, so it cannot be reached by typing its name.

The schema spells the flag three ways: `inactive` and `blocked` (true = off) and
`is_active` (false = off). Read it through `isInactive()` in `lib/masters/inactive.ts`,
never by hand — that is the same fact `lib/masters/delete-guard.ts` already has to know
to write the soft-disable patch.

**The one row that survives is the one the record already holds.** It stays on the field,
greyed and tagged `(inactive)`, and cannot be re-picked. Dropping it would show a filled
field as empty and blank the FK on the next save — silent data loss dressed up as tidiness.

Enforced in the primitives, so a picker cannot forget: `DataPicker` hides any row whose
`inactive` is set, `RecordPicker` reads all three spellings straight off the row
(`PickerItem` is `{id, code, name} & Deactivatable`). What a screen must do is small:

- Adapters pass `inactive: isInactive(row)`; `RecordPicker` call sites just pass the row.
- **Services must SELECT the flag column** — an option list that filters `.eq("is_active",
  true)` in SQL satisfies half the rule and breaks the other half, because the value a
  record already holds then resolves to nothing. Keep the SQL filter only where the list
  can *only* ever start a new document.
- A `<Combobox>` or `<Select>` over stored data has no inactive state of its own, so
  filter its options at the call site: `.filter((o) => !isInactive(o) || o.id === value)`.

Two exemptions, both narrow: a table with no disable column (`currencies`,
`attribute_values` — `ports` was the third until 0547 gave it `inactive`), and a picker that FILTERS a list rather than setting a value —
narrowing a search to a since-retired buyer is legitimate. Master **list** screens show
both by design; that is where a row gets switched back on.

Checked by `python scripts/audit_layout.py . --check picker-inactive`; exemptions live in
`FLAGLESS_PICKERS` there, each naming its reason. `doc/ui/LAYOUT.md` §13.

## Cascading filters (STANDING)

**A filter facet narrows to the facet beside it.** A Category dropdown standing next to an
Item Class dropdown offers only that class's categories — never the full list. This is the
**filter-bar half of the `cascading-picker rule`**, which the form fields have obeyed since
0223 and which nothing stated for a filter.

The two halves are not the same statement, and that is why one of them rotted. A form
field's narrowing is done by the CALLER that knows the parent class ("the cascading-picker
rule puts the narrowing at the caller"), so the rule reads as being about props. A filter
facet has no caller — the screen owns both facets — so every screen re-derived it, and
three of them didn't (client 2026-08-11):

- **Material Attributes** offered CHAMBRAY and COLLAR under Item Class = PACKING
  ACCESSORIES. The screen already HAD the cascade — `scopedCategories`, feeding the
  editor — but the Filters panel keeps its own state (`filterValues.itemClass` vs the
  editor's `itemClassId`), so one rule reached one of two consumers.
- **HSN Assign to Materials** never declared `item_class_id` on its local `CatOpt`, so the
  facet could not scope itself even though the page was handing it whole category rows.
- **The item-report filter bar** — one component behind Item Ledger, Item Movement and
  Purchase vs Receipt. `getItemReportFilterOptions()` selected `id, name`, so the client
  had nothing to scope BY. **The data half again**: same shape as the `created_by` sweep,
  where the column half passing said nothing about whether the value arrived.

Four things a screen must get right, all four learned from those three:

- **Scope the options** to the selected class, in a `useMemo` beside the facet.
- **Clear a held value that falls out of scope** — but ONLY when it really is out of
  scope, so narrowing the class around a category already picked keeps it. `setFilter` is
  a functional update, so the two calls in one handler compose safely; `activeCount` is
  derived per render, so the badge cannot desync.
- **With no class chosen, prefix each option by its class.** Category names repeat across
  classes (COTTON is a Yarn and a Fabric), and two identical options the operator has to
  guess between is the other half of the same bug.
- **Narrow the unscoped list to what the screen can hold.** Material Attributes only ever
  carries Pack and Sew (the page filters through `isAccessoryClass`), so a Fabric category
  there is not merely unhelpful — no selection could make it match a row.

**An empty REPORT is the dangerous one.** On a master list a mis-scoped filter shows an
empty table, visibly wrong. On a report it shows an empty report, which reads as "nothing
moved in this period" — a real and unremarkable answer. The failure is indistinguishable
from a legitimate result, so it gets believed rather than reported.

A filter facet stays exempt from the "Disabled rows" hiding above — narrowing a search to
a since-retired row is legitimate, and that exemption is unchanged by this section.

Checked by `python scripts/audit_layout.py . --check cascade-filter`, which fires when a
file declaring an Item Class facet still maps the raw `categories` array into options. It
was verified by being made to FAIL first, against all three screens at their pre-fix
commit, before being trusted. Opt out per file with a `// cascade-filter: exempt --
<reason>` comment.

## Nominated vendors (STANDING)

A **nomination** is the customer telling us which vendor may supply them
(`customer_nominated_vendors`, `list_kind` = 'nominated' | 'recommended', maintained on the
Customer master). Wherever a document line carries a **supply type**, that word is a
constraint, not a label: a line marked nominated must not be able to name a vendor the
customer never approved.

One rule, one place — `nominatedVendorOptions()` in `lib/masters/vendor-nominations.ts`,
rendered by `<NominatedVendorPicker>`. Never re-derive it at a call site.

- `nominated` / `recommended` → only that customer's list of that kind.
- **Blank supply type → NOTHING, with a line saying to pick the type first.** This is the
  rule's whole history: MBA tested `supplyType !== "Nominated"`, a new row starts blank, and
  the first dropdown an operator opened listed every vendor. A guard phrased as "restrict
  only in case X" leaks through every state that is not X.
- Local · Import · purchase · others → every vendor. That is *our* sourcing decision.
- Empty-and-explain, never fall back to the full list: a silent fallback makes the
  nomination list advisory and the operator never learns it needs filling in.

Supply-type enums **disagree on case** — `"Nominated"` in MBA, `"nominated"` in Orders and
Planning. The rule lower-cases; compare with `===` at a call site and the filter compiles,
runs, and quietly matches nothing.

Two things a screen must get right beyond calling the helper:

- **The vendor a row already holds always survives** the filter (`currentValue`) — same
  reason as "Disabled rows" above.
- **The FK must point at `master_vendors`**, not the purchase-side `public.vendors`
  (0376 · 0377 · 0379 · 0380). The picker hands back a master id; the wrong FK rejects
  every save.

Orders are the awkward case: `sales_orders.buyer_id` → `buyers`, while nominations hang off
`customers`. `buyers.customer_id` (0380) links them and is **nullable** — unlinked, the field
offers everything and says why, rather than claiming the party nominated nobody.

## Dates (STANDING)

**DD/MM/YYYY.** `fmtDate` / `fmtDateTime` in `lib/format.ts` own it — never format a date at
a call site, and never reach for `toLocaleDateString`.

Two things that look like dates and must NOT be reformatted: `lib/dashboard/range.ts`
`today()` returns `YYYY-MM-DD` because it is **compared against `date` columns and fed back
into queries** (reformatting it breaks every dashboard range silently — the strings still
compare, just wrongly), and chart axis labels stay short (`Jul 26`).

`<input type="date">` renders in the **browser's** locale and cannot be overridden from the
page — its `value` is always ISO. Pickers follow the machine until someone builds a masked
date component. `doc/ui/LAYOUT.md` §12.

## Duplicates (STANDING)

**A master says "already exists" WHILE the operator types** — never only after Save.

Two halves, both required, and they must agree:

- **On screen** — `useDuplicateName` (`lib/masters/use-duplicate-check.ts`), rendered via
  `dupFieldProps(error, id)` on the input and `<DuplicateError error id />` under it, with
  `|| !!dupError` on the Save button. On a `SimpleMasterScreen` this is the one-line
  `dupCheck` descriptor instead; the engine does the rest.
- **On save** — `checkDuplicateName` (`lib/masters/dup-guard.ts`) in the create *and*
  update action. The screen check is a courtesy; this one is the guard. `lib/data-io`
  imports reach the action directly, so a screen-only check protects nothing.

**Use `useDuplicateName`, never the bare `useDuplicateCheck`, on a screen that has `rows`.**
It scans the rows already on screen SYNCHRONOUSLY, and that is not an optimisation — the
cursor hold is a keydown-time test, so a check that only answers 300 ms later has already
lost. The operator types a colliding name, tabs straight away, and the message paints under
a field they have left: "already exists" showing beside a cursor that moved is exactly how
the rule was reported broken (client 2026-08-01). The local pass answers in the SAME render
as the keystroke, so Tab is refused before it can move.

A late answer is no longer silent either — it **fetches the cursor back** to the field
(the catch-up in `components/shell/keyboard-nav-provider.tsx`), which is what keeps the
rule true for the checks only the server can answer. Being held is still better than being
pulled back, so the local half is the fix and the catch-up is the net. Where the rows
genuinely are not on screen — a quick-create sheet opened from a picker — say so with a
`// dup-check: server-only -- <reason>` comment.

**Pass `label` whenever the column is not a name** ("code", "description", "GST number"),
or the message reads "use a different name" while pointing at something else.

**A duplicate error HOLDS THE CURSOR** (`data-dup-error`, see the `raagam-keyboard-contract`
skill). So it is only ever for an error that genuinely blocks Save — an advisory stays
plain amber text and is not wired through `dupFieldProps` (see the GSTIN note in
`consignee-master-screen.tsx`). And picking the wrong column does not just word a message
badly, it cages the operator: **never check `employees.name`** — two workers legitimately
share a name; the identity there is the employee ID.

**Auto-generated codes do not make a master safe.** `generateUniqueCode` *suffixes on
collision* (`COTTON` → `COTTON2`), so a `unique(code)` constraint can never fire and the
name goes unchecked. The name guard belongs OUTSIDE the `if (!code)` branch, always.

Genuinely exempt, with a `// dup-check: exempt -- <reason>` comment in the file: dated or
versioned documents (rate cards, levies, work timings, holidays) where a second row on a
later effective date is how a revision is entered. Checked by
`python scripts/audit_layout.py . --check dup-check`, and the hold half — the props reach
the input, and the check is fast enough to be read at keydown — by
`python .claude/skills/raagam-keyboard-contract/scripts/audit_keyboard.py . --check dup-hold`.

## Near misses (STANDING)

**The duplicate check fires on an EXACT match, so the near miss is the one that gets
through.** Type `TUTICORN` beside an existing `TUTICORIN` and nothing objects — and now
every Customer pointing at that berth is split across two masters that mean the same
thing. So a master that runs a duplicate check also **offers the close names it knows**:
`useSpellSuggest` + `<SpellSuggestHint>`, or `spellSuggest` on a `SimpleMasterScreen`
descriptor.

**A CHIP IS ONLY EVER A NAME THAT SAVES.** `names` is scoped exactly as the duplicate
check is scoped, so a candidate that is already a row is a candidate the guard is about to
reject — offering it is offering a click that lands on "already exists". On a screen with
no vocabulary that was *every* chip it could produce: typing `COT` under Item Class YARN
offered COTTON and POLYCOTTON, both already there (client 2026-08-04). `useSpellSuggest`
now returns two lists and the split is the rule — `suggestions` are free names, rendered as
chips and reachable with ↓; `existing` are taken names, rendered as inert text with nothing
focusable in them.

**The taken ones are still SAID, because that is the original job.** The guard fires on an
exact match, so `INTARLOCK` typed beside an existing `INTERLOCK` is invisible to it — and
both of those are in the categories table today. Naming it is what catches the twin; it
just stops pretending to be a fix.

**Do NOT gate `enabled` on `!dupError`.** The old rule suppressed the whole strip during a
duplicate, reasoning that "the name it collided with is the one name that is no use". That
is right, and it argues for dropping *that name*, not the strip — the two were the same
statement only while every seed was empty. COTTON is no use; COTTON SLUB is the point, and
a duplicate is when the operator most needs it. The error even holds the cursor in the
field (`data-dup-error`), so the chips beneath it are the way out. At most two lines: the
red error and the chips, with the "already exists" half standing down while the red one
shows.

**Advisory, never a hold.** The chip is not wired through `dupFieldProps`, so it never
sets `data-dup-error`: SEWING ACCESSORY and SEWING ACCESSORIES may both be correct rows,
and holding the cursor on "close to something" cages the operator on a right answer. It
also never edits the text on its own — the typed name saves as typed unless a chip is
accepted. Keyboard is ↓ into the strip, ↑ back out, Enter applies, Esc dismisses; the
chips are `tabIndex={-1}` so an appearing strip never changes where Tab lands.

**A seed belongs to ONE master and is never defaulted.** Vocabularies live in
`lib/masters/name-vocabularies.ts` (and `geo-names.ts` for places) with a named export per
master, imported at exactly one call site. They are not data and not a whitelist: a name
absent from a list saves exactly as before, and nothing there is ever written to the DB.
This is the whole history of the feature — the first version *defaulted* its seed to a
fibre word list, a Packing Accessories name was "corrected" to COTTON (client 2026-07-28),
and the client had it removed outright two days later. A seed named at the call site
cannot reach a screen that did not ask for it.

**What was wrong there was the FALLBACK, not the map.** Category names are keyed by Item
Class — `categoryNameSeed(code)` in `name-vocabularies.ts`, the one keyed lookup in the
file, all 7 classes, ~262 names — because the field means "which fibre" under YARN and
"which packing item" under PACK. It is safe for the reason gen 1 was not: an unlisted code
resolves to `[]`, never to "whatever the first list happens to be", so the fibre words are
unreachable from a Packing category. Read it through the function; never index the map.

**THE BOUNDARY: a field is only ever offered its own subject's words.** `candidates` —
`[...seed, ...names]` — is the whole boundary and the only one there is. On a Category
under Item Class YARN that means the yarn vocabulary and the yarn categories that already
exist; nothing from FABRIC, nothing from PACKING, nothing from outside the app. The one way
to break it is to widen `candidates` at a call site, so don't: no merged all-classes list,
no fallback for a class with no vocabulary. Proved exhaustively by
`scripts/check-name-suggest.mts`, which probes each class with every prefix of every word
every other class knows (1136 probes × 7) and asserts nothing outside comes back.

**NO EXTERNAL SOURCE IS EVER ON THE KEYSTROKE PATH** — asked and measured (2026-08-04).
Against Datamuse, the best of the free general-English options: `viscos` returns VISCOUS,
VISCUS, DISCOS and **never VISCOSE**, so it would "correct" a fibre to a real English word
that is a different material — the 07-28 bug from a word list you cannot edit. `cot*` ranks
COTTON ninth behind COTERIE and COTILLION, and no general dictionary holds a compound trade
name at all (COTTON SLUB, POLYCOTTON, CVC). Two structural reasons on top of the ranking:
the strip is read at **keydown**, so an answer 300 ms later has already lost the cursor
(same argument as `useDuplicateName` under "Duplicates"); and `candidates` being a
compile-time constant is what makes THE BOUNDARY assertion in `check-name-suggest.mts` a
**proof** rather than a spot-check. A runtime lookup, a DB-backed vocabulary table and an
in-app vocabulary master all cost that proof — none of them is the way to grow a list.

**A BUILD-TIME MINER IS THE WAY TO GROW ONE** (2026-08-04). `npm run mine:vocab` runs
`scripts/mine-name-vocabularies.mts` offline and by hand: it reads the official GST HSN
master (`tutorial.gst.gov.in`, the nomenclature this business already invoices under),
Wikidata's fibre and fabric subclass trees (CC0) and Wiktionary's fabric category
(CC BY-SA 4.0), partitions them onto item classes, and writes `scripts/out/vocab-proposals.md`
with **every box unticked**. `-- --apply` appends only what a human ticked, re-sorted and
de-duplicated, preserving the map's comments. Runtime is untouched, so the distinction that
matters is *when* a source is consulted, not whether one is: a wrong word in review costs a
glance, a wrong word in Datamuse cost a corrected fibre name in production.

Three things that file learned the hard way, all in its comments: the **HSN partition is a
declared table** (`vocab-sources/hsn-chapter-map.mts`, longest prefix wins) because a chapter
under the wrong class is the 07-28 bug with an official-looking citation beside it; the
official workbook contains **40 malformed codes whose leading zero was eaten**, so `504005`
(animal guts, chapter 05) reads as chapter 50 silk and duly proposed BLADDERS AND STOMACHS as
a yarn — caught by requiring a code's 4-digit parent heading to exist, not by a blocklist; and
`normName` **strips no punctuation**, so nothing in the existing checks would have rejected a
90-character legal definition as a name. Sanitising is the miner's job, and it reports a
reject histogram so the rules can be tuned from evidence.

Still grow the lists by hand too — they are meant to be edited, and no source holds a
compound trade name, so COTTON SLUB, POLYCOTTON and CVC will always come from the trade.

**Rows-only is still a correct answer, but it can no longer offer anything.** Where no
real-world standard exists (Bin, Count, Gauge, Knitting Dia, and every party master — those
are the names of real trading parties), `seed: []` / `spellSuggest: true` is right, and the
strip there becomes a pure warning: every candidate is a row, so nothing reaches the chips
and the "already exists" line is all it says. That is the honest behaviour, not a
regression. Inventing a vocabulary to fill it is how the first version died.

Genuinely exempt, with a `// spell-suggest: exempt -- <reason>` comment: a field holding an
ID or code rather than a name (employee ID, account number, HSN code, leave-type code); a
`<Textarea>`, where the strip would claim the ↓ and Enter that mean "next line" and "new
line"; and a name the SYSTEM composes — `material-master-screen.tsx` gates the hook on
`nameIsComposed`, because correcting the app's own output is not a typo fix. Checked by
`python scripts/audit_layout.py . --check spell-suggest`, which flags only screens that
already have a duplicate check (without one there is no field to hang the chip on).

## Truncated values (STANDING)

**An ellipsis is a promise that the rest is reachable.** A value cut off by `truncate` and
left there is a dead end. Render it through `<Truncated>` (`components/ui/truncated.tsx`),
which writes the `truncate` span itself — so the class comes *off* the call site — measures
the box, and reveals the whole value on hover (350 ms) or press-and-hold (450 ms) only when
something is actually hidden. A value that fits gets no bubble.

**A picker or `<Select>` trigger needs both halves.** It is a real `<input>` on purpose (so
`lib/focus.ts` and `child-grid.tsx`'s grid nav own its keys), and a native input has no
`text-overflow` — the value used to stop mid-word with **no `…` at all**, uniquely invisible.
`text-ellipsis` makes the clipping visible; the tooltip makes it readable. Both, or neither
works. Already done in `data-picker.tsx` / `combobox.tsx`, so all 19 adapters inherit it.

Two things that look like details and are not: pass `touch={false}` where the control
commits on `mousedown` (picker option rows — a long-press would reveal *and* pick), and the
tooltip must never register with `lib/reload-guard.ts` — a bubble is not a modal, and an
ungated flag there permanently blocks the silent auto-update on that route.

Exempt: chrome with a fixed vocabulary (listed in `CHROME_TRUNCATION` in the audit script),
responsive-only truncation that wraps at smaller sizes, and `DataTable` cells (the table
scrolls). Anything else opts out per line with a `truncate-reveal: exempt -- <reason>`
comment. Full rules in `doc/ui/LAYOUT.md` §14; checked by
`python scripts/audit_layout.py . --check truncate-reveal`.

## The header row (STANDING)

**Every control in the band above a list is `md` (`h-9`)** — search box, `Filters`,
`Download`, `+ Add <Entity>`, a `← Back` link. Not a preference: the row's fixed element is
the search `<Input>`, and an `<Input>` is `h-9`. `DataIoToolbar` has no `size` prop to
choose with, deliberately — the row's size is the row's, not the caller's.

It drifted three ways at once before this was written down (client 2026-08-05), and each
one is a different lesson:

- **`data-io-toolbar.tsx` hardcoded `size="sm"`**, so Download stood 4px shorter than the
  Add button beside it — plus a font size smaller and 2px tighter on its icon gap — on 28
  screens. One component, so one edit fixed all 28; the Add side was copy-pasted into 21
  files, so **the fan-out is always on the hand-rolled half**.
- **`FilterBar` hit it first and patched it**: `size="sm" className="h-9"`. The height came
  out right and nothing else did, which is exactly why it read as deliberate for months.
  **A call site patching one property of a control's size is the bug `--check
  text-size-noop` exists to catch**, one property along.
- **Seven `app/(app)/**` clients went the other way** and made their Add button `sm`.
  Self-consistent, 4px short of the identical row elsewhere — so there was no single right
  answer to copy, and a new screen inherited whichever neighbour it was cloned from.

**`sm` is still correct where the row is not a header** — a `ChildGrid` `+ Add line`, the
bulk-selection bar, the report toolbar. Those are dense on purpose and internally
consistent, and `h-8` is already the compact size, which is why grid rows never showed
this. Each opts out per line with a `toolbar-size: exempt -- <reason>` comment.

Checked by `python scripts/audit_layout.py . --check toolbar-size`. It recognises a header
row exactly two ways — the innermost `<div>` around a `<DataIoToolbar>`, and a `PageHeader`
`actions={…}` expression — and **deliberately does not guess at a bare
`<div className="flex justify-end">`**, which is a header row on one screen and a form
footer on the next. It also does not exempt the two declaring components: skipping
`data-io-toolbar.tsx` would have made the check pass while the actual cause sat untouched.
`doc/ui/LAYOUT.md` §10.

## One button shape (STANDING)

**Every button is 8px corners at one of two even heights — 36px, or 32px in a
grid / dense bar — and every "pick one of these words" control is `ToggleGroup`**
(user 2026-10-06, pointing at the Pending / Updated / Draft box: "this is the
button shape i prefer for the whole application", then "button size also issue
… make it even size"). The app had drawn one toggle job seven ways (24px / 4px
on Profit Check, 28px on Progress, square on the Trims board, full pills on HR
▸ Person and the T&A switcher, grey-track-white-pill on `Segmented`) and given
one Button five heights — 59 of them `size="sm" className="h-7"`.

- **The shape lives in two files.** `components/ui/button.tsx` — every size is
  `rounded-control`, `lg` is now 36px like `md`. `components/ui/segmented.tsx`
  — `ToggleGroup` (buttons, a view/filter switch) and `Segmented` (radios, a
  value on a form), both drawn from `SEG_TRACK` / `SEG_ITEM` / `SEG_LIT`. The lit
  word is the primary Button's own markers, so it follows every colour preset.
- **`rounded-control` is a NAMED radius, not `rounded-lg`**, because
  `[data-skin]` (Masters, HR) re-points `--radius-lg` to 16px, a lozenge on a
  36px button. It sits in `@theme inline`, so no skin can move it.
- **A height or radius in a `<Button>`'s className is refused**, and so is a
  hand-rolled `<button aria-pressed>` outside `components/ui` —
  `npm run check:button-shape`, inside `build:check`, verified by being made to
  FAIL first against the pre-sweep tree. An icon-square `h-8 w-8` and a
  responsive `md:h-10` pass. Opt out per element with
  `// button-shape: exempt -- <reason>` (a round ✕ chip, a lone on/off eye).
- **Not covered by the check:** a raw `<button>` styled as an action button
  with its own corners. Use `<Button>` or `buttonClasses()`; review catches the
  rest until the check learns to tell an action button from a row or a tile.

## Editable grids are Excel sheets (STANDING)

**Every editable table draws as a spreadsheet: the gridline is the box, the field inside a
cell has none** (user 2026-11-06: "we need to make it as tightened excel kind of cell — in
future also the table should create like that format"). Focus is the blue inset of the
active cell; an error or a held mandatory cell keeps a red inset.

- **It is `ChildGrid`'s default** (`cells = "sheet"`), which stamps
  `data-grid-style="sheet" data-grid-cells="flat"` on the grid's root — the same markers 31
  screens had added by hand since 2026-10-08, and the same globals.css block. A new grid is a
  sheet without doing anything; never add the wrapper to a `ChildGrid` again.
- **Opting out is `cells="boxed"`** with a `grid-cells: exempt -- <reason>` comment.
  `npm run check:grid-cells` (inside `build:check`) fails a silent opt-out and a primitive
  that loses the default. Verified by being made to FAIL first.
- **Its floor:** a hand-rolled `<table>` grid (~22 screens) never reaches `ChildGrid`; give it
  the two markers on its wrapper. Listings (`DataTable`) are read-only rows, not in scope.
- **A cell's second line is TINTED, in every table** (user 2026-11-06: "Pending 20 …
  10005GD47 · WHITE — some colouring difference, overall application"). Write it as
  `text-muted-foreground` and the one rule in globals.css (`table td .text-muted-foreground`
  → `--cell-detail`, slate-blue) colours it; never pick a colour per screen. A figure still
  OWED (Pending, a balance) is a status, not a detail: `text-warning`.
- **Every table's title row is the blue band** (user 2026-11-06: "clear colour difference,
  better title section impact"). Sheet grids and `DataTable` listings read the same
  `--table-head-bg / -fg / -border` tokens (globals.css) — tune the band THERE, once, never with
  a header class on one screen. Never grey (the 10-15 instruction still stands).

## Active leads the form (STANDING)

**A record's Active / Inactive status is the FIRST field of its editor** (user
2026-10-15: "fix this for overall application … future modules also"). It is a
fact about the whole record, so it is read before the fields it governs — 19
editors had drawn it as a hand-rolled tick worded "Inactive", "Blocked" or
"Active", and every one put it LAST.

- **One primitive: `<ActiveField>`** (`components/ui/active-field.tsx`) — label
  "Status", a green switch and the word Active / Inactive, stated POSITIVELY
  (`active` true = on) whichever spelling the table uses. Place it as the first
  child of the editor's first `FieldGrid` / `FieldRow` / `DetailSection`.
- **Edit only.** `isNew` renders nothing — a new record is born active, so the
  2026-07-23 "Inactive only on edit" rule is unchanged.
- **It does not take the opening cursor.** It is a checkbox, and
  `focusFirstField` skips checkboxes, so the editor still opens in its first
  text field; Tab still reaches it.
- **A child grid whose rows can be switched off shows the switch as its FIRST
  column.**
- **Not the listing.** A listing's Status cell is `StatusToggle` and the
  Block / Unblock row action (client 2026-08-17); both stay as they are.

`npm run check:active-first` (inside `build:check`) refuses a hand-rolled status
tick, an `<ActiveField>` with any field before it in its container, and an
Active / Inactive / Blocked grid column that is not first. Verified by being made
to FAIL first (20 hand-rolled ticks, plus a probe for each of the other two
rules). Opt out with `active-first: exempt -- <reason>`.

## Buttons: one job, one filled, three on top (STANDING)

**Too many buttons was the complaint, not their shape** (user 2026-10-09,
Sample Costing showed 11 at once). The approved plan, five rules:

- **One job, one button.** An editor's way out is the footer's Cancel / Close;
  a desktop "← Back to list" in the header ran the same handler and is gone.
  The phone `←` stays. A footer using `skip` (HR person) has no Cancel, so it
  keeps its Back.
- **One filled button on screen** — the next step. While dirty that is Save;
  once saved, Submit appears filled and the footer passes `saveQuiet` so Save
  drops to outline. Submit is hidden while there are unsaved changes.
- **At most three in a header**: Reports, `<MoreActions>` (now-and-then actions
  like Copy from / Compare), and the filled step.
- **"← Back to …" on a list page is a text link** (`BackLink`), not a button.
- **A one-time notice uses links** (Restore / Discard a draft), so the save bar
  shows the same buttons every visit.

Header and save-bar buttons are 36px (`MasterFullScreen`'s footer no longer
passes `size="sm"`). Swept 2026-10-09: Sample Costing, Sample Entry, Garment
Order, Style, TA Plan, TA Style, TA Department Assign. HR person keeps its Back
(exempt, see above). The ten read-only `[id]` detail pages keep their plain
"Back to list" text link — no Cancel there, so it is their only way out.
**Sample Costing reverses the first rule, by request**: every costing editor
(Costing, Costing 3–6, Ledger) shows a desktop `BackLink` "← Back" in its
header (user 2026-10-21 for Costing, 2026-10-23 for the rest: "ella costing
page layum … back button venum"). It is a `BackLink`, not a `<Button>`, so
`check:button-plan` stays green; do not remove it as a duplicate of Cancel.

Checked by `npm run check:button-plan` (inside `build:check`): a
desktop-visible "← Back to list" `<Button>`, and a `size="sm"` button in an
editor header band (`data-focus-region="header"`). Verified by being made to
FAIL first, against Sample Costing and the Garment Order editor before
`216fa07`. **Its floor:** "one filled button" is not checked — two filled
buttons that never show together look the same in source as two that do.

## The sidebar lists SUB-MODULES (STANDING)

**A module's sidebar shows groups and standalone screens — never a screen that
lives under another screen in the same list.** Two levels in the sidebar, the
third on the page. Master Data always had this shape (five sub-modules;
Materials' ~40 entities live on its hub) and every other module was a flat dump
of leaf screens until 2026-08-07, when the client reported the two as
conflicting.

Four distinct ways the lists were wrong. The third looks like a detail; the
fourth survived the first regrouping and is the one this section exists to stop
recurring:

- **A sub-module beside its own child.** Purchase listed `Indents` and
  `Indent Approval` as equals — the second is `/purchase/indents/approval`, a
  route *beneath* the first.
- **A family flattened into its members.** Planning's 20 rows are really 6 BOM
  screens and 6 PPM screens plus strays, with no BOM or PPM row to hold them.
- **The module repeated as its own first child.** Production listed
  `Production Board → /production`, Logistics `Shipments → /logistics`, Reports
  `All Reports → /reports`. The module label already navigates there
  (`sidebar.tsx`), so those were two rows opening one page.
  **This is about ROWS, and a hub CARD is not a row.** A sub-module that leaves
  out the screen its own work starts on just sends the operator hunting — Orders
  ▸ Order Entry listed Order Booking, Pack Ratios and Excess Orders but not
  Garment Orders, the screen an order is entered on (client 2026-08-08). So a
  group child MAY be the module root, and `owningNavHref` skips it when
  resolving: without that, visiting `/orders` matches the leaf, highlights the
  *sub-module*, and `parentStrong` drops off the module row — the operator lands
  on Orders and the sidebar tells them they are in Order Entry.
  **A group child may also be a screen ANOTHER group owns**, marked
  `cardOnly: true` — Order Entry lists Order Amendment because raising one is
  Order Entry work, while the row stays under Amendments beside the other three
  amendment screens. The flag is what keeps a second *listing* from becoming a
  second *row*: `owningNavHref` skips it (or the operator lands on the screen
  with the wrong sub-module lit) and `moduleLeafItems` skips it (or the command
  palette offers the same screen twice under two group labels). Both halves are
  asserted — a `cardOnly` child must resolve to somewhere OTHER than the group
  listing it, and never to nothing, which would mean the second listing
  orphaned it. **Cross-list, never re-parent**: moving the row instead would
  strand Order Amendment away from Material BOM / Process / Approve Amendment.
- **A LEAF THAT IS ITSELF A HUB.** The inverse of the first one, and it hides
  where the first is obvious. The 08-07 regrouping registered
  `/orders/garment-orders` as a leaf of Order Entry, described as "Create and
  track garment orders through their lifecycle" — the file was a 14-card
  `HubCard` grid duplicating `/orders`, right down to the same `PageHeader`
  title, and its own "All Orders" card pointed back at `/orders`. So the
  operator clicked a sidebar row, got cards, clicked a card, got the same cards,
  and the third click returned them to where they started; the 14 screens behind
  it were in no sidebar row and no search result (client 2026-08-08). **Every
  other assertion passed** — the route existed, resolved to its group and was in
  search — because "the route exists" is not "the route is a screen". Assertion
  8 in `check-module-groups.mts` is what catches it: a leaf's `page.tsx` may not
  import `HubCard` or `GroupHub`. Verify a new assertion by making it FAIL
  before trusting it; this one was, against a leaf pointed at a known hub, and
  it was the only check of the eight that fired.
  **A hub is fine as a GROUP** — `/orders/garment-orders` is one again (below).
  The rule is about a *leaf* rendering cards, so the fix for "this leaf is a hub"
  is to register it as a group, never to keep it a leaf and hide the import.

**A screen that loses its sidebar row keeps its URL.** A dissolved hub becomes a
`redirect()`, never a deletion, and it is declared in `REDIRECTED` in the check
script rather than quietly struck from `OLD_NAV_LEAVES` — the assertion "nothing
the old nav reached is orphaned" is only worth running while removing an entry
from it stays deliberate. The redirect target is asserted too, so a declaration
cannot outlive the file. `REDIRECTED` is empty today; keep the table, not the
habit of emptying it.

**GARMENT ORDERS IS BACK, AS A GROUP** (operator request, 2026-08-08). It was a
redirect for one day. What was wrong with it was never that the landing page
existed — an operator who has used the 14-step flow for years looks for it — but
that its card list was a hand-maintained literal, which is how its 14 screens sat
on the page and in no sidebar row simultaneously. So it returns as a registered
sub-module: `slug: "garment-orders"`, rendered by `GroupHub` from the same
registry the sidebar reads, and **every child marked `cardOnly`**. That is what
makes the restoration cheap — it adds exactly one sidebar row, and not one screen
changes owner, gains a second search hit, or leaves the flow group (Order Setup,
Order Entry, Amendments, …) that owns it. The amendment screens reach the
operator two ways on purpose: down the flow, or off the hub.

**AND THE HUB NESTS ONE HUB.** Its ten cards include `Amendments`, which opens
`/orders/changes` — so the four amendment screens are the FOURTH level: module
row, Garment Orders row, Amendments card, screen (operator request, 2026-08-08).
That is a card opening another card list, which is the shape assertion 8 exists
to ban, so the assertion was narrowed rather than waived: a hub-to-hub link is
allowed **only** when the target is a REGISTERED group of the same module and the
card is `cardOnly`. Both halves earn their place — registered means the nested
hub has its own sidebar row and its own search entries, so nothing is reachable
by cards alone; `cardOnly` means it did not steal them. What stays banned is
unchanged and is the thing that actually broke: **a card grid nobody declared**.

Permitting hub-to-hub links removed a loop that used to be structurally
impossible, so it is now asserted. Assertion 8 rejects a hub carrying a card
pointing at itself, and **assertion 9 walks the hub graph for longer cycles** —
A cards to B, B cards back to A, and the operator circles. Verified by making it
fail (a `/orders/garment-orders` card added to Amendments →
`hub cycle in /orders: /orders/garment-orders → /orders/changes →
/orders/garment-orders`) before being trusted.

Two things that came back with it. `/orders` is deliberately both the module row
and this hub's first card — assertion 5 tests the module root FIRST for exactly
this reason, since it is `cardOnly` *and* legitimately owned by no row in the
table (the module row owns it), and testing `cardOnly` ahead of it fails a
correct registry. And `Material BOM` (`/orders/material-bom`) was a card on the
legacy hub and is **not** restored: the route has never existed here, so it was a
dead tile — assertion 2 would now catch it, which is the point of registering the
cards instead of hand-writing them.

**One declaration, three readers.** `lib/nav/module-groups.ts` is the registry;
`nav.ts` derives `children` from it, `GroupHub` renders each hub page's cards
from it, and `nav-search.ts` reads it for the screens the sidebar now hides.
That is the same lesson `lib/reports/catalog.ts` records — the nav list and the
landing grid were once two hand-edited literals nothing kept in sync.

Four things that are not obvious and each cost something to learn:

- **Grouping does NOT move the leaf routes.** `/planning/fabric-bom` stays where
  it is; a group slug is a new route that renders tiles. Re-parenting would
  break every deep link and bookmark for no gain.
- **Which is why `owningNavHref` exists.** The sidebar highlights a child by
  prefix, and a leaf is not a path beneath its group — so without the registry
  lookup, `/planning/fabric-bom` highlights no sub-module and the operator loses
  their place. Master Data never needed it: its entities really do nest
  (`/masters/materials/yarn`).
- **Search must not shrink with the sidebar.** Nav search walks a module's
  `children`; once those are groups, "Fabric BOM" and every leaf-keyed
  `SECTION_ACTIONS` entry ("/hr/workers" → "New Worker") stop being findable.
  `moduleLeafItems()` is what puts them back, and it is asserted, not assumed.
- **Hubs are static pages, not one `[group]` route per module.** Four modules
  already own a dynamic segment at that level (`/orders/[orderId]`,
  `/stores/[storeId]`, `/sales/[opportunityId]`, `/logistics/[shipmentId]`), and
  Next.js refuses two slug names for one dynamic path — so a generic `[group]`
  beside them is a build error, not a style choice.

Sales and Reports keep a literal list: Sales already listed five sub-modules,
Reports is derived from the report catalog. Checked by `npm run check:nav`,
which asserts a hub page per group, a real route per leaf, no row beneath
another row, no row duplicating its module root, every leaf resolving back to
its group, every leaf still in search, and nothing the old flat nav reached
being orphaned.

**A LABEL IS ALSO WRITTEN DOWN IN THE PROSE, AND THE REGISTRY DOES NOT REACH IT.**
"Raise one on Orders ▸ Order Management ▸ Order Entry" is a *direction*, and a
direction naming a row that no longer exists is worse than none: the operator
goes looking, fails, and concludes the screen is broken rather than the sentence.
Renaming Order Setup → **Order Preparation** (client 2026-08-25), and then
Order Preparation → **Order Management** (client 2026-08-28), reached every
surface the registry drives and NONE of the strings, because a string is not a
row. The slug stayed `setup` through both. So `npm run check:nav-paths` resolves
every segment of every operator-facing menu path against `module-groups.ts` +
`submodules.ts`.

Three things it had to get right to be worth running, each learned by being made
to fail first:

- **Comments are stripped before scanning.** Most uses of ▸ in this repo are
  comments recording what the menu USED to say; rewriting history to quiet a
  check destroys the only thing those lines are for.
- **`Quantities ▸ Assort` is not a menu path.** The same glyph joins a tab to a
  grid *inside* one screen. In scope only when the FIRST segment is a registry
  label, so the check never guesses what a sentence meant — only whether the
  words it used are on the menu. A shorthand that skips the sub-module
  (`Orders ▸ Material BOM`) resolves, because the row is unambiguous.
- **The separator is borrowed once for a PERMISSION** — `Orders ▸ Approve` is
  `orders:approve`, not a row. That earns `// nav-path: exempt -- <reason>`,
  which reaches back over the whole comment block above a statement rather than
  a fixed number of lines.

It found `Associates ▸ Country/State` on the GSTIN screen the first time it ran:
the State master is under **Master Data ▸ GST**, and "Country/State" is two names
joined by a slash. Fix the WORDING to match the registry, never the reverse.

## Browser autofill (STANDING)

**The browser's memory is not a master list.** Chrome remembers every value ever typed
into a field and re-offers it as a plain white dropdown. On this app that is wrong three
ways (client 2026-08-01):

- It **looks authoritative and isn't.** Next to a field whose real options come from a
  master table, a browser-remembered `RAAGAM TEXTILS` reads exactly like a stored row —
  and picking it writes a value no master has.
- It **leaks between operators.** A shared shop-floor machine offers the previous user's
  customer names, party addresses and salary figures to the next one.
- It **steals ↓.** A field's list opens on ↓ (`raagam-keyboard-contract`); while Chrome's
  popup is up, Chrome eats ↓ to walk *its* suggestions. The contract breaks on exactly the
  fields where it matters most.

Off by default in the primitives, so a screen cannot forget: `Input`, `Textarea`, the
native branch of `Select`, `DataPicker` and `Combobox` all set `autoComplete="off"` plus
the `data-1p-ignore` / `data-lpignore` / `data-form-type` trio — the password managers
ignore `autocomplete` and read only their own opt-outs.

Two things worth knowing:

- **`<Select>` needs it for a different reason.** A dropdown has no typing to remember, so
  there is no popup — but Chrome will fill one from the saved address profile, silently
  rewriting a State or Country nobody touched.
- **The one legitimate opt-in is a value that belongs to the person, not the business** —
  the login screen's `email` / `current-password`, so password managers still work. Just
  pass `autoComplete`; the caller's spread wins, and the `data-*` trio drops itself so the
  opt-in isn't cancelled out by the manager opt-outs.

A **raw lowercase element is where this rule leaks**, since it inherits none of the above.
Raw text fields have stayed at one — the mobile search field in
`components/shell/mobile-nav.tsx`, which sets the attributes by hand — but the leak that
actually happened was a raw **`<select>`**: four of them across two Planning detail screens
(Fabric Consumption, Material Excess Plan) hand-rolled `<select className="…">` instead of
the primitive, so they carried no opt-out at all. Anything hand-rolled must set the
attributes itself or use `Input` / `Textarea` / `Select`.

Checked by `python scripts/audit_layout.py . --check autofill`, which reads
comment-stripped source (half a dozen files describe an `<input>` in prose) and skips the
types with no suggestion list — checkbox, radio, file, date. Opt out per line with an
`autofill: exempt -- <reason>` comment; the login fields above are the shape that earns one.

## A WHOLE-TABLE READ STOPS AT 1000 ROWS (STANDING)

**A read with no filter and no limit returns at most 1000 rows, in no fixed order, and says
nothing** (2026-11-21). The budget pull read all of `material_bom_amendment_requirements` and
kept its own order's rows in code; the table passed 1000 (1129), and RE 0038's budget 31 lost
all 52 Accessories Plan rows — no error, an empty section. Correct for months, broken by growth.

- **Narrow the read to what it is for** — `.in("bom_id", ids)`, `.eq("garment_order_id", id)`.
- **Need every row?** (a dashboard, a worklist) — `fetchAll` (`lib/supabase/fetch-all.ts`),
  pages of 1000 on a stable order (`.order(...).order("id").range(a, b)`).
- **A table small by nature** (a lookup, a master that cannot reach 1000 here) is declared in
  `SMALL` in the check, with its reason. A table that grows with orders never goes there.

`npm run check:unbounded-reads` (inside `build:check`) fails any NEW whole-table read. ~388
existing reads of tables all under 1000 rows on the day are recorded in
`scripts/unbounded-reads-baseline.txt` — it only shrinks (fix a read, then `--write-baseline`);
never add to it to make a new read pass. Verified by being made to FAIL first (a probe read of
the T&A table). The per-order tables (T&A, work flow, combos, CAD versions, PO lines, sample
processes, mixings) were moved to `fetchAll` the same day. Opt out per read with
`// unbounded-read: exempt -- <reason>`.

## A SECOND FK BREAKS EVERY EXISTING EMBED (STANDING)

**The day a table gains a second foreign key to a table it already points at,
every bare PostgREST embed on it stops working — all at once, everywhere, in
silence.** `purchase_orders` has `vendor_id` (the supplier) and `agent_id` (the
buying agent), so `vendors(name)` is no longer a question PostgREST can answer:

```
GET /purchase_orders?select=id,code,vendors(name)
300  PGRST201  'purchase_orders with vendors' is ambiguous
```

Eleven call sites across five services were in that state on 2026-09-02 — the
dashboard's approval queue, its overdue-PO alert and its spend-by-vendor tile,
the Tally PO export, three PO pickers, the PO cancellation list, GRN's open-PO
feed, the PO list and the PO **detail page** (that one uses `.maybeSingle()`, so
a 300 makes the page `return null` and the route 404s outright).

Name the foreign key column: `vendors!vendor_id(name)`. The **key stays
`vendors`**, so no reader changes — which is what makes the fix a one-token edit
rather than a refactor. `vendors!purchase_orders_vendor_id_fkey(name)` also
works; the column form is preferred because a constraint rename should not be
able to break a screen.

**IT WAS INVISIBLE FOR TWO REASONS, AND THE SECOND IS THE ONE TO LEARN.** Every
site reads `data ?? []` and never looks at `error` — the failure "A FAILED QUERY
IS AN ERROR, NOT AN EMPTY LIST" that `getAmendments` already records in its own
words. On top of that, `purchase_orders` holds **zero rows today**, so a broken
screen and a correct one are indistinguishable: nothing looks wrong until the
first purchase order is raised, at which point ten screens quietly report there
are none. An empty list is a real and unremarkable answer, so it gets believed
rather than reported — the same trap the "empty REPORT is the dangerous one"
note under Cascading filters describes.

A `.select()` string is not type-checked, not linted and not exercised by any
build, so nothing else in this repo can catch it. `npm run check:embeds` does,
against a DECLARED table of ambiguous pairs — same shape as `FLAGLESS_PICKERS` —
with the catalog query to regenerate it in the script's header. Run that query
whenever a migration adds an FK to a table that already has one to the same
target. Verified by being made to FAIL first against all eleven pre-fix sites.

## Function grants (STANDING)

**No function in schema `public` is executable by `anon`.** This app has no logged-out
surface — every `.rpc()` runs behind a session and the anon key is only the transport key.
So a function reachable without a login is always a mistake, and for a `SECURITY DEFINER`
one it is a hole straight through RLS.

**A new function is born anon-callable by TWO independent grants**, which is the whole
reason this keeps happening:

- `=X/owner` — Postgres's own built-in `EXECUTE TO PUBLIC` on every new function.
- `anon=X/owner` — Supabase's default privileges, a *separate direct grant*.

Revoking one leaves the other standing, and the migration reads as a lockdown either way.
So it is always both, in one statement — the idiom 0042 · 0352 · 0382 already use:

```sql
revoke all on function public.foo(text, uuid) from public, anon;
```

`revoke … from public` alone is exactly what 0383 wrote, and `creator_names()` stayed an
unauthenticated name oracle until 0385 came back for the other half. 0386 then found eight
more functions in the same state.

**0387 closed the default, so this should not recur** — but only in its GLOBAL form.
`alter default privileges … IN SCHEMA public revoke execute on functions from public` runs,
succeeds and does *nothing*: a new function's ACL starts from Postgres's built-in default
and pg_default_acl entries are merged **on top**, so a schema-scoped entry can only add. It
was in 0386 for an hour, silently. Drop the `in schema` clause and the same statement works.

**A function that genuinely should answer a logged-out caller must now say so in writing**
(`grant execute on function public.foo() to anon;`) and justify it in its migration. There
are none today.

**Verify from the catalog, never by reading the migration.** Both bugs above applied
cleanly and reported success — `{"success": true}` means the SQL ran, not that it achieved
its stated goal. `scripts/check-anon-grants.sql`; both checks must return zero rows. Note
its CHECK 2 exists because CHECK 1 cannot catch a broken default on its own — the functions
it inspects were fixed by hand, so it passes while the *next* one is still born open. That
is precisely how 0386 asserted its own success and shipped a no-op.

## A sub-detail Sheet's size (STANDING)

**A `[Click]`-opened sub-detail — a small picker or grid opened from inside an ALREADY-OPEN
editor, with no Save of its own — is `size="sm"`.** `Sheet`'s own default is `"lg"`
(full-screen), which is right for a top-level entity editor and wrong for everything
smaller, and nothing forces a call site to override it.

**THIS WAS ALREADY THE APP'S OWN CONVENTION FOR ONE CATEGORY, AND TWO NEW SCREENS MISSED
IT** (2026-09-03). Every masters quick-create sheet (`fabric-quick-create-sheet.tsx`,
`yarn-quick-create-sheet.tsx`, `category-quick-create-sheet.tsx`, `size-group-quick-create-
sheet.tsx`, `garment-quick-create-sheet.tsx`, …) already opens at `size="sm"`. Fabric BOM ▸
Manual's two new `[Click]` popups — Components and Widths — did not, and defaulted to
`"lg"`, then were moved to `"md"` in an earlier pass of the same day. Both were still
wrong: `md` is `max-w-6xl` (1152px), and a table three columns wide sitting inside it left
a blank pane large enough that the operator asked twice, independently, why the fields were
"this much huge" and why there was still blank space. `sm` (`max-w-md`, 448px) was the fix
both times, and it is the size this app had already chosen for the same shape of screen
everywhere else.

**`md` is still correct for a sub-detail that carries a `ChildGrid`.** Style ▸ Process
(`components/orders/style-process-sheet.tsx`) is deliberately `md`, and its own comment
records why at length: `ChildGrid`'s responsive table only switches in from a ~512px
container, so `sm`'s ~408px of content dropped it to stacked cards with no column headers
(client 2026-08-12, screenshot 2266) — a real defect, not a preference. **That reasoning
does not transfer to a hand-rolled `<table>`.** A plain table has no such breakpoint; it
renders identically at 300px or 1100px, so nothing is bought by giving it `md`'s width, and
the blank space above is the cost of doing so anyway. Ask which kind of grid is inside the
sheet before picking the size — never copy `md` from a neighbouring sub-detail on the
assumption that "it's the same kind of screen".

**Three more props go with `size="sm"` on the same kind of sheet, all three already
established by Style ▸ Process and applied to Components/Widths the same day:**

- **`alignToPane`** — centred over the content pane (the sidebar rail's width is not the
  operator's content), not the full viewport.
- **`origin={rect}`** — the triggering `[Click]` button captures its own
  `getBoundingClientRect()` on click (`currentTarget`, never `target` — the click can land
  on a text node inside the button) and hands it to the sheet, which grows out of that
  button rather than fading in at the screen's centre.
- **`footer={<SubSheetFooter onDone={onClose} parent="…" />}`** whenever the sheet has
  nothing of its own to save — its rows live in the parent document's own state and are
  written by the parent's own Save. A sub-detail with fields, a grid and nothing after them
  but an ✕ already read as broken once (client 2026-08-14, "missing save button", on Style
  ▸ Process) — `SubSheetFooter`'s own file carries that history. The same shape recurs
  anywhere a `[Click]` opens a sheet inside a screen that has not saved yet: the popup must
  not imply it saves on its own.

**NOT YET ENFORCED BY A SCRIPT.** This section was written the same day the pattern was
named, from two screens — it has not been swept across the ~81 files in this app that render
a `Sheet`. Most of those are full masters editors, correctly `lg` by not specifying it; the
real candidate list is the smaller set of nested `[Click]` sub-details scattered through
`components/orders/*-sheet.tsx` and similar, each of which needs to be looked at rather than
mechanically re-flagged. Until an audit script exists, a new sub-detail sheet gets this right
by reading this section, not by a check catching it after the fact.

## An order's reports are declared once (STANDING)

**Every report printed for ONE order is an entry in `ORDER_REPORTS`
(`lib/orders/order-reports.ts`)** — and that entry is the only thing that links it.
Three readers map over it: the report strip on every order document page (where
Order Entry's row-menu "Reports" lands), the Fabric BOM editor's own Reports sheet,
and the generic `/orders/<id>/reports/<key>` route that gives a report without a
page of its own a URL keyed on the RE Number.

It exists because the strip used to be a hand-typed list of three, and the three
Fabric BOM reports built after it (Entry Register, Yarn & Fabric Requirement,
Printing Requirement) lived only behind a button inside the Fabric BOM editor —
"Order Entry report option is not linked with the actual report" (client
2026-09-19). Each report was right; none was reachable from the order.

**Never hand-type a report's tab, menu entry or link.** Add the registry entry; a
`fabric-bom` report then needs one view in `FABRIC_BOM_REPORT_VIEWS` (a type error
until it exists) and is linked everywhere at once. A new source (Budget, IWO, …)
either gets its own page under `app/(app)/orders/[orderId]/` or a branch on the
generic route. "Current BOM" is resolved by `currentFabricBom()` and nothing else.

Gated by `npm run check:order-reports` (inside `build:check`): every entry is
reachable and rendered, every per-order folder is registered or listed in
`NOT_REPORTS` with a reason, and every `load…Report` / `load…Register` server
action under `lib/orders/` is rendered only from files that read the registry.
**Its floor:** it recognises a report by its loader's NAME, so name loaders
`load<Thing>Report`. Verified by being made to FAIL first, against the Fabric BOM
sheet as committed before the registry.

## Order Amendments (STANDING)

**An approved order is changed only through an Amendment Entry, and the entry's
scope is enforced in the database.** `Orders ▸ Order Amendments` is the register
(0604 · 0616, 2026-09-22): the merchandiser raises an entry on an APPROVED RE —
who asked, which MODULES change, mandatory remarks — and the RE moves to
`amending` with the UNION of those kinds' `(table, columns)` allowlists frozen on
the entry. `refuse_when_order_locked()` reads that frozen scope, so a
stale tab, `lib/data-io` or a second window is refused the same way the screen
is. `open` / `amending` / `approved` are the three states; `sync_re_status_from_budget`
never drags an amending order back to `open`.

- **A BUDGET WITH THE MD LOCKS ITS ORDER TOO (0652, client 2026-09-29).**
  While any budget covering an RE is `submitted`, the order and both BOMs are
  refused exactly as if approved — `order_pending_of` + the pending half of
  `order_lock_message` ("Waiting for MD approval — … until the MD approves it
  or sends it back for rework"), twin `orderPendingMessage`. `order_lock_of`
  still means APPROVED only; `orderLocks()` carries both, so editors' banners
  and greyed row icons need nothing per screen. The way out must exist: a
  CANCELLED run returns its budget to draft (0652), and budget decisions read
  **Approve · Request Rework** (`ApprovalActionBar rework`) — Request Rework is
  the engine's reject; Return is withheld, since on the one-step MD flow it
  re-queues to the MD while the merchandiser stays locked out.
- **THE OPERATOR'S WORD IS "REVISION" (client, 2026-09-23; 0623).** Every label,
  button, badge and message says Revision — Orders ▸ Order Management ▸ Order
  Revisions, Raise Revision, Rev #n, Waiting Revision — and the two database
  sentences (`order_lock_message`, `order_amendment_refusal`) with their TS twins.
  LABELS ONLY: tables, functions and routes (`/orders/order-amendments`) keep
  the old word, so no link or entry broke. NUMBERING followed on 2026-09-24
  (0624, user): a NEW entry is `REV/26-27/000n`, continuing the year's one count
  across both prefixes; the entries already raised keep their `AMD/…` numbers.
- **AN AMENDMENT IS WORKED INSIDE ITS OWN PAGE (user 2026-09-23).** The register
  is the one way in (Raise Amendment → order picker); Order Entry's three-dot menu
  carries no Amend items, and Order Entry / the BOM screens show an amending order
  READ-ONLY with a sentence pointing at Orders ▸ Order Amendments. The workspace
  `/orders/order-amendments/<entry>` has tabs — Overview · Order · Fabric BOM ·
  Material BOM · Budget — each hosting that module's OWN editor on the order
  through `useEmbeddedEditor` (open the one record, hide the list, return to the
  Overview on Save / Cancel). Never copy an editor into the amendment; embed it.
  Send to MD and + Add module live on the Overview.
- **THE MODULE IS THE CHOICE (0619, doc/order/amenment update.md §2).** Order
  Entry · Material BOM · Fabric BOM · Order Budget. Order Entry is picked with its
  detail (the five order kinds — PO Qty, Delivery Date, FOB Price, Color Combos);
  each other module IS one kind (`material_bom_revision`, `fabric_bom_revision`,
  `budget_revision`). The module is DERIVED from the kinds (`modulesOf`), never a
  second column. **An unpicked module stays read-only** — "Order Entry + Fabric
  BOM keeps Material BOM read-only" is asserted by `check:amendment-scope`.
- **A PICKED MODULE OPENS WHOLE (0627, client 2026-09-24: "click back into any
  chosen module … edit and re-save freely").** The kinds no longer narrow Order
  Entry: any Order Entry kind opens the WHOLE order document — Order Info,
  Styles, Pack Types, every grid, T&A — and the kinds survive only as what the
  MD is told changed. A picked Fabric BOM also opens the order's dyeing/print
  tables its Colour/Print tab writes. It is a READ-TIME overlay in
  `order_amendment_of` (twin: `scopeFromJson`'s `ORDER_ENTRY_WHOLE` /
  `FABRIC_BOM_PALETTE`), like 0622's files — the seed and every stored scope
  are untouched, so it reached the entries already open. What did NOT move: an
  unpicked module, an approved order with no revision, and a budget with the MD
  (`assertEditable`) all stay locked.
- **A quantity or colourway kind opens the BOMs' DERIVED rows only**
  (`BOM_DERIVED_SCOPE`: requirements, yarn purchase / stage process weights, the
  header's computed stamp) — so an untouched BOM recalculates while its authored
  rows stay as approved. Never widen that back to the whole BOM (0604 / 0618
  did; 0619 narrowed it).
- **The budget has no trigger lock, so its module rule lives in
  `lib/orders/budget/amendment-scope.ts`**, read by the screen AND by
  `updateOrderBudget` / `submitBudget`: without Order Budget picked, Expenses,
  CMT and every rate the approved version priced stay as approved; an UNPRICED
  line stays open, because Manual Entry Needed sends the operator to exactly it.
  The frozen scope carries a marker (`order_budget_lines`) the trigger ignores.
- **The TS mirror is `lib/orders/amendments/amendment-entry.ts`** and
  `npm run check:amendment-scope` (inside `build:check`) replays the seed —
  0604, then 0618, then 0619's four operations, each of which must be FOUND.
  Edit the seed and the mirror together, or the build fails — deliberately.
- **A write action names its AREA**: `assertOrderWritable(orderId, "order" |
  "fabric_bom" | "material_bom")`; a BOM recalculation calls
  `assertOrderRecalculable(orderId, area)` instead, which also passes where only
  the derived rows are open. Never a constant "any" — a guard phrased as
  "restrict only in case X" leaks through every state that is not X.
- **The Order Entry save is scope-aware**: the header patch is narrowed to the
  open columns and a grid the scope does not open for insert AND delete is
  SKIPPED, not rewritten unchanged — "delete every row and put the same rows
  back" is two writes the trigger refuses.
- **`UnlockScope area` is the one exception to "a lock only ever adds"**, and it
  lifts the lock only for an area in the set the SERVER resolved from the frozen
  scope (`MasterFullScreen locked.open`). Sections unlock whole by rail key; three
  header fields unlock by name (`delivery_date`, `excess_pct`, `money_terms`).
- **Propagation recomputes DERIVED rows only, never authored ones.** Hand-authored
  rows are never rewritten; derived rows are recalculated automatically from the
  stored authored rows (`recalculateFabricBomDerived` /
  `recalculateMaterialBomDerived`), and `refuseUnreadyOrders` still refuses a
  budget whose BOM reads `recalculate`. What a recalculation cannot fill (a new
  colourway with no fabric weight, a line with no rate) is a **Manual Entry
  Needed** item in the spec's sentence (`lib/orders/amendments/manual-entry.ts`)
  with a deep link to the exact cell (`/orders/budgets?budget=&line=&field=`).
- **Submit re-verifies each picked module** (`amendmentSubmitProblem`): Order
  Entry's stored Style PO Qty against its Quantities, and a Fabric BOM computed
  SINCE the entry opened.
- **The register's Status is derived** (`entryStatusOf`: outcome × budget status)
  — the spec's DRAFT · PENDING_MD_APPROVAL · APPROVED · REJECTED, plus Abandoned /
  Superseded — and lists ONLY orders with an entry (spec §1); the way to a
  never-amended order is Raise Amendment's order picker. Its Margin Delta reads the
  entry's own `amended_kpis` (stored at submit) — nothing there computes a profit.
- **A CONFIRMED ORDER'S BUDGET IS REVISED, NEVER REJECTED (0916, client directive
  2026-11-20).** The approver's negative action on a budget whose order is approved or
  amending reads **Revise** (`ApprovalActionBar rework="revise"`), and the terminal
  trigger sends the budget back to the merchandiser as a DRAFT inside the open revision,
  reason in `decision_remark` — no V0 revert. The legacy `decideBudget` refuses
  `rejected` for such an order. A FIRST budget keeps Request Rework. So the reject
  below now reaches only an Abandon, not the MD's decision on a revision's budget.
- **REJECT REVERTS TO V0, INSIDE THE TRIGGER (0619).** `approval_apply_terminal`
  calls `order_amendment_revert`: the order, both BOMs (from `order_snapshot`,
  children deleted deepest-first, V0 upserted parents-first by id) and the budget
  (from `budget_snapshot`) go back exactly, the budget's V0 approval re-locks the
  RE, and the entry closes `rejected` with the MD's reason. A revert that cannot
  complete rolls back to its savepoint and NEVER loses the reject — the entry
  stays open (`returned`) and `revert_error` says why. Abandon uses the same
  revert. The lock stands down only for the order whose open entry carries
  `reverting_txid = txid_current()`, a column no client can write.
- **V_FINAL (spec §4B).** At the FIRST raise, every per-order report is run by its
  own loader and frozen in `order_amendment_report_snapshots`
  (`captureVFinal`); while the order is amending every report route and both
  editors' report sheets print that frozen copy (`vFinalFor`), with a banner and
  a "show proposed" switch. Each `ORDER_REPORTS` entry names its `vFinal` source,
  and `check:order-reports` fails a report page that does not ask for it. A
  superseding raise copies the frozen copy; it never re-captures (the live rows
  are already amended by then).
- **`order_budget_revisions` ↔ `garment_order_amendments` is PGRST201-ambiguous
  in BOTH directions** since 0604 — always `!garment_order_id` / `!re_amendment_id`
  (declared in `check-embeds.mjs`). And `check:embeds` cannot see a select held in
  a `const`: keep the literal at the `.from()` call.

## Build the UI compact the first time (STANDING)

**A screen is width-laid-out from its first commit — never built loose and compacted
afterwards** (user, 2026-09-18: "every time while developing the UI issue happens and we
need to fix it … if I develop anything it should come with proper UI"). The Budget module
is the reason this is written down: five phases were built faithfully to the OLD layout
rules (every field `size="sm"`, any grid over ~6 columns `forceCards`), and a sixth phase
then re-laid every screen. The rules had moved on and the instructions had not.

- **Fields:** `FieldRow` + `<Field w=…>`, the seven steps of `lib/ui/sizes.ts`, by the kind
  of value. Fractional `size=` / `FieldGrid` are legacy for new code.
- **Sections:** a definite `max-w-[Nrem]` cap with its arithmetic in a comment.
- **Grids:** every column `width: FIELD_WIDTH_CSS.<step>` in a named `…Columns` array,
  `tableFrom="5xl"` literal on the tag, columns + 72px ≤ 1155px. Re-cut before `forceCards`.

The full rule is the **`raagam-screen-layout` skill's "BUILD IT COMPACT THE FIRST TIME"**;
its `assets/` templates are width-laid-out, so copy them.

**IT IS A GATE, NOT A NOTE.** `npm run check:grid-budget` (inside `build:check`) now FAILS a
`<ChildGrid>` whose props it cannot read — a spread or a `tableFrom={…}` expression — and
reads vocabulary widths (`FIELD_WIDTH_CSS.hug`) from `components/ui/field.tsx`. Before
2026-09-18 it read neither, so all ten Budget grids were silently unmeasured, shipped at a
`6xl` threshold the check exists to refuse, and the run still ended green. **A screen is not
done until that check lists every grid it touched as an `ok` line by name** — absent is not
ok. Verified by making it fail first against the Budget screen's `costGrid`.

## Approval SLA and escalation (STANDING)

**A step with a deadline is a step that escalates by itself.** `doc/order/newfeature.md`
§3: a budget approval left untouched past its SLA goes up to the next authority, and
nobody has to notice. Declared once — `sla_minutes` + `on_sla_breach` on a flow step
(0601) — and read by four things that cannot drift apart: the clock trigger, the
sweeper, the queue's Overdue pill, and the sentence the Flows screen prints back.

**MINUTES, AND THE SKILL SHIPS HOURS.** The client's matrix is "30–120 mins", so
minutes is the stored unit. `sla_hours` was in `lib/approvals/types.ts` from the day the
engine landed and was **read by nothing** — the exact state `dynamic-approval-flow` names
in its key constraints: *"a column no code reads is worse than a missing one: it lies to
the admin who set it."* It was deleted in the same change that made `sla_minutes` real,
because two fields competing to be the one that works is that lie with a second door.

**THE TICK IS THE PART THAT FAILS SILENTLY.** There is no `pg_cron` on this project
(checked against `pg_extension`), and a SQL schedule could not send a web push anyway —
that is `web-push` + VAPID, a Node concern, and an escalation the MD learns about when
they next open the app is a note, not an escalation. So:

- `vercel.json` runs `/api/cron/approval-sla` every five minutes. **It refuses every
  request without `CRON_SECRET`**, and answers 503 rather than falling open: the route
  advances approvals past the people who were meant to make them, and an unset
  environment variable is not consent. Set it in Vercel or **nothing ever escalates** —
  and nothing looks wrong, which is the whole danger.
- `proxy.ts` stands down for `/api/cron/`. Without that the session gate answers a
  cookie-less cron with a 307 to /login, which a scheduler records as a SUCCESS.
- `/approvals` sweeps opportunistically on load, throttled to once a minute per server
  instance, so a misconfigured cron degrades to "escalates when someone opens the app"
  instead of to nothing. It is the net, never the mechanism.

**ESCALATING INTO A VOID IS THE STRANDING BUG WEARING A DIFFERENT HAT**, and it is
refused in two places rather than one. `approval_validate_steps` rejects
`on_sla_breach = 'escalate'` on the LAST step at flow-save time, where the admin is
looking; `approval_sweep_sla` additionally declines to advance into a step whose role
has no holders today. A run pushed into nobody's queue raises nothing and is chased by
no one.

**A FLOW NAMING A ROLE NOBODY HOLDS FAILS THE SUBMIT, NOT THE FLOW.**
`approval_start_run` asserts step 1 has an approver and RAISES — so the Factory Manager
→ MD chain (0602) is seeded **`is_active = false`** and switched on once somebody holds
the role. An active chain into an empty role means every budget submit fails, today,
with a message about approver resolution. The Flows screen already warns "nobody holds
this" in red beside the step; the inactive seed is what puts that warning in front of
someone before it costs a submit.

**"Overdue" is answered in SQL** (`approval_my_queue.is_overdue`), never from
`Date.now()` in a render. The React Compiler refuses the impure call outright, and it
would be the wrong clock besides: a phone whose time is days out would paint half the
queue red. FALSE also covers "no deadline was set", which is not "on time".

**THE APPROVER WHO MISSED IT IS NOT TOLD, BY DEFAULT — and that is the decision, not
an omission** (user, 2026-09-20): *"If managers feel penalized or nagged by SLA breach
notifications, they tend to blindly hit Approve just to clear the notification clock —
defeating the purpose of budget oversight."* The escalation already unblocks the
factory, and the missed approver's own queue updates itself, so they cannot act on an
item that has moved on. The requester IS always told, because the route their own
document took changed.

It is switchable per step — `notify_missed_approver` (0603), a tick in the Steps grid —
and **per STEP rather than as an app setting**, for the reason `steps_snapshot` exists:
a run freezes its steps, so a policy on the step travels with the request. A global
switch read at sweep time would change the rules under every request already in flight.
`true` is REFUSED anywhere but `escalate` — on a reminder those same people are already
the ones told — so the switch does not render on a step where it could do nothing. Even
switched on, the notice says what happened to the DOCUMENT ("no longer waiting on you"),
never what the person failed to do: a reprimand is what produces the rubber-stamping the
default exists to avoid.

Verified by being made to FAIL first — the validator's five refusals, the clock not
re-arming on an unrelated UPDATE, a second sweep reporting `breached = 0`, and the
escalation returning the LEVEL 1 holders rather than the people it escalated to. Full
reasoning in `supabase/migrations/0601_approval_sla_escalation.sql` and
`0603_approval_notify_missed_approver.sql`; the plan and what was already built in
`doc/order/newfeature-plan.md`.

## Permission overrides (STANDING)

**A named user may edit an APPROVED order in place — no revision, no MD — only through
an override, and the override lives INSIDE the two lock triggers, never beside them.**
Spec `doc/email role system.md`; what was built and every decision against the spec in
`doc/order/permission-override-findings.md` (0650 · 0651 · 0653 · 0655 · 0656).

An admin or the MD grants `(email, key, expiry ≤ 30 days, reason)` on **Administration ▸
Users & Access ▸ Approved Order Edits** (`/admin/permission-overrides` — restored
2026-11-13; for six weeks it redirected to a screen that never rendered it, so nothing
could be granted). The keys ARE the Raise Revision kinds (`price_change`,
`qty_addition` … plus `material_bom` / `fabric_bom` / `order_budget`), and what a key
opens is that kind's revision SEED — **without** 0627's whole-document overlay, so a Price
Change override opens the price tables and nothing else. Four rules hold it together:

- **THE TRIGGER IS THE CONTROL.** `refuse_when_order_locked` and
  `refuse_when_budget_approved` ask `order_override_scope()` / `budget_override_commit()`
  ONLY inside the branch where the lock is already about to refuse — an open order's save
  makes no extra lookup. A write let through is logged to `override_row_log` IN THE SAME
  STATEMENT (R-7); the field-level `override_audit_trail` is derived when the save closes.
  **Whoever next re-creates either trigger must start from the latest body** —
  `npm run check:permission-overrides` finds the latest migration defining each and fails
  if any line of 0576 / 0619 / 0653's bodies is missing from it. That is how 0617's guard
  was lost twice, and why the check exists.
- **A GRANT IS NOT A STANDING KEY — A SAVE OPENS A COMMIT.** The trigger honours a grant
  only through an open `override_commits` row (≤ 30 min, the caller's own, carrying the
  mandatory reason). Save paths wrap their unchanged body in `saveUnderOverride()`
  (`lib/orders/overrides/commit.ts`); `updateAmendment` / `updateFabricBom` /
  `updateMaterialBomAmendment` / `updateOrderBudget` take an optional `override` and are
  byte-for-byte the old save without it. A new save path in these four modules that
  should honour overrides takes the same optional argument — never its own lock bypass.
- **NEVER WHILE A REVISION OR THE MD HOLDS THE ORDER.** Amending and pending-MD orders
  stand the override down (a revision's Reject reverts whole modules to V0 and would erase
  it). The grantee must already hold `orders:edit` — the override lifts the approval lock,
  it does not stand in for the role.
- **LOOKUPS NEVER GO THROUGH A TABLE THE SAVE REWRITES.** The budget commit is found by
  `override_commits.budget_id`, not through `order_budget_orders`, which the budget save
  deletes and re-inserts (0651 did, and every budget override save would have failed).
  Any new resolver the triggers call obeys the same rule.

Verified by `scripts/permission-override-smoke-test.sql` — dry-run blocks that always end
in `raise exception`, impersonating the `*.audit@raagam.test` logins; run each block and
read `0 FAIL` from the message. Blocks that need a real DELETE run with merch's claims but
without `set local role authenticated`, because of the finding below.

**FIXED 2026-10-01 (0678): a LINE of an order document is deletable by `orders:edit`.**
Every order editor saves a grid by deleting its lines and inserting the new set; the
delete policies asked `orders:delete`, so for an edit-only role (Merchandiser) RLS turned
each DELETE into 0 rows SILENTLY and the INSERTs duplicated every line. 0678 rewrote the
96 line tables' delete policies to `edit OR delete`, keeping each one's row scoping; the
38 DOCUMENT tables (order, BOMs, budgets, plans, advices …) still need `orders:delete`,
which is what the Delete button means. The lock triggers are untouched, so an approved
order's lines are refused exactly as before. **A new order line table copies the line
shape** — a delete policy on `orders:delete` alone brings the doubling back. The same
pattern is still live in other modules (masters 43 child tables, sales 42, purchase 18,
hr 15, stores 13 …) and is NOT fixed there.

## Every alert has a name; every job leaves a run (STANDING)

**`notify()` takes an event key first** — `notify("cad.new_order", target, payload)`
(0673, 2026-10-01). The key is declared in `lib/notifications/events.ts` and nowhere
else, and a new alert does not compile until it is. Before this an alert's only identity
was its title text, so Administration ▸ System ▸ Notifications had nothing to switch,
copy or count. A new alert is three edits: the registry entry, a seed row for it in
`notification_event_settings` in a migration, and the call. `npm run
check:notification-events` (inside `build:check`) fails if the three disagree, or if a
declared alert is raised nowhere — verified by being made to FAIL first.

- **`mandatory: true` is for an alert that moves work** — an approval waiting on someone.
  An admin cannot switch it off (the screen locks it AND 0673's check constraint refuses
  it); switching one off strands the document with nobody told.
- **The admin can ADD recipients (CC), never remove the code's own.** "The merchandiser
  of this order" is per-record knowledge a role picker cannot express.
- **Admin reads go through 0675's `SECURITY DEFINER` readers, never a wider policy on
  `notifications`** — Realtime enforces that table's SELECT policy row by row, so
  loosening it would stream every user's alerts into every admin's open tab.
- `notify()` never throws and logs EVERY call to `notification_dispatches`, including
  the ones it suppressed (switched off, reached nobody) — "why didn't I get it?" must
  have an answer on screen.

**Every `/api/cron/<key>/route.ts` calls its sweep through `runJob("<key>", "cron", …)`**
(`lib/jobs/run.ts`, 0677), which writes a `job_runs` row. A route that calls its sweep
directly works and records nothing, so Scheduled Jobs reports a healthy job as never
having run. A job is declared in `lib/jobs/registry.ts`, scheduled in `vercel.json`, and
routed under `app/api/cron/` — `npm run check:jobs` (inside `build:check`) holds the
three together, including the schedule string, since "late" is measured against it.
Plan and phases: `doc/admin/notification-management-plan.md`.

## Locations: allocated units only (STANDING)

**Normal user = allocated units only. Super Admin = every unit. Master Data =
shared** (client 2026-10-03). Three units: Raagam HO (`HO`), Unit 2 (`U2`),
Unit 3 (`U3`) — 0772 (2026-10-31) renamed the unused Unit 1 row to Unit 3 in
place and Head Office to Raagam HO; there is no Unit 1. Raagam HO is ONE unit, not a consolidation — anyone who needs more is allocated
more. Work still happens in one unit at a time (the topbar switcher); the
allocation is the set a person may switch between.

- **One source.** Users & Access ▸ Users ▸ **Units** — the row's Units column, or
  the person editor's Units section; User Permissions merged into Users 2026-11-13 (`user_access` +
  `user_access_locations`) is the only thing that gives a normal user a unit.
  A role's location no longer does (0680): `has_permission` never read it, so it
  only ever competed with the allocation, and a role given "at any location"
  silently opened every unit. The Users screen no longer asks for one.
- **A detail table follows its document.** A table without `location_id` under
  a unit-scoped parent ANDs `public.lv_<owner>(<fk>)` into every policy — the
  owner being the document it belongs to, never a reference (staff, workers,
  stores …) it merely names. 0680 generated the predicates and narrowed ~143
  tables at once; a new child table must do the same or be marked
  `location-scope: exempt -- <reason>`.
- **A SECURITY DEFINER report reads past RLS**, so it must take its unit from
  `current_location()` itself — never from a `p_location` the screen passes,
  where NULL means "every unit". 0681 wrapped the 17 that existed; no unit →
  no rows, never all rows.
- **The privileged client has no current unit.** A `createAdminClient()` insert
  into a table whose `location_id` defaults to `current_location()` is refused
  (NOT NULL) — state the parent document's unit explicitly. Receivables from
  shipments and payroll journals were silently failing exactly this way.

Checked by `scripts/check-location-scope.sql` (CHECK 7: detail tables, CHECK 8:
the one source); every check returns zero rows. Open follow-up: approval runs
(`approval_runs` is subject-polymorphic and exempt for now).
