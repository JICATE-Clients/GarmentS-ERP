"use client";

import { useEffect, useMemo, useRef, useState, useTransition, type KeyboardEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check, Inbox, Search, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Truncated } from "@/components/ui/truncated";
import { useToast } from "@/components/ui/toast";
import { ROUTE_LOOK } from "@/components/resolve/chat/assist";
import { LiveBadge } from "@/components/resolve/live/live-badge";
import { useLiveRefresh } from "@/components/resolve/live/use-live-refresh";
import { useCurrentLocationId } from "@/lib/auth/location-context";
import { claimTicket } from "@/lib/resolve/actions";
import { claimServiceTicket } from "@/lib/resolve/desk-actions";
import { openInboxTicket } from "@/lib/resolve/inbox-actions";
import {
  INBOX_GROUPS,
  INBOX_GROUP_LABEL,
  INBOX_TAB_LABEL,
  type InboxLists,
  type InboxRow,
  type InboxTab,
  type RaiserLists,
} from "@/lib/resolve/inbox-types";
import type { AssistLane } from "@/lib/resolve/assist-types";
import type { TicketDetail } from "@/lib/resolve/types";
import { cn } from "@/lib/utils";
import { Clock, LaneTile } from "./inbox-bits";
import { RaiserPane, ResolverPane } from "./inbox-ticket";

/*
 * RESOLVE INBOX — one workspace, two sides of the same ticket (mockup v4,
 * https://claude.ai/artifact/PPjttWEfrMFJ68AuAc3eBt, "okay do" 2026-10-26).
 *
 *   resolver   /resolve/inbox — every lane in one list: Mine · To take ·
 *              Waiting · Done, grouped by urgency inside each tab.
 *   raiser     /resolve/my-reports — what I raised: "Needs your tap" first.
 *
 * Desktop is two panes (list | ticket); a phone shows one at a time. The list
 * is the server's; the open ticket is fetched on tap (`openInboxTicket`), so
 * opening one never reloads the page. Every change anywhere in the unit
 * refreshes the list live, and the open ticket with it.
 */

type Lane = AssistLane | "all";
const LANES: AssistLane[] = ["fix", "it", "buy", "concern"];

export type InboxScreenProps =
  | { mode: "resolver"; lists: InboxLists; meId: string; initial: TicketDetail | null }
  | { mode: "raiser"; lists: RaiserLists; meId: string; initial: TicketDetail | null };

export function InboxScreen(props: InboxScreenProps) {
  const { mode, meId } = props;
  const router = useRouter();
  const { error, success } = useToast();
  const locationId = useCurrentLocationId();
  const live = useLiveRefresh(mode === "resolver" ? (locationId ? { locationId } : null) : { reporterId: meId });
  const [isPending, startTransition] = useTransition();
  const resolverLists = mode === "resolver" ? props.lists : null;
  const raiserLists = mode === "raiser" ? props.lists : null;

  const [tab, setTab] = useState<InboxTab>(() =>
    resolverLists && !resolverLists.mine.length && resolverLists.take.length ? "take" : "mine",
  );
  const [lane, setLane] = useState<Lane>("all");
  /** My Problems' "Late" filter (compact list, artifact 4dUsyqR3SENzshsJejAD8b). */
  const [lateOnly, setLateOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [detail, setDetail] = useState<TicketDetail | null>(props.initial);
  const [selected, setSelected] = useState<string | null>(props.initial?.ticket.id ?? null);
  const [paneOpen, setPaneOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  /** Every row of the current view before the type and search filters — what
   *  the type chips count and what decides whether a search box is worth showing.
   *  Waiting is not a tab of its own any more (colour panel, user 2026-11-26):
   *  my on-hold jobs sit at the foot of Mine. */
  const baseRows = useMemo<InboxRow[]>(() => {
    if (raiserLists) return [...raiserLists.turn, ...raiserLists.open, ...raiserLists.done];
    const l = resolverLists as InboxLists;
    return tab === "mine" ? [...l.mine, ...l.wait] : l[tab];
  }, [raiserLists, resolverLists, tab]);

  /** The rows of the current view, filtered by lane and search, in sections. */
  const sections = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const keep = (r: InboxRow) =>
      (lane === "all" || r.lane === lane) &&
      (!lateOnly || r.clockTone === "bad") &&
      (!needle || [r.ref_no, r.title, r.sub].some((v) => v.toLowerCase().includes(needle)));
    if (raiserLists) {
      return [
        { key: "turn", label: "Needs your tap", tone: "you" as const, rows: raiserLists.turn.filter(keep) },
        { key: "open", label: "In progress", tone: "plain" as const, rows: raiserLists.open.filter(keep) },
        { key: "done", label: "Finished", tone: "plain" as const, rows: raiserLists.done.filter(keep) },
      ].filter((s) => s.rows.length);
    }
    const lists = resolverLists as InboxLists;
    const rows = lists[tab].filter(keep);
    const grouped = INBOX_GROUPS.map((g) => ({
      key: g as string,
      label: INBOX_GROUP_LABEL[g],
      tone: g === "late" ? ("late" as const) : ("plain" as const),
      rows: rows.filter((r) => r.group === g),
    }));
    if (tab === "mine") grouped.push({ key: "wait", label: "Waiting", tone: "plain" as const, rows: lists.wait.filter(keep) });
    return grouped.filter((s) => s.rows.length);
  }, [raiserLists, resolverLists, tab, lane, lateOnly, query]);
  const flat = sections.flatMap((s) => s.rows);
  const waitIds = useMemo(() => new Set(resolverLists?.wait.map((r) => r.id) ?? []), [resolverLists]);

  /** Type chips: only the types this view holds, each with its count. */
  const laneCounts = LANES.map((l) => ({ lane: l, n: baseRows.filter((r) => r.lane === l).length })).filter(
    (c) => c.n > 0 || c.lane === lane,
  );
  const showLanes = laneCounts.length > 1 || lane !== "all";
  const showSearch = baseRows.length > SEARCH_FROM || query !== "";
  const lateCount = baseRows.filter((r) => r.clockTone === "bad").length;
  const selectedRow = baseRows.find((r) => r.id === selected) ?? null;

  // A live refresh brings new LISTS; the open ticket is re-read with them, so
  // the pane never shows a step someone else already took. Skips the first
  // render — the page already sent that ticket.
  const firstLists = useRef(props.lists);
  useEffect(() => {
    if (props.lists === firstLists.current || !selected) return;
    let alive = true;
    openInboxTicket(selected).then((r) => {
      if (alive && r.ok) setDetail(r.data);
    });
    return () => {
      alive = false;
    };
  }, [props.lists, selected]);

  function openTicket(id: string) {
    setSelected(id);
    setPaneOpen(true);
    startTransition(async () => {
      const r = await openInboxTicket(id);
      if (r.ok) setDetail(r.data);
      else error(r.error);
    });
  }
  function reload() {
    router.refresh();
    if (selected) openTicket(selected);
  }
  function take(r: InboxRow) {
    startTransition(async () => {
      const res = r.kind === "service" ? await claimServiceTicket(r.id) : await claimTicket(r.id);
      if (!res.ok) return error(res.error);
      success(`${r.ref_no} is yours.`);
      setTab("mine");
      router.refresh();
      openTicket(r.id);
    });
  }
  function onListKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const i = flat.findIndex((r) => r.id === selected);
    const next = flat[Math.max(0, Math.min(flat.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
    if (!next) return;
    openTicket(next.id);
    listRef.current?.querySelector<HTMLElement>(`[data-row="${next.id}"]`)?.focus();
  }

  const counts: Record<View, number> | null = resolverLists
    ? { mine: resolverLists.mine.length + resolverLists.wait.length, take: resolverLists.take.length, done: resolverLists.done.length }
    : null;
  const lateMine = resolverLists?.mine.filter((r) => r.group === "late").length ?? 0;

  function pickTab(t: View) {
    setTab(t);
    const l = resolverLists as InboxLists;
    const first = (t === "mine" ? [...l.mine, ...l.wait] : l[t])[0];
    if (first) openTicket(first.id);
  }

  /** Why the list is empty, and the one thing that fixes it. */
  const empty: { tone: keyof typeof ART; icon: typeof Check; title: string; text: string; action?: { label: string; run: () => void; solid?: boolean } } =
    query
      ? { tone: "muted", icon: Search, title: `No job matches "${query.trim()}"`, text: "Check the spelling, or look in another tab.", action: { label: "Clear search", run: () => setQuery("") } }
      : lateOnly
        ? { tone: "done", icon: Check, title: "Nothing is late", text: "Every problem you told us is on time.", action: { label: "Show all", run: () => setLateOnly(false) } }
      : lane !== "all"
        ? {
            tone: lane,
            icon: ROUTE_LOOK[lane].icon,
            title: `No ${LANE_WORD[lane].toLowerCase()} jobs`,
            text: "Nothing of this type is here.",
            action: { label: "Show all types", run: () => setLane("all") },
          }
        : mode === "raiser"
          ? { tone: "mine", icon: Inbox, title: "Nothing raised yet", text: "What you report will show here until it is fixed." }
          : tab === "mine" && counts && counts.take > 0
            ? {
                tone: "done",
                icon: Check,
                title: "All clear!",
                text: `No jobs are with you. ${counts.take} ${counts.take === 1 ? "job is" : "jobs are"} waiting for someone to take ${counts.take === 1 ? "it" : "them"}.`,
                action: { label: `See ${counts.take} to take`, run: () => pickTab("take"), solid: true },
              }
            : { tone: tab === "take" ? "take" : "done", icon: tab === "done" ? Inbox : Check, title: tab === "done" ? "Nothing finished yet" : "All clear!", text: EMPTY[tab] };
  const EmptyIcon = empty.icon;

  return (
    <div
      className={cn(
        "grid h-[calc(100dvh-11rem-env(safe-area-inset-bottom))] min-h-[26rem] overflow-hidden md:h-[calc(100dvh-10.5rem)] md:min-h-[34rem] rounded-xl border border-border bg-surface",
        // My Problems' list is narrower (user 2026-11-26 "side bar innam compact").
        mode === "raiser" ? "md:grid-cols-[17.5rem_minmax(0,1fr)]" : "md:grid-cols-[22rem_minmax(0,1fr)]",
      )}
    >
      {/* ---- the list ---- */}
      <section
        aria-label={mode === "resolver" ? "Inbox" : "My requests"}
        className={cn("flex min-h-0 min-w-0 flex-col border-border md:border-r", paneOpen && "hidden md:flex")}
      >
        {/* Colour panel (user 2026-11-26, https://claude.ai/artifact/YHssXd3atjTYQVUL1atcFx):
            three colour tiles, type chips in words, search only for a long list. */}
        <div className={cn("flex flex-col border-b border-border", mode === "raiser" ? "gap-2 p-2" : "gap-2.5 p-3")}>
          {/* MY PROBLEMS, COMPACT (user 2026-11-26 "apply", artifact
              https://claude.ai/artifact/4dUsyqR3SENzshsJejAD8b): one filter row,
              All · each type · Late, in place of the chips. */}
          {mode === "raiser" && baseRows.length > 0 && (
            <div role="group" aria-label="Show" className="flex gap-1 overflow-x-auto [scrollbar-width:none]">
              <MiniFilter
                on={lane === "all" && !lateOnly}
                onClick={() => {
                  setLane("all");
                  setLateOnly(false);
                }}
                n={baseRows.length}
              >
                All
              </MiniFilter>
              {laneCounts.map(({ lane: l, n }) => {
                const Icon = ROUTE_LOOK[l].icon;
                return (
                  <MiniFilter key={l} on={lane === l} onClick={() => setLane(lane === l ? "all" : l)} n={n} title={`Only ${ROUTE_LOOK[l].label}`}>
                    <Icon className="size-3.5" aria-hidden="true" />
                    {LANE_WORD[l]}
                  </MiniFilter>
                );
              })}
              {(lateCount > 0 || lateOnly) && (
                <MiniFilter on={lateOnly} onClick={() => setLateOnly((v) => !v)} n={lateCount} late>
                  Late
                </MiniFilter>
              )}
            </div>
          )}
          {/* The raiser's page header already names the list and carries
              "Report a problem" — the list does not say either twice. */}
          {mode === "resolver" && counts && (
            <div role="tablist" aria-label="Inbox" className="grid grid-cols-3 gap-2">
              {VIEWS.map((v) => {
                const on = tab === v;
                return (
                  // button-shape: exempt -- a coloured count tile is the tab, not an action button
                  <button
                    key={v}
                    type="button"
                    role="tab"
                    aria-selected={on}
                    onClick={() => pickTab(v)}
                    className={cn(
                      "flex flex-col items-start gap-0.5 rounded-xl px-2.5 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                      on ? TILE[v].on : TILE[v].idle,
                    )}
                  >
                    <span className="text-xl font-extrabold leading-none tabular-nums">{counts[v]}</span>
                    <span className="flex items-center gap-1 text-xs font-semibold">
                      {INBOX_TAB_LABEL[v]}
                      {v === "mine" && lateMine > 0 && (
                        <span className="rounded-full bg-danger-solid px-1.5 text-[10px] font-bold text-white">{lateMine} late</span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          {mode === "resolver" && showLanes && (
            <div role="group" aria-label="Job type" className="flex flex-wrap gap-1.5">
              <LaneChip on={lane === "all"} onClick={() => setLane("all")} onClass="bg-foreground text-background">
                All <span className="tabular-nums opacity-70">{baseRows.length}</span>
              </LaneChip>
              {laneCounts.map(({ lane: l, n }) => {
                const Icon = ROUTE_LOOK[l].icon;
                const on = lane === l;
                return (
                  <LaneChip key={l} on={on} onClick={() => setLane(on ? "all" : l)} onClass={LANE_ON[l]} title={`Only ${ROUTE_LOOK[l].label}`}>
                    <span className={cn("flex size-5 items-center justify-center rounded-full", on ? "bg-white/25" : ROUTE_LOOK[l].tile)} aria-hidden="true">
                      <Icon className="size-3" />
                    </span>
                    {LANE_WORD[l]}
                    {on ? <X className="size-3.5" aria-label="Clear" /> : <span className="tabular-nums opacity-70">{n}</span>}
                  </LaneChip>
                );
              })}
            </div>
          )}
          {showSearch && (
            <div className="relative min-w-0">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              {/* caps-input: exempt -- a search query is not a stored value */}
              <Input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search ref, problem or place"
                placeholder="Search ref, problem or place"
                className="pl-8"
              />
            </div>
          )}
        </div>

        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto" onKeyDown={onListKey} role="list">
          {sections.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
              <span className="relative size-[5.5rem]" aria-hidden="true">
                <span className={cn("absolute inset-0 rounded-full opacity-15", ART[empty.tone])} />
                <span className={cn("absolute inset-3.5 rounded-full opacity-30", ART[empty.tone])} />
                <span className={cn("absolute inset-7 flex items-center justify-center rounded-full text-white", ART[empty.tone])}>
                  <EmptyIcon className="size-5" />
                </span>
              </span>
              <p className="text-base font-bold text-foreground">{empty.title}</p>
              <p className="max-w-[28ch] text-sm text-muted-foreground">{empty.text}</p>
              {empty.action &&
                (empty.action.solid ? (
                  <Button onClick={empty.action.run}>{empty.action.label}</Button>
                ) : (
                  <Button variant="ghost" onClick={empty.action.run}>
                    {empty.action.label}
                  </Button>
                ))}
            </div>
          ) : (
            sections.map((s) => (
              <div key={s.key} role="presentation">
                <p
                  className={cn(
                    "sticky top-0 z-[1] flex justify-between border-b border-border bg-surface-muted px-3 py-1 text-[10.5px] font-bold uppercase tracking-wider",
                    s.tone === "late" ? "text-danger" : s.tone === "you" ? "text-primary" : "text-muted-foreground",
                  )}
                >
                  <span>{s.label}</span>
                  <span>{s.rows.length}</span>
                </p>
                {s.rows.map((r) => (
                  <div
                    key={r.id}
                    role="listitem"
                    className={cn(
                      "group relative flex items-center border-b border-border",
                      r.id === selected ? "bg-primary-soft" : "hover:bg-surface-muted",
                    )}
                  >
                    {r.id === selected && <span className="absolute inset-y-0 left-0 w-[3px] bg-primary" aria-hidden="true" />}
                    {/* button-shape: exempt -- a whole list row is the tap target, not an action button */}
                    <button
                      type="button"
                      data-row={r.id}
                      onClick={() => openTicket(r.id)}
                      aria-current={r.id === selected ? "true" : undefined}
                      className={cn(
                        "flex min-w-0 flex-1 items-center text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                        mode === "raiser" ? "gap-2 py-1.5 pl-2.5 pr-2.5" : "gap-2.5 py-2 pl-3 pr-2",
                      )}
                    >
                      <LaneTile lane={r.lane} />
                      {mode === "raiser" ? (
                        <>
                          <span className="min-w-0 flex-1">
                            <span className={cn("flex items-center gap-1 text-[12.5px] font-semibold", r.group === "done" && "text-muted-foreground")}>
                              {r.dangerous && <TriangleAlert className="size-3.5 flex-none text-danger" aria-label="Dangerous" />}
                              <Truncated text={r.title} className="min-w-0" />
                            </span>
                            <span className="flex items-center gap-1 whitespace-nowrap text-[11px] text-muted-foreground">
                              <span className="font-mono text-[10px]" title={r.ref_no}>
                                {shortRef(r.ref_no)}
                              </span>
                              <span aria-hidden="true">·</span>
                              {r.yourTurn ? <Clock tone="ok">Your turn</Clock> : <Clock tone={r.clockTone}>{r.clock}</Clock>}
                            </span>
                          </span>
                          <span className={cn("size-2 flex-none rounded-full", r.yourTurn ? DOT.ok : DOT[r.clockTone])} aria-hidden="true" />
                        </>
                      ) : (
                      <>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1 text-[13px] font-semibold">
                          {r.dangerous && <TriangleAlert className="size-3.5 flex-none text-danger" aria-label="Dangerous" />}
                          <Truncated text={r.title} className="min-w-0" />
                        </span>
                        <span className="flex gap-1 text-[11.5px] text-muted-foreground">
                          <span className="font-mono text-[10.5px]">{r.ref_no}</span>
                          {r.sub && <Truncated text={`· ${r.sub}`} className="min-w-0" />}
                        </span>
                      </span>
                      <span className={cn(mode === "resolver" && tab === "take" && "[@media(hover:hover)]:md:group-hover:hidden")}>
                        {waitIds.has(r.id) ? (
                          <span className="whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-400/15 dark:text-amber-300">
                            Waiting
                          </span>
                        ) : r.yourTurn ? (
                          <Clock tone="ok">Your turn</Clock>
                        ) : (
                          <Clock tone={r.clockTone}>{r.clock}</Clock>
                        )}
                      </span>
                      </>
                      )}
                    </button>
                    {mode === "resolver" && tab === "take" && (
                      <Button
                        size="sm"
                        className="mr-2 flex-none [@media(hover:hover)]:md:hidden [@media(hover:hover)]:md:group-hover:inline-flex"
                        onClick={() => take(r)}
                        disabled={isPending}
                      >
                        Take
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border px-2.5 py-1.5 text-[11px] text-muted-foreground">
          <span className="hidden md:inline">{mode === "raiser" ? "↑ ↓ to move" : "↑ ↓ moves between tickets"}</span>
          <LiveBadge status={live} />
        </div>
      </section>

      {/* ---- the open ticket ---- */}
      <section aria-label="Ticket" className={cn("min-h-0 min-w-0 flex-col", paneOpen ? "flex" : "hidden md:flex")}>
        {detail ? (
          mode === "resolver" ? (
            <ResolverPane
              key={detail.ticket.id}
              detail={detail}
              meId={meId}
              onBack={() => setPaneOpen(false)}
              onChanged={reload}
            />
          ) : (
            <RaiserPane
              key={detail.ticket.id}
              detail={detail}
              clock={
                selectedRow && selectedRow.id === detail.ticket.id && !selectedRow.yourTurn
                  ? { text: selectedRow.clock, tone: selectedRow.clockTone }
                  : null
              }
              meId={meId}
              onBack={() => setPaneOpen(false)}
              onChanged={reload}
            />
          )
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-1 p-6 text-center text-sm text-muted-foreground">
            <p className="font-semibold text-foreground">Pick a ticket</p>
            <p>Its conversation and next step open here.</p>
          </div>
        )}
      </section>
    </div>
  );
}

const EMPTY: Record<InboxTab, string> = {
  mine: "Nothing is waiting on you.",
  take: "No job for your teams is waiting to be taken.",
  wait: "Nothing is on hold.",
  done: "Nothing finished in the last 30 days.",
};

/** A list longer than this gets a search box; a short one is read at a glance. */
const SEARCH_FROM = 8;

/** The three tiles. Waiting joined Mine (user 2026-11-26). */
type View = Exclude<InboxTab, "wait">;
const VIEWS: View[] = ["mine", "take", "done"];
const TILE: Record<View, { idle: string; on: string }> = {
  mine: {
    idle: "bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-400/15 dark:text-indigo-300",
    on: "bg-indigo-600 text-white dark:bg-indigo-500",
  },
  take: {
    idle: "bg-amber-50 text-amber-700 hover:bg-amber-100 dark:bg-amber-400/15 dark:text-amber-300",
    on: "bg-amber-500 text-white dark:bg-amber-500",
  },
  done: {
    idle: "bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-400/15 dark:text-emerald-300",
    on: "bg-emerald-600 text-white dark:bg-emerald-500",
  },
};

/** Short words for the type chips; ROUTE_LOOK's labels are Assist's sentences. */
const LANE_WORD: Record<AssistLane, string> = { fix: "Repair", it: "IT", buy: "Buy", concern: "Concern" };
/** A lit chip is filled in its lane's own colour — the same hue as its LaneTile. */
const LANE_ON: Record<AssistLane, string> = {
  fix: "bg-amber-600 text-white",
  it: "bg-sky-600 text-white",
  buy: "bg-emerald-600 text-white",
  concern: "bg-violet-600 text-white",
};
/** The empty message's picture, in the colour of what it is about. */
const ART = {
  mine: "bg-indigo-500",
  take: "bg-amber-500",
  done: "bg-emerald-500",
  muted: "bg-slate-400",
  fix: "bg-amber-500",
  it: "bg-sky-500",
  buy: "bg-emerald-500",
  concern: "bg-violet-500",
} as const;

/** "SD-2026-000007" to "SD-000007": the year is noise in a narrow list; the full ref is on hover and in the pane. */
function shortRef(ref: string): string {
  return ref.replace(/-\d{4}-/, "-");
}

/** The state dot at a row's end, the same tone as its clock words. */
const DOT: Record<InboxRow["clockTone"], string> = {
  ok: "bg-success",
  warn: "bg-warning",
  bad: "bg-danger ring-[3px] ring-danger-soft",
  idle: "bg-border",
};

function MiniFilter({
  on,
  onClick,
  n,
  late = false,
  title,
  children,
}: {
  on: boolean;
  onClick: () => void;
  n: number;
  late?: boolean;
  title?: string;
  children: ReactNode;
}) {
  return (
    // button-shape: exempt -- a compact filter tab in the list's one filter row
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      title={title}
      className={cn(
        "inline-flex h-7 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-md px-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        on
          ? late
            ? "bg-danger-solid text-white"
            : "bg-foreground text-background"
          : late
            ? "text-danger hover:bg-danger-soft"
            : "text-muted-foreground hover:bg-surface-muted",
      )}
    >
      {children}
      <span className={cn("rounded-full px-1.5 text-[10.5px] tabular-nums", on ? "bg-white/20" : late ? "bg-danger-soft" : "bg-surface-muted")}>
        {n}
      </span>
    </button>
  );
}

function LaneChip({
  on,
  onClick,
  onClass,
  title,
  children,
}: {
  on: boolean;
  onClick: () => void;
  onClass: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    // button-shape: exempt -- a pill-shaped filter chip, not an action button
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      title={title}
      className={cn(
        "inline-flex min-h-7 items-center gap-1.5 rounded-full py-0.5 pl-1.5 pr-2.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        on ? onClass : "bg-surface-muted text-foreground hover:bg-border",
      )}
    >
      {children}
    </button>
  );
}
