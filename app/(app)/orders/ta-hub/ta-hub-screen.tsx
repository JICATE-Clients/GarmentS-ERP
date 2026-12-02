"use client";

import { useEffect, useMemo, useState, useTransition, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useTabResume } from "@/lib/workspace-tabs";
import {
  AlertTriangle,
  CalendarClock,
  CalendarX2,
  Check,
  Clock,
  ExternalLink,
  Factory,
  Layers,
  ListChecks,
  Package,
  RotateCcw,
  Undo2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { fmtDate, fmtFixed } from "@/lib/format";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { ListBand } from "@/components/ui/list-band";
import { FilterBar } from "@/components/ui/filter-bar";
import { ToggleGroup } from "@/components/ui/segmented";
import { DataTable, type Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import { Field, FieldRow } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { BackLink } from "@/components/ui/back-link";
import { Truncated } from "@/components/ui/truncated";
import { RowIconAction } from "@/components/ui/row-actions";
import { hugCreated, withCreatedColumns } from "@/components/ui/created-columns";
import {
  DELAY_REASONS,
  DELAY_REASON_LABEL,
  HUB_SOURCES,
  HUB_SOURCE_LABEL,
  HUB_STATE_LABEL,
  type DelayReason,
  type HubSource,
} from "@/lib/orders/ta-hub/engine";
import { hubTone, type HubTab } from "@/lib/orders/ta-hub/view";
import { FabricTaTab } from "@/components/orders/fabric-ta/fabric-ta-tab";
import { TrimTaSection } from "@/components/orders/trim-ta/trim-ta-section";
import type { HubList, HubListRow, HubMilestone, HubOrder } from "@/lib/orders/ta-hub/types";
import {
  clearTaDelay,
  delayTaMilestone,
  loadTaHubOrderAction,
  markTaDone,
  reopenTaMilestone,
  setLineCapacity,
} from "@/lib/orders/ta-hub/actions";

/**
 * Orders ▸ Order Management ▸ T&A Hub.
 *
 * LIST — the Orders register shape (orders-precedent §1B): PageHeader, a
 * FilterBar whose leading box is the "which pile" switch (All · Due today ·
 * Overdue · Delayed · Over capacity — the client's "today's due / overdue"
 * queue, drawn with the app's ToggleGroup rather than hand-rolled tiles), and
 * a hugged compact DataTable.
 *
 * ORDER — Order Entry's header band (§2a), a label · value identity band
 * (§2b) listing only the values that exist, and ONE hugged table of every
 * milestone, grouped by heading rows (`spanRow`) — never five tables, never a
 * card in the pane. Row actions are icons (AGENTS.md "Row actions: icons").
 */

type Pile = "all" | "today" | "overdue" | "delayed" | "capacity";

const qty = (n: number | null) => (n == null ? "—" : fmtFixed(n, 0));

const inPile = (r: HubListRow, p: Pile) =>
  p === "today"
    ? r.dueToday > 0
    : p === "overdue"
      ? r.overdue > 0
      : p === "delayed"
        ? r.delayed > 0
        : p === "capacity"
          ? r.capacityPct != null
          : true;

export function TaHubScreen({
  list,
  openId,
  tab,
  orderEditor,
}: {
  list: HubList;
  openId: string | null;
  tab: HubTab;
  /** Order Entry's T&A section, embedded (`taOnly`) — rendered by the page only
   *  for the Order T&A tab. */
  orderEditor: ReactNode;
}) {
  const router = useRouter();
  const [pile, setPile] = useState<Pile>("all");
  const [q, setQ] = useState("");
  const [linesOpen, setLinesOpen] = useState(false);
  /* THE TAB REMEMBERS THE OPEN ORDER AND ITS TAB (user 2026-12-01, screenshot
     092945, "Keep My Place Audit" A). This page keeps `?open=&tab=` in the address
     and the server renders from it, but the tab store drops `open` from a
     remembered query (it is a one-shot link everywhere else), so coming back
     landed on the list. `useTabResume` alone — never `useOpenIntent`, which
     would strip the parameter this page is drawn from. Above the early return. */
  const tabPath = usePathname();
  useTabResume(tabPath, openId ? `?open=${openId}${tab === "all" ? "" : `&tab=${tab}`}` : null);

  const searched = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return list.rows;
    return list.rows.filter((r) => [r.reNo, r.buyer, r.styles].some((v) => (v ?? "").toLowerCase().includes(t)));
  }, [list.rows, q]);
  const rows = useMemo(() => searched.filter((r) => inPile(r, pile)), [searched, pile]);

  const open = (id: string | null) => router.push(id ? `/orders/ta-hub?open=${id}` : "/orders/ta-hub");

  if (openId) return <OrderView amendmentId={openId} tab={tab} orderEditor={orderEditor} onBack={() => open(null)} />;

  const count = (p: Pile) => searched.filter((r) => inPile(r, p)).length;
  const columns: Column<HubListRow>[] = [
    {
      header: "RE No",
      cell: (r) => (
        <button type="button" className="font-semibold text-primary hover:underline" onClick={() => open(r.amendmentId)}>
          {r.reNo ?? "—"}
        </button>
      ),
    },
    { header: "Buyer", cell: (r) => r.buyer ?? "—" },
    { header: "Styles", className: "max-w-48", cell: (r) => <Truncated text={r.styles || "—"} /> },
    { header: "Qty", align: "right", cell: (r) => <span className="tabular-nums">{qty(r.orderQty)}</span> },
    { header: "Delivery", cell: (r) => <span className="whitespace-nowrap">{fmtDate(r.deliveryDate)}</span> },
    {
      header: "Next milestone",
      className: "max-w-56",
      cell: (r) =>
        r.next ? (
          <span className="block min-w-0">
            <Truncated text={r.next.label} />
            <span className="block text-muted-foreground">{fmtDate(r.next.date)}</span>
          </span>
        ) : (
          <span className="text-muted-foreground">All done</span>
        ),
    },
    {
      header: "Attention",
      cell: (r) => (
        <span className="flex flex-wrap gap-1">
          {r.overdue > 0 && <StatusPill tone="danger">{r.overdue} overdue</StatusPill>}
          {r.dueToday > 0 && <StatusPill tone="warning">{r.dueToday} due today</StatusPill>}
          {r.delayed > 0 && <StatusPill tone="warning">{r.delayed} delayed</StatusPill>}
          {r.capacityPct != null && <StatusPill tone="warning">Line {r.capacityPct}%</StatusPill>}
          {!r.overdue && !r.dueToday && !r.delayed && r.capacityPct == null && <StatusPill tone="success">On track</StatusPill>}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      {/* THE SAMPLE ENTRY BAND (2026-11-30, Orders wave): the Show box is the
          band's status, Line capacity its action, the search on the card. */}
      <ListBand
        title="T&A Hub"
        status={
          <ToggleGroup<Pile>
            label="Show"
            value={pile}
            onChange={setPile}
            options={[
              { value: "all", label: `All ${count("all")}`, icon: ListChecks },
              { value: "today", label: `Due today ${count("today")}`, icon: Clock },
              { value: "overdue", label: `Overdue ${count("overdue")}`, icon: CalendarX2 },
              { value: "delayed", label: `Delayed ${count("delayed")}`, icon: CalendarClock },
              { value: "capacity", label: `Over capacity ${count("capacity")}`, icon: Factory },
            ]}
          />
        }
        actions={
          list.lines.length ? (
            <Button variant="outline" onClick={() => setLinesOpen(true)}>
              <Factory /> Line capacity
            </Button>
          ) : null
        }
        toolbar={
          <FilterBar
            searchWide
            search={q}
            onSearch={setQ}
            searchPlaceholder="Search RE No, buyer, style"
            right={`${rows.length} of ${list.rows.length}`}
          />
        }
      >
        {list.notes.map((n) => (
          <p key={n} className="text-xs text-warning">
            {n}
          </p>
        ))}
        <DataTable
          compact
          columns={hugCreated(withCreatedColumns(columns, rows))}
          rows={rows}
          getKey={(r) => r.salesOrderId}
          empty={pile === "all" && !q ? "No open orders with a T&A yet." : "No orders match."}
        />
      </ListBand>

      <LineCapacitySheet open={linesOpen} onClose={() => setLinesOpen(false)} list={list} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// One order
// ---------------------------------------------------------------------------

type ActionState = { kind: "done" | "delay"; m: HubMilestone } | null;

type TableRow = { group: HubSource; n: number; m?: undefined } | { m: HubMilestone; group?: undefined };

/**
 * THE FOUR TABS OF AN OPEN ORDER (user 2026-11-26: "we need to enter all the
 * T&A in the separate T&A hub … i dont see any provision for it in T&A hub").
 * "All milestones" reads across every source; the other three are where each
 * part of the T&A is ENTERED — the same panels Order Entry, Fabric BOM and
 * Material BOM used to host, which now link here instead.
 */
const TAB_OPTIONS: { value: HubTab; label: string; icon: typeof ListChecks }[] = [
  { value: "all", label: "All milestones", icon: ListChecks },
  { value: "order", label: "Order T&A", icon: CalendarClock },
  { value: "fabric", label: "Fabric", icon: Layers },
  { value: "trims", label: "Trims", icon: Package },
];

function OrderView({
  amendmentId,
  tab,
  orderEditor,
  onBack,
}: {
  amendmentId: string;
  tab: HubTab;
  orderEditor: ReactNode;
  onBack: () => void;
}) {
  const router = useRouter();
  const goTab = (t: HubTab) => router.push(`/orders/ta-hub?open=${amendmentId}${t === "all" ? "" : `&tab=${t}`}`);
  const tabs = <ToggleGroup<HubTab> label="Show" value={tab} onChange={goTab} options={TAB_OPTIONS} />;

  /* Order T&A is Order Entry's own editor, which carries its own identity
     band and its own way back (to All milestones), so nothing is stacked
     above it but the tabs. */
  if (tab === "order") {
    return (
      <div className="flex h-full flex-col gap-3">
        {tabs}
        {orderEditor}
      </div>
    );
  }
  return <OrderMilestones amendmentId={amendmentId} tab={tab} tabs={tabs} onBack={onBack} />;
}

function OrderMilestones({
  amendmentId,
  tab,
  tabs,
  onBack,
}: {
  amendmentId: string;
  tab: HubTab;
  tabs: ReactNode;
  onBack: () => void;
}) {
  const router = useRouter();
  const goTab = (t: HubTab) => router.push(`/orders/ta-hub?open=${amendmentId}&tab=${t}`);
  const [state, setState] = useState<{ for: string; order?: HubOrder; error?: string } | null>(null);
  const [nonce, setNonce] = useState(0);
  const [action, setAction] = useState<ActionState>(null);
  const [busy, startBusy] = useTransition();
  const [flash, setFlash] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadTaHubOrderAction(amendmentId).then((res) => {
      if (cancelled) return;
      setState(res.ok ? { for: amendmentId, order: res.order } : { for: amendmentId, error: res.error });
    });
    return () => {
      cancelled = true;
    };
  }, [amendmentId, nonce]);

  const reload = () => setNonce((n) => n + 1);
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    startBusy(async () => {
      const res = await fn();
      setFlash(res.ok ? null : (res.error ?? "Could not save."));
      if (res.ok) reload();
    });

  const back = <BackLink onBack={onBack} label="All orders" />;
  if (!state || state.for !== amendmentId) {
    return (
      <div className="space-y-3">
        {back}
        <p className="text-sm text-muted-foreground">Loading the T&A…</p>
      </div>
    );
  }
  if (state.error || !state.order) {
    return (
      <div className="space-y-3">
        {back}
        <p className="text-sm text-danger">{state.error}</p>
      </div>
    );
  }

  const o = state.order;
  const h = o.head;

  const rows: TableRow[] = HUB_SOURCES.flatMap((src) => {
    const ms = o.milestones.filter((m) => m.source === src);
    return ms.length ? [{ group: src, n: ms.length }, ...ms.map((m) => ({ m }))] : [];
  });

  const cell = (fn: (m: HubMilestone) => ReactNode) => (r: TableRow) => (r.m ? fn(r.m) : null);

  const columns: Column<TableRow>[] = [
    {
      header: "Milestone",
      className: "max-w-72",
      cell: cell((m) => (
        <span className="block min-w-0">
          <span className="font-medium">{m.label}</span>
          {m.detail && <Truncated className="block text-muted-foreground" text={m.detail} />}
        </span>
      )),
    },
    { header: "Planned", cell: cell((m) => <span className="whitespace-nowrap tabular-nums">{fmtDate(m.planned)}</span>) },
    {
      header: "Revised",
      cell: cell((m) =>
        m.revised ? (
          <span className="whitespace-nowrap tabular-nums">
            {fmtDate(m.revised)}
            <span className="block text-muted-foreground">{m.reason ? DELAY_REASON_LABEL[m.reason] : ""}</span>
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
      ),
    },
    {
      header: "Expected",
      cell: cell((m) =>
        m.actual ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span
            className={cn(
              "whitespace-nowrap tabular-nums",
              m.expected && m.planned && m.expected > m.planned && "font-semibold text-warning",
            )}
          >
            {fmtDate(m.expected)}
          </span>
        ),
      ),
    },
    { header: "Actual", cell: cell((m) => <span className="whitespace-nowrap tabular-nums">{fmtDate(m.actual)}</span>) },
    {
      header: "Status",
      cell: cell((m) => (
        <span className="flex flex-wrap items-center gap-1">
          <StatusPill tone={hubTone(m.state)}>{HUB_STATE_LABEL[m.state]}</StatusPill>
          {m.capacity && (
            <StatusPill tone="warning">
              <AlertTriangle className="size-3" /> Line {m.capacity.peakPct}%
            </StatusPill>
          )}
        </span>
      )),
    },
    { header: "Owner", cell: cell((m) => m.owner ?? <span className="text-muted-foreground">—</span>) },
    {
      header: "",
      align: "right",
      cell: cell((m) => (
        <span className="flex items-center justify-end">
          {o.canEdit && m.canComplete && m.rowId && !m.actual && (
            <RowIconAction label="Mark done" name={m.label} icon={Check} onClick={() => setAction({ kind: "done", m })} disabledReason={busy ? "Saving…" : null} />
          )}
          {o.canEdit && m.canComplete && m.rowId && m.actual && (
            <RowIconAction label="Reopen" name={m.label} icon={RotateCcw} onClick={() => run(() => reopenTaMilestone(m.rowId!))} disabledReason={busy ? "Saving…" : null} />
          )}
          {o.canEdit && !m.actual && m.state !== "bypassed" && (
            <RowIconAction label={m.revised ? "Change delay" : "Mark delayed"} name={m.label} icon={CalendarClock} onClick={() => setAction({ kind: "delay", m })} disabledReason={busy ? "Saving…" : null} />
          )}
          {o.canEdit && m.revised && (
            <RowIconAction
              label="Clear delay"
              name={m.label}
              icon={Undo2}
              onClick={() => run(() => clearTaDelay({ salesOrderId: h.salesOrderId, source: m.source, key: m.key }))}
              disabledReason={busy ? "Saving…" : null}
            />
          )}
          {m.source === "fabric" || m.source === "trim" ? (
            <RowIconAction label="Open its tab" name={m.label} icon={ExternalLink} onClick={() => goTab(m.source === "fabric" ? "fabric" : "trims")} />
          ) : (
            m.href && <RowIconAction label="Open where it is done" name={m.label} icon={ExternalLink} onClick={() => router.push(m.href!)} />
          )}
        </span>
      )),
    },
  ];

  const facts = (
    [
      ["Buyer", h.buyer],
      ["Style", h.styles.join(", ") || null],
      ["Qty", h.orderQty == null ? null : `${qty(h.orderQty)} pcs`],
      ["Delivery", h.deliveryDate ? fmtDate(h.deliveryDate) : null],
      ["Lead time", h.leadDays == null ? null : `${h.leadDays} working days`],
      ["Route", h.route.length ? h.route.join(" → ") : null],
      ["Unit", h.unitName ? `${h.unitName} · ${h.unitCapacity ? `${qty(h.unitCapacity)} pcs/day` : "capacity not set"}` : null],
    ] as [string, string | null][]
  ).filter((f): f is [string, string] => !!f[1]);

  return (
    <div className="flex flex-col gap-3">
      {back}

      {/* Order Entry's header band (precedent §2a). */}
      <div data-focus-region="header" className="flex w-full flex-wrap items-baseline gap-x-6 gap-y-2 max-md:gap-x-2">
        <div className="flex min-w-0 shrink-0 items-baseline gap-2">
          <dt className="text-[10.5px] font-semibold uppercase tracking-[.08em] text-muted-foreground">T&A Hub</dt>
          <dd className="m-0 text-sm font-semibold text-foreground">{h.reNo ?? h.amendmentCode ?? "Order"}</dd>
        </div>
        <div aria-hidden className="h-px min-w-[2rem] flex-1 self-center bg-border" />
      </div>

      {/* Identity band (precedent §2b) — only the values that exist. */}
      {facts.length > 0 && (
        <dl className="m-0 flex flex-wrap items-baseline gap-x-6 gap-y-1">
          {facts.map(([k, v]) => (
            <div key={k} className="flex min-w-0 max-w-full items-baseline gap-2">
              <dt className="shrink-0 text-[10.5px] font-semibold uppercase tracking-[.08em] text-muted-foreground">{k}</dt>
              <dd className="m-0 min-w-0 max-w-[28rem] text-sm font-medium">
                <Truncated text={v} />
              </dd>
            </div>
          ))}
        </dl>
      )}

      {tabs}

      {flash && <p className="text-xs text-danger">{flash}</p>}
      {o.notes.map((n) => (
        <p key={n} className="text-xs text-warning">
          {n}
        </p>
      ))}

      {tab === "all" && (
      <div className="w-fit max-w-full">
        <DataTable
          compact
          paginate={false}
          columns={columns}
          rows={rows}
          getKey={(r) => (r.m ? `${r.m.source}:${r.m.key}` : `g:${r.group}`)}
          spanRow={(r) =>
            r.group ? (
              <span className="text-[10.5px] font-semibold uppercase tracking-[.08em] text-muted-foreground">
                {HUB_SOURCE_LABEL[r.group]} · {r.n}
              </span>
            ) : null
          }
          empty="This order has no T&A yet — enter it on the Order T&A tab."
        />
      </div>
      )}

      {/* Fabric 6–11 and Trims 12–17 — the panels the two BOMs used to host.
          Each reads and saves its own rows; neither is a copy. */}
      {tab === "fabric" && <FabricTaTab garmentOrderId={amendmentId} />}
      {tab === "trims" && <TrimTaSection garmentOrderId={amendmentId} bomDirty={false} />}

      <MilestoneSheet
        action={action}
        today={o.today}
        salesOrderId={h.salesOrderId}
        onClose={() => setAction(null)}
        onSaved={() => {
          setAction(null);
          reload();
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Done / Delayed sheet
// ---------------------------------------------------------------------------

const DONE_REASONS = ["internal_staff", "buyer_delay", "material_supplier"] as const;

function MilestoneSheet(props: {
  action: ActionState;
  today: string;
  salesOrderId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const a = props.action;
  // Keyed so each opening starts from that milestone's own values.
  return a ? <MilestoneSheetBody key={`${a.kind}:${a.m.source}:${a.m.key}`} {...props} action={a} /> : null;
}

function MilestoneSheetBody({
  action,
  today,
  salesOrderId,
  onClose,
  onSaved,
}: {
  action: NonNullable<ActionState>;
  today: string;
  salesOrderId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const m = action.m;
  const isDone = action.kind === "done";
  const [date, setDate] = useState(isDone ? today : (m.revised ?? ""));
  const [reason, setReason] = useState<string>(m.reason ?? "");
  const [note, setNote] = useState(m.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const dirty = isDone ? date !== today || !!reason : date !== (m.revised ?? "") || reason !== (m.reason ?? "") || note !== (m.note ?? "");
  useUnsavedGuard(dirty || pending);

  const late = isDone && !!m.planned && date > m.planned;
  const canSave = !!date && (isDone ? !late || !!reason : !!reason);

  const save = () =>
    start(async () => {
      const res = isDone
        ? await markTaDone({ rowId: m.rowId!, date, attribution: late ? (reason as (typeof DONE_REASONS)[number]) : undefined })
        : await delayTaMilestone({
            salesOrderId,
            source: m.source,
            key: m.key,
            planned: m.planned,
            revisedDate: date,
            reason: reason as DelayReason,
            note,
          });
      if (res.ok) onSaved();
      else setError(res.error);
    });

  return (
    <Sheet
      open
      onClose={onClose}
      size="sm"
      alignToPane
      title={isDone ? "Mark done" : "Mark delayed"}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={save} disabled={pending || !canSave}>
            {pending ? "Saving…" : "Save"}
          </Button>
        </div>
      }
    >
      <p className="mb-3 text-sm">
        <span className="font-medium">{m.label}</span>
        <span className="block text-muted-foreground">Planned {fmtDate(m.planned)}</span>
      </p>
      <FieldRow align="start">
        <Field label={isDone ? "Done on" : "Revised date"} required w="range" error={error ?? undefined}>
          <Input id="ta-hub-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        {(!isDone || late) && (
          <Field label={isDone ? "Late because of" : "Reason"} required w="term">
            <Select id="ta-hub-reason" value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">Pick a reason</option>
              {(isDone ? DONE_REASONS : DELAY_REASONS).map((r) => (
                <option key={r} value={r}>
                  {DELAY_REASON_LABEL[r]}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {!isDone && (
          <Field label="Note" size="full">
            <Textarea id="ta-hub-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} />
          </Field>
        )}
      </FieldRow>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// Line capacity
// ---------------------------------------------------------------------------

function LineCapacitySheet({ open, onClose, list }: { open: boolean; onClose: () => void; list: HubList }) {
  return open ? <LineCapacityBody onClose={onClose} list={list} /> : null;
}

function LineCapacityBody({ onClose, list }: { onClose: () => void; list: HubList }) {
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(list.lines.map((l) => [l.id, l.pcsPerDay == null ? "" : String(l.pcsPerDay)])),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const changed = list.lines.filter((l) => (values[l.id] ?? "") !== (l.pcsPerDay == null ? "" : String(l.pcsPerDay)));
  useUnsavedGuard(changed.length > 0 || pending);

  const save = () =>
    start(async () => {
      for (const l of changed) {
        const raw = (values[l.id] ?? "").trim();
        const res = await setLineCapacity(l.id, raw === "" ? null : Number(raw));
        if (!res.ok) {
          setErrors({ [l.id]: res.error });
          return;
        }
      }
      onClose();
      router.refresh();
    });

  return (
    <Sheet
      open
      onClose={onClose}
      size="sm"
      alignToPane
      title="Sewing line capacity"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          {list.canEditLines && (
            <Button onClick={save} disabled={pending || !changed.length}>
              {pending ? "Saving…" : "Save"}
            </Button>
          )}
        </div>
      }
    >
      <p className="mb-3 text-xs text-muted-foreground">
        Pieces per working day. A unit&apos;s lines are added together; blank means not set, and a unit with no figures is never
        flagged.
      </p>
      <FieldRow align="start">
        {list.lines.map((l) => (
          <Field key={l.id} label={`${l.code}${l.unit ? ` · ${l.unit}` : ""}`} w="term" error={errors[l.id]}>
            <Input
              id={`ta-hub-line-${l.id}`}
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              className="text-right"
              disabled={!list.canEditLines}
              value={values[l.id] ?? ""}
              onChange={(e) => setValues((v) => ({ ...v, [l.id]: e.target.value }))}
            />
          </Field>
        ))}
      </FieldRow>
    </Sheet>
  );
}
