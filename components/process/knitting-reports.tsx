"use client";

import { useMemo, useState } from "react";
import { CalendarRange, Users } from "lucide-react";
import { ReportView } from "@/components/reports/report-view";
import { StatStrip } from "@/components/reports/stat-strip";
import { FilterBar } from "@/components/ui/filter-bar";
import { useFacetFilter, type FacetGroup } from "@/components/ui/filter-drawer";
import { Select } from "@/components/ui/select";
import { fmtDate, fmtMoney, fmtNumber } from "@/lib/format";
import type { ReportColumn, ReportConfig } from "@/lib/reports/types";
import { KNIT_STATUS_LABELS, type KnittingOrderStatus } from "@/lib/production/knitting-types";
import {
  KNIT_REPORTS,
  KNIT_REPORT_GROUP_LABELS as KNIT_GROUP_TYPE_LABELS,
  KNIT_REPORT_ORDER_TYPE_LABELS as KNIT_ORDER_TYPE_LABELS,
  type KnitReportKey,
  type KnitReportLine,
} from "@/lib/process/knitting-report-types";

/**
 * KNITTING REPORTS (client spec "Knitting Report Module", 2026-11-19).
 *
 * One screen, nine views, ONE filter toolbar. Every view is a projection of the same filtered
 * fabric lines (see knitting-report-types.ts), so picking a knitter or an RE narrows every report
 * alike and a KO's Summary row always equals the sum of its Detailed lines. Each view is a
 * `ReportConfig`, so the shared `ReportView` gives it Excel / PDF / Print with the same columns.
 */

const LIVE: KnittingOrderStatus[] = ["issued", "in_process", "partially_received"];
const DONE: KnittingOrderStatus[] = ["received", "closed"];
const EPS = 0.0005;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const sum = <T,>(xs: T[], f: (x: T) => number) => r3(xs.reduce((t, x) => t + f(x), 0));
const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))];
const kg = (v: string | number) => (v === "" ? "—" : fmtNumber(Number(v)));
const pct = (v: string | number) => (v === "" ? "—" : `${fmtNumber(Number(v))}%`);
const money = (v: string | number) => (v === "" ? "—" : fmtMoney(Number(v)));
const date = (v: string | number) => (v ? fmtDate(String(v)) : "—");
const dash = (v: string | null | undefined) => v || "—";

/** Loss (+) or gain (−) of a set of lines: yarn used − fabric received. */
const lossOf = (ls: KnitReportLine[]) => sum(ls, (l) => l.yarn_used_kg) - sum(ls, (l) => l.fabric_received_kg);
const lossPctOf = (ls: KnitReportLine[]) => {
  const used = sum(ls, (l) => l.yarn_used_kg);
  return used > EPS ? r3((lossOf(ls) / used) * 100) : null;
};
/** Value of the yarn lying at the knitter — a line with no known rate adds nothing (and is flagged). */
const valueOf = (ls: KnitReportLine[]) => Math.round(ls.reduce((t, l) => t + l.yarn_at_knitter_kg * (l.yarn_rate ?? 0), 0) * 100) / 100;

/** A General Work order names no RE — it reads as its IWO / SIW code, never a blank. */
const orderRef = (l: KnitReportLine) => l.re_no ?? l.iwo_code ?? "General Work";

// Column builders — screen, PDF and Excel read the same `value()`; Excel keeps numbers numeric.
function col<T>(key: string, header: string, value: (r: T) => string | number, format?: (v: string | number) => string): ReportColumn<T> {
  return { key, header, value, format };
}
function kgCol<T>(key: string, header: string, value: (r: T) => number): ReportColumn<T> {
  return { key, header, value, isNumeric: true, format: kg };
}

type KoGroup = { key: string; lines: KnitReportLine[]; first: KnitReportLine };
/** Lines folded per Knitting Order, in entry order. */
function byKo(lines: KnitReportLine[]): KoGroup[] {
  const m = new Map<string, KnitReportLine[]>();
  for (const l of lines) m.set(l.ko_id, [...(m.get(l.ko_id) ?? []), l]);
  return [...m.entries()].map(([key, ls]) => ({ key, lines: ls, first: ls[0] }));
}

/* ─── The nine views ─────────────────────────────────────────────────────── */

function buildReport(key: KnitReportKey, lines: KnitReportLine[]): { config: ReportConfig<unknown>; getKey: (r: unknown, i: number) => string; empty: string } {
  const title = KNIT_REPORTS.find((r) => r.key === key)?.label ?? "Knitting Report";
  const placed = lines.filter((l) => l.status !== "draft" && l.status !== "cancelled");
  const wrap = <T,>(config: ReportConfig<T>, getKey: (r: T, i: number) => string, empty: string) =>
    ({ config: config as unknown as ReportConfig<unknown>, getKey: getKey as (r: unknown, i: number) => string, empty });

  switch (key) {
    case "pending-receipt": {
      // Spec Report 1: fabric owed on an order that is out at the knitter.
      const rows = lines.filter((l) => LIVE.includes(l.status) && l.programmed_kg - l.fabric_received_kg > EPS);
      return wrap<KnitReportLine>(
        {
          title,
          rows,
          columns: [
            col("ko", "KO No", (l) => dash(l.ko_no)),
            col("koDate", "KO Date", (l) => l.ko_date ?? "", date),
            col("knitter", "Knitter", (l) => dash(l.knitter)),
            col("re", "RE No", orderRef),
            col("buyer", "Buyer", (l) => dash(l.buyer)),
            col("cat", "Fabric Category", (l) => dash(l.category)),
            col("dia", "Fin. Dia / Knit Dia", (l) => `${dash(l.finished_dia)} / ${dash(l.knit_dia)}`),
            kgCol("prog", "Programmed (kg)", (l) => l.programmed_kg),
            kgCol("recv", "Received (kg)", (l) => l.fabric_received_kg),
            kgCol("pend", "Pending (kg)", (l) => r3(l.programmed_kg - l.fabric_received_kg)),
            col("due", "Delivery Date", (l) => l.expected_date ?? "", date),
            { key: "over", header: "Days Overdue", isNumeric: true, value: (l) => l.days_overdue, format: (v) => (Number(v) > 0 ? String(v) : "—") },
          ],
          chart: { kind: "bar", category: (l) => `${dash(l.ko_no)} · ${dash(l.fabric)}`, series: [{ key: "pend", label: "Pending (kg)", value: (l) => r3(l.programmed_kg - l.fabric_received_kg) }] },
        },
        (l) => l.id,
        "No fabric is pending from any knitter.",
      );
    }

    case "register":
      // Spec Report 2: every order raised — drafts and cancelled ones included; the Status says which.
      return wrap<KnitReportLine>(
        {
          title,
          rows: lines,
          columns: [
            col("ko", "KO No", (l) => dash(l.ko_no)),
            col("koDate", "KO Date", (l) => l.ko_date ?? "", date),
            col("by", "Created By", (l) => dash(l.created_by_name)),
            col("appr", "Approved By", (l) => dash(l.approved_by_name)),
            col("knitter", "Knitter", (l) => dash(l.knitter)),
            col("type", "Order Type", (l) => (l.order_type ? KNIT_ORDER_TYPE_LABELS[l.order_type] : "General")),
            col("re", "RE No", orderRef),
            col("buyer", "Buyer", (l) => dash(l.buyer)),
            col("fabric", "Fabric", (l) => dash(l.fabric)),
            col("cat", "Category", (l) => dash(l.category)),
            col("fdia", "Fin. Dia", (l) => dash(l.finished_dia)),
            col("kdia", "Knit Dia", (l) => dash(l.knit_dia)),
            kgCol("prog", "Programmed (kg)", (l) => l.programmed_kg),
            col("status", "Status", (l) => KNIT_STATUS_LABELS[l.status] ?? l.status),
          ],
        },
        (l) => l.id,
        "No Knitting Order has been raised.",
      );

    case "cancellation": {
      // Spec Report 3: one row per cancelled order — the yarn that went out and whether it came back.
      const rows = byKo(lines.filter((l) => l.status === "cancelled"));
      const yarnStatus = (g: KoGroup) => {
        const issued = sum(g.lines, (l) => l.yarn_issued_kg);
        const at = sum(g.lines, (l) => l.yarn_at_knitter_kg);
        return issued <= EPS ? "No yarn sent" : at <= EPS ? "Fully returned" : `${fmtNumber(at)} kg still at knitter`;
      };
      return wrap<KoGroup>(
        {
          title,
          rows,
          columns: [
            col("ko", "KO No", (g) => dash(g.first.ko_no)),
            col("cdate", "Cancelled On", (g) => g.first.cancelled_at?.slice(0, 10) ?? "", date),
            col("knitter", "Knitter", (g) => dash(g.first.knitter)),
            col("re", "RE No", (g) => uniq(g.lines.map(orderRef)).join(", ")),
            col("buyer", "Buyer", (g) => uniq(g.lines.map((l) => l.buyer)).join(", ") || "—"),
            kgCol("prog", "Cancelled Programme (kg)", (g) => sum(g.lines, (l) => l.programmed_kg)),
            kgCol("issued", "Yarn Issued (kg)", (g) => sum(g.lines, (l) => l.yarn_issued_kg)),
            kgCol("ret", "Yarn Returned (kg)", (g) => sum(g.lines, (l) => l.yarn_returned_kg)),
            col("ystatus", "Yarn Returned Status", yarnStatus),
            col("reason", "Reason", (g) => dash(g.first.cancel_reason)),
            col("cby", "Cancelled By", (g) => dash(g.first.cancelled_by_name)),
          ],
        },
        (g) => g.key,
        "No Knitting Order has been cancelled.",
      );
    }

    case "pending-ko": {
      // Spec Report 4: open orders still owing fabric, judged on the order as a whole.
      const rows = byKo(lines.filter((l) => LIVE.includes(l.status))).filter(
        (g) => sum(g.lines, (l) => l.programmed_kg) - sum(g.lines, (l) => l.fabric_received_kg) > EPS,
      );
      return wrap<KoGroup>(
        {
          title,
          rows,
          columns: [
            col("knitter", "Knitter", (g) => dash(g.first.knitter)),
            col("ko", "KO No", (g) => dash(g.first.ko_no)),
            col("re", "RE No", (g) => uniq(g.lines.map(orderRef)).join(", ")),
            kgCol("prog", "Programmed (kg)", (g) => sum(g.lines, (l) => l.programmed_kg)),
            kgCol("recv", "Delivered (kg)", (g) => sum(g.lines, (l) => l.fabric_received_kg)),
            kgCol("pend", "Net Pending (kg)", (g) => r3(sum(g.lines, (l) => l.programmed_kg) - sum(g.lines, (l) => l.fabric_received_kg))),
            {
              key: "ful",
              header: "Fulfilment %",
              isNumeric: true,
              value: (g) => {
                const p = sum(g.lines, (l) => l.programmed_kg);
                return p > EPS ? r3((sum(g.lines, (l) => l.fabric_received_kg) / p) * 100) : "";
              },
              format: pct,
            },
          ],
        },
        (g) => g.key,
        "No open Knitting Order is owing fabric.",
      );
    }

    case "analysis-detailed":
      return wrap<KnitReportLine>(
        {
          title,
          rows: placed,
          columns: [
            col("re", "RE No", orderRef),
            col("ko", "KO No", (l) => dash(l.ko_no)),
            col("knitter", "Knitter", (l) => dash(l.knitter)),
            col("cat", "Fabric Category", (l) => dash(l.category)),
            col("fdia", "Fin. Dia", (l) => dash(l.finished_dia)),
            col("kdia", "Knit Dia", (l) => dash(l.knit_dia)),
            col("gg", "Gauge", (l) => dash(l.gauge)),
            { key: "loop", header: "Loop Length", isNumeric: true, value: (l) => l.loop_length ?? "", format: (v) => (v === "" ? "—" : String(v)) },
            kgCol("issued", "Yarn Issued (kg)", (l) => l.yarn_issued_kg),
            col("ydc", "Yarn DC Nos", (l) => l.ydc_nos.join(", ") || "—"),
            kgCol("recv", "Fabric Received (kg)", (l) => l.fabric_received_kg),
            col("grn", "GRN Nos", (l) => l.grn_nos.join(", ") || "—"),
            kgCol("ret", "Yarn Returned (kg)", (l) => l.yarn_returned_kg),
            kgCol("loss", "Loss / Gain (kg)", (l) => lossOf([l])),
            { key: "lossPct", header: "Loss / Gain %", isNumeric: true, value: (l) => lossPctOf([l]) ?? "", format: pct },
          ],
        },
        (l) => l.id,
        "No Knitting Order has been placed.",
      );

    case "analysis-summary":
      return wrap<KoGroup>(
        {
          title,
          rows: byKo(placed),
          columns: [
            col("knitter", "Knitter", (g) => dash(g.first.knitter)),
            col("ko", "KO No", (g) => dash(g.first.ko_no)),
            col("re", "RE No", (g) => uniq(g.lines.map(orderRef)).join(", ")),
            col("buyer", "Buyer", (g) => uniq(g.lines.map((l) => l.buyer)).join(", ") || "—"),
            kgCol("prog", "Programmed (kg)", (g) => sum(g.lines, (l) => l.programmed_kg)),
            kgCol("issued", "Yarn Issued (kg)", (g) => sum(g.lines, (l) => l.yarn_issued_kg)),
            kgCol("recv", "Fabric Received (kg)", (g) => sum(g.lines, (l) => l.fabric_received_kg)),
            kgCol("ret", "Yarn Returned (kg)", (g) => sum(g.lines, (l) => l.yarn_returned_kg)),
            kgCol("bal", "Yarn Balance at Knitter (kg)", (g) => sum(g.lines, (l) => l.yarn_at_knitter_kg)),
            { key: "var", header: "Process Variance %", isNumeric: true, value: (g) => lossPctOf(g.lines) ?? "", format: pct },
          ],
        },
        (g) => g.key,
        "No Knitting Order has been placed.",
      );

    case "abstract": {
      // Spec Report 6: per knitter. On-time = a finished order whose last fabric came in by its delivery date.
      const m = new Map<string, KnitReportLine[]>();
      for (const l of placed) m.set(l.knitter ?? "—", [...(m.get(l.knitter ?? "—") ?? []), l]);
      type Row = { knitter: string; lines: KnitReportLine[] };
      const rows: Row[] = [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([knitter, ls]) => ({ knitter, lines: ls }));
      const onTime = (r: Row): number | "" => {
        const done = byKo(r.lines).filter((g) => DONE.includes(g.first.status) && g.first.expected_date);
        if (!done.length) return "";
        const ok = done.filter((g) => {
          const last = g.lines.map((l) => l.last_receipt_date).filter((d): d is string => !!d).sort().pop();
          return !!last && last <= (g.first.expected_date as string);
        });
        return r3((ok.length / done.length) * 100);
      };
      return wrap<Row>(
        {
          title,
          rows,
          columns: [
            col("knitter", "Knitter", (r) => r.knitter),
            { key: "orders", header: "Orders Issued", isNumeric: true, value: (r) => byKo(r.lines).length },
            kgCol("prog", "Programmed (kg)", (r) => sum(r.lines, (l) => l.programmed_kg)),
            kgCol("issued", "Yarn Issued (kg)", (r) => sum(r.lines, (l) => l.yarn_issued_kg)),
            kgCol("recv", "Fabric Received (kg)", (r) => sum(r.lines, (l) => l.fabric_received_kg)),
            { key: "loss", header: "Process Loss %", isNumeric: true, value: (r) => lossPctOf(r.lines) ?? "", format: pct },
            { key: "ontime", header: "On-Time %", isNumeric: true, value: onTime, format: pct },
          ],
          chart: {
            kind: "bar",
            category: (r) => r.knitter,
            series: [
              { key: "prog", label: "Programmed (kg)", value: (r) => sum(r.lines, (l) => l.programmed_kg) },
              { key: "recv", label: "Fabric Received (kg)", value: (r) => sum(r.lines, (l) => l.fabric_received_kg) },
            ],
          },
        },
        (r) => r.knitter,
        "No Knitting Order has been placed.",
      );
    }

    case "yarn-value-vendor": {
      // Spec §4 View 1: our yarn lying at each knitter, valued at the rate it left our store.
      const m = new Map<string, KnitReportLine[]>();
      for (const l of placed.filter((x) => x.yarn_issued_kg > EPS)) m.set(l.knitter ?? "—", [...(m.get(l.knitter ?? "—") ?? []), l]);
      type Row = { knitter: string; lines: KnitReportLine[] };
      const rows: Row[] = [...m.entries()].map(([knitter, ls]) => ({ knitter, lines: ls })).sort((a, b) => valueOf(b.lines) - valueOf(a.lines));
      return wrap<Row>(
        {
          title,
          rows,
          columns: [
            col("knitter", "Knitter", (r) => r.knitter),
            kgCol("issued", "Yarn Issued (kg)", (r) => sum(r.lines, (l) => l.yarn_issued_kg)),
            kgCol("recv", "Fabric Received (kg)", (r) => sum(r.lines, (l) => l.fabric_received_kg)),
            kgCol("ret", "Yarn Returned (kg)", (r) => sum(r.lines, (l) => l.yarn_returned_kg)),
            kgCol("at", "Pending Yarn (kg)", (r) => sum(r.lines, (l) => l.yarn_at_knitter_kg)),
            {
              key: "rate",
              header: "Avg Rate / kg",
              isNumeric: true,
              value: (r) => {
                const rated = r.lines.filter((l) => l.yarn_rate != null);
                const at = sum(rated, (l) => l.yarn_at_knitter_kg);
                return at > EPS ? Math.round((valueOf(rated) / at) * 100) / 100 : "";
              },
              format: money,
            },
            { key: "value", header: "Total Value", isNumeric: true, value: (r) => valueOf(r.lines), format: money },
          ],
          chart: { kind: "bar", category: (r) => r.knitter, series: [{ key: "value", label: "Yarn value at knitter (₹)", value: (r) => valueOf(r.lines) }] },
        },
        (r) => r.knitter,
        "No yarn has been sent to a knitter.",
      );
    }

    case "yarn-value-ko": {
      // Spec §4 View 2: only the orders still holding our yarn.
      const rows = byKo(placed).filter((g) => sum(g.lines, (l) => l.yarn_at_knitter_kg) > EPS);
      return wrap<KoGroup>(
        {
          title,
          rows,
          columns: [
            col("ko", "KO No", (g) => dash(g.first.ko_no)),
            col("re", "RE No", (g) => uniq(g.lines.map(orderRef)).join(", ")),
            col("buyer", "Buyer", (g) => uniq(g.lines.map((l) => l.buyer)).join(", ") || "—"),
            col("knitter", "Knitter", (g) => dash(g.first.knitter)),
            kgCol("issued", "Yarn Issued (kg)", (g) => sum(g.lines, (l) => l.yarn_issued_kg)),
            kgCol("recv", "Fabric Received (kg)", (g) => sum(g.lines, (l) => l.fabric_received_kg)),
            kgCol("at", "Pending Yarn (kg)", (g) => sum(g.lines, (l) => l.yarn_at_knitter_kg)),
            { key: "value", header: "Total Valuation", isNumeric: true, value: (g) => valueOf(g.lines), format: money },
          ],
        },
        (g) => g.key,
        "No yarn is lying at any knitter.",
      );
    }
  }
}

/* ─── The filter toolbar (spec §5) ───────────────────────────────────────── */

const listOptions = (xs: (string | null)[]) => uniq(xs).sort((a, b) => a.localeCompare(b)).map((v) => ({ value: v, label: v }));

function facetGroups(lines: KnitReportLine[], buyer: string): FacetGroup<KnitReportLine>[] {
  return [
    {
      title: "Order",
      icon: <CalendarRange />,
      facets: [
        { key: "koDate", label: "KO Date", all: "Any date", wide: true, date: (l) => l.ko_date },
        {
          key: "group",
          label: "Group Type",
          all: "All groups",
          counted: true,
          options: (Object.keys(KNIT_GROUP_TYPE_LABELS) as (keyof typeof KNIT_GROUP_TYPE_LABELS)[]).map((g) => ({ value: g, label: KNIT_GROUP_TYPE_LABELS[g] })),
          match: (l, v) => l.group_type === v,
        },
        {
          key: "otype",
          label: "Order Type",
          all: "All types",
          counted: true,
          options: (Object.keys(KNIT_ORDER_TYPE_LABELS) as (keyof typeof KNIT_ORDER_TYPE_LABELS)[]).map((t) => ({ value: t, label: KNIT_ORDER_TYPE_LABELS[t] })),
          match: (l, v) => l.order_type === v,
        },
        {
          key: "status",
          label: "Status",
          all: "All statuses",
          counted: true,
          options: (Object.keys(KNIT_STATUS_LABELS) as KnittingOrderStatus[]).map((st) => ({ value: st, label: KNIT_STATUS_LABELS[st] })),
          match: (l, v) => l.status === v,
        },
      ],
    },
    {
      title: "Party & fabric",
      icon: <Users />,
      facets: [
        { key: "knitter", label: "Knitter", all: "All knitters", wide: true, value: (l) => l.knitter },
        // Buyer before RE No: the RE list narrows to the chosen buyer (AGENTS.md "Cascading filters").
        { key: "buyer", label: "Buyer", all: "All buyers", options: listOptions(lines.map((l) => l.buyer)), match: (l, v) => l.buyer === v },
        {
          key: "re",
          label: "RE No",
          all: "All REs",
          options: listOptions(lines.filter((l) => !buyer || l.buyer === buyer).map((l) => l.re_no)),
          match: (l, v) => l.re_no === v,
        },
        { key: "category", label: "Category", all: "All categories", value: (l) => l.category },
      ],
    },
  ];
}

export function KnittingReports({ lines, initial }: { lines: KnitReportLine[]; initial: KnitReportKey }) {
  const [report, setReport] = useState<KnitReportKey>(initial);
  const [search, setSearch] = useState("");
  // Every hook above any branch (AGENTS.md "Hooks above every early return").
  const [buyerScope, setBuyerScope] = useState("");
  const groups = useMemo(() => facetGroups(lines, buyerScope), [lines, buyerScope]);
  const facets = useFacetFilter(lines, groups);
  const pickedBuyer = facets.values.buyer ?? "";
  if (pickedBuyer !== buyerScope) {
    setBuyerScope(pickedBuyer);
    // A held RE that falls out of the new buyer's scope is cleared; one still in scope stays.
    const re = facets.values.re ?? "";
    if (re && pickedBuyer && !lines.some((l) => l.re_no === re && l.buyer === pickedBuyer)) facets.set("re", "");
  }

  const q = search.trim().toLowerCase();
  const filtered = lines.filter(
    (l) => facets.matches(l) && (!q || [l.ko_no, l.re_no, l.iwo_code, l.knitter, l.buyer, l.fabric].some((x) => x?.toLowerCase().includes(q))),
  );
  const built = buildReport(report, filtered);
  const meta = KNIT_REPORTS.find((r) => r.key === report);

  const pick = (k: KnitReportKey) => {
    setReport(k);
    // The URL names the report, so a link or a refresh lands on the same one.
    const url = new URL(window.location.href);
    url.searchParams.set("r", k);
    window.history.replaceState(null, "", url);
  };

  const placed = filtered.filter((l) => l.status !== "draft" && l.status !== "cancelled");
  const unrated = placed.filter((l) => l.yarn_at_knitter_kg > EPS && l.yarn_rate == null).length;

  return (
    <div className="space-y-4">
      <StatStrip
        groups={[
          {
            title: "Fabric",
            cells: [
              { label: "Orders", value: new Set(placed.map((l) => l.ko_id)).size },
              { label: "Programmed (kg)", value: fmtNumber(sum(placed, (l) => l.programmed_kg)) },
              { label: "Received (kg)", value: fmtNumber(sum(placed, (l) => l.fabric_received_kg)) },
              {
                label: "Pending (kg)",
                value: fmtNumber(sum(placed.filter((l) => LIVE.includes(l.status)), (l) => Math.max(0, l.programmed_kg - l.fabric_received_kg))),
                tone: "warning",
              },
            ],
          },
          {
            title: "Yarn at knitters",
            cells: [
              { label: "Issued (kg)", value: fmtNumber(sum(placed, (l) => l.yarn_issued_kg)) },
              { label: "Pending (kg)", value: fmtNumber(sum(placed, (l) => l.yarn_at_knitter_kg)), tone: "warning" },
              { label: "Value", value: fmtMoney(valueOf(placed)), hint: unrated ? `${unrated} line(s) with no rate on record are not valued` : undefined },
            ],
          },
        ]}
      />
      <ReportView
        key={report}
        config={built.config}
        getKey={built.getKey}
        empty={lines.length ? `${built.empty} (or nothing matches the filters)` : "No Knitting Order has been raised yet."}
        controls={
          <FilterBar
            search={search}
            onSearch={setSearch}
            searchPlaceholder="Search KO No, RE No, knitter, buyer or fabric…"
            activeCount={facets.activeCount}
            onReset={facets.activeCount ? facets.reset : undefined}
            panel={facets.panel}
            leading={
              <div className="w-72">
                <Select aria-label="Report" value={report} onChange={(e) => pick(e.target.value as KnitReportKey)}>
                  {KNIT_REPORTS.map((r) => (
                    <option key={r.key} value={r.key}>
                      {`${r.group} · ${r.label}`}
                    </option>
                  ))}
                </Select>
              </div>
            }
          />
        }
      />
      {meta ? <p className="text-xs text-muted-foreground print:hidden">{meta.description}</p> : null}
    </div>
  );
}
