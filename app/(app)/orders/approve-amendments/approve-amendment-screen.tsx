"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
// `Label` stays: the two remaining uses are the FILTER BAR (Status, Customer),
// which the keyboard contract deliberately leaves on native tab order — it is
// not an editor, so it takes no `Field`.
import { Label } from "@/components/ui/label";
import { Field, FieldGrid } from "@/components/ui/field";
import { Truncated } from "@/components/ui/truncated";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useOverlayFocus } from "@/lib/use-overlay-focus";
import { useModalGuard, useUnsavedGuard } from "@/lib/reload-guard";
import { ListBand } from "@/components/ui/list-band";
import { DataTable, type Column } from "@/components/ui/data-table";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { StatusPill } from "@/components/ui/status-pill";
import { FilterBar } from "@/components/ui/filter-bar";
import { useCreatedDateFilter } from "@/lib/masters/use-created-date-filter";
import { useToast } from "@/components/ui/toast";
import { fmtDate, fmtNumber } from "@/lib/format";
import { lookupLabel } from "@/lib/masters/extras-types";
import { decideAmendment } from "@/lib/orders/approve-amendments/actions";
import {
  APPROVAL_STATUSES,
  approvalStatusLabel,
  approvalStatusTone,
  type ApprovalQueueRow,
  type ApprovalStatus,
} from "@/lib/orders/approve-amendments/types";

interface Props {
  rows: ApprovalQueueRow[];
  canDecide: boolean;
}

type Decision = "approved" | "rejected";
type ModalState = { ids: string[]; decision: Decision } | null;

export function ApproveAmendmentScreen({ rows, canDecide }: Props) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, start] = useTransition();

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | ApprovalStatus>("all");
  const [customerFilter, setCustomerFilter] = useState<"all" | string>("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [modal, setModal] = useState<ModalState>(null);
  // A hand-rolled portal overlay. It does carry role="dialog", so the guard's
  // DOM scan would catch it anyway — registering explicitly is what AGENTS.md
  // asks for, and it keeps working if that markup ever changes.
  //
  // Deliberately useModalGuard, not useUnsavedGuard: the latter also feeds
  // `confirmDiscard`, which would pop "Discard unsaved changes?" every time this
  // decision box is dismissed — including the common case where nothing was
  // typed. `isPending` is separate because the save outlives the overlay.
  const [reason, setReason] = useState("");

  useModalGuard(modal !== null);
  useUnsavedGuard(isPending);

  // Customer filter options, unique by buyer id.
  const customers = useMemo(() => {
    const m = new Map<string, string>();
    rows.forEach((r) => {
      if (r.customer) m.set(r.customer.id, r.customer.name);
    });
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [rows]);

  const dt = useCreatedDateFilter(rows);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(dt.matches).filter((r) => {
      if (statusFilter !== "all" && r.approval_status !== statusFilter) return false;
      if (customerFilter !== "all" && r.customer?.id !== customerFilter) return false;
      if (q) {
        const hay = [
          r.sales_order?.order_number,
          r.customer?.name,
          r.po_no,
          r.code,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, dt.matches, search, statusFilter, customerFilter]);

  const activeCount = (statusFilter !== "all" ? 1 : 0) + (customerFilter !== "all" ? 1 : 0) + dt.active;

  function toggle(key: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleAll() {
    setSelected((prev) => {
      const allOn = filtered.length > 0 && filtered.every((r) => prev.has(r.id));
      if (allOn) return new Set();
      return new Set(filtered.map((r) => r.id));
    });
  }

  function openDecision(ids: string[], decision: Decision) {
    if (!ids.length) return;
    setModal({ ids, decision });
    setReason("");
  }

  function submitDecision() {
    if (!modal) return;
    const { ids, decision } = modal;
    start(async () => {
      const res = await decideAmendment(ids, decision, reason);
      if (res.ok) {
        success(decision === "approved" ? "Amendment(s) approved" : "Amendment(s) rejected");
        setModal(null);
        setReason("");
        setSelected(new Set());
        router.refresh();
      } else {
        toastError(res.error);
      }
    });
  }

  const columns: Column<ApprovalQueueRow>[] = [
    { header: "RE No", cell: (r) => <span className="font-mono text-xs">{r.sales_order?.order_number ?? "—"}</span> },
    { header: "SC Dt", cell: (r) => <span className="tabular-nums text-xs">{fmtDate(r.sales_order?.ship_date ?? null)}</span> },
    { header: "Order No", cell: (r) => <span className="text-sm">{r.po_no ?? "—"}</span> },
    { header: "Customer", cell: (r) => <span className="text-sm">{r.customer?.name ?? "—"}</span> },
    { header: "Delivery Dt", cell: (r) => <span className="tabular-nums text-xs">{fmtDate(r.delivery_date)}</span> },
    // With its Incoterm, as the amendment's own Ship Type picker showed it.
    {
      header: "Ship Type",
      cell: (r) => (
        <span className="text-sm">{(r.ship_type && lookupLabel("ship_type", r.ship_type)) || "—"}</span>
      ),
    },
    { header: "Ship Mode", cell: (r) => <span className="text-sm">{r.ship_mode ?? "—"}</span> },
    { header: "Currency", cell: (r) => <span className="text-sm">{r.currency_code ?? "—"}</span> },
    { header: "Pay Mode", cell: (r) => <span className="text-sm">{r.pay_mode ?? "—"}</span> },
    { header: "Cut Qty", align: "right", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.sales_order?.order_qty ?? null)}</span> },
    { header: "Amended Dt", cell: (r) => <span className="tabular-nums text-xs">{fmtDate(r.amend_date)}</span> },
    { header: "Amendment No", cell: (r) => <span className="font-mono text-xs font-medium">{r.code ?? "—"}</span> },
    {
      header: "Approval Status",
      cell: (r) => <StatusPill tone={approvalStatusTone(r.approval_status)}>{approvalStatusLabel(r.approval_status)}</StatusPill>,
    },
    {
      header: "Reason",
      cell: (r) => (
        // `truncate` + a `title` is an ellipsis with a tooltip the keyboard and
        // touch can never reach. <Truncated> writes the clamp itself, measures
        // the box, and reveals on hover OR press-and-hold — and only when
        // something is actually hidden (AGENTS.md, "Truncated values"). It
        // matters more here than on most columns: a rejection reason is the
        // whole content of the decision, and it was the one thing an approver
        // could not read from the list.
        <Truncated
          text={r.reason_text ?? "—"}
          className="block max-w-[16rem] text-sm text-muted-foreground"
        />
      ),
    },
    {
      header: "Decision",
      align: "right",
      cell: (r) => (
        <div className="flex items-center justify-end gap-1 whitespace-nowrap">
          <Link
            href="/orders/amendments"
            className="text-xs font-medium text-primary hover:underline"
          >
            Details
          </Link>
          {canDecide && r.approval_status === "pending" && (
            <>
              <Button variant="outline" size="sm" onClick={() => openDecision([r.id], "approved")}>
                Approve
              </Button>
              <Button variant="outline" size="sm" onClick={() => openDecision([r.id], "rejected")}>
                Reject
              </Button>
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    // ONE MARKER, NEVER A HANDLER. `isEditorScope()` is false without it, so Tab
    // keeps native order and walks out of the form. The PageHeader inside is
    // stamped `data-focus-region="header"` by the component itself, so its
    // actions sort as chrome rather than with the fields.
    <div data-focus-scope className="space-y-4">
      <ListBand
        title="Approve Amendment"
        actions={
          <Link href="/orders">
            <Button variant="outline" size="md">
              ← Garment Orders
            </Button>
          </Link>
        }
        toolbar={
      <FilterBar
        searchWide
        search={search}
        onSearch={setSearch}
        searchPlaceholder="Search RE No, customer, order no, amendment no…"
        activeCount={activeCount}
        dateFilter={dt.bind}
        onReset={() => {
          dt.reset();
          setStatusFilter("all");
          setCustomerFilter("all");
        }}
        right={`${filtered.length} of ${rows.length}`}
      >
        <div>
          <Label htmlFor="flt-status">Status</Label>
          <Select
            id="flt-status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "all" | ApprovalStatus)}
          >
            <option value="all">All</option>
            {APPROVAL_STATUSES.map((s) => (
              <option key={s} value={s}>
                {approvalStatusLabel(s)}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="flt-customer">Customer</Label>
          <Select
            id="flt-customer"
            value={customerFilter}
            onChange={(e) => setCustomerFilter(e.target.value)}
          >
            <option value="all">All</option>
            {customers.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
        </div>
      </FilterBar>
        }
      >
      {canDecide && selected.size > 0 && (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface/95 px-3 py-2 shadow-sm backdrop-blur">
          <span className="text-sm font-medium">{selected.size} selected</span>
          <div className="flex-1" />
          <Button size="sm" onClick={() => openDecision([...selected], "approved")}>
            Approve selected ({selected.size})
          </Button>
          <Button variant="outline" size="sm" onClick={() => openDecision([...selected], "rejected")}>
            Reject selected ({selected.size})
          </Button>
          <button
            type="button"
            onClick={() => setSelected(new Set())}
            aria-label="Clear selection"
            className="ml-1 text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <DataTable
        columns={withCreatedColumns(columns, rows)}
        rows={filtered}
        getKey={(r) => r.id}
        selectable={canDecide}
        selectedKeys={selected}
        onToggle={toggle}
        onToggleAll={toggleAll}
      />
      </ListBand>

      {modal && (
        <DecisionModal
          decision={modal.decision}
          count={modal.ids.length}
          reason={reason}
          onReason={setReason}
          onCancel={() => setModal(null)}
          onConfirm={submitDecision}
          busy={isPending}
        />
      )}
    </div>
  );
}

function DecisionModal({
  decision,
  count,
  reason,
  onReason,
  onCancel,
  onConfirm,
  busy,
}: {
  decision: Decision;
  count: number;
  reason: string;
  onReason: (v: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
  busy: boolean;
}) {
  const isReject = decision === "rejected";
  const reasonMissing = isReject && !reason.trim();
  const panelRef = useRef<HTMLDivElement>(null);

  // This modal is only ever rendered while open, so `true` is the open state.
  // Without it the dialog appeared with focus still on the list behind it — and
  // on a reject the Reason is REQUIRED, so a keyboard user had to Tab blind
  // through the page underneath to reach the one field gating the button. It
  // also had no Escape (client 2026-07-25).
  useOverlayFocus(true, onCancel, panelRef);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={`${isReject ? "Reject" : "Approve"} amendment`}
        className="w-full max-w-md rounded-lg border border-border bg-surface p-5 shadow-lg"
      >
        <h2 className="text-lg font-semibold">
          {isReject ? "Reject" : "Approve"} {count > 1 ? `${count} amendments` : "amendment"}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {isReject
            ? "This records a rejection decision. A reason is required."
            : "This records an approval decision. A reason is optional."}
        </p>
        <div className="mt-4">
          {/* `required={isReject}` rather than a `*` switched into the label
              text. Requiredness here is a property of the DECISION, not of the
              column — a rejection must say why, an approval need not — and this
              is the one prop that can say so: it draws the star, stamps
              `data-required-empty`, and holds the cursor, all on the same
              condition that `reasonMissing` already gates the button on.

              Typed by hand the star drew and did nothing: Tab left a blank
              mandatory box on a rejection, and only the dead Save button said
              otherwise. `hint` carries the "(optional)" half, which is guidance
              rather than part of the field's name. */}
          {/* The `FieldGrid` is what gives `size="full"` a track to span — a
              lone `<Field size>` with no grid around it renders its span classes
              against nothing, which `--check field-track` exists to catch. One
              field in it here, and that is fine: the grid is the track, not a
              claim that more fields are coming. */}
          <FieldGrid>
            <Field
              label="Reason"
              required={isReject}
              size="full"
              htmlFor="decision-reason"
              hint={isReject ? undefined : "Optional"}
            >
              <Textarea
                id="decision-reason"
                rows={3}
                value={reason}
                onChange={(e) => onReason(e.target.value)}
                placeholder={isReject ? "Why is this amendment rejected?" : "Optional note…"}
              />
            </Field>
          </FieldGrid>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant={isReject ? "primary" : "approve"}
            onClick={onConfirm}
            disabled={busy || reasonMissing}
          >
            {busy ? "Saving…" : isReject ? "Reject" : "Approve"}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
