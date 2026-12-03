"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { ToggleGroup } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";

/**
 * THE BUDGET, LAID OUT LIKE THE APPROVED SAMPLE COSTING (user 2026-12-02, artifact
 * "Budget Screen Plan" v3: "take a look into costing, which is the approved UI … the
 * client will always expect clean, user friendly, without scrolling, compacted").
 *
 * It is a LAYOUT, not a second editor. Every grid, rate box, rule, lock and save path is
 * the Budget screen's own, handed in as `kinds[].grid` — this file only decides where
 * they sit:
 *
 *   ┌ the header row (Entry No · Date · RE No · Customer · Qty) ─────────────────────┐
 *   │ [Needs attention | All lines] │ Purchases │ Processes │ CMT & Expenses │ Summary │ Margin card │
 *   ├ left: this tab's kinds, each under a tinted bar ────────┬ right: what the MD sees ┤
 *   └────────────────────────────────────────────────────────┴─────────────────────────┘
 *
 * THE PARTS ARE COSTING'S: the tab cards topped in a cost colour (cost-sheet-document's
 * `.ctab`), the headline card at the strip's end where Costing's Quoted FOB sits, the
 * Direct | Calculated spot at the strip's start (here: Needs attention | All lines), and
 * the Cost & Quote split — entry left, values pinned right. The colours are Costing's
 * own (`--cs-fabric` #037bb8, `--cs-cmt` #1f9a8a, `--cs-trims` #e0a030, `--cs-over`
 * #7c62d0, `--cs-margin` #2f9e5b), so the two screens read as one app.
 *
 * NO PAGE SCROLL: both panes are capped to the screen and scroll inside themselves, so
 * the header row, the tab strip and the footer never move (1536 × 730, the client's).
 */

export type SheetTabId = "purchase" | "process" | "cmt" | "summary";
export type SheetTone = "fabric" | "cmt" | "trims" | "over" | "margin";

export type SheetKind = {
  source: string;
  label: string;
  tab: Exclude<SheetTabId, "summary">;
  tone: SheetTone;
  grid: ReactNode;
  /** Lines entered on this kind (blank end rows not counted). */
  lines: number;
  /** Lines still without a rate. */
  toRate: number;
  /** Lines costing more per piece than the approved sample quote. */
  above: number;
  /** ₹ on screen for the kind (refused lines count 0, as the grid's own band does). */
  amount: number;
  /** Lines the last budget can fill ("Use N suggested"). */
  suggested: number;
  onUseSuggested?: () => void;
  /** Nothing planned on this kind: drawn only while "Show empty" is on. */
  empty: boolean;
  /** Needs attention is on and nothing on this kind needs a look: not drawn (still counted). */
  hidden?: boolean;
};

const TABS: { id: SheetTabId; label: string; tone: SheetTone }[] = [
  { id: "purchase", label: "Purchases", tone: "fabric" },
  { id: "process", label: "Processes", tone: "cmt" },
  { id: "cmt", label: "CMT & Expenses", tone: "trims" },
  { id: "summary", label: "Summary", tone: "margin" },
];

/** Costing's cost colours: the edge, a tint of it, and readable ink on that tint. */
const TONE: Record<SheetTone, { edge: string; tint: string; ink: string }> = {
  fabric: { edge: "#037bb8", tint: "color-mix(in srgb, #037bb8 10%, var(--surface))", ink: "color-mix(in srgb, #037bb8 70%, var(--foreground))" },
  cmt: { edge: "#1f9a8a", tint: "color-mix(in srgb, #1f9a8a 10%, var(--surface))", ink: "color-mix(in srgb, #1f9a8a 70%, var(--foreground))" },
  trims: { edge: "#e0a030", tint: "color-mix(in srgb, #e0a030 13%, var(--surface))", ink: "color-mix(in srgb, #9a6200 80%, var(--foreground))" },
  over: { edge: "#7c62d0", tint: "color-mix(in srgb, #7c62d0 10%, var(--surface))", ink: "color-mix(in srgb, #7c62d0 70%, var(--foreground))" },
  margin: { edge: "#2f9e5b", tint: "color-mix(in srgb, #2f9e5b 10%, var(--surface))", ink: "color-mix(in srgb, #2f9e5b 70%, var(--foreground))" },
};

const inr = (n: number) => `₹ ${Math.round(n).toLocaleString("en-IN")}`;

/**
 * A COUNT, NOT A SENTENCE (user 2026-12-02: "instead of lines and extra words — no need;
 * exact needed wording"). Amber = rates to fill, red = over the quote; the words live in
 * the hover title, not on the screen. Nothing is drawn for zero.
 */
function Badge({ n, tone, title }: { n: number; tone: "warn" | "bad"; title: string }) {
  if (n <= 0) return null;
  return (
    <span
      title={title}
      aria-label={title}
      className={cn(
        "inline-grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-[10.5px] font-bold normal-case tracking-normal tabular-nums",
        tone === "warn" ? "bg-warning-soft text-warning" : "bg-danger-soft text-danger",
      )}
    >
      {n}
    </span>
  );
}

/* ---------------------------------------------------------------------------
 * WHICH LAYOUT — one per browser, read without a flash.
 *
 * `useSyncExternalStore` rather than state + effect: the server and the first client
 * render both say "sheet" (getServerSnapshot), and the stored choice is read from
 * localStorage the moment the client takes over, with no setState in an effect
 * (react-hooks/set-state-in-effect). A blocked or private-mode store falls back to the
 * new layout rather than throwing.
 * ------------------------------------------------------------------------- */
export type BudgetLayout = "sheet" | "sections";
const LAYOUT_KEY = "raagam.budget.layout";
const LAYOUT_EVENT = "raagam:budget-layout";
function readLayout(): BudgetLayout {
  try {
    return window.localStorage.getItem(LAYOUT_KEY) === "sections" ? "sections" : "sheet";
  } catch {
    return "sheet";
  }
}
function subscribeLayout(cb: () => void) {
  window.addEventListener(LAYOUT_EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(LAYOUT_EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}
export function useBudgetLayout(): [BudgetLayout, (next: BudgetLayout) => void] {
  const layout = useSyncExternalStore(subscribeLayout, readLayout, () => "sheet" as const);
  const set = (next: BudgetLayout) => {
    try {
      window.localStorage.setItem(LAYOUT_KEY, next);
    } catch {
      /* a blocked store keeps the choice for this page only */
    }
    window.dispatchEvent(new Event(LAYOUT_EVENT));
  };
  return [layout, set];
}

/**
 * The switch between the two layouts, offered on both. The stored value of the second is
 * still "sections" (what a browser saved before 2026-12-02 keeps working), but it no longer
 * draws the rail: it is the ONE SHEET (`BudgetOneSheetView`, user 2026-12-02: "in that
 * classic implement the first planned idea" — artifact "Budget Screen Plan" v1).
 */
export function BudgetLayoutSwitch({ value, onChange }: { value: BudgetLayout; onChange: (v: BudgetLayout) => void }) {
  return (
    <ToggleGroup
      label="Budget layout"
      value={value}
      onChange={onChange}
      options={[
        { value: "sheet", label: "Tabs" },
        { value: "sections", label: "Sheet" },
      ]}
    />
  );
}

export type OneSheetFilter = "all" | "todo" | "done";

/**
 * THE ONE SHEET (user 2026-12-02, "the first planned idea" — artifact "Budget Screen Plan"
 * v1). Every line of the budget on one page, under the section names the operator already
 * knows, with the answer on top:
 *
 *   header row · steps (1 Order · 2 Rates · 3 Check profit · 4 Send to MD)
 *   profit band: Gross Sales · Total Expenses · Net Profit · Margin % · Rates to fill ▸ Next
 *   All lines | To rate | Rated
 *   ┌ Yarn Purchases ── n to rate ─────────── ₹ subtotal · ₹/pc ┐
 *   │ its grid                                                    │
 *   ├ Fabric Purchases … every kind, in the rail's order          │
 *   └ Total Budget Expenses ─────────────────── ₹ total · ₹/pc ──┘
 *
 * NO FOLDING, deliberately: v1's mock-up let several sections fold, but AGENTS.md's "Folds
 * are accordions" makes a fold single-open — which would turn the one sheet back into tabs.
 * The sheet scrolls inside itself instead; the band, the filter and the footer stay put.
 */
export function BudgetOneSheetView({
  header,
  notices,
  kinds,
  filter,
  onFilter,
  counts,
  band,
  steps,
  perPieceQty,
  editable,
  showEmpty,
  onShowEmpty,
  after,
  layoutSwitch,
}: {
  header: ReactNode;
  notices: ReactNode;
  kinds: SheetKind[];
  filter: OneSheetFilter;
  onFilter: (f: OneSheetFilter) => void;
  counts: { all: number; todo: number; done: number };
  /** The profit band's figures (null = not known yet). */
  band: {
    sales: number | null;
    cost: number | null;
    profit: number | null;
    pct: number | null;
    /** True while rates are missing: cost and profit are "so far". */
    approx: boolean;
    toRate: number;
    onNext?: () => void;
  };
  steps: { order: boolean; rates: boolean; sent: boolean };
  /** Pieces the per-piece figures divide by (Cut Qty); null hides the column. */
  perPieceQty: number | null;
  editable: boolean;
  showEmpty: boolean;
  onShowEmpty: (on: boolean) => void;
  /** Under the sheet: revision history. */
  after?: ReactNode;
  layoutSwitch: ReactNode;
}) {
  const shown = kinds.filter((k) => !k.hidden && (!k.empty || (editable && showEmpty)));
  const empties = kinds.filter((k) => k.empty);
  const total = kinds.reduce((a, k) => a + k.amount, 0);
  const pc = (n: number) => (perPieceQty ? `${(n / perPieceQty).toFixed(2)}/pc` : null);
  const stepCls = (state: "done" | "now" | "todo") =>
    cn(
      "rounded-full border px-2 py-0.5 text-[11.5px] whitespace-nowrap",
      state === "done" && "border-transparent bg-success-soft text-success",
      state === "now" && "border-transparent bg-primary-soft font-semibold text-primary",
      state === "todo" && "bg-surface text-muted-foreground",
    );
  const s2 = steps.rates ? "done" : steps.order ? "now" : "todo";
  const s3 = steps.sent ? "done" : steps.rates ? "now" : "todo";
  const s4 = steps.sent ? "done" : "todo";
  const fig = (n: number | null, approx: boolean) =>
    n == null ? "—" : `${approx ? "≈ " : ""}₹ ${Math.round(n).toLocaleString("en-IN")}`;
  const profitTone = band.profit == null ? "text-foreground" : band.profit >= 0 ? "text-success" : "text-danger";

  return (
    <div className="flex min-h-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">{header}</div>
        <div className="flex items-center gap-1.5" aria-label="Progress">
          <span className={stepCls(steps.order ? "done" : "now")}>Order</span>
          <span className={stepCls(s2)}>Rates</span>
          <span className={stepCls(s3)}>Profit</span>
          <span className={stepCls(s4)}>Send</span>
        </div>
        {layoutSwitch}
      </div>

      {/* THE PROFIT BAND — the answer, on top, moving as each rate is typed. */}
      <div className="grid grid-cols-2 overflow-hidden rounded-[10px] border bg-surface md:grid-cols-5" aria-live="polite">
        <div className="border-r px-3 py-1.5">
          <div className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">Sales</div>
          <div className="text-[17px] font-bold tabular-nums">{fig(band.sales, false)}</div>
        </div>
        <div className="border-r px-3 py-1.5">
          <div className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">Expenses</div>
          <div className="text-[17px] font-bold tabular-nums">{fig(band.cost, band.approx)}</div>
        </div>
        <div className="border-r px-3 py-1.5">
          <div className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">Profit</div>
          <div className={cn("text-[17px] font-bold tabular-nums", profitTone)}>{fig(band.profit, band.approx)}</div>
        </div>
        <div className="border-r px-3 py-1.5">
          <div className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">Margin</div>
          <div className={cn("text-[17px] font-bold tabular-nums", profitTone)}>
            {band.pct == null ? "—" : `${band.approx ? "≈ " : ""}${band.pct.toFixed(1)}%`}
          </div>
        </div>
        <div className={cn("px-3 py-1.5", band.toRate > 0 && "bg-warning-soft")}>
          <div className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">To rate</div>
          <div className="flex items-baseline gap-2">
            <span className={cn("text-[17px] font-bold tabular-nums", band.toRate > 0 ? "text-warning" : "text-success")}>
              {band.toRate > 0 ? band.toRate : "✓"}
            </span>
            {band.toRate > 0 && band.onNext && (
              <button
                type="button"
                onClick={band.onNext}
                title="Go to the next line with no rate"
                className="text-[11.5px] font-semibold text-warning underline decoration-dotted underline-offset-2"
              >
                Next ↓
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <ToggleGroup
          label="Show"
          value={filter}
          onChange={onFilter}
          options={[
            { value: "all", label: "All", count: counts.all },
            { value: "todo", label: "To rate", count: counts.todo },
            { value: "done", label: "Rated", count: counts.done },
          ]}
        />
      </div>

      {/* THE SHEET — every kind under its band; scrolls inside itself. */}
      <div className="flex max-h-[calc(100dvh-21rem)] min-h-[16rem] flex-col gap-2 overflow-auto rounded-[10px] border bg-surface-muted p-2">
        {notices}
        {shown.map((k) => (
          <section key={k.source} className="flex-none overflow-hidden rounded-lg border bg-surface" aria-label={k.label}>
            <div className="flex min-h-8 flex-wrap items-center gap-x-2.5 gap-y-1 border-b bg-surface-muted px-2.5 py-1 text-[12.5px] font-bold">
              {k.label}
              <Badge n={k.toRate} tone="warn" title={`${k.toRate} without a rate`} />
              {editable && k.suggested > 0 && k.onUseSuggested && (
                <button
                  type="button"
                  onClick={k.onUseSuggested}
                  className="rounded-md border border-primary bg-surface px-2 py-0.5 text-[11px] font-semibold text-primary"
                  title="Fill each blank rate with the last budget's rate for the same line"
                >
                  Use last ({k.suggested})
                </button>
              )}
              <span className="ml-auto tabular-nums">{inr(k.amount)}</span>
              {pc(k.amount) && <span className="w-20 text-right text-[11px] font-semibold text-muted-foreground tabular-nums">{pc(k.amount)}</span>}
            </div>
            {k.grid}
          </section>
        ))}
        {shown.length === 0 && (
          <p className="rounded-lg border bg-surface px-3 py-3 text-sm text-muted-foreground">
            {filter === "todo" ? "All rated ✓" : filter === "done" ? "None rated yet" : "No lines yet"}
          </p>
        )}
        {editable && empties.length > 0 && (
          <button
            type="button"
            tabIndex={-1}
            onClick={() => onShowEmpty(!showEmpty)}
            className="self-start px-1 text-xs text-muted-foreground hover:text-foreground hover:underline"
          >
            {showEmpty ? "Hide empty" : `Show empty (${empties.length})`}
          </button>
        )}
        <div className="flex flex-none items-center gap-2.5 rounded-lg bg-primary-soft px-2.5 py-2 text-[13px] font-bold text-primary">
          Total
          <span className="ml-auto tabular-nums">{inr(total)}</span>
          {pc(total) && <span className="w-20 text-right text-[11px] tabular-nums">{pc(total)}</span>}
        </div>
        {after}
      </div>
    </div>
  );
}

export function BudgetSheetView({
  header,
  notices,
  kinds,
  tab,
  onTab,
  attention,
  onAttention,
  attentionCount,
  margin,
  side,
  summary,
  showEmpty,
  onShowEmpty,
  editable,
  layoutSwitch,
}: {
  /** The header row — Entry No · Date · RE No · Customer · Qty — as the screen builds it. */
  header: ReactNode;
  /** The budget's own notes (revise note, revision scope, stock), above the tables. */
  notices: ReactNode;
  kinds: SheetKind[];
  tab: SheetTabId;
  onTab: (t: SheetTabId) => void;
  /** Needs attention (true) or All lines (false). */
  attention: boolean;
  onAttention: (on: boolean) => void;
  attentionCount: number;
  /** The headline card — Costing's Quoted FOB spot. */
  margin: {
    /** Margin % on the lines priced so far, or null with no sales value yet. */
    pct: number | null;
    /** True while some rates are missing: the figure is "so far". */
    approx: boolean;
    /** The approved sample's margin %, when the order links one. */
    quoted: number | null;
    target: number;
    toRate: number;
    above: number;
    onNext?: () => void;
  };
  /** Right pane: what the MD will see. */
  side: ReactNode;
  /** The Summary tab's body (General + revisions + priced above the sample). */
  summary: ReactNode;
  showEmpty: boolean;
  onShowEmpty: (on: boolean) => void;
  editable: boolean;
  layoutSwitch: ReactNode;
}) {
  const ofTab = (t: SheetTabId) => kinds.filter((k) => k.tab === t);
  const shownKinds = ofTab(tab).filter((k) => !k.hidden && (!k.empty || (editable && showEmpty)));
  const emptyHere = ofTab(tab).filter((k) => k.empty);
  const tone = margin.toRate > 0 ? "warn" : margin.pct != null && margin.pct >= margin.target ? "good" : "bad";
  const toneEdge = tone === "good" ? "var(--success)" : tone === "bad" ? "var(--danger)" : "var(--warning)";

  return (
    <div className="flex min-h-0 flex-col gap-2">
      {header}

      {/* THE TAB STRIP — Costing's: a pale band, the switch first, the cards, the headline card last. */}
      <div className="flex flex-wrap items-stretch gap-1.5 rounded-[10px] border bg-surface-muted px-2.5 py-2">
        <div className="flex items-center gap-3 border-r pr-3">
          <ToggleGroup
            label="Show"
            value={attention ? "attention" : "all"}
            onChange={(v) => onAttention(v === "attention")}
            options={[
              { value: "attention", label: "Attention", count: attentionCount },
              { value: "all", label: "All" },
            ]}
          />
        </div>
        <div role="tablist" aria-label="Budget sections" className="flex flex-wrap items-stretch gap-1.5">
          {TABS.map((t) => {
            const ks = ofTab(t.id);
            const toRate = ks.reduce((a, k) => a + k.toRate, 0);
            const above = ks.reduce((a, k) => a + k.above, 0);
            const lines = ks.reduce((a, k) => a + k.lines, 0);
            const amount = ks.reduce((a, k) => a + k.amount, 0);
            const open = t.id === tab;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={open}
                tabIndex={open ? 0 : -1}
                onClick={() => onTab(t.id)}
                className={cn(
                  "min-w-[8.5rem] rounded-lg border bg-surface px-3 pb-1 pt-0.5 text-left transition-shadow",
                  open ? "border-primary shadow-[0_6px_14px_-10px_rgb(2_79_120/.6)]" : "hover:shadow-[0_4px_10px_-8px_rgb(2_79_120/.5)]",
                )}
                style={{ borderTopWidth: 3, borderTopColor: TONE[t.tone].edge }}
              >
                <span className="flex items-center gap-1.5 text-[12.5px] font-semibold leading-tight text-foreground">
                  {t.label}
                  <Badge n={toRate} tone="warn" title={`${toRate} without a rate`} />
                  <Badge n={above} tone="bad" title={`${above} over the sample quote`} />
                </span>
                <span className="block whitespace-nowrap text-[10.5px] leading-tight text-muted-foreground tabular-nums">
                  {t.id === "summary" ? " " : lines === 0 ? "—" : inr(amount)}
                </span>
              </button>
            );
          })}
        </div>

        {/* THE HEADLINE CARD — where Costing's Quoted FOB card sits. */}
        <div
          className="ml-auto flex items-center gap-3 rounded-lg border bg-surface px-3 pb-1 pt-0.5"
          style={{ borderTopWidth: 3, borderTopColor: toneEdge }}
          aria-live="polite"
        >
          <span className="flex flex-col leading-tight">
            <span className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">Margin</span>
            <span className="text-[17px] font-bold tabular-nums" style={{ color: toneEdge }}>
              {margin.pct == null ? "—" : `${margin.approx ? "≈ " : ""}${margin.pct.toFixed(1)}%`}
            </span>
          </span>
          <span className="border-l pl-3 text-[11.5px] leading-snug">
            <span className="text-muted-foreground">
              {margin.quoted != null ? `Quote ${margin.quoted.toFixed(1)}% · ` : ""}Target {margin.target}%
            </span>
            <br />
            {margin.toRate > 0 && margin.onNext ? (
              <button
                type="button"
                onClick={margin.onNext}
                title="Go to the next line with no rate"
                className="text-[11px] font-semibold text-warning underline decoration-dotted underline-offset-2"
              >
                Next ({margin.toRate}) →
              </button>
            ) : (
              <b className="text-success">✓</b>
            )}
            {margin.above > 0 && (
              <b className="text-danger" title="Lines costing more per piece than the sample quote">
                {" "}
                · {margin.above} over
              </b>
            )}
          </span>
        </div>
        <div className="flex items-center pl-1">{layoutSwitch}</div>
      </div>

      {/* THE SPLIT — entry left, values pinned right; each pane scrolls inside itself. */}
      <div className="grid min-h-0 gap-3 xl:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="flex max-h-[calc(100dvh-19rem)] min-h-[16rem] min-w-0 flex-col gap-2.5 overflow-auto pr-0.5">
          {notices}
          {tab === "summary" ? (
            summary
          ) : (
            <>
              {shownKinds.map((k) => (
                <section key={k.source} className="flex-none overflow-hidden rounded-lg border bg-surface" aria-label={k.label}>
                  <div
                    className="flex min-h-8 items-center gap-2.5 px-2.5 py-1 text-[11.5px] font-bold uppercase tracking-[.06em]"
                    style={{ background: TONE[k.tone].tint, color: TONE[k.tone].ink, borderTop: `2px solid ${TONE[k.tone].edge}` }}
                  >
                    {k.label}
                    <Badge n={k.toRate} tone="warn" title={`${k.toRate} without a rate`} />
                    <Badge n={k.above} tone="bad" title={`${k.above} over the sample quote`} />
                    {editable && k.suggested > 0 && k.onUseSuggested && (
                      <button
                        type="button"
                        onClick={k.onUseSuggested}
                        className="rounded-md border border-current bg-surface px-2 py-0.5 text-[11px] font-semibold normal-case tracking-normal"
                        title="Fill each blank rate with the last budget's rate for the same line"
                      >
                        Use last ({k.suggested})
                      </button>
                    )}
                    <span className="ml-auto tabular-nums">{inr(k.amount)}</span>
                  </div>
                  {k.grid}
                </section>
              ))}
              {shownKinds.length === 0 && (
                <p className="rounded-lg border bg-surface px-3 py-3 text-sm text-muted-foreground">
                  {attention ? "All clear ✓" : "No lines"}
                </p>
              )}
              {editable && emptyHere.length > 0 && (
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => onShowEmpty(!showEmpty)}
                  className="self-start px-1 text-xs text-muted-foreground hover:text-foreground hover:underline"
                >
                  {showEmpty ? "Hide empty" : `Show empty (${emptyHere.length})`}
                </button>
              )}
            </>
          )}
        </div>
        <aside className="flex max-h-[calc(100dvh-19rem)] min-w-0 flex-col gap-2.5 overflow-auto" aria-label="What the MD will see">
          {side}
        </aside>
      </div>
    </div>
  );
}
