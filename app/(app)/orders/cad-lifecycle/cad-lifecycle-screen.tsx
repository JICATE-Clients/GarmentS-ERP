"use client";

/**
 * Orders ▸ CAD ▸ CAD Lifecycle (doc/order/cad.md; 0628).
 *
 * ONE ROW PER (ORDER, STYLE) — the grain the spec versions on. Each row names
 * its latest version and offers exactly the next step the lifecycle permits:
 *
 *   Not allocated  → Allocate         (§2)
 *   Allocated      → Dispatch         (§3)
 *   Awaiting buyer → Record decision  (§4)
 *   Rework         → Re-allocate      (§4.2, version n + 1)
 *   Approved       → nothing; the order's Fabric BOM may be created once
 *                    every style reads Approved (§7)
 *
 * The ⋮ menu carries the corrections — edit or delete a version not yet sent,
 * undo a dispatch the buyer has not answered, reopen a decision while no later
 * version exists. The database enforces each of those limits (0628); the menu
 * only offers what would be accepted.
 *
 * THE LIST IS THE SHELL'S (`MasterListShell`): search, paging, the Created
 * Date / Created User pair, the mobile cards. The Filters drawer and the
 * Pending / Updated box are the Orders-wide pair (2026-09-23).
 */

import { useMemo } from "react";
import { CalendarRange, Layers } from "lucide-react";
import { MasterListShell } from "@/components/masters/master-list-shell";
import { useQuickStatus, type QuickWord } from "@/components/orders/bom-queue";
import { StatusPill } from "@/components/ui/status-pill";
import { Truncated } from "@/components/ui/truncated";
import type { Column } from "@/components/ui/data-table";
import { createdGroup, useFacetFilter, type FacetGroup } from "@/components/ui/filter-drawer";
import { fmtDate } from "@/lib/format";
import { today as istToday } from "@/lib/calendar";
import {
  CAD_STATE_META,
  CAD_TYPES,
  cadLateness,
  cadTypeLabel,
  latestVersion,
  layoutLabel,
  type CadStyleRow,
  type PatternMakerRow,
} from "@/lib/orders/cad-lifecycle/types";
import { useCadActions } from "@/components/orders/cad/use-cad-actions";
import { PatternStatusCell } from "@/components/orders/cad/pattern-status-cell";

/**
 * Pending = PATTERN work still owed on the style; Updated = the pattern is done.
 *
 * THE PATTERN MAKER'S WORK, NOT THE BUYER'S (user 2026-10-15, screenshot 3499:
 * "the pending updated is not listing properly"). This used to test
 * `state === "approved"`, the BUYER's answer — so a style the pattern master
 * had already marked Ready, or one already sent and waiting on the buyer,
 * stayed under Pending, and Pending listed every row the queue had. This is
 * the Pattern Master's queue (its own description: "Marking it Ready tells the
 * merchandiser"), so their part ends at Ready:
 *
 *   Not assigned              → Pending  (nothing to work on yet is still owed)
 *   Assigned, not Ready       → Pending
 *   Assigned, Ready           → Updated
 *   Sent / Approved           → Updated  (a pattern cannot be sent unless Ready)
 *   Rework                    → Pending  (version n + 1 is owed)
 */
const cadWord = (r: CadStyleRow): QuickWord => {
  if (r.state === "pending" || r.state === "approved") return "updated";
  if (r.state === "allocated" && latestVersion(r.versions)?.pattern_status === "ready") return "updated";
  return "pending";
};

export function CadLifecycleScreen({
  rows,
  employees,
  canEdit,
}: {
  rows: CadStyleRow[];
  employees: PatternMakerRow[];
  canEdit: boolean;
}) {
  // The next step, the corrections menu and the four sheets — shared with
  // Order Entry ▸ CAD (use-cad-actions.tsx), so both offer the same steps.
  const cad = useCadActions({ employees, canEdit });
  const today = istToday();

  const facetsDef = useMemo<FacetGroup<CadStyleRow>[]>(
    () => [
      {
        title: "Order & status",
        icon: <Layers />,
        facets: [
          { key: "customer", label: "Customer", all: "All customers", wide: true, value: (r) => r.customer_name },
          {
            key: "status",
            label: "Status",
            all: "All",
            counted: true,
            options: (Object.keys(CAD_STATE_META) as (keyof typeof CAD_STATE_META)[]).map((k) => ({
              value: k,
              label: CAD_STATE_META[k].label,
            })),
            match: (r, v) => r.state === v,
          },
          {
            key: "maker",
            label: "Pattern Maker",
            all: "Anyone",
            wide: true,
            value: (r) => latestVersion(r.versions)?.pattern_maker_name ?? null,
          },
          {
            key: "type",
            label: "CAD Type",
            all: "Any",
            options: CAD_TYPES.map((t) => ({ value: t.value, label: t.label })),
            match: (r, v) => latestVersion(r.versions)?.cad_type === v,
          },
          {
            key: "late",
            label: "Late",
            all: "Any",
            counted: true,
            options: [{ value: "late", label: "Late only" }],
            match: (r) => cadLateness(latestVersion(r.versions), today).late,
          },
        ],
      },
      ...createdGroup(rows, <CalendarRange />),
    ],
    [rows, today],
  );
  const facets = useFacetFilter(rows, facetsDef);
  const facetMatch = facets.matches;
  const setFacet = facets.set;
  const base = useMemo(() => rows.filter(facetMatch), [rows, facetMatch]);
  const quick = useQuickStatus(cadWord, {
    draft: false,
    standDown: !!facets.values.status,
    onPick: () => setFacet("status", ""),
    countRows: base,
  });
  const qm = quick.matches;
  const shown = useMemo(() => base.filter(qm), [base, qm]);

  const columns: Column<CadStyleRow>[] = [
    {
      header: "RE No",
      cell: (r) => <span className="font-mono text-xs font-medium">{r.re_no ?? r.order_code ?? "—"}</span>,
    },
    // CAPPED, ONE LINE (user 2026-10-26, CAD Queue: "compacted pannu scroll
    // bar vendam"). Cells never wrap, so the longest customer / style / maker
    // set the table's width and pushed the row icons behind a sideways
    // scrollbar on a 1080p screen. A longer value ends in "…" and shows whole
    // on hover (`Truncated`) — the access-control Description column's shape.
    {
      header: "Customer",
      className: "max-w-[9rem]",
      cell: (r) => <Truncated className="block max-w-[9rem]">{r.customer_name ?? ""}</Truncated>,
    },
    {
      header: "Style",
      className: "max-w-[8rem]",
      cell: (r) => (
        <div className="min-w-0 max-w-[8rem] leading-tight">
          <Truncated className="block text-sm font-medium">{r.style_ref_no}</Truncated>
          {!r.on_order ? (
            <span className="text-xs text-warning">No longer on the order</span>
          ) : r.layout_type ? (
            <span className="text-xs text-muted-foreground">{layoutLabel(r.layout_type)}</span>
          ) : null}
        </div>
      ),
    },
    {
      header: "Pattern Maker",
      className: "max-w-[8rem]",
      cell: (r) => {
        const v = latestVersion(r.versions);
        return v ? (
          <div className="min-w-0 max-w-[8rem] leading-tight">
            <Truncated className="block text-sm">{v.pattern_maker_name ?? "Not assigned"}</Truncated>
            <span className="text-xs text-muted-foreground">{cadTypeLabel(v.cad_type)}</span>
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        );
      },
    },
    {
      header: "Target",
      cell: (r) => {
        const v = latestVersion(r.versions);
        return <span className="text-sm tabular-nums">{v ? fmtDate(v.target_date) : "—"}</span>;
      },
    },
    {
      // THE PATTERN MASTER'S DROPDOWN (2026-09-25 spec §2; user: "add on
      // pattern status"). Saves on change; read-only once the CAD is sent.
      header: "Pattern Status",
      cell: (r) => <PatternStatusCell row={r} canEdit={canEdit} />,
    },
    // NO Ver / Dispatched / Expected Approval / Status / Next COLUMNS (user
    // 2026-09-25, screenshot 3069: "this field no need to display here"). The
    // Pending / Updated segment still splits the queue by state, and the row's
    // next step — Assign CAD, Pattern Status, Send CAD, CAD Approval — is the
    // FIRST item of its ⋯ menu (`cad.stepItems`), so nothing became unreachable.
  ];

  return (
    <div className="space-y-4">
      <MasterListShell<CadStyleRow>
        band={{ title: "CAD Queue" }}
        rows={shown}
        filterPanel={facets.panel}
        filterLeading={quick.segment}
        panelActiveCount={facets.activeCount}
        onPanelReset={facets.reset}
        getKey={(r) => r.key}
        // Rows are the order's styles — nothing is added or deleted as a ROW here.
        perms={{ canCreate: false, canEdit: false, canDelete: false }}
        searchText={(r) =>
          [r.re_no, r.order_code, r.customer_name, r.style_ref_no, latestVersion(r.versions)?.pattern_maker_name]
            .filter(Boolean)
            .join(" ")
        }
        searchPlaceholder="Search RE No, customer, style or pattern maker…"
        columns={columns}
        actions={{
          onView: (r) => cad.showHistory(r),
          menu: (r) => [...cad.stepItems(r), ...cad.menuFor(r)],
          // Orders, not Master Data: no ⋮ — each action is its own icon.
          menuAs: "icons",
        }}
        rowLabel={(r) => `${r.re_no ?? r.order_code ?? ""} ${r.style_ref_no}`}
        empty={
          rows.length > 0
            ? "No style matches these filters."
            : "No confirmed order has a style yet — a style appears here once its order is saved (not as a draft)."
        }
        mobile={{
          title: (r) => `${r.re_no ?? r.order_code ?? "—"} · ${r.style_ref_no}`,
          subtitle: (r) => r.customer_name ?? "",
          pill: (r) => <StatusPill tone={CAD_STATE_META[r.state].tone}>{CAD_STATE_META[r.state].label}</StatusPill>,
          meta: (r) => {
            const v = latestVersion(r.versions);
            return v ? `V${v.version_no} · ${v.pattern_maker_name ?? "Not assigned"} · target ${fmtDate(v.target_date)}` : "Not assigned";
          },
          onView: (r) => cad.showHistory(r),
          onEdit: canEdit ? (r) => cad.startStep(r, null) : undefined,
        }}
        isPending={cad.isPending}
        // Tight gutters, same type — the queue fits a 1080p pane with no
        // sideways scrollbar (user 2026-10-26).
        dense="spacing"
      />
      {cad.sheets}
    </div>
  );
}
