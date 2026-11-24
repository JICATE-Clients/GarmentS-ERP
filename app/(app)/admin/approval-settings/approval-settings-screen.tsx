"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Field, FieldRow, FIELD_WIDTH_CSS } from "@/components/ui/field";
import { ActiveField } from "@/components/ui/active-field";
import { StatusPill } from "@/components/ui/status-pill";
import { ToggleGroup } from "@/components/ui/segmented";
import { Truncated } from "@/components/ui/truncated";
import { Sheet } from "@/components/ui/sheet";
import { ChildGrid, type ChildGridColumn } from "@/components/masters/child-grid";
import { useToast } from "@/components/ui/toast";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { cn } from "@/lib/utils";
import { saveApprovalFlow } from "@/lib/approvals/actions";
import { previewWhoGets, testApprovalRoute } from "@/lib/approvals/settings-actions";
import type { ApprovalSettingsData, GoesTo, RouteTest } from "@/lib/approvals/settings";
import type { ApprovalContext, ApprovalFlow, ApprovalStep, CriteriaCondition, SlaBreachAction } from "@/lib/approvals/types";

export type WorkflowItem = { key: string; label: string; screenLabel: string | null };
export type WorkflowGroup = { label: string; items: WorkflowItem[] };

type WfState = "set" | "nobody" | "none";
type Show = "all" | WfState;

/* ── Editable rows ────────────────────────────────────────────────────────── */

/** A tier being edited. `key` is the grid's identity, never saved. */
type StepRow = {
  key: string;
  step_label: string;
  approver_role_key: string;
  /** Minutes, as typed — coerced to a number once, in `stepsPayload` (0601). */
  sla_minutes: string;
  /** '' = the step declares nothing (the sweeper reminds by default), not 'none'. */
  on_sla_breach: "" | SlaBreachAction;
  notify_missed_approver: boolean;
  /**
   * EVERY KEY THIS SCREEN DOES NOT EDIT, CARRIED THROUGH THE ROUND TRIP —
   * named approvers, resolvers, self-approval, step type. A Save must never
   * drop what a migration wrote (the old Flows screen's 0600 lesson).
   */
  rest: Omit<ApprovalStep, "step_order" | "step_label" | "approver_role_key" | "sla_minutes" | "on_sla_breach" | "notify_missed_approver">;
};

type CritRow = { key: string; field: string; op: "eq" | "ne" | "gt" | "gte" | "lt" | "lte" | "in" | "any"; value: string };

function splitStep(s: ApprovalStep): Omit<StepRow, "key"> {
  const { step_order: _o, step_label, approver_role_key, sla_minutes, on_sla_breach, notify_missed_approver, ...rest } = s;
  return {
    step_label: step_label ?? "",
    approver_role_key: approver_role_key ?? "",
    sla_minutes: sla_minutes == null ? "" : String(sla_minutes),
    on_sla_breach: on_sla_breach ?? "",
    notify_missed_approver: notify_missed_approver === true,
    rest,
  };
}

const BLANK_STEP: Omit<StepRow, "key"> = {
  step_label: "",
  approver_role_key: "",
  sla_minutes: "",
  on_sla_breach: "",
  notify_missed_approver: false,
  rest: {},
};

/** A numeric-looking value is stored as a NUMBER — `gte` on "1000000" compares as text. */
const coerce = (v: string): string | number | boolean => {
  if (v === "true") return true;
  if (v === "false") return false;
  if (v !== "" && !Number.isNaN(Number(v))) return Number(v);
  return v;
};

function criteriaOf(list: CritRow[]): Record<string, CriteriaCondition> {
  const out: Record<string, CriteriaCondition> = {};
  for (const c of list) {
    const field = c.field.trim();
    if (!field) continue; // the seeded blank row is not a condition
    const raw = c.value.trim();
    if (c.op === "in" || c.op === "any") {
      out[field] = { [c.op]: raw.split(",").map((v) => coerce(v.trim())) } as CriteriaCondition;
      continue;
    }
    const v = coerce(raw);
    out[field] = (c.op === "eq" ? v : { [c.op]: v }) as CriteriaCondition;
  }
  return out;
}

/** "2 h", "45 min", "1 h 30 min" — the stored unit stays minutes. */
function slaShort(min: number | null | undefined): string {
  if (!min) return "";
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? (m ? `${h} h ${m} min` : `${h} h`) : `${m} min`;
}

/** The people a step reaches, as one line. */
function goesToText(g: GoesTo | undefined): string {
  if (!g) return "…";
  const parts = [...g.names];
  if (g.auto) parts.push(`automatic: ${g.auto}`);
  return parts.length ? parts.join(", ") : "Nobody";
}
const reachesNobody = (g: GoesTo | undefined) => !!g && g.names.length === 0 && !g.auto;

/** "Purchase Order — above budget" reads "Above budget" under the Purchase Order
 *  heading; the stored name is untouched. */
function ruleName(name: string, workflowLabel: string): string {
  const head = `${workflowLabel.toLowerCase()} — `;
  const short = name.toLowerCase().startsWith(head) ? name.slice(head.length) : name;
  return short ? short.charAt(0).toUpperCase() + short.slice(1) : name;
}

/** The rule's tiers as one short chain: "PURCHASE → Managing Director · 2 h". */
function chainOf(f: ApprovalFlow): string {
  const steps = [...(f.steps ?? [])].sort((a, b) => a.step_order - b.step_order);
  const who = steps.map((s) => s.approver_role_key || s.step_label || "Automatic").join(" → ");
  const first = slaShort(steps[0]?.sla_minutes);
  return first ? `${who} · ${first}` : who;
}

/** Grid row identity — never saved. Module-level so the lazy initial state and the
 *  handlers draw from one counter without touching a ref during render. */
let keySeq = 0;
const newKey = () => `k${keySeq++}`;

type EditorState = {
  name: string;
  priority: string;
  isActive: boolean;
  steps: StepRow[];
  crits: CritRow[];
};

/** A rule unpacked for editing; `null` = a new rule. Editable sub-tables open
 *  with a row (AGENTS.md) — seeded here, never by `seedRow`, so opening a rule
 *  never reads as an unsaved change. */
function editorFrom(f: ApprovalFlow | null): EditorState {
  const st = (f?.steps ?? []).map((s) => ({ key: newKey(), ...splitStep(s) }));
  const cr = Object.entries(f?.criteria ?? {}).map(([field, cond]): CritRow => {
    if (cond !== null && typeof cond === "object") {
      const [op, value] = Object.entries(cond)[0] ?? ["eq", ""];
      return { key: newKey(), field, op: op as CritRow["op"], value: Array.isArray(value) ? value.join(", ") : String(value) };
    }
    return { key: newKey(), field, op: "eq", value: String(cond) };
  });
  return {
    name: f?.flow_name ?? "",
    priority: String(f?.priority ?? 100),
    isActive: f?.is_active ?? true,
    steps: st.length ? st : [{ key: newKey(), ...BLANK_STEP }],
    crits: cr.length ? cr : [{ key: newKey(), field: "", op: "eq", value: "" }],
  };
}

/** The first rule of a workflow, in the order the engine checks them. */
function firstRule(flows: ApprovalFlow[], key: string): ApprovalFlow | null {
  return flows.filter((f) => f.workflow_key === key).sort((a, b) => a.priority - b.priority)[0] ?? null;
}

/* ── The screen ───────────────────────────────────────────────────────────── */

/**
 * APPROVAL SETTINGS — every module's approval chain on one screen
 * (doc/admin/approval-settings-plan.md, mockup in that file).
 *
 * Left: every workflow, grouped by module, with a COMPUTED state — never typed:
 * "Nobody can approve" is a tier that reaches no one today, read through the
 * engine's own resolver (0854). Right: the workflow's rules, checked top to
 * bottom, and the chosen rule edited in place (A where · B when · C who).
 *
 * Section D (buttons, signature) and the fact picklists in B are Phases 2–3;
 * this screen does not draw a control for anything the engine cannot do yet.
 */
export function ApprovalSettingsScreen({
  data,
  groups,
  canEdit,
}: {
  data: ApprovalSettingsData;
  groups: WorkflowGroup[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, start] = useTransition();

  const [show, setShow] = useState<Show>("all");
  const [query, setQuery] = useState("");
  /* The first workflow and its first rule open on arrival — lazy initial state,
     so nothing is set during render or in an effect. */
  const [start0] = useState(() => {
    const key = groups[0]?.items[0]?.key ?? "";
    const f = firstRule(data.flows, key);
    return { key, flow: f, editor: editorFrom(f) };
  });
  const [wfKey, setWfKey] = useState<string>(start0.key);
  /** The rule open in the editor: a flow id, "new", or null (the workflow has none). */
  const [flowId, setFlowId] = useState<string | null>(start0.flow?.id ?? null);
  const [dirty, setDirty] = useState(false);
  const [tried, setTried] = useState(false);

  const [name, setName] = useState(start0.editor.name);
  const [priority, setPriority] = useState(start0.editor.priority);
  const [isActive, setIsActive] = useState(start0.editor.isActive);
  const [steps, setSteps] = useState<StepRow[]>(start0.editor.steps);
  const [crits, setCrits] = useState<CritRow[]>(start0.editor.crits);
  /** "Goes to" for the steps being edited; refreshed as the roles change. */
  const [goes, setGoes] = useState<GoesTo[]>(start0.flow ? (data.goesTo[start0.flow.id] ?? []) : []);
  const [testOpen, setTestOpen] = useState(false);

  useUnsavedGuard(dirty || isPending);

  /* ── What the left list knows ── */
  const flowsOf = useMemo(() => {
    const m = new Map<string, ApprovalFlow[]>();
    for (const f of data.flows) {
      if (!m.has(f.workflow_key)) m.set(f.workflow_key, []);
      m.get(f.workflow_key)!.push(f);
    }
    for (const list of m.values()) list.sort((a, b) => a.priority - b.priority);
    return m;
  }, [data.flows]);

  const stateOf = (key: string): WfState => {
    const active = (flowsOf.get(key) ?? []).filter((f) => f.is_active);
    if (active.length === 0) return "none";
    return active.some((f) => (data.goesTo[f.id] ?? []).some(reachesNobody)) ? "nobody" : "set";
  };

  const allItems = groups.flatMap((g) => g.items);
  const counts = { all: allItems.length, set: 0, nobody: 0, none: 0 };
  for (const it of allItems) counts[stateOf(it.key)]++;

  const needle = query.trim().toLowerCase();
  const visibleGroups = groups
    .map((g) => ({
      ...g,
      items: g.items.filter(
        (it) => (show === "all" || stateOf(it.key) !== "set") && (!needle || it.label.toLowerCase().includes(needle)),
      ),
    }))
    .filter((g) => g.items.length > 0);

  const wf = allItems.find((it) => it.key === wfKey) ?? null;
  const rules = flowsOf.get(wfKey) ?? [];
  const current = flowId && flowId !== "new" ? (rules.find((f) => f.id === flowId) ?? null) : null;

  /* ── Opening a rule ── */
  function loadFlow(f: ApprovalFlow | null) {
    const ed = editorFrom(f);
    setFlowId(f ? f.id : "new");
    setName(ed.name);
    setPriority(ed.priority);
    setIsActive(ed.isActive);
    setSteps(ed.steps);
    setCrits(ed.crits);
    setGoes(f ? (data.goesTo[f.id] ?? []) : []);
    setDirty(false);
    setTried(false);
  }

  /** Leaving an edited rule is refused, not silently discarded. */
  function guardLeave(): boolean {
    if (!dirty) return true;
    toastError("Save or cancel the changes to this rule first.");
    return false;
  }

  function pickWorkflow(key: string) {
    if (key === wfKey || !guardLeave()) return;
    setWfKey(key);
    const first = (flowsOf.get(key) ?? [])[0] ?? null;
    if (first) loadFlow(first);
    else setFlowId(null);
  }

  function pickRule(f: ApprovalFlow) {
    if (f.id === flowId || !guardLeave()) return;
    loadFlow(f);
  }

  function addRule() {
    if (!guardLeave()) return;
    loadFlow(null);
  }

  /* ── Edits ── */
  const mut = <T,>(set: (fn: (xs: T[]) => T[]) => void) => (fn: (xs: T[]) => T[]) => {
    set(fn);
    setDirty(true);
  };
  const mutSteps = mut<StepRow>(setSteps);
  const mutCrits = mut<CritRow>(setCrits);

  const stepsPayload = (): ApprovalStep[] =>
    steps
      .filter((s) => s.step_label.trim() || s.approver_role_key || s.rest.approver_resolver || s.rest.approver_user_ids?.length)
      .map((s, i) => ({
        ...s.rest,
        step_order: i + 1,
        step_label: s.step_label.trim() || s.approver_role_key || `Tier ${i + 1}`,
        approver_role_key: s.approver_role_key || null,
        ...(s.sla_minutes.trim() && Number(s.sla_minutes) > 0 ? { sla_minutes: Number(s.sla_minutes) } : {}),
        ...(s.on_sla_breach ? { on_sla_breach: s.on_sla_breach } : {}),
        ...(s.on_sla_breach === "escalate" ? { notify_missed_approver: s.notify_missed_approver } : {}),
      }));

  /* "GOES TO" FOLLOWS THE EDIT. Only after a change — an opened rule already has
     the answer the page loaded. Keyed on who the tiers name, not on labels or
     SLA, so typing a label does not ask the server anything. */
  const whoSig = JSON.stringify(steps.map((s) => [s.approver_role_key, s.rest.approver_user_ids ?? [], s.rest.approver_resolver ?? null]));
  useEffect(() => {
    if (!dirty || !wfKey) return;
    let live = true;
    const t = setTimeout(async () => {
      const res = await previewWhoGets(wfKey, stepsPayloadFor(steps));
      if (live && res.ok) setGoes(res.data);
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [whoSig, wfKey, dirty]);

  /* Problems the Save button refuses on — the DB trigger is still the authority. */
  const problems: string[] = [];
  if (!name.trim()) problems.push("Give the rule a name.");
  const packed = stepsPayload();
  if (packed.length === 0) problems.push("Add at least one tier.");
  packed.forEach((s, i) => {
    if (!s.approver_role_key && !s.approver_resolver && !s.approver_user_ids?.length) problems.push(`Approver ${i + 1} is not chosen.`);
    if (s.on_sla_breach === "escalate" && i === packed.length - 1)
      problems.push("The last approver cannot pass it to a next tier — choose Remind.");
  });

  function save() {
    setTried(true);
    if (problems.length) {
      toastError(problems[0]);
      return;
    }
    start(async () => {
      const res = await saveApprovalFlow({
        ...(current ? { id: current.id } : {}),
        workflow_key: wfKey,
        flow_name: name.trim(),
        description: current?.description ?? null,
        tenant_id: current?.tenant_id ?? null,
        /* KEPT, NEVER CHOSEN HERE. No module passes its unit when it starts an
           approval yet, so a rule limited to one unit would never be picked
           (plan Phase 2). The value a rule already has is carried through. */
        location_id: current?.location_id ?? null,
        criteria: criteriaOf(crits),
        steps: packed,
        priority: Number(priority) || 100,
        is_active: isActive,
      });
      if (res.ok) {
        success(current ? "Rule saved" : "Rule created");
        setDirty(false);
        if (res.id) setFlowId(res.id);
        router.refresh();
      } else toastError(res.error);
    });
  }

  function cancel() {
    setDirty(false);
    if (current) loadFlow(current);
    else if (rules[0]) loadFlow(rules[0]);
    else setFlowId(null);
  }

  /* ── Grids ── */
  /* No "(nobody holds it)" tag on the role list: that count ignores the Approve
     tick (0854), so it disagreed with "Goes to" — the line under the role is the
     one answer. */

  /* No `tableFrom`: the editor shares its row with the workflow list (~840px
     wide, grids ~806px) and `4xl` needs 896, so the grids keep ChildGrid's own
     small-pane switch. tiers 288 + 88 + 144 = 520; facts 288 + 144 + 200 = 632.
     Kept SIMPLE on purpose (user 2026-11-24: "no extra context"): a tier's label
     is its role, and "tell the approver who missed it" is carried, not shown. */
  const tierColumns: ChildGridColumn<StepRow>[] = [
    {
      header: "Approver",
      width: FIELD_WIDTH_CSS.name,
      cell: (r, i) => (
        <div className="space-y-0.5">
          {/* pick-once: exempt -- a role may stand at two tiers (a first look, then the final sign-off). */}
          {!r.approver_role_key && r.rest.approver_resolver ? (
            <span className="text-sm">{r.step_label || "Automatic"}</span>
          ) : (
            <Select
              compact
              value={r.approver_role_key}
              disabled={!canEdit}
              onChange={(e) =>
                mutSteps((xs) =>
                  xs.map((x) => (x.key === r.key ? { ...x, approver_role_key: e.target.value, step_label: e.target.value } : x)),
                )
              }
            >
              <option value="" />
              {data.roles.map((role) => (
                <option key={role.name} value={role.name}>
                  {role.name}
                </option>
              ))}
            </Select>
          )}
          {reachesNobody(goes[i]) ? (
            <span className="block text-xs font-medium text-danger">Nobody holds this</span>
          ) : (
            <Truncated text={goesToText(goes[i])} className="block text-xs text-muted-foreground" />
          )}
        </div>
      ),
    },
    {
      header: "Wait (min)",
      width: FIELD_WIDTH_CSS.hug,
      align: "right",
      cell: (r) => (
        <Input
          type="number"
          min={1}
          step={1}
          value={r.sla_minutes}
          readOnly={!canEdit}
          onChange={(e) => mutSteps((xs) => xs.map((x) => (x.key === r.key ? { ...x, sla_minutes: e.target.value } : x)))}
        />
      ),
    },
    {
      header: "If late",
      width: FIELD_WIDTH_CSS.code,
      cell: (r) => (
        // pick-once: exempt -- a fixed list of what happens on a missed deadline; every tier may choose the same.
        <Select
          compact
          value={r.on_sla_breach}
          disabled={!canEdit}
          onChange={(e) =>
            mutSteps((xs) => xs.map((x) => (x.key === r.key ? { ...x, on_sla_breach: e.target.value as StepRow["on_sla_breach"] } : x)))
          }
        >
          <option value="">Remind</option>
          <option value="escalate">Next tier</option>
          <option value="none">Do nothing</option>
        </Select>
      ),
    },
  ];

  const conditionColumns: ChildGridColumn<CritRow>[] = [
    {
      header: "Fact",
      width: FIELD_WIDTH_CSS.name,
      cell: (r) => (
        /* caps-input: exempt -- a fact key is matched byte-for-byte against the JSON key the module sends (`above_budget`). */
        <Input
          uppercase={false}
          value={r.field}
          readOnly={!canEdit}
          onChange={(e) => mutCrits((xs) => xs.map((x) => (x.key === r.key ? { ...x, field: e.target.value } : x)))}
        />
      ),
    },
    {
      header: "Test",
      width: FIELD_WIDTH_CSS.code,
      cell: (r) => (
        // pick-once: exempt -- an operator; several conditions use the same one.
        <Select
          compact
          value={r.op}
          disabled={!canEdit}
          onChange={(e) => mutCrits((xs) => xs.map((x) => (x.key === r.key ? { ...x, op: e.target.value as CritRow["op"] } : x)))}
        >
          <option value="eq">is</option>
          <option value="ne">is not</option>
          <option value="gt">is more than</option>
          <option value="gte">is at least</option>
          <option value="lt">is less than</option>
          <option value="lte">is at most</option>
          <option value="in">is one of</option>
          <option value="any">includes any of</option>
        </Select>
      ),
    },
    {
      header: "Value",
      width: FIELD_WIDTH_CSS.party,
      cell: (r) => (
        /* caps-input: exempt -- compared with the raw value the module sends; YARN and yarn are different there. */
        <Input
          uppercase={false}
          value={r.value}
          readOnly={!canEdit}
          onChange={(e) => mutCrits((xs) => xs.map((x) => (x.key === r.key ? { ...x, value: e.target.value } : x)))}
        />
      ),
    },
  ];

  /* ── Render ── */
  /* Only a problem gets a pill — a working chain is the normal case and says nothing. */
  const problemPill = (st: WfState) =>
    st === "nobody" ? <StatusPill tone="danger">No approver</StatusPill> : st === "none" ? <StatusPill tone="warning">No rule</StatusPill> : null;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find a workflow…"
          aria-label="Find a workflow"
          className="w-64"
        />
        <ToggleGroup<Show>
          label="Show"
          value={show}
          onChange={setShow}
          options={[
            { value: "all", label: "All", count: counts.all },
            { value: "nobody", label: "Needs attention", count: counts.nobody + counts.none },
          ]}
        />
      </div>

      <div className="flex flex-wrap items-start gap-4">
        {/* LEFT — every workflow, by module */}
        <nav aria-label="Workflows" className="w-full overflow-hidden rounded-lg border border-border bg-surface md:w-[19rem] md:shrink-0">
          {visibleGroups.length === 0 && <p className="p-4 text-sm text-muted-foreground">Nothing matches.</p>}
          {visibleGroups.map((g) => (
            <div key={g.label}>
              <div className="bg-[var(--table-head-bg)] px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--table-head-fg)]">
                {g.label}
              </div>
              {g.items.map((it) => {
                return (
                  <button
                    key={it.key}
                    type="button"
                    aria-current={it.key === wfKey ? "true" : undefined}
                    onClick={() => pickWorkflow(it.key)}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 border-b border-border/60 px-3 py-2 text-left hover:bg-surface-muted",
                      it.key === wfKey && "bg-[color-mix(in_srgb,var(--primary)_10%,var(--surface))]",
                    )}
                  >
                    <span className={cn("min-w-0 text-sm", it.key === wfKey ? "font-semibold" : "font-medium")}>{it.label}</span>
                    {problemPill(stateOf(it.key))}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {/* RIGHT — the workflow's rules and the rule being edited */}
        {wf && (
          <section
            aria-label={`${wf.label} approval`}
            data-focus-scope
            className="min-w-0 flex-[999_1_36rem] rounded-lg border border-border bg-surface"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
              <h2 className="text-base font-semibold">{wf.label}</h2>
              <Button variant="outline" size="md" onClick={() => setTestOpen(true)} disabled={rules.length === 0}>
                <Play className="h-4 w-4" aria-hidden /> Test it
              </Button>
            </div>

            {/* Rules, checked in order */}
            <div className="space-y-2 border-b border-border/60 px-4 py-3">
              <span className="text-sm font-semibold">Rules</span>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                {rules.map((f, i) => (
                  <button
                    key={f.id}
                    type="button"
                    aria-current={f.id === flowId ? "true" : undefined}
                    onClick={() => pickRule(f)}
                    className={cn(
                      "rounded-lg border px-3 py-2 text-left",
                      f.id === flowId ? "border-primary bg-[color-mix(in_srgb,var(--primary)_8%,var(--surface))] ring-1 ring-primary" : "border-border hover:bg-surface-muted",
                      !f.is_active && "opacity-60",
                    )}
                  >
                    <span className="block text-sm font-semibold">
                      <Truncated text={`${i + 1}. ${ruleName(f.flow_name, wf.label)}${f.is_active ? "" : " (off)"}`} />
                    </span>
                    <Truncated text={chainOf(f)} className="block text-xs text-muted-foreground" />
                  </button>
                ))}
                {flowId === "new" && (
                  <div className="rounded-lg border border-primary px-3 py-2 ring-1 ring-primary">
                    <span className="block text-sm font-semibold">{name.trim() || "New rule"}</span>
                  </div>
                )}
                {canEdit && flowId !== "new" && (
                  <button
                    type="button"
                    onClick={addRule}
                    className="rounded-lg border border-dashed border-border px-3 py-2 text-sm font-semibold text-primary hover:bg-surface-muted"
                  >
                    + Add rule
                  </button>
                )}
              </div>
            </div>

            {flowId === null ? (
              <p className="px-4 py-6 text-sm text-muted-foreground">
                No rule yet.
              </p>
            ) : (
              <div className="space-y-6 px-4 py-4">
                {/* A · Where */}
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">Rule</h3>
                  <FieldRow>
                    <ActiveField
                      active={isActive}
                      isNew={flowId === "new"}
                      disabled={!canEdit}
                      onChange={(v) => {
                        setIsActive(v);
                        setDirty(true);
                      }}
                    />
                    <Field label="Rule name" required w="name" htmlFor="as-name" error={tried && !name.trim() ? "Give the rule a name." : undefined}>
                      <Input
                        id="as-name"
                        value={name}
                        readOnly={!canEdit}
                        onChange={(e) => {
                          setName(e.target.value);
                          setDirty(true);
                        }}
                      />
                    </Field>
                    <Field label="Order" w="hug" htmlFor="as-priority">
                      <Input
                        id="as-priority"
                        type="number"
                        value={priority}
                        readOnly={!canEdit}
                        onChange={(e) => {
                          setPriority(e.target.value);
                          setDirty(true);
                        }}
                      />
                    </Field>
                  </FieldRow>
                </div>

                {/* B · When */}
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">Applies when</h3>
                  <ChildGrid<CritRow>
                    columns={conditionColumns}
                    rows={crits}
                    addLabel="+ Add condition"
                    hideAdd={!canEdit}
                    onAdd={() => mutCrits((xs) => [...xs, { key: newKey(), field: "", op: "eq", value: "" }])}
                    onRemove={(row) => mutCrits((xs) => xs.filter((x) => x.key !== row.key))}
                  />
                </div>

                {/* C · Who */}
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">Approvers, in order</h3>
                  <ChildGrid<StepRow>
                    columns={tierColumns}
                    rows={steps}
                    addLabel="+ Add approver"
                    hideAdd={!canEdit}
                    onAdd={() => mutSteps((xs) => [...xs, { key: newKey(), ...BLANK_STEP }])}
                    onRemove={(row) => mutSteps((xs) => xs.filter((x) => x.key !== row.key))}
                  />
                </div>
              </div>
            )}

            {canEdit && flowId !== null && (
              <div data-focus-region="footer" className="flex items-center justify-end gap-2 border-t border-border px-4 py-3">
                <Button variant="outline" size="md" onClick={cancel} disabled={isPending}>
                  Cancel
                </Button>
                <Button size="md" onClick={save} disabled={isPending || (!dirty && flowId !== "new")}>
                  {isPending ? "Saving…" : "Save"}
                </Button>
              </div>
            )}
          </section>
        )}
      </div>

      {wf && <TestItSheet open={testOpen} onClose={() => setTestOpen(false)} workflowKey={wf.key} label={wf.label} rules={rules} />}
    </>
  );
}

/** Steps as the server action wants them — the same filter `stepsPayload` uses, outside the render. */
function stepsPayloadFor(steps: StepRow[]): ApprovalStep[] {
  return steps
    .filter((s) => s.approver_role_key || s.rest.approver_resolver || s.rest.approver_user_ids?.length)
    .map((s, i) => ({ ...s.rest, step_order: i + 1, step_label: s.step_label.trim() || `Tier ${i + 1}`, approver_role_key: s.approver_role_key || null }));
}

/* ── Test it ──────────────────────────────────────────────────────────────── */

/**
 * Type a pretend document and see which SAVED, ACTIVE rule it gets and who it
 * reaches — asked of the engine (`approval_resolve_flow`), the same function a
 * real submit calls. The boxes are the facts this workflow's rules test; until
 * each module declares its facts (plan Phase 2) that is the honest list.
 */
function TestItSheet({
  open,
  onClose,
  workflowKey,
  label,
  rules,
}: {
  open: boolean;
  onClose: () => void;
  workflowKey: string;
  label: string;
  rules: ApprovalFlow[];
}) {
  const facts = useMemo(() => {
    const m = new Map<string, "bool" | "list" | "number" | "text">();
    for (const f of rules)
      for (const [k, cond] of Object.entries(f.criteria ?? {})) {
        const v = cond !== null && typeof cond === "object" ? Object.entries(cond)[0]?.[1] : cond;
        const kind = typeof v === "boolean" ? "bool" : Array.isArray(v) ? "list" : typeof v === "number" ? "number" : "text";
        if (!m.has(k)) m.set(k, kind);
      }
    return [...m.entries()];
  }, [rules]);

  const [values, setValues] = useState<Record<string, string>>({});
  const [result, setResult] = useState<RouteTest | null>(null);
  const [busy, start] = useTransition();
  const { error: toastError } = useToast();

  function run() {
    const ctx: ApprovalContext = {};
    for (const [k, kind] of facts) {
      const raw = (values[k] ?? "").trim();
      if (!raw) continue; // a fact left blank is not sent — exactly like a module that does not send it
      ctx[k] =
        kind === "bool" ? raw === "true" : kind === "list" ? raw.split(",").map((v) => v.trim()).filter(Boolean) : kind === "number" ? Number(raw) : raw;
    }
    start(async () => {
      const res = await testApprovalRoute(workflowKey, ctx);
      if (res.ok) setResult(res.data);
      else toastError(res.error);
    });
  }

  const order = rules.filter((f) => f.is_active);
  const usedIndex = result?.matched ? order.findIndex((f) => f.id === result.flowId) : -1;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="sm"
      alignToPane
      title={`Test it — ${label}`}
      footer={
        <>
          <Button variant="outline" size="md" onClick={onClose}>
            Close
          </Button>
          <Button size="md" onClick={run} disabled={busy}>
            {busy ? "Testing…" : "Test"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {facts.length === 0 ? (
          <p className="text-sm text-muted-foreground">No rule tests a fact, so every {label} gets the first active rule.</p>
        ) : (
          <div className="space-y-3">
            {facts.map(([k, kind]) => (
              <Field key={k} label={k.replace(/_/g, " ")} w="name" htmlFor={`tt-${k}`}>
                {kind === "bool" ? (
                  <Select id={`tt-${k}`} value={values[k] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}>
                    <option value="">(not sent)</option>
                    <option value="true">Yes</option>
                    <option value="false">No</option>
                  </Select>
                ) : (
                  /* caps-input: exempt -- a test value compared with what the module sends, case and all. */
                  <Input
                    id={`tt-${k}`}
                    uppercase={false}
                    type={kind === "number" ? "number" : "text"}
                    placeholder={kind === "list" ? "Comma-separated, e.g. YARN, FABRIC" : undefined}
                    value={values[k] ?? ""}
                    onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}
                  />
                )}
              </Field>
            ))}
          </div>
        )}

        {result && (
          <div className="space-y-3">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-[var(--table-head-fg)]">Which rule fits</div>
              <ol className="mt-1 space-y-1">
                {order.map((f, i) => (
                  <li
                    key={f.id}
                    className={cn(
                      "flex justify-between gap-2 rounded-md border px-2 py-1.5 text-sm",
                      i === usedIndex ? "border-success font-semibold" : "border-border text-muted-foreground",
                    )}
                  >
                    <span>
                      {i + 1} · {f.flow_name}
                    </span>
                    <span className="text-xs">{i === usedIndex ? "Used" : usedIndex >= 0 && i > usedIndex ? "Not reached" : "Does not fit"}</span>
                  </li>
                ))}
              </ol>
            </div>
            {result.matched ? (
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-[var(--table-head-fg)]">Where it would go</div>
                <ol className="mt-1 divide-y divide-border/60">
                  {result.steps.map((s, i) => (
                    <li key={i} className="py-2">
                      <div className="text-sm font-semibold">
                        {i + 1}. {s.role ?? s.label}
                      </div>
                      <div className={cn("text-xs", reachesNobody(s.goesTo) ? "font-medium text-danger" : "text-muted-foreground")}>
                        {reachesNobody(s.goesTo) ? "Nobody — the engine refuses to send it, so the module falls back or fails" : goesToText(s.goesTo)}
                      </div>
                      {s.slaMinutes ? (
                        <div className="text-xs text-muted-foreground">
                          Waits {slaShort(s.slaMinutes)}, then {s.onBreach === "escalate" ? "moves on" : s.onBreach === "none" ? "nothing happens" : "a reminder"}
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ol>
              </div>
            ) : (
              <p className="text-sm font-medium text-danger">No rule fits — a real {label} like this could not be sent.</p>
            )}
          </div>
        )}
      </div>
    </Sheet>
  );
}
