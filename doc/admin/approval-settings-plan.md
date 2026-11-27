# Approval Settings — one screen that sets every module's approval chain

Mockup (4 artboards): https://claude.ai/artifact/G3XTnUj9XNHH8BqpisepsZ

Plan, 2026-11-24. Source: the "Centralized Approval Module Settings" spec the user pasted
(4 zones: module · trigger · tiers + escalation · actions + signature). **Not built yet.**

## 0. The short version

The spec describes a "Universal Approval Engine". **Raagam already has one** (0500–0505,
skill `dynamic-approval-flow`), and 25 workflows already run through it into one My
Approvals inbox. So this is **not a rebuild**. It is five gaps, plus one rule that makes
every future module plug in the same way.

| Spec zone | What exists today | Gap |
|---|---|---|
| A · Module & scope | `WORKFLOWS` registry (25 keys), the flow's unit scope, criteria | The builder makes the admin TYPE a criteria key; it does not know what facts a module sends |
| B · Trigger & threshold | Criteria operators (`gt` `lt` `in` …), `app_rules` (gain %, loss %) | WHETHER a document needs approval is decided in code (e.g. PO "over budget"), not on the screen. No "auto-approve within tolerance" |
| C · Tiers & escalation | Multi-step flows, per-step SLA in minutes, escalate / notify (0601), approvers = role ∩ Approve tick (0854) | None worth building. The screen only needs to show it better |
| D · Actions & signature | Approve · Return · Reject engine actions; `rework="revise"` hardcoded per screen; signature only on PO (0764) | Allowed actions are not set per flow. **Hold** does not exist. Signatures are PO-only |
| (unstated) Future modules | Adding a workflow = 4 hand-done edits nobody checks | No contract and no check |

## 1. What we will NOT take from the pasted spec

- **The hardcoded role dropdown** (`ROLE_GM`, `ROLE_MD` …). Approvers come from the Roles
  table, narrowed by the Approve tick on Users & Access (0854). A hardcoded list goes stale.
- **One global "Escalation 2 hours" box.** Escalation is set per tier already (0601). A
  global value would change the rules for requests already waiting (0603's reason).
- **"Reject disabled" everywhere.** It is a per-flow choice (section 4). Some confirmed
  documents must never be rejected (0916, 11-21 rules). Others, like Leave, need Reject.
- **The pasted TSX** (shadcn `Card`, `Badge`, amber/emerald panels, `h-7` buttons). It breaks
  the button-shape, status-tone and layout checks. The screen uses our own primitives
  (`MasterFullScreen`, `ChildGrid`, `ToggleGroup`, `Field w=…`).
- **The bracketed citations** `[131–134]` are from the source document and mean nothing here.

## 2. Phase 1: one Approval Settings screen (Zone A, Zone C)

**Where:** Administration ▸ System ▸ **Approval Settings** (`/admin/approval-settings`).
`/approvals/flows` redirects there (kept URL, listed in `REDIRECTED`).

**Shape:** a master list on the left and the editor on the right.

- **Left: every workflow, grouped by ERP module** (Orders, Purchase, Process, Sample, HR …),
  read from `WORKFLOWS`. Each row shows a state, computed, never typed:
  - `Chain set`: has an active flow, and every tier has at least one approver
  - `Nobody can approve`: a tier resolves to zero people (today 9 flows route to MD, held by nobody)
  - `No chain`: the module would fail to submit
- **Right: the selected workflow's flows** (a workflow may have several, picked by criteria
  and priority), each opened in the 4-zone editor:
  - **Zone A:** unit (All / HO / U2 / U3), priority, active
  - **Zone B:** trigger (Phase 2)
  - **Zone C:** tiers as a `ChildGrid`: Tier · Role · named people · SLA minutes · on breach
    (none / remind / escalate) · tell missed approver. Under each tier, a **live
    "Goes to: A, B"** line from `approval_step_approvers`, so the admin sees real people,
    not a role name.
  - **Zone D:** actions + signature (Phase 3)
- **A "Test it" box:** type sample facts (amount 52,000, unit U2) to see which flow would
  run and who would get it. `resolveFlowPreview` already does this; it only needs a face.

No database change in Phase 1. It is a new face on the existing tables.

## 3. Phase 2: triggers the admin can set (Zone B)

### 3a. Every workflow declares its FACTS

`WorkflowDecl` gains `facts`: the context values its `startApproval` call sends, each with a
label, a type and a unit.

```ts
purchase_order: { …, facts: {
  over_budget_amount: { label: "Over budget by", type: "money", unit: "₹" },
  over_budget_pct:    { label: "Over budget",    type: "percent" },
  total:              { label: "PO value",       type: "money", unit: "₹" },
  item_class:         { label: "Item class",     type: "list", options: "item_classes" },
}}
```

The trigger editor then offers **picklists, not a free-text key**: "PO value · is more than ·
₹ 1,00,000". The free-text key is how `oder_budget` matches nothing forever.
**`npm run check:approval-facts`** (inside `build:check`) checks that every `startApproval`
call passes exactly the declared facts.

### 3b. "Needs approval?" moves from code to the screen

Today a PO decides in code whether to go to the MD (over budget → run, else approved). With
an admin-set trigger, the module **always** calls `startApproval` and the flows decide:

- a flow whose criteria match → its tiers run, as now
- **a new flow kind, `Auto-approve`** (zero tiers), for example "over budget by ≤ ₹0.50/kg".
  The run is born `completed` with an event "Auto-approved: within tolerance (rule: …)". The
  terminal trigger applies it exactly as a human approve would, and the trail shows why.

This is done **one workflow at a time**, never as a sweep, because each one's code-side
gate has to be removed in the same change. Order: **PO → Knitting Rate → Process Rate**
(the over-budget trio, same facts), then Knit Close loss % (absorbs `app_rules.max_allowed_loss_pct`).
Leave, Budget and Sample stay "always needs approval" with no trigger, which is correct.

**Safety rule:** if no flow matches, the submit is **refused** (as today). It is never
silently approved. Auto-approve happens only when an admin wrote an Auto-approve flow.

## 4. Phase 3: actions and signature per flow (Zone D)

`approval_flows` gains two columns (one migration):

- `allowed_actions text[]`: from `approve` (always) · `revise` · `reject` · `return` · `hold`.
  The inbox and every decision bar read it **instead of** the hardcoded `rework=` props.
  **The database still has the last word**: 0916 refuses Reject on a confirmed budget whatever
  the flow says. A flow setting can only *narrow* the actions, never loosen a document rule.
- `stamp_signature boolean`: on final approval, the approver's signature (My Profile,
  `profiles.signature_path`) is frozen onto the run's decision event. **One** helper,
  `approvalSignatures(subjectTable, id)`, gives any report the signer, date and image.
  PO's own `approver_signature_path` (0764) becomes its first reader, not a second path.

**Hold** is new: a run status `on_hold`. The SLA clock pauses, it stays in the approver's
queue marked Held, and the requester is told. Hold needs a reason; Approve still never does
(11-06 rule).

## 5. Phase 4: the contract every future module follows

"In future modules, wherever we set approvals, we assign the approval here." That is a
contract plus a check, not a habit:

1. **Declare** it in `WORKFLOWS`: key, subject table, label, approve screen, `facts`,
   default `allowed_actions`.
2. **Seed** a default flow in the module's migration, **inactive** if its role is held by
   nobody (0602's rule, so submits don't fail).
3. **Start** with `startApproval(WORKFLOWS.x, facts)` from the submit action, rolling the
   status back if the start fails.
4. **Apply** with a branch in `approval_apply_terminal`, written from the **live** body (0916's way).

**`npm run check:approval-workflows`** (inside `build:check`) fails if any of the four is
missing for any key. It is verified by making it FAIL first, as every check here is. A short
STANDING section in `AGENTS.md` names it. On the module's own screen, a small
"Approval: MD · 2 h ⚙" line links straight to its row in Approval Settings, so the person
building or using a module sees whose desk it lands on.

## 6. Workflows in the spec that do not exist yet

| Spec row | Today | Proposal |
|---|---|---|
| GRN process loss > 3% | Knit Close gate reads `app_rules` (0917) | Phase 2 trigger on `knitting_close` |
| Process Delivery rate > rate card | `process_rate` (over **budget**, not rate card) | Add fact `over_rate_card_pct`; the admin picks the trigger |
| Vehicle Trip Allocation | no workflow | New key `transport_trip`, after Phase 4, as its first user |
| Purchase Indent, Order Amendment | declared, check whether wired | Phase 4's check will list them |

## 7. Decisions taken (change them if wrong)

1. **Build on the existing engine.** No second engine and no new tables except two columns and `on_hold`.
2. **The screen moves to Administration.** My Approvals stays the inbox.
3. **Auto-approve is an explicit flow** the admin writes. There is no implicit "within tolerance" default.
4. **Triggers move workflow by workflow**, PO first.
5. **Hold is in scope**, because the spec lists it and nothing else covers "not now, not no".

## 8. Order of work

| Phase | Size | DB change |
|---|---|---|
| 1 Settings screen + test box | ~2 days | none |
| 2a Facts + check | ~1 day | none |
| 2b Auto-approve + PO trigger | ~1.5 days | engine: zero-tier flow completes at start |
| 2c Knitting / Process rate / Knit close triggers | ~1 day each | none |
| 3 Allowed actions + Hold + signature | ~2 days | 2 columns, `on_hold` status |
| 4 Contract check + AGENTS.md + module "⚙" line | ~1 day | none |

Every migration needs the user's go-ahead before it is applied (AGENTS.md).

## 9. Phase 1 — BUILT 2026-11-24

`/admin/approval-settings` (Administration ▸ System ▸ Approval Settings); `/approvals/flows`
redirects there and its old screen is deleted. Files: `app/(app)/admin/approval-settings/*`,
`lib/approvals/settings.ts` (whoGets · loadApprovalSettings · testRoute),
`lib/approvals/settings-actions.ts`. No database change.

What it found on the day, all verified against the engine:

- **14 of 25 workflows reach nobody** at some tier. Nobody holds *Managing Director* or *HR
  Manager*, and `approval_start_run` refuses a run whose first tier reaches nobody. The old
  Flows screen showed resolver tiers ("anyone with MD or HR Manager") as "Automatic", which
  hid half of them. Only `hr_department_head` really depends on the requester.
- **The unit is never sent.** No `startApproval` caller passes `scope.location_id`, so a
  unit-limited rule would never be chosen. The Unit box is read-only until Phase 2 sends it.
- **The pane is 840 px, not 1155.** The editor shares its row with the workflow list, so its
  grids use ChildGrid's small-pane switch (arithmetic in the screen's comment), not `tableFrom`.
- **PO routing has a second writer**: `/purchase/po-approval-routing` saves PO flows too.
  Phase 4 should fold it into this screen.
