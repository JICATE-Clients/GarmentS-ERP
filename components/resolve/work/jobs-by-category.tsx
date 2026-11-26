"use client";

import Link from "next/link";
import { useState, type ComponentType } from "react";
import {
  Cog,
  Droplet,
  Hammer,
  HelpCircle,
  LayoutGrid,
  Monitor,
  Paintbrush,
  TriangleAlert,
  Wind,
  Wrench,
  Zap,
  type LucideProps,
} from "lucide-react";
import { PaginationBar } from "@/components/ui/pagination";
import { Truncated } from "@/components/ui/truncated";
import type { ClockTone } from "@/lib/resolve/inbox-types";
import type { TicketListRow } from "@/lib/resolve/types";
import { usePagination } from "@/lib/use-pagination";
import { cn } from "@/lib/utils";
import { ticketClock } from "./queue-clock";
import { AssignButton, inboxHref } from "./queue-rows";

/*
 * ALL JOBS BY CATEGORY (user 2026-11-26: "category wise not problem wise", then
 * the coloured two-pane mock-up https://claude.ai/artifact/MFWuum3btg3eiVSeeEdT1u).
 * Left: the categories (the job's TRADE) with a count and a red "n late".
 * Right: the picked category's jobs as a table; "All categories" lists every
 * job under a heading line per category. Each category keeps ONE colour across
 * its icon, the band, the table head, each row's edge and its Assign.
 *
 * Trades are data, so a category's look is derived: the icon from words in its
 * name, the colour from its place in the list. A job with no trade yet sits
 * under "To sort".
 */

type Look = {
  /** Solid fill (icon box, row edge, heading dot). */
  solid: string;
  /** Light tint (selected category, band, heading line). */
  soft: string;
  /** Text in the colour. */
  ink: string;
  /** The coloured Assign's hover. */
  btn: string;
  /** The heading band's gradient start (a literal, so Tailwind sees it). */
  band: string;
};

const PALETTE: Look[] = [
  { solid: "bg-amber-500", soft: "bg-amber-50 dark:bg-amber-400/10", ink: "text-amber-700 dark:text-amber-300", btn: "[&_button]:border-amber-300 [&_button]:text-amber-800 [&_button]:hover:bg-amber-500 [&_button]:hover:text-white dark:[&_button]:border-amber-400/40 dark:[&_button]:text-amber-200", band: "from-amber-50 dark:from-amber-400/10" },
  { solid: "bg-blue-500", soft: "bg-blue-50 dark:bg-blue-400/10", ink: "text-blue-700 dark:text-blue-300", btn: "[&_button]:border-blue-300 [&_button]:text-blue-800 [&_button]:hover:bg-blue-500 [&_button]:hover:text-white dark:[&_button]:border-blue-400/40 dark:[&_button]:text-blue-200", band: "from-blue-50 dark:from-blue-400/10" },
  { solid: "bg-emerald-500", soft: "bg-emerald-50 dark:bg-emerald-400/10", ink: "text-emerald-700 dark:text-emerald-300", btn: "[&_button]:border-emerald-300 [&_button]:text-emerald-800 [&_button]:hover:bg-emerald-500 [&_button]:hover:text-white dark:[&_button]:border-emerald-400/40 dark:[&_button]:text-emerald-200", band: "from-emerald-50 dark:from-emerald-400/10" },
  { solid: "bg-violet-500", soft: "bg-violet-50 dark:bg-violet-400/10", ink: "text-violet-700 dark:text-violet-300", btn: "[&_button]:border-violet-300 [&_button]:text-violet-800 [&_button]:hover:bg-violet-500 [&_button]:hover:text-white dark:[&_button]:border-violet-400/40 dark:[&_button]:text-violet-200", band: "from-violet-50 dark:from-violet-400/10" },
  { solid: "bg-rose-500", soft: "bg-rose-50 dark:bg-rose-400/10", ink: "text-rose-700 dark:text-rose-300", btn: "[&_button]:border-rose-300 [&_button]:text-rose-800 [&_button]:hover:bg-rose-500 [&_button]:hover:text-white dark:[&_button]:border-rose-400/40 dark:[&_button]:text-rose-200", band: "from-rose-50 dark:from-rose-400/10" },
  { solid: "bg-cyan-500", soft: "bg-cyan-50 dark:bg-cyan-400/10", ink: "text-cyan-700 dark:text-cyan-300", btn: "[&_button]:border-cyan-300 [&_button]:text-cyan-800 [&_button]:hover:bg-cyan-500 [&_button]:hover:text-white dark:[&_button]:border-cyan-400/40 dark:[&_button]:text-cyan-200", band: "from-cyan-50 dark:from-cyan-400/10" },
  { solid: "bg-orange-500", soft: "bg-orange-50 dark:bg-orange-400/10", ink: "text-orange-700 dark:text-orange-300", btn: "[&_button]:border-orange-300 [&_button]:text-orange-800 [&_button]:hover:bg-orange-500 [&_button]:hover:text-white dark:[&_button]:border-orange-400/40 dark:[&_button]:text-orange-200", band: "from-orange-50 dark:from-orange-400/10" },
  { solid: "bg-teal-500", soft: "bg-teal-50 dark:bg-teal-400/10", ink: "text-teal-700 dark:text-teal-300", btn: "[&_button]:border-teal-300 [&_button]:text-teal-800 [&_button]:hover:bg-teal-500 [&_button]:hover:text-white dark:[&_button]:border-teal-400/40 dark:[&_button]:text-teal-200", band: "from-teal-50 dark:from-teal-400/10" },
];
const ALL_LOOK: Look = {
  solid: "bg-primary",
  soft: "bg-primary-soft",
  ink: "text-primary",
  btn: "",
  band: "from-primary-soft",
};
const SORT_LOOK: Look = {
  solid: "bg-slate-400",
  soft: "bg-surface-muted",
  ink: "text-muted-foreground",
  btn: "",
  band: "from-surface-muted",
};

type Icon = ComponentType<LucideProps>;
const ICON_WORDS: [RegExp, Icon][] = [
  [/electric|power|light|wiring/i, Zap],
  [/machine|mainten|mechanic|boiler/i, Cog],
  [/plumb|water|pipe|drain/i, Droplet],
  [/carpent|wood|furnit|door/i, Hammer],
  [/paint/i, Paintbrush],
  [/\bac\b|air|hvac|cool/i, Wind],
  [/\bit\b|computer|network|system/i, Monitor],
];
function iconFor(name: string): Icon {
  return ICON_WORDS.find(([re]) => re.test(name))?.[1] ?? Wrench;
}

type Category = { key: string; name: string; icon: Icon; look: Look; rows: TicketListRow[]; late: number };

const SORT_KEY = "__sort";
const ALL_KEY = "__all";

/** Group by trade, in the trades' own order; "To sort" last. */
function categoriesOf(rows: TicketListRow[], trades: { id: string; name: string }[]): Category[] {
  const byKey = new Map<string, TicketListRow[]>();
  for (const r of rows) {
    const k = r.trade_id ?? SORT_KEY;
    const list = byKey.get(k);
    if (list) list.push(r);
    else byKey.set(k, [r]);
  }
  const out: Category[] = [];
  trades.forEach((t, i) => {
    const list = byKey.get(t.id);
    if (!list) return;
    out.push({ key: t.id, name: t.name, icon: iconFor(t.name), look: PALETTE[i % PALETTE.length], rows: list, late: list.filter((r) => r.is_late).length });
    byKey.delete(t.id);
  });
  // A trade missing from the list (renamed away, say) still shows, by its row's own name.
  let extra = trades.length;
  for (const [k, list] of byKey) {
    if (k === SORT_KEY) continue;
    const name = list[0].trade_name ?? "Other";
    out.push({ key: k, name, icon: iconFor(name), look: PALETTE[extra++ % PALETTE.length], rows: list, late: list.filter((r) => r.is_late).length });
  }
  const unsorted = byKey.get(SORT_KEY);
  if (unsorted) out.push({ key: SORT_KEY, name: "To sort", icon: HelpCircle, look: SORT_LOOK, rows: unsorted, late: unsorted.filter((r) => r.is_late).length });
  return out;
}

const TAG: Record<ClockTone, string> = {
  bad: "bg-danger-soft text-danger",
  warn: "bg-warning-soft text-warning",
  ok: "bg-success-soft text-success",
  idle: "bg-surface-muted text-muted-foreground",
};

type Item = { kind: "head"; cat: Category } | { kind: "job"; cat: Category; row: TicketListRow };

export function JobsByCategory({
  rows,
  trades,
  nowMs,
  canAssign,
  onAssign,
  empty,
}: {
  rows: TicketListRow[];
  trades: { id: string; name: string }[];
  nowMs: number;
  canAssign: boolean;
  onAssign: (r: TicketListRow) => void;
  empty: string;
}) {
  const [picked, setPicked] = useState<string>(ALL_KEY);
  const cats = categoriesOf(rows, trades);
  // A category emptied by a filter falls back to All, so the pane is never blank.
  const sel = picked !== ALL_KEY && cats.some((c) => c.key === picked) ? picked : ALL_KEY;
  const cat = cats.find((c) => c.key === sel) ?? null;
  const look = cat?.look ?? ALL_LOOK;
  const shown = cat ? cat.rows : rows;
  const late = shown.filter((r) => r.is_late).length;

  const items: Item[] = cat
    ? cat.rows.map((row) => ({ kind: "job", cat, row }))
    : cats.flatMap((c) => [{ kind: "head", cat: c } as Item, ...c.rows.map((row) => ({ kind: "job", cat: c, row }) as Item)]);
  // Pages with the app-wide "Rows per page" (AGENTS "Pagination"); a heading
  // line counts as a row, so a page never runs longer than chosen.
  const pg = usePagination(items);
  const AllIcon = cat?.icon ?? LayoutGrid;

  if (!rows.length) {
    return <div className="rounded-xl border border-border bg-surface px-4 py-10 text-center text-sm text-muted-foreground">{empty}</div>;
  }

  const catButton = (key: string, name: string, Ico: Icon, l: Look, count: number, lateN: number) => {
    const on = sel === key;
    return (
      // button-shape: exempt -- a category row in a side list (the whole row is the tap target), not an action button
      <button
        key={key}
        type="button"
        aria-current={on}
        onClick={() => setPicked(key)}
        // Neat list (user 2026-11-26, screenshot 114928 + mock-up
        // https://claude.ai/artifact/FkDXLBu9ciitcgQcLeeSu1): a long name WRAPS
        // instead of being cut under the late tag, the counts take their own
        // line, and the picked row is a tint + a left bar — no box around it.
        className={cn(
          "flex flex-none items-center gap-2.5 border-b-[3px] border-transparent px-3 py-2 text-left text-[12.5px] outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring md:w-full md:border-b-0 md:border-l-[3px] md:pl-[9px]",
          on ? cn(l.soft, l.ink) : "hover:bg-surface",
        )}
        style={on ? { borderColor: "currentColor" } : undefined}
      >
        <span className={cn("flex size-7 flex-none items-center justify-center rounded-lg text-white", l.solid)}>
          <Ico className="size-[15px]" aria-hidden />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-px">
          <span className="font-semibold leading-tight tracking-[.01em] whitespace-nowrap md:whitespace-normal md:[overflow-wrap:anywhere]">{name}</span>
          <span className="text-[11px] font-normal text-muted-foreground tabular-nums">
            {count} job{count === 1 ? "" : "s"}
            {lateN > 0 && (
              <>
                {" · "}
                <b className="font-semibold text-danger">{lateN} late</b>
              </>
            )}
          </span>
        </span>
      </button>
    );
  };

  return (
    <div className="space-y-2">
      <div className="grid overflow-hidden rounded-xl border border-border bg-surface md:min-h-[20rem] md:grid-cols-[15rem_minmax(0,1fr)]">
        <nav aria-label="Categories" className="flex overflow-x-auto border-b border-border bg-surface-muted md:flex-col md:border-r md:border-b-0 md:py-1.5">
          <p className="mx-3.5 mt-1.5 mb-2 hidden text-[11px] font-semibold tracking-wider text-muted-foreground uppercase md:block">Categories</p>
          {catButton(ALL_KEY, "All categories", LayoutGrid, ALL_LOOK, rows.length, rows.filter((r) => r.is_late).length)}
          {cats.map((c) => catButton(c.key, c.name, c.icon, c.look, c.rows.length, c.late))}
        </nav>

        <div className="min-w-0">
          <div className={cn("flex items-center gap-3 border-b border-border bg-gradient-to-r to-surface px-4 py-3", look.band)}>
            <span className={cn("flex size-[34px] flex-none items-center justify-center rounded-lg text-white", look.solid)}>
              <AllIcon className="size-[18px]" aria-hidden />
            </span>
            <div>
              <h3 className={cn("text-[15px] font-bold", look.ink)}>{cat ? cat.name : "All categories"}</h3>
              <p className="text-xs text-muted-foreground">
                {shown.length} job{shown.length === 1 ? "" : "s"} ·{" "}
                {late ? <b className="font-semibold text-danger">{late} late</b> : "all on time"}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className={cn("text-left text-[11px] font-semibold tracking-wide uppercase", look.soft, look.ink)}>
                  <th className="px-4 py-2">Problem</th>
                  <th className="hidden px-4 py-2 sm:table-cell">Assigned to</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="w-px px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {pg.paged.map((it) =>
                  it.kind === "head" ? (
                    <tr key={`h-${it.cat.key}`} className={cn("border-t border-border", it.cat.look.soft)}>
                      <td colSpan={4} className={cn("px-4 py-1.5 text-[11.5px] font-bold tracking-wide uppercase", it.cat.look.ink)}>
                        <span className={cn("mr-2 inline-block size-2 rounded-full", it.cat.look.solid)} aria-hidden />
                        {it.cat.name} · {it.cat.rows.length}
                      </td>
                    </tr>
                  ) : (
                    <JobRow key={it.row.id} r={it.row} look={it.cat.look} nowMs={nowMs} canAssign={canAssign} onAssign={onAssign} />
                  ),
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <PaginationBar
        page={pg.page}
        pageCount={pg.pageCount}
        total={pg.total}
        pageSize={pg.pageSize}
        onPageChange={pg.setPage}
        onPageSizeChange={pg.setPageSize}
      />
    </div>
  );
}

function JobRow({
  r,
  look,
  nowMs,
  canAssign,
  onAssign,
}: {
  r: TicketListRow;
  look: Look;
  nowMs: number;
  canAssign: boolean;
  onAssign: (r: TicketListRow) => void;
}) {
  const clock = ticketClock(r, nowMs);
  return (
    <tr className={cn("group border-t border-border", r.is_dangerous ? "bg-danger-soft" : "hover:bg-surface-muted")}>
      <td className="relative px-4 py-2">
        <span className={cn("absolute inset-y-0 left-0 w-[3px]", r.is_dangerous ? "bg-danger" : look.solid)} aria-hidden />
        <Link href={inboxHref(r.id)} className="block min-w-0 hover:text-primary focus-visible:outline-2 focus-visible:outline-ring">
          <span className="flex items-center gap-1.5 font-semibold">
            {r.is_dangerous && <TriangleAlert className="size-3.5 flex-none text-danger" aria-label="Dangerous" />}
            <Truncated text={r.title} className="min-w-0" />
          </span>
          <span className="block text-[11.5px] text-muted-foreground">
            <span className="font-mono text-[10.5px]">{r.ref_no}</span>
            {r.place_name ? ` · ${r.place_name}` : ""}
          </span>
        </Link>
      </td>
      <td className={cn("hidden px-4 py-2 whitespace-nowrap sm:table-cell", r.assignee_name ? "" : "text-muted-foreground")}>
        {r.assignee_name ?? "Not assigned"}
      </td>
      <td className="px-4 py-2">
        <span className={cn("inline-block rounded-full px-2 py-0.5 text-[11.5px] font-semibold whitespace-nowrap tabular-nums", TAG[clock.tone])}>
          {clock.text}
        </span>
      </td>
      <td className={cn("px-4 py-2 text-right", look.btn)}>{canAssign ? <AssignButton onClick={() => onAssign(r)} /> : null}</td>
    </tr>
  );
}
