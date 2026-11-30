import Link from "next/link";
import { TriangleAlert, ClipboardCheck, Info, OctagonAlert, Package, type LucideIcon } from "lucide-react";
import { requirePermission } from "@/lib/auth/server";
import {
  getApprovalsWorklist,
  type ApprovalWorklistNote,
  type ApprovalWorklistRow,
} from "@/lib/ta/approvals-worklist";
import { PageHeader } from "@/components/ui/page-header";
import { StaticFilterDrawer, StaticFilterSelect, StaticFilterText } from "@/components/ui/filter-drawer-static";
import { Stat } from "@/components/ui/stat";
import { StatusDot } from "@/components/ui/status-pill";
import { SEG_IDLE, SEG_ITEM, SEG_LIT, SEG_TRACK } from "@/components/ui/segmented";
import type { StatusTone } from "@/lib/ui/tone";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ApprovalsWorklistBoard } from "./approvals-worklist-board";

/**
 * Orders ▸ Time & Action (TA) ▸ Approvals Worklist — the transaction-entry
 * half of the Order Transaction Ledger (doc/approval.md §4). Structured like
 * `app/(app)/orders/ta-worklist/page.tsx`, the production activity worklist:
 * same tiles, same "an empty worklist is the dangerous failure" note
 * discipline, same reasoning for why counts and notes render ABOVE the list —
 * and, as of 2026-09-10, the same TABBED bucket layout and compact card,
 * ported over once the operator flagged the identical "too much scrolling /
 * too confusing" complaint here that `ta-worklist` already got fixed for.
 * See that file for the fuller reasoning; this one only records what differs.
 *
 * A SEPARATE SCREEN FROM `ta-worklist`, DELIBERATELY (client 2026-09-07,
 * choosing this over extending the T&A tab): the order-entry T&A tab stays
 * plan-only (which approvals apply + review days), and this is where a
 * merchandiser actually marks Sent / Approved / Rework — same split as the
 * production ladder already has between the order's own tab and its
 * worklist.
 */
export const metadata = { title: "Approvals Worklist" };

const BUCKETS = ["backlog", "today", "upcoming"] as const;
type Bucket = (typeof BUCKETS)[number];

const STATUSES = ["all", "pending", "sent", "approved", "rework"] as const;
type StatusFilter = (typeof STATUSES)[number];
const STATUS_LABEL: Record<StatusFilter, string> = {
  all: "All",
  pending: "Pending",
  sent: "Sent",
  approved: "Approved",
  rework: "Rework",
};

/**
 * Filters (doc/ui/order/tafollowup.md §1). `rework` is not a status the live
 * row ever actually rests at — `markApprovalRework` archives the rejected
 * attempt and resets the live row straight to `pending` for the next try
 * (see approvals-worklist-actions.ts) — so "Rework" here means a `pending`
 * row that has been through at least one rejection (`activeVersion > 1`),
 * and "Pending" means the FIRST attempt. Together the two partition today's
 * `pending` rows with nothing double-counted against Sent/Approved, matching
 * the spec's single ALL/PENDING/SENT/APPROVED/REWORK toggle.
 */
function matchesStatus(row: ApprovalWorklistRow, status: StatusFilter): boolean {
  if (status === "all") return true;
  if (status === "rework") return row.status === "pending" && row.activeVersion > 1;
  if (status === "pending") return row.status === "pending" && row.activeVersion === 1;
  return row.status === status;
}

type Filters = { buyer: string; owner: string; ref: string; status: StatusFilter };

function matchesFilters(row: ApprovalWorklistRow, f: Filters): boolean {
  if (f.buyer && row.buyer !== f.buyer) return false;
  if (f.owner && row.merchandiserId !== f.owner) return false;
  if (f.ref) {
    const needle = f.ref.trim().toLowerCase();
    const hit =
      (row.orderRef?.toLowerCase().includes(needle) ?? false) ||
      (row.amendmentCode?.toLowerCase().includes(needle) ?? false);
    if (!hit) return false;
  }
  if (!matchesStatus(row, f.status)) return false;
  return true;
}

export default async function ApprovalsWorklistPage({
  searchParams,
}: {
  searchParams: Promise<{ bucket?: string; buyer?: string; owner?: string; ref?: string; status?: string }>;
}) {
  await requirePermission("orders", "view");
  const sp = await searchParams;
  const bucket = sp.bucket;
  const filters: Filters = {
    buyer: sp.buyer ?? "",
    owner: sp.owner ?? "",
    ref: sp.ref ?? "",
    status: (STATUSES as readonly string[]).includes(sp.status ?? "") ? (sp.status as StatusFilter) : "all",
  };
  const wl = await getApprovalsWorklist();

  // Option lists come off the FULL unfiltered set — narrowing them to the
  // current filter would make a buyer disappear from its own dropdown the
  // moment it was selected.
  const buyerOptions = [...new Set(wl.rows.map((r) => r.buyer).filter((v): v is string => !!v))].sort();
  const ownerMap = new Map<string, string>();
  for (const r of wl.rows) if (r.merchandiserId && r.merchandiserName) ownerMap.set(r.merchandiserId, r.merchandiserName);
  const ownerOptions = [...ownerMap.entries()].sort((a, b) => a[1].localeCompare(b[1]));

  const filteredRows = wl.rows.filter((r) => matchesFilters(r, filters));
  const filtering = !!(filters.buyer || filters.owner || filters.ref || filters.status !== "all");

  const backlog = filteredRows.filter((r) => r.bucket === "backlog");
  const dueToday = filteredRows.filter((r) => r.bucket === "today");
  const upcoming = filteredRows.filter((r) => r.bucket === "upcoming");
  const resolved = filteredRows.filter((r) => r.bucket === "resolved");
  const escalatedCount = filteredRows.filter((r) => r.escalated).length;

  // TABS, same reasoning and shape as `ta-worklist/page.tsx` — one bucket
  // renders at a time, defaulting to the most urgent non-empty one, reached
  // by a plain `Link` + `?bucket=` so the page stays a server component.
  // "Approved", below, stays OUTSIDE this — it is archival follow-up
  // tracking, not a worklist to scan, so it keeps its own collapsed
  // `<details>` rather than becoming a fourth tab.
  const sections: Record<Bucket, { title: string; subtitle: string; tone: StatusTone; rows: ApprovalWorklistRow[]; empty: string }> = {
    backlog: {
      title: "Backlog",
      subtitle: "Past its target date and not resolved",
      tone: "warning",
      rows: backlog,
      empty: "Nothing overdue.",
    },
    today: {
      title: `Due today · ${fmtDate(wl.today)}`,
      subtitle: "What needs a Sent/Approved/Rework today",
      tone: "info",
      rows: dueToday,
      empty: "Nothing due today.",
    },
    upcoming: {
      title: "Next 7 days",
      subtitle: "Coming up — not yet due",
      tone: "neutral",
      rows: upcoming,
      empty: "Nothing scheduled in the next week.",
    },
  };
  const activeBucket: Bucket =
    bucket && (BUCKETS as readonly string[]).includes(bucket)
      ? (bucket as Bucket)
      : (BUCKETS.find((b) => sections[b].rows.length > 0) ?? "backlog");

  // Carries the active filters along with a bucket switch — losing them on
  // every tab click would make "filter, then look at Today" a one-shot deal.
  function tabHref(b: Bucket) {
    const params = new URLSearchParams({ bucket: b });
    if (filters.buyer) params.set("buyer", filters.buyer);
    if (filters.owner) params.set("owner", filters.owner);
    if (filters.ref) params.set("ref", filters.ref);
    if (filters.status !== "all") params.set("status", filters.status);
    return `/orders/ta-followup?${params.toString()}`;
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Approvals Worklist"
        description={`Technical approvals awaiting action, across every order, as of ${fmtDate(wl.today)}.`}
      />

      <div className="space-y-3">
        {/* Every tile but "Scanned" reflects the ACTIVE filters — "Scanned"
            stays the total, unfiltered count on purpose (its own hint has
            said "Before any filtering" since before this filter bar existed:
            it is a data-health figure, not a view of the current filter). */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5 max-sm:[&>*:last-child:nth-child(odd)]:col-span-2">
          <Stat label="Due today" value={dueToday.length} tone={dueToday.length > 0 ? "info" : "neutral"} />
          <Stat
            label="Backlog"
            value={backlog.length}
            hint="Past target, not resolved"
            tone={backlog.length > 0 ? "warning" : "neutral"}
          />
          <Stat
            label="Escalate"
            value={escalatedCount}
            hint="3+ days late"
            tone={escalatedCount > 0 ? "danger" : "neutral"}
          />
          <Stat label="Next 7 days" value={upcoming.length} tone="neutral" />
          <Stat label="Scanned" value={wl.counts.scanned} hint="Before any filtering" tone="neutral" />
        </div>

        {wl.notes.length > 0 && (
          <div className="space-y-2">
            {wl.notes.map((note, i) => (
              <NoteBanner key={i} note={note} />
            ))}
          </div>
        )}
      </div>

      {/* ONE TOOLBAR ROW (user 2026-10-01, screenshot 3198: "align the
          page"): the Pending / Updated box and the Filters button side by
          side, the filter panel opening over the list instead of standing
          ~240px tall between them and it. */}
      <div className="flex flex-wrap items-center gap-2">
        <QuickStatusLinks filters={filters} bucket={activeBucket} />
        <FilterBar buyers={buyerOptions} owners={ownerOptions} filters={filters} bucket={activeBucket} />
      </div>

      {filtering && filteredRows.length === 0 && wl.rows.length > 0 && (
        <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
          No approvals match this filter. {wl.rows.length} total, before filtering.
        </p>
      )}

      {/* Phone: the three tabs keep one line each and the row scrolls (2026-10-03
          — "Due today · 03/10/2026" wrapped to three lines between its neighbours). */}
      <nav aria-label="Bucket" className="scrollbar-none flex items-center gap-1 overflow-x-auto border-b border-border">
        {BUCKETS.map((b) => {
          const active = b === activeBucket;
          return (
            <Link
              key={b}
              href={tabHref(b)}
              aria-current={active ? "true" : undefined}
              className={cn(
                "flex shrink-0 items-center gap-2 whitespace-nowrap rounded-t-md border-b-2 px-2 py-1.5 text-sm font-semibold transition-colors",
                "hover:bg-surface-muted focus-visible:bg-primary-soft focus-visible:outline-none",
                active
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              <StatusDot tone={sections[b].tone} />
              {sections[b].title}
              <span className="text-xs font-medium tabular-nums text-muted-foreground">
                ({sections[b].rows.length})
              </span>
            </Link>
          );
        })}
        {/* The active bucket's one-line description, at the END OF THE TAB
            ROW — it used to be a row of its own between the tabs and the
            list (2026-10-01, "align the page"). Hidden on narrow screens,
            where the tabs need the whole width. */}
        <span className="ml-auto hidden truncate pb-1 text-xs text-muted-foreground md:block">
          {sections[activeBucket].subtitle}
        </span>
      </nav>

      <Section
        title={sections[activeBucket].title}
        rows={sections[activeBucket].rows}
        empty={sections[activeBucket].empty}
        canComplete={wl.canComplete}
      />

      {resolved.length > 0 && (
        <details className="space-y-2 border-t border-border pt-6">
          <summary className="cursor-pointer text-sm font-semibold">
            Approved ({resolved.length}) — for follow-up tracking, not action
          </summary>
          <div className="pt-2">
            <ApprovalsWorklistBoard rows={resolved} canComplete={wl.canComplete} />
          </div>
        </details>
      )}
    </div>
  );
}

function Section({
  title,
  rows,
  canComplete,
  empty,
}: {
  title: string;
  rows: ApprovalWorklistRow[];
  canComplete: boolean;
  empty: string;
}) {
  // The bucket's description now ends the tab row above; the section keeps
  // only its accessible name.
  return (
    <section aria-label={title} className="space-y-3">
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
          {empty}
        </p>
      ) : (
        <ApprovalsWorklistBoard rows={rows} canComplete={canComplete} />
      )}
    </section>
  );
}

/**
 * Filters (doc/ui/order/tafollowup.md §1) — Buyer, Order/ARI Ref, Merchandiser,
 * Status. A plain `<form method="get">`, no client JS: this page is a server
 * component by design (see `tabHref`'s own note above), and a GET form to its
 * own URL is the native-HTML way to keep that true while still taking
 * multiple filter inputs at once. Date range is deliberately NOT a fifth
 * control here — the bucket tabs below already ARE "Due Today / Due This
 * Week (Next 7 days) / Overdue (Backlog)".
 *
 * DRAWN AS THE GROUPED DRAWER (user, 2026-09-23: "implement the Material BOM
 * filter in every Orders child"). Not `useFacetFilter` — that is client state,
 * and this page is server-only on purpose — but its LOOK, via the server-safe
 * `StaticFilterDrawer`: the same four controls, the same `name`s and URL
 * params, folded into two questions ("which order" · "where is the
 * approval"). The one visible difference from Material BOM's panel is the
 * Apply button, which a GET form cannot do without.
 */
function FilterBar({
  buyers,
  owners,
  filters,
  bucket,
}: {
  buyers: string[];
  owners: [string, string][];
  filters: Filters;
  bucket: Bucket;
}) {
  const active = !!(filters.buyer || filters.owner || filters.ref || filters.status !== "all");
  return (
    <StaticFilterDrawer
      action="/orders/ta-followup"
      hidden={{ bucket }}
      active={active}
      clearHref={`/orders/ta-followup?bucket=${bucket}`}
      groups={[
        {
          title: "Order",
          icon: <Package />,
          children: (
            <>
              <StaticFilterText
                id="wl-ref"
                name="ref"
                label="Order / ARI Ref No."
                defaultValue={filters.ref}
                placeholder="Search…"
                wide
              />
              <StaticFilterSelect
                id="wl-buyer"
                name="buyer"
                label="Buyer"
                all="All buyers"
                defaultValue={filters.buyer}
                options={buyers.map((b) => ({ value: b, label: b }))}
                wide
              />
            </>
          ),
        },
        {
          title: "Approval",
          icon: <ClipboardCheck />,
          children: (
            <>
              {/* Status carries its own "All" (`status=all` is the default the
                  page parses), so no extra blank option. */}
              <StaticFilterSelect
                id="wl-status"
                name="status"
                label="Status"
                all={null}
                defaultValue={filters.status}
                options={STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))}
              />
              <StaticFilterSelect
                id="wl-owner"
                name="owner"
                label="Merchandiser"
                all="All merchandisers"
                defaultValue={filters.owner}
                options={owners.map(([id, name]) => ({ value: id, label: name }))}
              />
            </>
          ),
        },
      ]}
    />
  );
}

/**
 * THE PENDING / UPDATED BOX (user 2026-09-23: "in budget we have pending,
 * update, draft button need to implement same order module fully"), as two
 * server `<Link>`s — `StatusSegment` (components/orders/bom-queue.tsx) is
 * client state, and this page is server-only on purpose. Same box, same lit
 * classes (shared: the classes, not the component), driven by the page's own
 * `status` param, so the box and the drawer's Status select are ONE filter
 * with two controls and cannot disagree.
 *
 *  - Pending → `status=pending`: the first attempt, not yet sent — the work
 *    waiting on the merchandiser who opens this list. The spec's own word, so
 *    it keeps the spec's meaning; Rework stays its own drawer option.
 *  - Updated → `status=approved`: the approval is done.
 *  - Sent and Rework get no word (a sample with the buyer is not "done", and a
 *    rework is not a first attempt); they stay one drawer option away.
 *  - NO DRAFT: an approval has no saved-but-unfinished state.
 *
 * DOES NOT OPEN ON PENDING, unlike the client-side box. With no `status` the
 * page stays on All, as it always has: defaulting to `pending` would hide
 * every Rework row (the urgent re-tries) and the Approved follow-up panel
 * from anyone who arrives by the sidebar. Clicking the lit word steps to the
 * other one, the way `StatusSegment` does.
 *
 * The words are `<Link>`s, so the box draws from the SEG_* strings rather than
 * `ToggleGroup` (the one-shape rule, user 2026-10-06).
 */
const QUICK_WORDS = [
  { status: "pending", text: "Pending" },
  { status: "approved", text: "Updated" },
] as const;

function QuickStatusLinks({ filters, bucket }: { filters: Filters; bucket: Bucket }) {
  const href = (status: StatusFilter) => {
    const params = new URLSearchParams({ bucket });
    if (filters.buyer) params.set("buyer", filters.buyer);
    if (filters.owner) params.set("owner", filters.owner);
    if (filters.ref) params.set("ref", filters.ref);
    params.set("status", status);
    return `/orders/ta-followup?${params.toString()}`;
  };
  const lit = QUICK_WORDS.find((w) => w.status === filters.status);
  return (
    <div role="group" aria-label={`Status: ${lit ? lit.text : "all"}`} data-segmented="" className={SEG_TRACK}>
      {QUICK_WORDS.map((w, i) => {
        const on = filters.status === w.status;
        const next = on ? QUICK_WORDS[(i + 1) % QUICK_WORDS.length].status : w.status;
        return (
          <Link
            key={w.status}
            href={href(next)}
            aria-current={on ? "true" : undefined}
            className={cn(SEG_ITEM, on ? SEG_LIT : SEG_IDLE)}
          >
            {w.text}
          </Link>
        );
      })}
    </div>
  );
}

/** Same shared shell as `ta-worklist/page.tsx`'s `Banner` — kept local here
 *  rather than extracted to `components/ui/` since only two files use it and
 *  each carries a slightly different note-level union; not worth a shared
 *  import for one prop-shape difference. */
function Banner({ tone, icon: Icon, children }: { tone: "info" | "warn" | "danger"; icon: LucideIcon; children: React.ReactNode }) {
  const cls = {
    info: "border-border bg-surface-muted text-muted-foreground",
    warn: "border-warning/50 bg-warning-soft text-warning",
    danger: "border-danger/50 bg-danger-soft text-danger",
  }[tone];
  return (
    <div className={cn("rounded-lg border px-3 py-2 text-xs", cls)}>
      <Icon className="mr-1.5 inline size-3.5 align-[-2px]" aria-hidden />
      {children}
    </div>
  );
}

function NoteBanner({ note }: { note: ApprovalWorklistNote }) {
  const Icon = note.level === "info" ? Info : note.level === "warn" ? TriangleAlert : OctagonAlert;
  return <Banner tone={note.level} icon={Icon}>{note.text}</Banner>;
}
