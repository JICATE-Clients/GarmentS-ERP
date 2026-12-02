"use client";

/**
 * Orders ▸ Budgeting — step 5 of the client's order flow (0428).
 *
 * A budget covers a GROUP of garment orders, costs them from their Fabric and
 * Material BOMs, and is submitted for approval (step 6, `/orders/budget-approval`).
 *
 * ## THE RAIL IS THE LEGACY BUDGET'S TAB STRIP (2026-09-18)
 *
 * Budget · Orders · Purchase Rates · Process Rates · CMTs · Other Expenses ·
 * Other Incomes — the client's blueprint, with the rail standing in for its top
 * tabs (`raagam-screen-layout`, rule 1). Every section after Orders is drawn
 * from `BUDGET_SECTIONS`, which is also the engine's partition of the sources,
 * so a line can never be costed into the total from a section nobody can open.
 * Purchase Rates and Process Rates carry the blueprint's child tabs (Yarn /
 * Fabric / Accessories …) as rows NESTED UNDER THEM ON THE RAIL, one grid per
 * source (2026-10-05 — they were a `Tabs` strip, see `sectionOfSource`).
 *
 * The old Summary section is gone: its figures are the pinned bottom bar
 * (`BudgetSummaryBar`, `MasterFullScreen`'s `summary`), visible from every
 * section — which is where a margin has to be to watch it move as a rate is
 * typed. `doc/order/budget-purchase-rates.md` has the plan.
 *
 * ## SUBMIT IS IN THE HEADER, NEVER THE FOOTER
 *
 * `submitTargetOf` takes the footer's LAST non-disabled button, so a workflow
 * button placed after Save means Enter off the last field submits the document
 * for approval instead of saving it. doc/orders-six-step.md records this about
 * the Approve bar and it is the same hazard one step earlier. Copy From sits
 * beside it for the same reason.
 */

import { RaiseRevisionLink } from "@/components/orders/raise-revision-link";
import { OverrideBanner, useOverrideCommit, type OverrideSaveRequest } from "@/components/orders/override-commit";
import { areaOverride } from "@/lib/orders/overrides/override-modules";
import type { OverrideEditState } from "@/lib/orders/overrides/types";
import { useEffect, useMemo, useRef, useState, useTransition, type KeyboardEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTabResume } from "@/lib/workspace-tabs";
import {
  Coins,
  Copy,
  Factory,
  PieChart,
  HandCoins,
  Receipt,
  RotateCcw,
  Scissors,
  Send,
  ShoppingCart,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Toggle } from "@/components/ui/toggle";
import { Select } from "@/components/ui/select";
import {
  Field,
  FieldRow,
  FieldError,
  FIELD_WIDTH_CSS,
  fieldWidthStep,
  RequiredScope,
} from "@/components/ui/field";
import { ChildGrid, type ChildGridColumn } from "@/components/masters/child-grid";
import {
  MasterFullScreen,
  SectionBody,
  type FullScreenSection,
  type MasterFullScreenHandle,
} from "@/components/masters/master-full-screen";
import { RecordPicker } from "@/components/masters/record-picker";
import { LookupDialogPicker } from "@/components/masters/lookup-dialog-picker";
import { isInactive } from "@/lib/masters/inactive";
import { stageRank } from "@/lib/orders/fabric-bom/stage-routes";
import { ProcessFoldList, type FoldListColumn } from "@/components/orders/process-fold-list";
import { StatusPill } from "@/components/ui/status-pill";
import { Truncated } from "@/components/ui/truncated";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/ui/toast";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { useOpenIntent } from "@/lib/use-open-intent";
import { useEditorPresence, useRecordLanding } from "@/lib/editor-presence";
import { useEmbeddedEditor, type EmbedTarget } from "@/lib/use-embedded-editor";
import { EmbeddedEditorWait } from "@/components/orders/embedded-editor-wait";
import { LockScope } from "@/components/ui/field";
import {
  budgetBaselineIndex,
  budgetLineKey,
  rateLockedByAmendment,
  type BudgetScopeLine,
} from "@/lib/orders/budget/amendment-scope";
import { manualEntryMessage } from "@/lib/orders/amendments/manual-entry";
import { sectionValidity } from "@/lib/screens/validity";
import { fmtDate, fmtDateTime, fmtNumber } from "@/lib/format";
import {
  BUDGET_SECTIONS,
  BUDGET_SOURCES,
  carryRate,
  cmtBreakupTotal,
  isRefusal,
  lineAmount,
  lineInrRate,
  lineProblem,
  lineReqd,
  PROCESS_TABS,
  PULLED_SOURCES,
  PURCHASE_TABS,
  salesBaseOf,
  splitFabricProcess,
  type BudgetLineInput,
  type BudgetSectionKey,
  type BudgetSource,
  type CmtOp,
  type FabricProcessRow,
  type LineField,
  type ProcessBasis,
  unratedSummaryOf,
} from "@/lib/orders/budget/totals";
import {
  copyRatesFrom,
  lastRateFor,
  type CopyLine,
  type RateHistoryBudget,
} from "@/lib/orders/budget/copy-from";
import {
  mergeKey,
  mergePulled,
  pullMergeIsEmpty,
} from "@/lib/orders/budget/pull-merge";
import {
  EMPTY_SAMPLE_RATES,
  isSampleRate,
  mergeSampleRates,
  sampleCmtOpsFor,
  sampleRateFor,
  type SampleRateIndex,
} from "@/lib/orders/sample-link/rates";
import { loadSampleRates } from "@/lib/orders/sample-link/rates-actions";
import {
  BUDGET_LINE_BASES,
  budgetStatusText,
  budgetStatusTone,
  canDeleteBudget,
  canReopen,
  canTransition,
  type BudgetLineBasis,
  type BudgetRateType,
  type BudgetableOrder,
  type BudgetStatus,
  type OrderBudget,
} from "@/lib/orders/budget/types";
import type { BudgetFormData } from "@/lib/orders/budget/service";
import { loadFreeStock } from "@/lib/orders/budget/free-stock-actions";
import { allocateFreeStock, freeStockSummary, FREE_STOCK_SOURCES, type FreeStockPool } from "@/lib/orders/budget/free-stock";
import {
  createOrderBudget,
  deleteOrderBudget,
  loadBudgetLinesForCopy,
  loadCostLines,
  loadOrderBudget,
  loadRateHistory,
  loadFabricProcessBreakdown,
  reopenBudget,
  submitBudget,
  updateOrderBudget,
  loadBudgetAmendmentScope,
} from "@/lib/orders/budget/actions";
import {
  AMENDMENT_SOURCES,
  AMENDMENT_TYPES,
  compareToBaseline,
  type BudgetBaseline,
} from "@/lib/orders/budget/amendment";
import { ReopenBudgetSheet, type ReopenAnswers } from "./reopen-budget-sheet";
import { BudgetSummaryBar } from "./budget-summary-bar";
import { BudgetGeneral } from "./budget-general";
import {
  budgetFigures,
  groupCutQtyOf,
  lineInputOf,
  orderInputsOf,
} from "@/lib/orders/budget/figures";
import { CopyFromSheet } from "./copy-from-sheet";
import { BudgetQueue } from "./budget-queue";
import {
  breakupOf,
  cmtOpRowsOf,
  CmtBreakupSheet,
  hasBreakupRows,
  withTrailingOp,
  type CmtOpRow,
} from "./cmt-breakup-sheet";

type Perms = { canCreate: boolean; canEdit: boolean; canDelete: boolean; canApprove: boolean };

type OrderRow = { key: string; garment_order_id: string | null };

type CostRow = {
  key: string;
  source: string;
  garment_order_id: string | null;
  item_id: string | null;
  description: string;
  qty: string;
  uom_id: string | null;
  /** In the LINE's currency (0572) — `currency_code` blank means INR. */
  rate: string;
  specification: string;
  /** "" = INR, which is what every line saved before 0572 was. */
  currency_code: string;
  ex_rate: string;
  is_foc: boolean;
  is_import: boolean;
  /* 0573 — Process Rates. */
  process_id: string | null;
  /** The line's grain: `process` / `fabric` / `color` / `part`. */
  basis: BudgetLineBasis | null;
  combo: string | null;
  rate_type: RateType;
  /** Garment Processes only — blank means 1 (`lineReqd`). */
  no_of_pcs: string;
  no_of_units: string;
  /** Garment Processes: which style and which component the step is for.
   *  Not on screen — carried so a pulled line saves as it was pulled. */
  style_ref_no: string | null;
  component_id: string | null;
  /** 0915 — a Fabric Process line's sub-process (DYEING [WITH BIOWASH]); carried so it saves as pulled. */
  sub_category_id: string | null;
  /** Other Expenses / Other Incomes' head — a `config_lookups` row (0575). */
  cost_head_id: string | null;
  /** Yarn / Fabric Purchases' Stage — a `yarn_stage` / `fabric_stage` lookup
   *  row (0590). NOT read by `isBlankLine`: a stage alone is not a typed line. */
  stage_id: string | null;
  /** Pulled from a BOM (0591). Its item, description, qty, unit, stage and
   *  colour are the BOM's and read-only here (`bomLocked`); only the rate and
   *  its terms are typed. False on every line typed by hand. */
  from_bom: boolean;
  /**
   * Other Expenses' Type — SCREEN STATE, NEVER SENT. The scope is what is
   * stored (doc "Phase 4"): no order = SQ Wise, an order = Order Wise, an
   * order and a style = Style Wise. It is held here as well only so a Type
   * chosen before its Order is picked stays chosen — derived alone, Order Wise
   * with no order yet would read straight back as SQ Wise under the cursor.
   */
  scope: Scope;
  /** The CMT breakup (0771) — operations from the CMT master, with the
   *  blank end row. Empty of operations = not broken up. */
  cmt_ops: CmtOpRow[];
  /** SCREEN-ONLY, NEVER IN `costs` (Size-wise rate, 2026-10-30): set on the
   *  display row that stands for one trim's size lines (`sizeFoldRows`). */
  group?: SizeGroup;
  /** SCREEN-ONLY: the size this display copy of a line is for, under its group. */
  sizeLabel?: string;
};

/**
 * ONE TRIM, ITS SIZE LINES (user 2026-10-30, screenshot 3869: Washcare Label
 * S · M · L · XL · XXL as five rows of 0.5). The lines stay one per size in the
 * database — that is what Raise PO's budget check matches a size's PO price
 * against (`po_budget_rate_core`, 0738) — and the grid folds them under one row.
 */
type SizeGroup = {
  id: string;
  /** Member line keys, in grid order. */
  members: string[];
  sizes: string[];
  /** The slice without its size ("WHITE"), "" when the size was all of it. */
  base: string;
  /** Yes = each size priced on its own row; No = one rate written to every size. */
  sizeWise: boolean;
};
/** The display row of a size group carries this key prefix; `setCost` fans it out. */
const SIZE_GROUP = "size-group:";
/** What a Size-wise "No" makes equal across a trim's sizes. */
const SIZE_RATE_TERMS = ["rate", "is_foc", "is_import", "currency_code", "ex_rate", "rate_type"] as const;

type Scope = "sq" | "order" | "style";
const scopeOfLine = (l: { garment_order_id: string | null; style_ref_no?: string | null }): Scope =>
  !l.garment_order_id ? "sq" : l.style_ref_no ? "style" : "order";

type RateType = BudgetRateType;

/** One (order, process) group of `loadFabricProcessBreakdown`'s answer. */
type FabricBreakdownGroup = {
  garment_order_id: string;
  process_id: string;
  sub_category_id?: string | null;
  process_name: string;
  uom_id: string | null;
  rows: FabricProcessRow[];
};

type Form = {
  budget_date: string;
  description: string;
};

const today = () => new Date().toISOString().slice(0, 10);
const BLANK = (): Form => ({
  budget_date: today(),
  description: "",
});

const blankCost = (key: string, source: BudgetSource): CostRow => ({
  key,
  source,
  garment_order_id: null,
  item_id: null,
  description: "",
  // 1 IS PRE-FILLED, VISIBLY, for a typed line. `lineAmount` refuses a blank
  // quantity and says "use 1 for a lump sum"; putting the 1 in the box is that
  // sentence made unnecessary rather than a silent default the operator cannot
  // see. A pulled line overwrites it with the BOM's real figure.
  //
  // IT IS THE ONE TRUTHY KEY THIS FACTORY STAMPS, and that is safe only because
  // `isBlankLine` never reads `qty` (AGENTS.md "THE SEEDED ROW IS SAVED UNLESS
  // THE SAVE SIDE DROPS IT"). Add qty to that test and every untouched seeded
  // row is saved as a phantom line.
  qty: "1",
  uom_id: null,
  rate: "",
  specification: "",
  currency_code: "",
  ex_rate: "",
  is_foc: false,
  is_import: false,
  process_id: null,
  basis: null,
  combo: null,
  // THE SECOND TRUTHY KEY, and safe for the same reason as `qty`: it is the
  // column's own default (0573), and `isBlankLine` never reads it.
  // AN INCOME DEFAULTS TO A PERCENTAGE — drawback and RoDTEP are percentages
  // of the sale (doc "Phase 4"). Safe for the same reason, never read by
  // `isBlankLine`.
  rate_type: source === "income" ? "percent" : "per_unit",
  no_of_pcs: "",
  no_of_units: "",
  style_ref_no: null,
  component_id: null,
  sub_category_id: null,
  cost_head_id: null,
  stage_id: null,
  from_bom: false,
  scope: "sq",
  cmt_ops: withTrailingOp([]),
});

/**
 * "Did anybody enter this line?" — the save-side blank-row filter.
 *
 * Every table opens with a seeded blank row (AGENTS.md "Editable sub-tables
 * open with a row"; `SEEDED_SOURCES`), so an untouched one must be DROPPED rather than
 * saved, priced or counted. It tests only what an operator has to type — the
 * item or process, its description or specification, the rate. Never `qty`
 * (the factory stamps 1), never `rate_type` (it stamps per_unit), never
 * `source` or `basis` (every row has one), never a toggle.
 *
 * The same test keeps the seeded row out of `budgetTotals`, or every budget
 * would open with nine "unpriced" lines nobody wrote and a Save that refused.
 */
const isBlankLine = (c: CostRow) =>
  !c.item_id &&
  !c.process_id &&
  !c.cost_head_id &&
  !c.description.trim() &&
  !c.specification.trim() &&
  !c.rate.trim();

const numOrNull = (v: string): number | null => {
  const t = v.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

/**
 * A stored or pulled line, as the screen's row. ONE mapping for the three doors
 * a line comes in by — opening a budget, pulling from the BOMs, re-splitting a
 * fabric process — so a column added to the line cannot reach one of them and
 * silently not the others. Every 0572/0573 field is optional here: a pulled line
 * that has no opinion on a field gets the same value a blank row does.
 */
type LineLike = {
  source: string;
  garment_order_id: string | null;
  item_id: string | null;
  description: string | null;
  qty: number | null;
  uom_id: string | null;
  rate: number | null;
  specification?: string | null;
  currency_code?: string | null;
  ex_rate?: number | null;
  is_foc?: boolean | null;
  is_import?: boolean | null;
  process_id?: string | null;
  basis?: string | null;
  combo?: string | null;
  rate_type?: string | null;
  no_of_pcs?: number | null;
  no_of_units?: number | null;
  style_ref_no?: string | null;
  component_id?: string | null;
  sub_category_id?: string | null;
  cost_head_id?: string | null;
  stage_id?: string | null;
  from_bom?: boolean | null;
  cmt_ops?: CmtOp[] | null;
};

const str = (v: number | null | undefined) => (v == null ? "" : String(v));

/**
 * SOURCES PRICED IN RUPEES ONLY — CMT and garment processes, both labour on
 * the garments, quoted by job workers in INR (the client's CMT and Garment
 * Processes blueprints carry no currency column). Their grids draw no Curr /
 * Ex Rate, so a line of these sources is held at INR everywhere a currency
 * could otherwise creep in: on load, on save and on Copy From.
 */
const INR_ONLY_SOURCES: ReadonlySet<string> = new Set(["cmt", "garment_process"]);

/**
 * RUPEES UNLESS IMPORTED (client 2026-09-23). CMT and garment processes are
 * INR by default, but an imported line — the Import switch, now on those
 * grids too — carries its own currency like any other. So the rule is not
 * "these sources are rupees" but "these sources are rupees unless the line
 * says Import".
 */
const rupeesOnly = (source: string, isImport: boolean | null | undefined) =>
  INR_ONLY_SOURCES.has(source) && !isImport;

const rowOf = (key: string, l: LineLike): CostRow => ({
  key,
  source: l.source,
  garment_order_id: l.garment_order_id,
  item_id: l.item_id,
  description: l.description ?? "",
  qty: str(l.qty),
  uom_id: l.uom_id,
  rate: str(l.rate),
  specification: l.specification ?? "",
  // An INR-only source opens in rupees even if an older save said otherwise.
  currency_code: rupeesOnly(l.source, l.is_import) ? "" : (l.currency_code ?? ""),
  ex_rate: rupeesOnly(l.source, l.is_import) ? "" : str(l.ex_rate),
  is_foc: !!l.is_foc,
  is_import: !!l.is_import,
  process_id: l.process_id ?? null,
  basis: (BUDGET_LINE_BASES as readonly string[]).includes(l.basis ?? "")
    ? (l.basis as BudgetLineBasis)
    : null,
  combo: l.combo ?? null,
  rate_type: l.rate_type === "flat" || l.rate_type === "percent" ? l.rate_type : "per_unit",
  no_of_pcs: str(l.no_of_pcs),
  no_of_units: str(l.no_of_units),
  style_ref_no: l.style_ref_no ?? null,
  component_id: l.component_id ?? null,
  sub_category_id: l.sub_category_id ?? null,
  cost_head_id: l.cost_head_id ?? null,
  stage_id: l.stage_id ?? null,
  from_bom: !!l.from_bom,
  scope: scopeOfLine(l),
  cmt_ops: cmtOpRowsOf(l.cmt_ops),
});

/** A Fabric Processes group — every line of one process on one order. The
 *  legacy `+` row is this GROUP, not a stored row (doc: "Phase 2"). */
// 0915: a sub-process is its own group (`mergeGroupKey`'s twin); a plain process keeps its old key.
const fabricGroupKey = (l: { garment_order_id: string | null; process_id?: string | null; sub_category_id?: string | null }) =>
  `${l.garment_order_id ?? ""}|${l.process_id ?? ""}${l.sub_category_id ? `|${l.sub_category_id}` : ""}`;

/** One row as the engine reads it — `figures.ts`'s mapping, the same one the
 *  submitted summary and the approved baseline are built with. */
const lineInput = (c: CostRow): BudgetLineInput => lineInputOf(c);

/**
 * Which rail row shows a line of this source.
 *
 * A PURCHASE OR PROCESS KIND IS A CARD INSIDE ITS SECTION, beside the grid —
 * the shape of Fabric BOM ▸ Manual's fabric list (client 2026-10-14: "ulla
 * table pakkatha la varanum"). On 2026-10-05 the kinds were `sub` rows on the
 * SECTIONS rail (screenshot 3260), because the `Tabs side` strip before that
 * fell back to a strip across the top on a narrow pane; this card list is
 * plain flex and never folds, so the rail now carries only Purchase Rates /
 * Process Rates, and `openKind` says which card is open. A jump to a line
 * opens its kind first (`openKindOf`), then lands in its section.
 */
const KIND_GROUP_OF: Record<string, "purchase" | "process"> = Object.fromEntries([
  ...PURCHASE_TABS.map((t) => [t.source, "purchase"] as const),
  ...PROCESS_TABS.map((t) => [t.source, "process"] as const),
]);
const sectionOfSource = (source: string): string =>
  PURCHASE_TABS.some((t) => t.source === source)
    ? "purchase"
    : PROCESS_TABS.some((t) => t.source === source)
      ? "process"
      : (BUDGET_SECTIONS.find((s) => (s.sources as readonly string[]).includes(source))?.key ?? "expense");

/**
 * EVERY TABLE OPENS WITH A ROW — one per SOURCE, because every source is its own
 * grid (a Purchase Rates or Process Rates tab, CMTs, Other Expenses / Incomes).
 *
 * It used to be one per SECTION, and only for a section holding a TYPED source,
 * so Purchase Rates, Process Rates and CMTs — all pulled from the BOMs — opened
 * as a bare header and "+ Add line" (user 2026-09-19, screenshot 2949: "every
 * table first row in closed state make it open"). Pulled describes where a line
 * USUALLY comes from, not a ban on typing one: each of those grids takes a
 * hand-added line, so each is a typing surface and AGENTS.md's default row
 * applies to it.
 *
 * `fabric_process` is the one exemption, and it is structural: its tab is a
 * fold list whose lines come only from the Fabric BOM's split (`hideAdd`,
 * `onAdd={() => false}`), so there is nothing a typed row could be.
 * default-row: exempt -- Fabric Processes cannot grow; its lines are the BOM split
 */
// Other Incomes is not a table on this screen any more (client, 2026-09-19).
const SEEDED_SOURCES: readonly BudgetSource[] = BUDGET_SOURCES.filter(
  (s) => s !== "fabric_process" && s !== "income",
);
const isSeeded = (source: string) => (SEEDED_SOURCES as readonly string[]).includes(source);

/** A new row of this source — the ONE factory the seed, "+ Add line" and the
 *  last-row refill all use. A garment step typed by hand is priced once per
 *  process (`basis` 'process', the Processwise grain); safe on a seeded row
 *  because `isBlankLine` never reads `basis`. */
const blankFor = (key: string, source: BudgetSource): CostRow => ({
  ...blankCost(key, source),
  ...(source === "garment_process" ? { basis: "process" as const } : {}),
});

/** A line's grain, in the legacy For column's words. `part` is a garment step
 *  done to a component (0573). */
const BASIS_LABELS: Record<BudgetLineBasis, string> = {
  process: "Processwise",
  fabric: "Fabricwise",
  color: "Colorwise",
  part: "Partwise",
};

type FabricGroup = {
  key: string;
  garment_order_id: string | null;
  process_id: string | null;
  /** 0915 — DYEING and DYEING [WITH BIOWASH] are two groups. */
  sub_category_id: string | null;
  lines: CostRow[];
};

const SECTION_ICONS: Record<BudgetSectionKey, LucideIcon> = {
  purchase: ShoppingCart,
  process: Factory,
  cmt: Scissors,
  expense: Receipt,
  income: HandCoins,
};

/**
 * A column plus WHEN its cell is mandatory, per row. `ChildGridColumn.required`
 * is one answer for the whole column, and two of these cells are mandatory only
 * for some rows: Rate is not on a free-of-cost line, and Ex Rate only once a
 * foreign currency is chosen. Read in ONE place — the row renderer below — which
 * draws the star and hands the same answer to the control's own `required`.
 */
type CostCol = ChildGridColumn<CostRow> & {
  requiredFor?: (r: CostRow) => boolean;
  /**
   * A cell that exists for SOME rows only. CMTs is the case: a pulled line is
   * bound to a style, and its Style / Article / SC No / Coordinate / Order Qty
   * cells describe that style; a hand-added line has no style and shows none
   * of them — rather than five dashes the operator would read as missing data.
   */
  showFor?: (r: CostRow) => boolean;
  /** The label for this row, where the column's header does not fit it — the
   *  hand-added CMT line's first cell is its Description, not a Style Ref No. */
  labelFor?: (r: CostRow) => string;
};

/**
 * A cost grid's per-ROW rules, applied once to its column list.
 *
 * `requiredFor` — a cell mandatory for SOME rows (Rate, not on a FOC line;
 * Ex Rate, only in a foreign currency). The column declares `required` so the
 * TABLE header draws its star, and the cell restates the ROW's answer in its
 * own `RequiredScope`, which overrides the column's — context resolves to the
 * nearest provider. Without the inner scope the column's `required` would hold
 * the cursor on every seeded blank row.
 *
 * `showFor` — a cell that exists for some rows only renders nothing on the
 * others, so a table column stays aligned with an empty cell.
 *
 * Every cost grid's `…Columns` array is `withRowRules([...])`, so the list
 * `check:grid-budget` measures is the list the grid renders.
 */
function withRowRules(columns: CostCol[]): CostCol[] {
  return columns.map((c) => {
    const requiredFor = c.requiredFor;
    const showFor = c.showFor;
    if (!requiredFor && !showFor) return c;
    return {
      ...c,
      required: requiredFor ? true : c.required,
      cell: (r: CostRow, i: number) =>
        showFor && !showFor(r) ? null : requiredFor ? (
          <RequiredScope required={requiredFor(r)} label={c.header}>
            {c.cell(r, i)}
          </RequiredScope>
        ) : (
          c.cell(r, i)
        ),
    };
  });
}

/**
 * EVERY cost grid's stacked row, below its `tableFrom` — the labels and cells
 * read off the SAME columns the table draws, never retyped beside them.
 *
 * THE CARD KEEPS THE TABLE'S WIDTHS. Each cell is a `Field` at the step its
 * column declared (`fieldWidthStep(c.width)`), in a wrapping `FieldRow` — so
 * a row that is one 1,144px line as a table is the same thirteen boxes folded
 * onto two lines as a card, and Reqd is still 88px wide in both. It was a
 * `FieldGrid` of `size="sm"` cells before (user 2026-09-21, "field width
 * issue in budget all the tab"): a QUARTER of the pane each, so under the
 * threshold every four-digit box grew to ~280px and a line of thirteen stood
 * four rows tall. `raagam-screen-layout`: width by the kind of value, and
 * `FieldGrid` is legacy for new code. `align="start"` because a cell's error
 * renders UNDER its control (`errNode`), and bottom alignment would lift that
 * box out of the row the moment a rate is refused.
 *
 * `required` IS DECLARED TWICE, as AGENTS.md requires of a grid that renders
 * its own row: the `Field` draws the star from `requiredFor(row)`, and the cell
 * carries its own `RequiredScope` from `withRowRules`, so the hold is on the
 * control. This one function is every cost grid's `renderMobileRow`, which is
 * why the `grid-required-mobile` exemption below names it.
 */
// grid-required-mobile: exempt -- every cost grid's renderMobileRow is costCard(), which declares `required` on each Field from requiredFor(row), and withRowRules() gives each such cell its own RequiredScope, so the star and the hold come from one declaration
function costCard(columns: CostCol[], row: CostRow, i: number) {
  return (
    <FieldRow align="start" gap="tight">
      {columns.map((c, ci) =>
        c.showFor && !c.showFor(row) ? null : (
          <Field
            key={ci}
            label={c.labelFor ? c.labelFor(row) : c.header}
            /* The grid's blank end row (`tailRow`) holds nothing — `ChildGrid`
               releases its table cells; a row rendered here releases its own. */
            required={c.requiredFor ? c.requiredFor(row) : c.required && !isBlankLine(row)}
            w={fieldWidthStep(c.width) ?? "hug"}
          >
            {c.cell(row, i)}
          </Field>
        ),
      )}
    </FieldRow>
  );
}

/**
 * A SEEDED ROW HOLDS NOTHING until something is typed on it. The Rate and Qty
 * holds exist to finish a line the operator STARTED; on an untouched blank row
 * in Other Incomes they would cage the operator in a section they had no reason
 * to fill (AGENTS.md: "a seeded row's cells are marked `required` only where the
 * record truly needs a line").
 *
 * A FLAT line needs no quantity: its rate IS the charge (0573), so a blank Reqd
 * there is not an unfinished line.
 */
const qtyRequired = (r: CostRow) => r.rate_type === "per_unit" && !isBlankLine(r);
const rateRequired = (r: CostRow) => !r.is_foc && !isBlankLine(r);
const exRateRequired = (r: CostRow) => !!r.currency_code && !isBlankLine(r);

export function BudgetScreen({
  budgets,
  data,
  perms,
  masterPerms,
  openId = null,
  openLine = null,
  openField = null,
  embed = null,
  overrideState = null,
}: {
  /** Every budget's HEADER (2026-12-01, `listOrderBudgetHeads`): `lines` is always
   *  EMPTY and each revision holds only its id and number. Never read lines or a
   *  revision's contents from here — the open budget is read whole by `openExisting`. */
  budgets: OrderBudget[];
  data: BudgetFormData;
  perms: Perms;
  /** The head pickers add and rename `config_lookups` rows — MASTER data. */
  masterPerms: { canCreate: boolean; canEdit: boolean };
  /** A budget to open in the editor on arrival (`/orders/budgets?budget=<id>`,
   *  from the Approval queue's Edit icon). Read once, on mount. */
  openId?: string | null;
  /** `&line=<budgetLineKey>&field=<field>` — the Manual Entry Needed jump
   *  (0619): the editor opens on `openId` and lands on that line's cell. */
  openLine?: string | null;
  openField?: string | null;
  /** EMBEDDED in an amendment — open this budget (`id`), hide the queue, return on close. */
  embed?: EmbedTarget | null;
  /** The caller's live PERMISSION-OVERRIDE keys (0653) — null without one. With
   *  an Order Budget key, an APPROVED budget opens editable in override mode. */
  overrideState?: OverrideEditState | null;
}) {
  const router = useRouter();
  const { success, error: toastError, toast } = useToast();
  const [isPending, start] = useTransition();
  /* PERMISSION OVERRIDE (0653) — the "Commit Changes (Override)" dialog. */
  const overrideCommit = useOverrideCommit();

  const [mode, setMode] = useState<"list" | "edit">("list");
  const [editId, setEditId] = useState<string | null>(null);
  const [editCode, setEditCode] = useState<string | null>(null);
  const [status, setStatus] = useState<BudgetStatus>("draft");
  /** 0916 — the approver's reason on a confirmed order's budget sent back to REVISE (a draft that
   *  carries a decision remark; "Send back to draft" clears it, so nothing else looks like this). */
  const [reviseNote, setReviseNote] = useState<string | null>(null);
  /**
   * THE AMENDMENT THIS BUDGET IS REVISED UNDER, when it did NOT pick Order
   * Budget (0619, `lib/orders/budget/amendment-scope.ts`): its approved lines,
   * so the budget's own heads and every approved rate render read-only. Null
   * when nothing restricts the budget. The save action is the guard; this is
   * the courtesy that stops the operator typing into a cell Save will refuse.
   */
  const [amendScope, setAmendScope] = useState<{ entryNo: string | null; baselineLines: BudgetScopeLine[] } | null>(null);
  const amendSeq = useRef(0);
  /** A pending Manual Entry Needed jump — landed once the rows it names exist. */
  const pendingJump = useRef<{ line: string; field: string } | null>(null);
  const [form, setForm] = useState<Form>(BLANK);
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [costs, setCosts] = useState<CostRow[]>([]);
  const [dirty, setDirty] = useState(false);
  /** Which Fabric Processes group is unfolded — `ProcessFoldList`'s `openKey`,
   *  owned here. `null` on every open: sections start closed (client
   *  2026-08-19). */
  const [fabricOpenKey, setFabricOpenKey] = useState<string | null>(null);
  /** The kind open inside Purchase Rates / Process Rates — the card list beside
   *  the grid (client 2026-10-14, "like Fabric BOM ▸ Manual"). */
  const [openKind, setOpenKind] = useState<Record<string, string>>(() => ({
    purchase: PURCHASE_TABS[0].source,
    process: PROCESS_TABS[0].source,
  }));
  /* EMPTY KINDS ARE HIDDEN (client 2026-11-25): a Yarn / Fabric / Accessories /
     process kind with no line on this budget draws no card. This is the
     operator asking to see them again, per section, to add a line by hand. */
  const [showEmptyKinds, setShowEmptyKinds] = useState<Record<string, boolean>>({});
  /** Open the card a line of this source lives on, before jumping to it. */
  const openKindOf = (source: string) => {
    const g = KIND_GROUP_OF[source];
    if (g) setOpenKind((m) => (m[g] === source ? m : { ...m, [g]: source }));
  };
  /**
   * The fabric-process breakdown, fetched the first time a group's For is
   * changed and kept for the rest of the session on THESE orders. Keyed by the
   * order ids it was asked for, so a budget whose order list changed asks again
   * rather than splitting from another group's fabrics.
   */
  const [fabricBreakdown, setFabricBreakdown] = useState<{
    orderKey: string;
    groups: FabricBreakdownGroup[];
    refusals: string[];
  } | null>(null);
  const [copyOpen, setCopyOpen] = useState(false);
  const [copyOrigin, setCopyOrigin] = useState<DOMRect | null>(null);
  /** The CMT line whose [Breakup] sheet is open, and the button it grew from. */
  const [breakupKey, setBreakupKey] = useState<string | null>(null);
  const [breakupOrigin, setBreakupOrigin] = useState<DOMRect | null>(null);
  /** The Amendment Protocol's sheet, and the button it grew from. */
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopenOrigin, setReopenOrigin] = useState<DOMRect | null>(null);
  /**
   * WHEN A ROW'S WARNINGS SHOW (Phase 7): once THAT row has been edited in this
   * session, or once a Save / Submit has been attempted. A freshly pulled budget
   * is full of lines nobody has priced yet, and opening it as a wall of red
   * would say "wrong" about work that has not been started. Screen state only.
   */
  const [touched, setTouched] = useState<ReadonlySet<string>>(() => new Set());
  const [saveAttempted, setSaveAttempted] = useState(false);
  /** A per-row sentence with no engine behind it — the scope's refused Cut Qty
   *  after a Type is picked (`rescope`) — shown under that row's Qty. */
  const [rowNotes, setRowNotes] = useState<Readonly<Record<string, string>>>({});
  /** A Fabric Processes group's note from its last re-split — shown under
   *  that group's For select, the field that asked for it. */
  const [foldNotes, setFoldNotes] = useState<Readonly<Record<string, string>>>({});
  /** Pulled lines the BOM no longer has, found by the last refresh (0591).
   *  Kept on screen with a note under Reqd and the only pulled rows that may
   *  be removed. Submit waits until none are left. */
  const [staleKeys, setStaleKeys] = useState<ReadonlySet<string>>(() => new Set());
  /** Size-wise rate switches the operator set, by group id. Unset = derived:
   *  Yes only while the sizes' rates differ (`sizeFoldRows`). */
  const [sizeWise, setSizeWise] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  /** Which open the automatic BOM refresh belongs to. A late answer about the
   *  budget opened before this one is dropped, never applied to this one. */
  const driftSeq = useRef(0);
  /** Every other budget's priced lines, newest first, for the "last ₹ …"
   *  hint under a blank Rate (`lastRateFor`). Fetched once per open; a late
   *  answer for an earlier open is dropped, as the BOM refresh's is. */
  const [rateHistory, setRateHistory] = useState<RateHistoryBudget[]>([]);
  const historySeq = useRef(0);
  const fetchRateHistory = (excludeId: string | null) => {
    const seq = ++historySeq.current;
    setRateHistory([]);
    loadRateHistory(excludeId).then((res) => {
      if (seq !== historySeq.current) return;
      if (res.ok) setRateHistory(res.budgets);
      else console.warn(res.error);
    });
  };

  /** THE APPROVED SAMPLES' RATES (spec 2026-11-16) for the orders on this
   *  budget — what a BLANK rate is defaulted from and what the "from sample"
   *  marker compares against (`lib/orders/sample-link/rates.ts`). Fetched with
   *  each BOM pull; a late answer for an earlier open is dropped. */
  const [sampleRates, setSampleRates] = useState<SampleRateIndex>(EMPTY_SAMPLE_RATES);

  useUnsavedGuard(dirty || isPending);
  /* OPEN ONE BUDGET FROM A LINK — `?open=<budget id>` (0616, the Amendment
     Entry page's "Open budget"). Above every early return, like every hook. */
  /* LAND IN THE RECORD, NOT ON THE LIST (user 2026-11-17, same fix as Order
     Entry — see `landing` in garment-order-screen.tsx). A `?open=` link painted
     the list and the sidebar menu first, because `useOpenIntent` opens from an
     effect. While the record is on its way the list is hidden and the sidebar
     held down; cleared in the same render that opens the editor, whose own
     `useEditorPresence` takes over in that commit. Server half:
     `OPENS_FULL_EDITOR` in lib/editor-presence.ts. */
  const openParams = useSearchParams();
  /* `?open=order:<garment order id>` is a budget STARTED for that order and
     not saved yet ("Start budget" on a card). Without it the tab could only
     remember a saved budget, so leaving a new one and coming back through the
     menu showed the list (user 2026-11-17, "order entry reference eduthu …
     budgeting"). It re-runs the same Start budget — the lines are pulled from
     the BOMs again, which is what Start budget does anyway. */
  const ORDER_PREFIX = "order:";
  const canOpen = (id: string) =>
    id.startsWith(ORDER_PREFIX)
      ? data.orders.some((o) => o.id === id.slice(ORDER_PREFIX.length))
      : budgets.some((x) => x.id === id);
  const [landing, setLanding] = useState(() => {
    const id = openParams.get("open");
    return !embed && !!id && canOpen(id);
  });
  useEditorPresence(landing);
  /* A BUDGET ON ITS WAY (2026-12-01). The page now carries every budget's HEADER only
     (`listOrderBudgetHeads`); the one opened is read whole when it opens
     (`loadOrderBudget`), and meanwhile the page shows "Opening the record…" rather than
     a list that does nothing. `openSeq` drops a slow answer already clicked past.
     Above every early return. */
  const [openingBudget, setOpeningBudget] = useState(false);
  useRecordLanding(openingBudget);
  const openSeq = useRef(0);
  /** The OPEN budget's revision history, from its whole read — the header list carries
   *  only revision ids and numbers. Keyed to the budget it belongs to, so another
   *  budget's history can never show under this one. */
  const [openedRevisions, setOpenedRevisions] = useState<{ id: string; revisions: OrderBudget["revisions"] } | null>(null);
  useOpenIntent((id) => {
    if (id.startsWith(ORDER_PREFIX)) {
      const o = data.orders.find((x) => x.id === id.slice(ORDER_PREFIX.length));
      if (o) openForOrder(o);
    } else {
      openExisting(id);
    }
    setLanding(false);
  });
  // The top-navigation tab reopens THIS budget, not the list (user 2026-10-09)
  // — a saved one by its id, a new one by the order it was started for.
  const tabPath = usePathname();
  const startedFor = orders.length === 1 ? orders[0].garment_order_id : null;
  useTabResume(
    tabPath,
    mode !== "edit" ? null : editId ? `?open=${editId}` : startedFor ? `?open=${ORDER_PREFIX}${startedFor}` : null,
  );
  /* EMBEDDED IN THE AMENDMENT WORKSPACE (2026-09-23) — with the Manual Entry
     Needed jump (`openLine` / `openField`) landed after the rows arrive. */
  useEmbeddedEditor({
    embed,
    mode,
    open: (budgetId) => {
      pendingJump.current = openLine ? { line: openLine, field: openField ?? "rate" } : null;
      openExisting(budgetId);
    },
  });

  /* OPEN-ON-ARRIVAL. Keyed on the id, NOT run once on mount: the Approval
     queue reaches here by `router.push`, and when this page is already in
     the client cache Next re-renders it with new props rather than
     remounting it, so a mount-only effect never saw the id (2026-09-22,
     "edit button work aagamattikuthu"). `openExisting` is the SAME handler a
     click runs, and the param is then dropped from the address so a reload
     lands on the list, not back in the editor the operator just closed —
     which also returns `openId` to null, so the next Edit is a fresh change.
     An unknown id opens nothing. */
  useEffect(() => {
    if (!openId) return;
    pendingJump.current = openLine ? { line: openLine, field: openField ?? "rate" } : null;
    openExisting(openId);
    router.replace("/orders/budgets");
    // `openExisting` is re-created every render; the id is the only trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId]);

  const shellRef = useRef<MasterFullScreenHandle>(null);
  /* THE JUMP LANDS AFTER THE ROWS DO: `openExisting` sets them, and this runs
     on the render that shows them. `landPendingJump` is a plain function
     declared further down; the effect only calls it after render. */
  useEffect(() => {
    if (pendingJump.current && mode === "edit") landPendingJump();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, costs]);

  /* UNASSIGNED STOCK (client 2026-11-20, No. 28) — General stock on hand for the items on the
     Yarn / Fabric / Accessories Purchases grids, read whenever that item set changes. Advisory only:
     `lib/orders/budget/free-stock.ts` says why the costed Reqd is never reduced. A failed read is
     shown as such (`freeStockError`), never as "no free stock". */
  const [freeStockRead, setFreeStockRead] = useState<{ items: string; pools: FreeStockPool[]; error: string | null } | null>(null);
  const freeStockItems = [
    ...new Set(costs.filter((c) => FREE_STOCK_SOURCES.has(c.source) && c.item_id).map((c) => c.item_id as string)),
  ]
    .sort()
    .join(",");
  useEffect(() => {
    if (mode !== "edit" || !freeStockItems) return;
    let live = true;
    loadFreeStock(freeStockItems.split(",")).then((res) => {
      if (live) setFreeStockRead({ items: freeStockItems, pools: res.ok ? res.pools : [], error: res.ok ? null : res.error });
    });
    return () => {
      live = false;
    };
  }, [mode, freeStockItems]);
  // Only the answer about THIS item set counts — a stale one (another budget, an older grid) is ignored.
  const freeStockCurrent = mode === "edit" && freeStockRead?.items === freeStockItems ? freeStockRead : null;
  const freeStock = freeStockCurrent?.pools ?? [];
  const freeStockError = freeStockCurrent?.error ?? null;
  /** Line key → its share of the free stock, served in grid order so one pool is never counted twice. */
  const freeCover = allocateFreeStock(costs, freeStock);
  const keySeq = useRef(0);
  const newKey = () => `k${keySeq.current++}`;

  const set = (patch: Partial<Form>) => {
    setForm((f) => ({ ...f, ...patch }));
    setDirty(true);
  };
  const mutOrders = (fn: (xs: OrderRow[]) => OrderRow[]) => {
    setOrders(fn);
    setDirty(true);
  };
  const mutCosts = (fn: (xs: CostRow[]) => CostRow[]) => {
    setCosts(fn);
    setDirty(true);
  };
  /** Every cell edit comes through here, so this is where a row becomes
   *  "edited" (see `touched`) — and where a typed Qty retires the row's note. */
  const touch = (key: string) =>
    setTouched((t) => (t.has(key) ? t : new Set(t).add(key)));
  const setCost = (key: string, patch: Partial<CostRow>) => {
    /* A SIZE GROUP'S ROW IS EVERY SIZE AT ONCE (Size-wise rate No): the edit
       lands on each member line, which is what is saved and what Raise PO
       reads. `sizeFolds` is declared further down; this runs only on an event. */
    if (key.startsWith(SIZE_GROUP)) {
      for (const k of sizeFolds.byId.get(key.slice(SIZE_GROUP.length))?.map((m) => m.key) ?? []) {
        applyCost(k, patch);
      }
      return;
    }
    /* A size typed on its own row LATCHES Size-wise on: left derived, typing the
       last size equal to the rest would fold the rows away under the cursor. */
    const gid = sizeFolds.idOf.get(key);
    if (gid && sizeFolds.byId.has(gid)) setSizeWise((m) => (m.has(gid) ? m : new Map(m).set(gid, true)));
    applyCost(key, patch);
  };
  const applyCost = (key: string, patch: Partial<CostRow>) => {
    touch(key);
    if ("qty" in patch) {
      setRowNotes((n) => {
        if (!(key in n)) return n;
        const next = { ...n };
        delete next[key];
        return next;
      });
    }
    mutCosts((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  };

  /** A budget stops being the operator's once it is submitted. Mirrors
   *  `assertEditable` in the actions — the screen closes the door and the server
   *  is what actually holds it. */
  /* PERMISSION OVERRIDE (0653): an APPROVED budget the caller holds a live
     Order Budget key for is editable in place — it stays approved, no MD
     (R-6). A plain const; `assertEditable` on the server is what holds it. */
  const budgetOverride =
    editId && status === "approved"
      ? areaOverride(overrideState, "budget", orders.find((o) => o.garment_order_id)?.garment_order_id)
      : null;
  const editable = status === "draft" || status === "rejected" || !!budgetOverride;
  /**
   * THE BOM'S CELLS ON A PULLED LINE ARE READ-ONLY (user 2026-09-19: "the
   * merchandiser's role is strictly to input the unit rates"). Item,
   * description, Reqd, unit, stage, colour and process are the BOM's answer;
   * re-typing one would be a second answer the next refresh overwrites. Rate,
   * currency, exchange rate, rate type, Brand / Spec and the CMT breakup stay
   * the operator's. A line typed by hand is never locked. A read-only box also
   * leaves the Tab path and never holds the cursor (AGENTS.md).
   */
  const bomLocked = (r: CostRow) => !editable || r.from_bom;
  /**
   * THE ORDER BUDGET MODULE RULE (0619). Without Order Budget picked, the
   * budget's own sections (Expenses, CMT) are fixed — `LockScope` below, which
   * also takes their "+ Add" and ✕ away — and a line the APPROVED version
   * priced keeps its rate and its terms. A line it did not price stays open:
   * that is the Manual Entry Needed cell. A plain const, not a memo — one pass
   * over the approved lines (AGENTS.md, hooks above every early return).
   */
  const scopeIx = amendScope ? budgetBaselineIndex(amendScope.baselineLines) : null;
  const ownLocked = !editable || !!scopeIx;
  const rateLock = (r: CostRow) =>
    !editable || (!!scopeIx && rateLockedByAmendment(scopeIx, r as unknown as BudgetScopeLine));

  const pickedOrders = orders.filter((o) => o.garment_order_id);

  const orderById = useMemo(
    () => new Map(data.orders.map((o) => [o.id, o] as const)),
    [data.orders],
  );

  /** One past the highest serial Entry No on the list (0593) — see the
   *  Entry No field for why it is only a prediction. */
  const nextEntryNo = String(
    budgets.reduce((m, b) => (b.code && /^\d+$/.test(b.code) ? Math.max(m, Number(b.code)) : m), 0) + 1,
  );

  /** Orders this budget holds that the gate refuses — said under the grid. */
  const heldUnready = pickedOrders
    .map((o) => orderById.get(o.garment_order_id as string))
    .filter((o): o is BudgetableOrder => !!o && !!o.bom_refusal);

  const pickedFacts = pickedOrders
    .map((o) => orderById.get(o.garment_order_id as string))
    .filter(Boolean) as BudgetableOrder[];

  /**
   * THE ENGINE'S INPUTS, ASSEMBLED BY `figures.ts` — the one place they are
   * built. `submitBudget` stores the KPIs the approver approves against and the
   * Amendment Protocol freezes the approved baseline from that same file, so the
   * screen reading it too is what keeps "the figures the merchandiser saw" and
   * "the figures the MD approved" one set of numbers.
   */
  const orderInputs = orderInputsOf(pickedFacts);
  /** INR gross sales of a line's scope — what a percent line is a percentage
   *  of. No per-style sales exist, so a Style Wise percentage refuses (the
   *  engine's sentence), never a guessed share. */
  const salesBase = salesBaseOf(orderInputs);
  /** One line's amount — the ONE call every cell, band and group sum makes. */
  const amountOf = (r: CostRow) => lineAmount(lineInput(r), salesBase);

  // ---- a warning sits under ITS field (Phase 7) ---------------------------
  //
  // The engine names the field a refusal is about (`lineProblem`), so each
  // message renders under that field's control — never in the Amount column,
  // a toast or a `title`. `components/ui/field.tsx` ▸ `FieldError` has the rule.

  /** Whether this row's warnings are on screen — see `touched`. A seeded blank
   *  row never is. */
  const shown = (r: CostRow) => !isBlankLine(r) && (saveAttempted || touched.has(r.key));
  /** The id a row's control for `field` carries — what a blocked Save lands on. */
  const cellId = (r: Pick<CostRow, "key">, field: string) => `bl-${r.key}-${field}`;
  /** The row's message for one field, or null. */
  const fieldProblem = (r: CostRow, field: LineField): string | null => {
    if (field === "qty" && rowNotes[r.key]) return rowNotes[r.key];
    if (!shown(r)) return null;
    const p = lineProblem(lineInput(r), salesBase);
    return p && p.field === field ? p.message : null;
  };
  /** The control's half: its id, and `aria-invalid` / `aria-describedby` while
   *  its field has a message. */
  const errProps = (r: CostRow, field: LineField) =>
    fieldProblem(r, field)
      ? { id: cellId(r, field), "aria-invalid": true, "aria-describedby": `${cellId(r, field)}-error` }
      : { id: cellId(r, field) };
  /** The message's half, directly under the control. */
  const errNode = (r: CostRow, field: LineField) => (
    <FieldError id={`${cellId(r, field)}-error`}>{fieldProblem(r, field)}</FieldError>
  );
  /** Σ the orders' Cut Qty, or the first refusal — never a part-sum. */
  const groupCutQty = groupCutQtyOf(pickedFacts);

  // ---- opening -------------------------------------------------------------

  /**
   * One blank row for each TABLE that has no line yet (`SEEDED_SOURCES`) —
   * seeded into STATE here, never by `ChildGrid`'s `seedRow`. That prop seeds by
   * calling `onAdd`, and `onAdd` here sets `dirty`: every budget would open
   * reading "Unsaved changes" and hold off the silent auto-reload on work nobody
   * touched. Run on EVERY open, because this editor does not remount between
   * records and a `useState` initialiser would seed only the first.
   */
  /**
   * A BLANK ROW, WITH THE ONE UNIT THE FACTORY CAN KNOW. A garment step is
   * counted in pieces (`orderUnitOf` says why that is not "always"), so a
   * typed Garment Processes line starts as PCS rather than asking — the same
   * reason `blankCost` puts a visible 1 in Qty. Safe for the same reason too:
   * `isBlankLine` never reads `uom_id`, so an untouched seeded row is still
   * dropped on save. Every other source gets its unit from the item it picks
   * (`unitForItem`).
   *
   * OTHER EXPENSES TOO, since its UOM column was removed (client 2026-09-23,
   * screenshot 3033). A "Per Pcs" expense is counted in pieces by definition —
   * its Qty is the Cut Qty, fetched — so the unit is not a question to ask;
   * it is stamped, and the Budget Statement's "(3116 PCS @ 15)" still reads.
   */
  const pcsUomId = data.uoms.find((u) => (u.code ?? "").toUpperCase() === "PCS")?.id ?? null;
  const blankRow = (source: BudgetSource): CostRow => {
    const r = blankFor(newKey(), source);
    return (source === "garment_process" || source === "expense") && pcsUomId ? { ...r, uom_id: pcsUomId } : r;
  };

  function withSeededRows(lines: CostRow[]): CostRow[] {
    const seeded = [...lines];
    for (const src of SEEDED_SOURCES) {
      if (!lines.some((l) => l.source === src)) seeded.push(blankRow(src));
    }
    return seeded;
  }

  function openNew() {
    setEditId(null);
    setEditCode(null);
    setStatus("draft");
    setReviseNote(null);
    setForm(BLANK());
    setOrders([{ key: newKey(), garment_order_id: null }]);
    setCosts(withSeededRows([]));
    setFabricOpenKey(null);
    setBreakupKey(null);
    setTouched(new Set());
    setSaveAttempted(false);
    setRowNotes({});
    setFoldNotes({});
    setStaleKeys(new Set());
    setSizeWise(new Map());
    driftSeq.current++;
    setSampleRates(EMPTY_SAMPLE_RATES);
    fetchRateHistory(null);
    amendSeq.current++;
    setAmendScope(null);
    setDirty(false);
    setMode("edit");
  }

  /**
   * READ ONE BUDGET WHOLE, THEN OPEN IT (2026-12-01). `budgets` holds headers only (no
   * cost lines), so the budget is read here. An id the header list does not hold opens
   * nothing, exactly as before; a failed or missing read says so and opens nothing —
   * never an empty grid that a Save would write back over the stored lines.
   */
  function openExisting(id: string) {
    if (!budgets.some((x) => x.id === id)) return;
    const seq = ++openSeq.current;
    setOpeningBudget(true);
    loadOrderBudget(id)
      .then((r) => {
        if (seq !== openSeq.current) return;
        setOpeningBudget(false);
        if (!r.ok) toastError(r.error);
        else if (r.budget) openLoaded(r.budget);
        else toastError("This budget could not be found. It may have been deleted — refresh the page.");
      })
      .catch(() => {
        if (seq !== openSeq.current) return;
        setOpeningBudget(false);
        toastError("This budget didn't load. Check the connection and try again.");
      });
  }

  /** Fill the editor from a budget already read whole (`openExisting`). */
  function openLoaded(b: OrderBudget) {
    setOpenedRevisions({ id: b.id, revisions: b.revisions ?? [] });
    setEditId(b.id);
    setEditCode(b.code);
    setStatus(b.status);
    setReviseNote(b.status === "draft" && b.decision_remark?.trim() ? b.decision_remark.trim() : null);
    setForm({
      budget_date: b.budget_date,
      description: b.description ?? "",
    });
    setOrders(
      (b.orders ?? []).map((o) => ({ key: newKey(), garment_order_id: o.garment_order_id })),
    );
    const rows = withSeededRows((b.lines ?? []).map((l) => rowOf(newKey(), l)));
    setCosts(rows);
    setFabricOpenKey(null);
    setBreakupKey(null);
    setTouched(new Set());
    setSaveAttempted(false);
    setRowNotes({});
    setFoldNotes({});
    setStaleKeys(new Set());
    setSizeWise(new Map());
    driftSeq.current++;
    setSampleRates(EMPTY_SAMPLE_RATES);
    fetchRateHistory(b.id);
    setDirty(false);
    /* A SAVED DRAFT IS BROUGHT INTO STEP WITH ITS BOMs AS IT OPENS — no button
       (user 2026-11-05: "remove that refresh from bom, make it automatic"). A
       pulled quantity is read-only, so the refresh was never a choice, only a
       step the operator could forget, and `submitBudget` refused them for it.
       An approved or submitted budget is frozen (0576) and is not touched. */
    if (b.status === "draft" || b.status === "rejected") {
      refreshFromBoms(
        (b.orders ?? []).map((o) => o.garment_order_id),
        "open",
        rows,
        // The OPENED budget's own status. `budgetOverride` is not read here:
        // in this click it is still the previous budget's.
        b.status === "draft" || b.status === "rejected",
      );
    }
    /* THE ORDER BUDGET MODULE RULE (0619) — asked on every open of an
       editable budget; a late answer for an earlier open is dropped. */
    const seq = ++amendSeq.current;
    setAmendScope(null);
    if (b.status === "draft" || b.status === "rejected") {
      loadBudgetAmendmentScope((b.orders ?? []).map((o) => o.garment_order_id)).then((res) => {
        if (seq !== amendSeq.current) return;
        if (res.ok) setAmendScope(res.scope);
        else toastError(res.error);
      });
    }
    setMode("edit");
  }

  /**
   * A QUEUE CARD WAS OPENED. An order already in a budget opens THAT budget; one
   * that is not starts a new budget with the order picked and its lines pulled,
   * exactly as picking it in the Orders grid would (`pickOrder`).
   */
  function openForOrder(o: BudgetableOrder) {
    if (o.in_budget && budgets.some((b) => b.id === o.in_budget?.id)) {
      openExisting(o.in_budget.id);
      return;
    }
    if (!perms.canCreate) {
      toastError("You do not have permission to create a budget");
      return;
    }
    openNew();
    setOrders([{ key: newKey(), garment_order_id: o.id }]);
    // A new budget is a draft: it takes rates, whatever was open before.
    refreshFromBoms([o.id], "pick", [], true);
  }


  // ---- pulling the BOM costs ----------------------------------------------

  /** A row as `mergePulled` reads it — the screen's strings as numbers. */
  const heldOf = (c: CostRow) => ({ ...c, qty: numOrNull(c.qty) });

  /** The operator's half of a line — what a refresh never touches. Everything
   *  else on a pulled line is the BOM's (`bomLocked`). */
  const operatorFacts = (c: CostRow): Partial<CostRow> => ({
    rate: c.rate,
    specification: c.specification,
    currency_code: c.currency_code,
    ex_rate: c.ex_rate,
    rate_type: c.rate_type,
    no_of_pcs: c.no_of_pcs,
    no_of_units: c.no_of_units,
    scope: c.scope,
    cmt_ops: c.cmt_ops,
    is_foc: c.is_foc,
    is_import: c.is_import,
  });

  /** Every table keeps a row (AGENTS.md default rows) — after lines leave. */
  const reseeded = (xs: CostRow[]) => {
    const out = [...xs];
    for (const src of SEEDED_SOURCES) {
      if (!out.some((x) => x.source === src)) out.push(blankRow(src));
    }
    return out;
  };

  /**
   * FILL AND REFRESH FROM THE BOMs — one path for picking an order and for the
   * open of a saved draft (0591; automatic since 2026-11-05).
   *
   * It used to only ADD lines not already here. That was right while a pulled
   * quantity could be retyped; now it is read-only (`bomLocked`), so a refresh
   * that could not UPDATE would leave the operator holding a stale quantity with
   * no way to fix it. `mergePulled` (lib/orders/budget/pull-merge.ts) is the
   * rule, and `submitBudget` runs the same rule against the stored lines:
   *
   * - a matched line takes the BOM's facts and keeps its rate and terms;
   * - a new BOM line is added, and a seeded blank row in that table makes way;
   * - a pulled line the BOM no longer has is FLAGGED (a note under Reqd, its ✕
   *   back), never silently dropped;
   * - a Fabric Processes group whose kilograms moved is re-fitted AT THE GRAIN IT
   *   HOLDS — a colour-wise split stays colour-wise. Its rates carry by line
   *   where the line still exists, else only when the group had one rate.
   *
   * `ids` scopes it: picking one order refreshes that order's lines only.
   *
   * `base` is the rows to merge against when they are not yet in state. A new
   * budget opened from a queue card passes `[]`, because `costs` in this
   * closure is still the PREVIOUS budget's. Merged against those, its lines for
   * the same order would read as "already here" and never be added.
   */
  function refreshFromBoms(
    ids: readonly string[],
    why: "pick" | "open",
    base?: readonly CostRow[],
    /** Whether the budget being FILLED takes rates — see `sampleOpen`. Passed
     *  by the two openers, whose render still shows the previous budget. */
    canEdit: boolean = editable,
  ) {
    if (ids.length === 0) return;
    const pool = base ?? costs;
    const seq = why === "open" ? driftSeq.current : null;
    start(async () => {
      const res = await loadCostLines([...ids]);
      // Another budget was opened meanwhile — this answer is not about it.
      if (seq != null && seq !== driftSeq.current) return;
      if (!res.ok) {
        toastError(res.error);
        return;
      }
      /* THE SAMPLE'S RATES, asked about the items and processes this pull
         names. A failure costs the defaults, never the pull (logged). */
      const refRows = [...pool, ...res.lines];
      const sr = await loadSampleRates([...ids], {
        itemIds: refRows.map((l) => l.item_id).filter((v): v is string => !!v),
        processIds: refRows.map((l) => l.process_id).filter((v): v is string => !!v),
      });
      if (seq != null && seq !== driftSeq.current) return;
      if (!sr.ok) console.warn(sr.error);
      /* A fresh open starts a fresh index (`base` is passed exactly then):
         this closure's `sampleRates` is the previous budget's, as `costs` is. */
      const priorIx = base ? EMPTY_SAMPLE_RATES : sampleRates;
      const sampleIx = sr.ok ? mergeSampleRates(priorIx, sr.index) : priorIx;
      if (sr.ok) setSampleRates(sampleIx);

      const scope = new Set(ids);
      const held = pool.filter(
        (c) =>
          c.garment_order_id &&
          scope.has(c.garment_order_id) &&
          PULLED_SOURCES.has(c.source as BudgetSource),
      );
      const plan = mergePulled(held.map(heldOf), res.lines);

      /* A RE-FIT AT A GRAIN OTHER THAN FABRIC needs the breakdown, fetched
         FRESH: the cached one (`fabricBreakdown`) predates the BOM change this
         refresh is answering. */
      const needsBreakdown = plan.refit.some((g) => g.basis && g.basis !== "fabric");
      let breakdown: FabricBreakdownGroup[] = [];
      if (needsBreakdown) {
        const bd = await loadFabricProcessBreakdown([...ids]);
        if (!bd.ok) {
          toastError(bd.error);
          return;
        }
        breakdown = bd.groups;
      }
      // Whatever was cached is older than this answer.
      setFabricBreakdown(null);

      const groupRows = (groupKey: string) =>
        pool.filter((c) => c.source === "fabric_process" && fabricGroupKey(c) === groupKey);
      const refits = new Map<string, CostRow[]>();
      let refitNotes = 0;
      for (const g of plan.refit) {
        const mine = groupRows(g.groupKey);
        const carried = carryRate(mine.map(lineInput));
        const allFoc = mine.length > 0 && mine.every((l) => l.is_foc);
        /* A rate carries BY LINE where the same line is still there (a
           fabric-wise group), else only when the whole group had one. */
        const priced = (l: Parameters<typeof rowOf>[1]): CostRow => {
          const same = mine.find((m) => mergeKey(heldOf(m)) === mergeKey(l));
          const row = rowOf(newKey(), { ...l, source: "fabric_process", from_bom: true });
          if (same) return { ...row, ...operatorFacts(same) };
          return {
            ...row,
            rate: carried ? String(carried.rate) : "",
            currency_code: carried?.currency_code ?? "",
            ex_rate: carried?.ex_rate == null ? "" : String(carried.ex_rate),
            rate_type: carried?.rate_type ?? row.rate_type,
            is_foc: allFoc,
          };
        };
        if (!g.basis || g.basis === "fabric") {
          refits.set(g.groupKey, g.lines.map(priced));
          continue;
        }
        const src = breakdown.find((b) => fabricGroupKey(b) === g.groupKey);
        const split = src ? splitFabricProcess(src.rows, g.basis as ProcessBasis) : [];
        if (!src || split.length === 0) {
          // No split at the held grain: fall back to the BOM's fabric-wise
          // lines rather than keep kilograms the BOM no longer says.
          refits.set(g.groupKey, g.lines.map(priced));
          refitNotes++;
          continue;
        }
        refits.set(
          g.groupKey,
          split.map((sp) =>
            priced({
              source: "fabric_process",
              garment_order_id: src.garment_order_id,
              process_id: src.process_id,
              sub_category_id: src.sub_category_id ?? null,
              uom_id: src.uom_id,
              item_id: sp.item_id,
              combo: sp.combo,
              basis: sp.basis,
              description: sp.description,
              qty: sp.qty,
              rate: null,
            }),
          ),
        );
      }

      const updates = new Map(plan.update.map((u) => [u.key, u.line] as const));
      const drops = new Set(plan.stale.filter((x) => x.disposition === "drop").map((x) => x.key));
      const flags = plan.stale.filter((x) => x.disposition === "flag").map((x) => x.key);
      const added = plan.add.map((l) => rowOf(newKey(), l));
      const filled = new Set<string>([
        ...added.map((l) => l.source),
        ...(refits.size ? ["fabric_process"] : []),
      ]);

      if (updates.size || drops.size || added.length || refits.size) {
        mutCosts((xs) => {
          const out: CostRow[] = [];
          const placed = new Set<string>();
          for (const x of xs) {
            if (drops.has(x.key)) continue;
            if (filled.has(x.source) && isBlankLine(x)) continue; // the seed makes way
            if (x.source === "fabric_process" && refits.has(fabricGroupKey(x))) {
              // IN PLACE — the group keeps its position among the others.
              const k = fabricGroupKey(x);
              if (!placed.has(k)) out.push(...(refits.get(k) ?? []));
              placed.add(k);
              continue;
            }
            const u = updates.get(x.key);
            if (!u) {
              out.push(x);
              continue;
            }
            /* A RATE IS PER UNIT, SO A NEW UNIT VOIDS IT (2026-10-23: thread moved
               from MTR to CONE when material lines began pulling the purchase
               unit — ₹0.50/MTR carried onto 433 cones would cost ₹216 and
               nobody would look). The blank holds Save until it is priced again,
               and the "last ₹" hint offers the per-cone figure. */
            const unitMoved = (x.uom_id || null) !== (u.uom_id ?? null);
            out.push({
              ...rowOf(x.key, u),
              ...operatorFacts(x),
              ...(unitMoved ? { rate: "" } : {}),
              from_bom: true,
            });
          }
          for (const [k, rows] of refits) if (!placed.has(k)) out.push(...rows);
          return reseeded([...out, ...added]);
        });
      }
      if (flags.length) {
        setStaleKeys((s0) => new Set([...s0, ...flags]));
        setRowNotes((n) => {
          const next = { ...n };
          for (const k of flags) next[k] = "No longer on the BOM — remove this line";
          return next;
        });
      }
      /* BLANK RATES TAKE THE APPROVED SAMPLE'S FIGURE (spec 2026-11-16) — on
         this pull's orders only, after the merge above so a new or re-unitted
         line is included. Counted on the same predicate the pass applies. */
      const sampleFill = (x: CostRow) => {
        if (!x.garment_order_id || !scope.has(x.garment_order_id)) return null;
        return samplePatchFor(x, sampleIx, canEdit);
      };
      const predicted = [
        ...pool.filter(
          (x) =>
            !drops.has(x.key) &&
            !updates.has(x.key) &&
            !(x.source === "fabric_process" && refits.has(fabricGroupKey(x))),
        ),
        ...[...updates].map(([k, u]) => {
          const x = pool.find((p) => p.key === k);
          if (!x) return rowOf(k, u);
          const moved = (x.uom_id || null) !== (u.uom_id ?? null);
          return { ...rowOf(x.key, u), ...operatorFacts(x), ...(moved ? { rate: "" } : {}), from_bom: true };
        }),
        ...[...refits.values()].flat(),
        ...added,
      ];
      const fromSample = predicted.filter((x) => sampleFill(x)).length;
      if (fromSample > 0) {
        mutCosts((xs) =>
          xs.map((x) => {
            const d = sampleFill(x);
            return d ? { ...x, ...d } : x;
          }),
        );
      }
      if (pullMergeIsEmpty(plan) && fromSample === 0) return;
      const parts: string[] = [];
      if (fromSample > 0) parts.push(`${fromSample} rate${fromSample === 1 ? "" : "s"} from the approved sample`);
      if (added.length) parts.push(`${added.length} added`);
      if (updates.size) parts.push(`${updates.size} updated`);
      if (refits.size) parts.push(`${refits.size} fabric process${refits.size === 1 ? "" : "es"} re-fitted`);
      if (flags.length) parts.push(`${flags.length} no longer on the BOM`);
      if (drops.size) parts.push(`${drops.size} removed`);
      // THE SKIPPED COUNT IS SAID OUT LOUD. A refused BOM figure dropped in
      // silence makes a budget look complete while a real cost is missing from
      // it — and this document gets approved.
      if (res.skipped > 0) parts.push(`${res.skipped} BOM figures skipped as unanswered`);
      if (refitNotes > 0) parts.push(`${refitNotes} split reset to fabric-wise`);
      success(
        why === "open"
          ? `Updated from the BOMs: ${parts.join(" · ")} — check and Save`
          : `From the BOMs: ${parts.join(" · ")}`,
      );
    });
  }

  /** An order leaves the budget, and the lines the BOM gave it go with it. A
   *  line TYPED against that order stays, noted — the save refuses it until it
   *  is removed or the order comes back. */
  function dropOrderLines(orderId: string) {
    const typed = costs.filter((c) => c.garment_order_id === orderId && !c.from_bom).map((c) => c.key);
    mutCosts((xs) => reseeded(xs.filter((x) => !(x.from_bom && x.garment_order_id === orderId))));
    if (typed.length) {
      setRowNotes((n) => {
        const next = { ...n };
        for (const k of typed) next[k] = "This line's order is no longer on the budget";
        return next;
      });
    }
  }

  /** Picking (or changing) an order fills its lines from its BOMs — no button
   *  (user 2026-09-19: "selecting the RE Number automatically fetches"). */
  function pickOrder(row: OrderRow, id: string | null) {
    const old = row.garment_order_id;
    mutOrders((xs) => xs.map((x) => (x.key === row.key ? { ...x, garment_order_id: id } : x)));
    if (old === id) return;
    if (old) dropOrderLines(old);
    if (id) refreshFromBoms([id], "pick");
  }

  // ---- copying rates from an earlier budget -------------------------------

  /** A row as `copyRatesFrom` / `lastRateFor` read it — one mapping for both. */
  const copyLineOf = (c: CostRow): CopyLine & { key: string } => ({
    key: c.key,
    source: c.source,
    item_id: c.item_id,
    description: c.description || null,
    specification: c.specification || null,
    currency_code: c.currency_code || null,
    ex_rate: numOrNull(c.ex_rate),
    rate: numOrNull(c.rate),
    is_foc: c.is_foc,
    is_import: c.is_import,
    // THE REST OF THE LINE'S IDENTITY. Without these every process on one
    // yarn — or every head on Other Expenses — is one key, and one rate is
    // copied onto all of them.
    process_id: c.process_id,
    cost_head_id: c.cost_head_id,
    combo: c.combo,
    style_ref_no: c.style_ref_no,
    component_id: c.component_id,
    sub_category_id: c.sub_category_id,
    rate_type: c.rate_type,
  });

  /**
   * THE HINT UNDER A BLANK RATE (2026-09-22): the line's most recent price on
   * an earlier budget, offered — never written — under the box. `lastRateFor`
   * is the rule (one budget answers, two rates there is no answer); this is
   * only where it is read and what a click or Alt+L does with it. Rupees-only
   * lines are never offered a foreign rate, for the reason `copyFrom` gives.
   */
  const lastRateOf = (r: CostRow) => {
    if (!editable || r.is_foc || r.rate.trim() !== "" || rateHistory.length === 0) return null;
    const l = lastRateFor(copyLineOf(r), rateHistory);
    if (!l) return null;
    if (rupeesOnly(r.source, r.is_import) && l.currency_code) return null;
    return l;
  };
  /**
   * THE APPROVED SAMPLE'S RATE FOR A BLANK BOX (spec 2026-11-16) — the rule is
   * `sampleRateFor`; this is only which boxes may take it: an editable, blank,
   * non-FOC rate the amendment scope leaves open, and not a CMT line the
   * planner has broken up (its rate is the breakup's). Never a typed rate,
   * never a BOM's — those boxes are not blank.
   */
  const sampleLineOf = (r: CostRow) => ({
    source: r.source,
    garment_order_id: r.garment_order_id,
    item_id: r.item_id,
    process_id: r.process_id,
    style_ref_no: r.style_ref_no,
    uom_id: r.uom_id,
    rate_type: r.rate_type,
  });
  /* `canEdit` defaults to this render's `editable`. The BOM pull passes the
     budget it is FILLING instead (client 2026-11-25: rates "not calculating the
     first time, only after saving"): a budget opened from a queue card sets its
     status and starts the pull in one click, so this render's `editable` is
     still the PREVIOUS budget's, and when that one was submitted every blank
     rate was skipped until Save reopened it as a draft. `rateLock` is spelled
     out for the same reason: it reads `editable` too. */
  const sampleOpen = (r: CostRow, canEdit: boolean = editable) =>
    canEdit &&
    !r.is_foc &&
    r.rate.trim() === "" &&
    !(!!scopeIx && rateLockedByAmendment(scopeIx, r as unknown as BudgetScopeLine)) &&
    !(r.source === "cmt" && r.cmt_ops.some((o) => !!o.cmt_process_id || o.rate.trim() !== ""));
  const sampleDefaultFor = (r: CostRow, ix: SampleRateIndex) => (sampleOpen(r) ? sampleRateFor(sampleLineOf(r), ix) : null);
  /**
   * WHAT THE SAMPLE WRITES INTO A BLANK LINE. A CMT line whose sample piece is
   * priced by CMT operations takes them as its breakup (operation + rate, the
   * blank end row after them), and its rate follows the breakup's total — the
   * `setBreakup` rule. Any other line takes the rate alone. Null = nothing.
   */
  const samplePatchFor = (
    r: CostRow,
    ix: SampleRateIndex,
    canEdit: boolean = editable,
  ): Partial<CostRow> | null => {
    if (!sampleOpen(r, canEdit)) return null;
    const cmt = sampleCmtOpsFor(sampleLineOf(r), ix);
    if (cmt) {
      const rows = cmtOpRowsOf(cmt.ops);
      const total = cmtBreakupTotal(breakupOf(rows));
      if (typeof total === "number") return { cmt_ops: rows, rate: String(total), currency_code: "", ex_rate: "" };
    }
    const d = sampleRateFor(sampleLineOf(r), ix);
    return d ? { rate: String(d.rate), currency_code: "", ex_rate: "" } : null;
  };
  const applyLastRate = (r: CostRow) => {
    const l = lastRateOf(r);
    if (!l) return;
    setCost(r.key, {
      rate: String(l.rate),
      currency_code: l.currency_code ?? "",
      ex_rate: l.ex_rate == null ? "" : String(l.ex_rate),
      rate_type: l.rate_type as RateType,
    });
  };

  /**
   * Rates only, onto the lines ALREADY HERE — never new lines. Which line
   * matches which is `copyRatesFrom`'s rule; this reports what it did. A copy
   * that matched nothing says so, rather than closing as if it had worked.
   */
  function copyFrom(budgetId: string) {
    start(async () => {
      const res = await loadBudgetLinesForCopy(budgetId);
      if (!res.ok) {
        toastError(res.error);
        return;
      }
      const target = costs.map(copyLineOf);
      // A FOREIGN RATE IS NEVER A CANDIDATE FOR A RUPEES-ONLY LINE. Its currency
      // would be dropped on save (`INR_ONLY_SOURCES`), leaving a dollar figure
      // read as rupees. Filtered BEFORE matching — source is part of the match,
      // so these can only ever have matched a line of their own source — which
      // keeps `matched` and `ambiguous` true: skipping after the match counted
      // lines as "copied" that were then left blank.
      const usable = res.lines.filter(
        (l) =>
          !(
            rupeesOnly(l.source, (l as { is_import?: boolean | null }).is_import) &&
            !!(l.currency_code ?? "").trim() &&
            (l.currency_code ?? "").trim().toUpperCase() !== "INR"
          ),
      );
      const { lines, matched, ambiguous } = copyRatesFrom(target, usable);
      setCopyOpen(false);
      // TWO RATES FOR ONE LINE IS SAID, NOT SETTLED. The earlier budget priced
      // the same thing twice, differently; picking either would be a number
      // nobody chose for this budget, so those lines are left blank and counted.
      const unsettled =
        ambiguous > 0
          ? `${ambiguous} left blank — the earlier budget had two different rates for ${ambiguous === 1 ? "it" : "them"}`
          : "";
      if (matched === 0) {
        toast(
          unsettled || "No blank rate on this budget matched a line on that one — nothing was copied",
          "info",
        );
        return;
      }
      const byKey = new Map(lines.map((l) => [l.key, l] as const));
      mutCosts((xs) =>
        xs.map((c) => {
          const l = byKey.get(c.key);
          // RATE FACTS ONLY. A flat or percent rate travels WITH its type — a
          // flat 4,000 written onto a per-unit line would multiply — but FOC
          // and Import are this budget's own answers and are never copied. (A
          // foreign rate never reaches a rupees-only line — see `usable` above.)
          return l
            ? {
                ...c,
                rate: l.rate == null ? "" : String(l.rate),
                specification: l.specification ?? "",
                currency_code: l.currency_code ?? "",
                ex_rate: l.ex_rate == null ? "" : String(l.ex_rate),
                rate_type: (l.rate_type as RateType | null | undefined) ?? c.rate_type,
              }
            : c;
        }),
      );
      success(
        `${matched} ${matched === 1 ? "rate" : "rates"} copied${unsettled ? ` · ${unsettled}` : ""}`,
      );
    });
  }

  // ---- the grids -----------------------------------------------------------

  /**
   * THE RE NO IS THE ORDER PICKER (client 2026-09-19: the Orders grid "remove
   * this totally"). A budget is one order's budget, opened from its card in the
   * queue or by picking its RE No here — the note's "RE No: the selection
   * input that loads all BOM data". Picking it pulls the order's
   * lines (`pickOrder`); changing it takes the old order's pulled lines away.
   *
   * THE PREREQUISITE GATE: only an order whose Fabric BOM AND Material BOM are
   * both saved is offered. The order this budget already holds survives the
   * filter (AGENTS.md "Disabled rows") and says why under the field; the save
   * action refuses it until it is fixed.
   */
  const heldOrder = orders[0] ?? null;
  const reOptions = data.orders
    .filter((o) => !o.bom_refusal || o.id === heldOrder?.garment_order_id)
    .map((o) => ({
      id: o.id,
      code: o.re_no ?? o.order_code,
      name: [o.re_no ?? o.order_code, o.po_no, o.customer_name].filter(Boolean).join(" · "),
      inactive: false,
    }));
  function pickReNo(id: string | null) {
    if (heldOrder) {
      pickOrder(heldOrder, id);
      return;
    }
    if (!id) return;
    mutOrders(() => [{ key: newKey(), garment_order_id: id }]);
    refreshFromBoms([id], "pick");
  }
  /** Under the RE No: a Save tried with none, why a held order is not ready,
   *  or which OTHER budget already covers it (advisory; only approval is
   *  refused, by the server, with that budget named). */
  const reMessage = (() => {
    if (saveAttempted && pickedOrders.length === 0) return "Pick the RE No";
    if (heldUnready.length > 0) return heldUnready.map((o) => o.bom_refusal).join(" · ");
    const other = pickedFacts.map((o) => o.in_budget).find((b) => b && b.id !== editId);
    return other ? `Already in budget ${other.code ?? ""} (${budgetStatusText(other.status)})`.replace("  ", " ") : null;
  })();

  // ---- cost-line cells, one definition each ---------------------------------
  //
  // Each grid below is a LIST of these, in the blueprint's order for its tab.
  // One definition per cell is what keeps "Rate" meaning the same thing on the
  // yarn grid and on CMTs — and the INR Rate and Amount beside it computed by
  // the same engine call.

  /**
   * A BOM FACT IS TEXT, NOT A BOX (user 2026-09-21, option A of the Rate
   * emphasis mock-up: "the budget is totally for the price"). A pulled line's
   * item, stage, colour, description, quantity and unit are the BOM's answer
   * and cannot be typed here, so drawing them as read-only inputs put nine
   * boxes on a row beside the ONE box that takes a value — and the eye spent
   * its time telling boxes apart. `fact` / `factFigure` are that text; the
   * control shape survives only on a hand-added line, where it can be typed.
   * CMTs already did this for a style-bound row (`Truncated` on Style Ref No).
   */
  const fact = (v: string | null | undefined) => <Truncated className="text-sm">{v ?? ""}</Truncated>;
  const factFigure = (v: string | number | null | undefined) => {
    const n = typeof v === "number" ? v : v == null || v === "" ? null : Number(v);
    return (
      <span className="block text-right tabular-nums text-sm">
        {n == null ? "" : Number.isFinite(n) ? fmtNumber(n) : String(v)}
      </span>
    );
  };
  const nameOf = (rows: { id: string; name: string }[], id: string | null) =>
    id ? (rows.find((x) => x.id === id)?.name ?? "") : "";

  /**
   * THE UNIT COMES WITH THE ITEM. A purchase is in the item's purchase unit,
   * a process in the unit it is counted in — both are the master's answers
   * (`ItemPickerRow`), so picking an item on a typed line fills its unit and
   * the Reqd cell shows it as text. An item whose master names neither leaves
   * the unit as it was, and the Reqd cell offers its picker for that one.
   */
  const unitForItem = (itemId: string | null, source: string): string | null => {
    const it = itemId ? data.items.find((x) => x.id === itemId) : undefined;
    if (!it) return null;
    return PURCHASE_TABS.some((t) => t.source === source)
      ? (it.purchase_uom_id ?? it.base_uom_id)
      : (it.base_uom_id ?? it.purchase_uom_id);
  };
  const pickItem = (r: CostRow, id: string | null) =>
    setCost(r.key, { item_id: id, uom_id: unitForItem(id, r.source) ?? r.uom_id });

  const itemCol = (header: string): CostCol => ({
    header,
    cell: (r) =>
      bomLocked(r) ? (
        fact(nameOf(data.items, r.item_id))
      ) : (
        <RecordPicker
          label={header}
          compact
          items={data.items}
          value={r.item_id}
          onChange={(id) => pickItem(r, id)}
        />
      ),
  });

  const descCol = (header: string): CostCol => ({
    header,
    cell: (r) =>
      bomLocked(r) ? (
        fact(r.description)
      ) : (
        <Input
          className="h-8"
          value={r.description}
          onChange={(e) => setCost(r.key, { description: e.target.value })}
        />
      ),
  });

  /**
   * ONE CELL NAMES THE LINE (2026-09-22, screenshots 2998 / 2999). The Item
   * and the Description columns said the same words on every pulled line —
   * a yarn's description repeats its count and composition, an accessory's
   * repeats the whole item path and adds a size — so two columns were paid
   * for one fact, 88–112px on every grid. The item is the cell, and whatever
   * the description ADDS rides beside it as a tag: the part after the item
   * name when the description starts with it ("M"), the whole description
   * when it does not, nothing when it is the name again.
   *
   * ONE LINE, THE TAG PINNED RIGHT (user 2026-09-22, screenshot 3019: "the
   * item in two line make it in single line"). It was name over detail, two
   * lines and 56px a row — nine of seventeen accessories in view. The detail
   * cannot simply follow the name on one line: the name already truncates at
   * the column's 288px, and the detail is the one fact that differs between
   * the washcare rows (M, S, 1X…), so appended it would sit behind the
   * ellipsis and every row would read the same — the identity-column lesson
   * `bom-slice-grid.tsx` records. So the name is the flex item that shrinks
   * (full text on hover, as before) and the tag is `shrink-0` at the cell's
   * right edge, where the sizes stack under one another like a column of
   * their own. A line with no detail draws no tag.
   *
   * ON A HAND-ADDED LINE THE CELL IS THE PICKER, AND NOTHING UNDER IT (user
   * 2026-09-22, screenshot 3004: "why the fabric screen opening this extra
   * blank fields"). The first cut stacked a Description box under the picker
   * so a typed line "lost no field" — and the seeded blank row of an EMPTY
   * tab, which is the row every operator meets first, opened as two lines of
   * empty boxes. The item the picker names IS the line's description on a
   * typed purchase line (the same redundancy this cell removed from pulled
   * lines), so the box is not drawn; `description` stays in the row and the
   * schema for the lines that already hold one.
   */
  const lineDetail = (name: string, description: string | null | undefined) => {
    const d = (description ?? "").trim();
    if (!d) return null;
    const n = name.trim();
    if (!n) return d;
    if (d.toUpperCase() === n.toUpperCase()) return null;
    if (d.toUpperCase().startsWith(n.toUpperCase())) {
      const rest = d.slice(n.length).replace(/^[\s·/|,:-]+/, "").trim();
      return rest || null;
    }
    return d;
  };
  const identityCol = (header: string): CostCol => ({
    header,
    cell: (r) => {
      /* A SIZE GROUP: the item once, which sizes it covers, and the switch.
         Turning it on is display only; turning it OFF writes one rate to every
         size (`setSizeWiseOf`), so on a locked budget it is refused only when
         the sizes differ and Off would rewrite them. */
      if (r.group) {
        const g = r.group;
        const span = g.sizes.length > 1 ? `${g.sizes[0]}–${g.sizes[g.sizes.length - 1]}` : g.sizes[0];
        return (
          <span className="flex min-w-0 items-center gap-2">
            <Truncated className="min-w-0 flex-1 text-sm">{nameOf(data.items, r.item_id)}</Truncated>
            <span className="shrink-0 rounded border border-border bg-surface-muted px-1.5 text-[11px] leading-5 tabular-nums text-muted-foreground">
              {g.base ? `${g.base} · ${span}` : span}
            </span>
            <Toggle
              label="Size-wise"
              checked={g.sizeWise}
              disabled={g.sizeWise && rateLock(r) && sizesDiffer(g)}
              onChange={(on) => setSizeWiseOf(g, on)}
              className="shrink-0 text-[11px]"
            />
          </span>
        );
      }
      if (r.sizeLabel) {
        return (
          <span className="flex items-center gap-2 pl-6">
            <span className="text-[11px] text-muted-foreground">Size</span>
            <span className="rounded border border-border bg-surface-muted px-1.5 text-[11px] leading-5 tabular-nums text-muted-foreground">
              {r.sizeLabel}
            </span>
          </span>
        );
      }
      if (bomLocked(r)) {
        const name = nameOf(data.items, r.item_id);
        const detail = lineDetail(name, r.description);
        return (
          <span className="flex min-w-0 items-center gap-2">
            <Truncated className="min-w-0 flex-1 text-sm">{name}</Truncated>
            {detail && (
              <span className="ml-auto shrink-0 rounded border border-border bg-surface-muted px-1.5 text-[11px] leading-5 tabular-nums text-muted-foreground">
                {detail}
              </span>
            )}
          </span>
        );
      }
      return (
        <RecordPicker
          label={header}
          compact
          items={data.items}
          value={r.item_id}
          onChange={(id) => pickItem(r, id)}
        />
      );
    },
  });

  /**
   * THE UNIT RIDES WITH THE QUANTITY (2026-09-22): "2,679.18 KGS" in one
   * `range` cell instead of a `hug` figure beside a `num` column that said
   * KGS on every line. A unit is a property of the quantity, not a fact of
   * its own; the same reason the Sales bar prints "14,700 PCS" in one cell.
   *
   * A HAND-ADDED LINE IS ONE LINE TOO (user 2026-09-22, screenshot 3004): the
   * Qty box with the unit as text beside it, filled from the item the moment
   * it is picked (`pickItem` / `unitForItem`) or PCS on a garment step
   * (`blankRow`). The Unit picker is drawn UNDER the box only once an item
   * IS picked and its master named no unit — never on a row with no item yet
   * (user 2026-09-22, screenshot 3006: the seeded blank row still showed a
   * box and a dropdown, because "no unit" was true of every row before its
   * item was chosen). Inside the one `RequiredScope` the row rule gives this
   * cell, so a per-unit line with no unit is as unfinished as one with no
   * quantity.
   */
  const qtyUnitCol = (header: string): CostCol => ({
    header,
    requiredFor: qtyRequired,
    cell: (r) => (
      <>
        {bomLocked(r) ? (
          <span className="block text-right tabular-nums text-sm">
            {(() => {
              const n = r.qty === "" || r.qty == null ? null : Number(r.qty);
              return n == null ? "" : Number.isFinite(n) ? fmtNumber(n) : String(r.qty);
            })()}
            {r.uom_id && (
              <span className="text-muted-foreground"> {nameOf(data.uoms, r.uom_id)}</span>
            )}
          </span>
        ) : (
          <span className="block space-y-1">
            <span className="flex items-center gap-1">
              <Input
                {...errProps(r, "qty")}
                className="h-8 min-w-0 flex-1 text-right"
                required={qtyRequired(r)}
                inputMode="decimal"
                value={r.qty}
                onChange={(e) => setCost(r.key, { qty: e.target.value })}
              />
              {r.uom_id && (
                <span className="shrink-0 text-xs text-muted-foreground">{nameOf(data.uoms, r.uom_id)}</span>
              )}
            </span>
            {r.item_id && !r.uom_id && (
              <RecordPicker
                label="Unit"
                compact
                items={data.uoms}
                value={r.uom_id}
                onChange={(id) => setCost(r.key, { uom_id: id })}
              />
            )}
          </span>
        )}
        {/* Free stock and the net to order (No. 28) — the cell's second line, so no column is
            added to grids already at their width budget. Shown only where General stock covers some. */}
        {(() => {
          const fc = freeCover.get(r.key);
          if (!fc) return null;
          return (
            <span
              className="block text-right text-xs tabular-nums text-muted-foreground"
              title="Unassigned (General) stock in this unit that can cover this line. The Reqd stays the BOM's — buy only the net."
            >
              Stock {fmtNumber(fc.cover)} · <span className="font-semibold text-warning">Net {fmtNumber(fc.net)}</span>
            </span>
          );
        })()}
        {errNode(r, "qty")}
      </>
    ),
  });

  const qtyCol = (header: string): CostCol => ({
    header,
    requiredFor: qtyRequired,
    cell: (r) => (
      <>
        {bomLocked(r) ? (
          factFigure(r.qty)
        ) : (
          <Input
            {...errProps(r, "qty")}
            className="h-8 text-right"
            required={qtyRequired(r)}
            inputMode="decimal"
            value={r.qty}
            onChange={(e) => setCost(r.key, { qty: e.target.value })}
          />
        )}
        {errNode(r, "qty")}
      </>
    ),
  });

  /* FOC AND IMPORT ARE BACK ON THE THREE PURCHASE GRIDS (client 2026-09-29) —
     Yarn, Fabric and Accessories Purchases, and NOWHERE ELSE. They were hidden
     on every budget tab on 2026-09-24 (user: "in budget child all tab included
     foc import field hide it"); the client reversed that for purchases only,
     because a buyer supplies trims or special yarn free and a purchase may be
     imported, and a grid without the switch leaves no way to say so. The
     process tabs and CMTs stay without them (the 09-24 hide stands there).
     This is the switch exactly as it stood before 09-24 — its INR reset and
     its order-currency prefill included. Fabric Purchases had Import only
     (for six hours on 09-24) and never FOC; it now has both, like the others.

     FOC LOCKS THE RATE AT 0.00 (client 2026-09-29): see `rateCol`. The engine
     already priced an FOC line at zero (`lineInrRate`, totals.ts); the box now
     says so instead of holding a figure that no longer counts. The Kg / Reqd
     stays live — FOC changes what the line COSTS, never what the order needs. */
  const flagToggle = (r: CostRow, key: "is_foc" | "is_import", aria: string, className?: string) => (
    <span data-focus-optional={r[key] ? undefined : ""}>
      <Toggle
        checked={r[key]}
        ariaLabel={aria}
        disabled={rateLock(r)}
        onChange={(v) =>
          /* IMPORT OFF IS INR (client 2026-09-23). The currency columns hide
             with the switch (`importOnly`), so a foreign currency left behind
             would price the line in dollars with nothing on screen saying so —
             switching Import off takes the line back to rupees. */
          setCost(
            r.key,
            key !== "is_import"
              ? { [key]: v }
              : !v
                ? { is_import: false, currency_code: "", ex_rate: "" }
                : /* IMPORT ON STARTS IN THE ORDER'S CURRENCY (client 2026-09-24,
                     shot 3041: switched on, the line still read INR with a blank
                     Ex Rate). An imported line is quoted in foreign money, and
                     the order's own currency and rate (the header's Currency /
                     Conv) are the ones it is most likely quoted in — the same
                     prefill `pickCurrency` gives. A currency already on the
                     line is kept; an INR order has nothing to prefill. */
                  !r.currency_code && orderCurrency && orderCurrency !== "INR"
                  ? {
                      is_import: true,
                      currency_code: orderCurrency,
                      ex_rate: orderRate != null ? String(orderRate) : "",
                    }
                  : { is_import: true },
          )
        }
        className={className}
      />
    </span>
  );
  const toggleCol = (header: string, key: "is_foc" | "is_import", aria: string): CostCol => ({
    header,
    /* CENTRED (client 2026-10-05: "antha toggle button aa center aa
       konduva"). A switch is one fixed-size mark, not a value read from its
       left edge, so it sits in the middle of its cell — and the heading over
       it with it (`align` sets both). */
    align: "center",
    cell: (r) => flagToggle(r, key, aria),
  });
  const focCol = toggleCol("FOC", "is_foc", "Free of cost");
  const importCol = toggleCol("Import", "is_import", "Imported");

  /**
   * CURR · EX RATE · INR RATE ONLY ON AN IMPORT LINE (client 2026-09-23: "after
   * enabling [Import] only the Curr, Ex Rate*, INR Rate need to show … otherwise
   * rate field is defaultly INR"). On a grid that HAS the Import switch, a line
   * is priced in rupees unless it is imported, so the three columns are asked
   * only of an imported line — per row through `showFor`, and not drawn at all
   * while no line on the grid is imported (`usedColumns`). A line that already
   * HOLDS a foreign currency keeps them regardless: hiding a currency that is
   * pricing the line would be the silent state the Import-off reset prevents.
   * All three purchase grids carry it (Fabric Purchases since 2026-09-24); the
   * Garment Processes and CMTs stacked them inside Import until 2026-09-24.
   *
   * THE THREE STAND TO THE RIGHT OF THE SWITCH (user 2026-09-24: "if I click
   * the import the field should enable in right side … after the import
   * button"). They are what the switch opens, so they open beside it — the
   * row ends Amount · FOC · Import · Curr · Ex Rate · INR Rate on every grid
   * that draws them as columns, and Tab runs straight from the switch into
   * Curr. Widths are unchanged, so every grid's sum is too.
   */
  const importOnly = (c: CostCol): CostCol => ({
    ...c,
    showFor: (r) => (r.is_import || !!r.currency_code) && (!c.showFor || c.showFor(r)),
  });

  /**
   * THE CURRENCY'S BLANK IS INR, AND SAYS SO. `currency_code` NULL is INR by
   * 0572's definition, so the empty option is labelled with the currency it
   * stands for rather than left blank — and picking INR from the list stores
   * the same NULL, so there is exactly one way to say "rupees".
   *
   * Clearing the currency clears the exchange rate with it (0572's check:
   * the two are null together). Choosing one fills the rate only from the
   * ORDERS' rate for that same currency (the header's Exchange rate, read off
   * Order Entry since 2026-09-19); otherwise it stays blank for the operator,
   * and `lineInrRate` refuses with a sentence until it is.
   */
  const pickCurrency = (r: CostRow, raw: string) => {
    const code = raw === "INR" ? "" : raw;
    const ex_rate = !code
      ? ""
      : code === r.currency_code
        ? r.ex_rate
        : code === orderCurrency && orderRate != null
          ? String(orderRate)
          : "";
    setCost(r.key, { currency_code: code, ex_rate });
  };

  const currencyCol: CostCol = {
    header: "Curr",
    cell: (r) => (
      <>
        {/* OFF THE TYPING PATH WHILE IT READS INR — the same rule as FOC /
            Import above (client 2026-09-21: the import controls after the
            rate). An INR line's Currency is the default nobody changes, so
            Tab and Enter go straight from one Rate to the next; a line
            quoted in dollars is one ← away, and once a currency is picked the
            box (and the Ex Rate it unlocks) are back on the path. */}
        {/* On a WRAPPER, not the `<Select>`: its desktop branch is a
            `Combobox` with an explicit prop list, so a data attribute on the
            `<Select>` lands nowhere (lib/focus.ts, "closest, NOT matches"). */}
        <span data-focus-optional={r.currency_code ? undefined : ""}>
          <Select
            {...errProps(r, "currency")}
            compact
            className="h-8"
            disabled={rateLock(r)}
            value={r.currency_code}
            onChange={(e) => pickCurrency(r, e.target.value)}
          >
            <option value="">INR</option>
            {data.currencies
              .filter((c) => c.code !== "INR")
              .map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code}
                </option>
              ))}
          </Select>
        </span>
        {errNode(r, "currency")}
      </>
    ),
  };

  const exRateCol: CostCol = {
    header: "Ex Rate",
    requiredFor: exRateRequired,
    cell: (r) => (
      <>
        <Input
          {...errProps(r, "ex_rate")}
          className="h-8 text-right"
          required={exRateRequired(r)}
          // An INR line has no exchange rate to type — read-only, so Tab steps
          // over it rather than stopping on a box that must stay empty.
          readOnly={rateLock(r) || !r.currency_code}
          inputMode="decimal"
          value={r.ex_rate}
          onChange={(e) => setCost(r.key, { ex_rate: e.target.value })}
        />
        {errNode(r, "ex_rate")}
      </>
    ),
  };

  /** The rate cell. Its header is the tab's own word — "Rate" on a purchase,
   *  "Charges" / "Charge" on a process — and its value is the same field. */
  /* THE LANDING FIELD (client 2026-09-21: "active focus lands directly on
     the Price / Rate input as soon as the tab opens"). `data-focus-land` is
     read by `focusFirstField` (lib/focus.ts) alone — the section landing —
     so opening Purchase Rates or switching Yarn → Fabric on the rail
     puts the cursor on the FIRST row's Rate rather than on the first cell that
     happens to be typeable (Currency, on a pulled line whose item, qty, stage
     and colour are all the BOM's). Every row carries it; the first on the Tab
     path wins. */
  const rateCol = (header: string): CostCol => ({
    header,
    requiredFor: rateRequired,
    /* THE ONE BOX ON THE ROW, and the column it stands in is tinted (option A
       of the Rate emphasis mock-up, user 2026-09-21). `--cell-active` is the
       tint the app already declares for "the cell that matters" — legible
       under text in both themes, unlike `--primary-soft`. The class reaches
       the header, every cell and the totals cell through `c.className`. */
    className: "bg-[var(--cell-active)]",
    cell: (r) =>
      /* Size-wise Yes: each size row below carries its own rate. */
      r.group?.sizeWise ? (
        <span className="block text-right text-xs text-muted-foreground">By size</span>
      ) : (
      <>
        <Input
          {...errProps(r, "rate")}
          data-focus-land=""
          /* Its own border and weight, AT REST: `ChildGrid` strips every
             input's border until focus so a row does not read as a wall of
             boxes — right for the facts, which are now text anyway, and
             exactly wrong for the one cell the operator is here to fill.
             The grid's rule is `<td> input:not(:focus):not(.border-danger)`,
             specificity (0,3,1); this variant carries a THIRD `:not()` so it
             is (0,4,0) and wins by the cascade alone. `!` would win too and
             is the wrong tool: it would also paint over `.border-danger`,
             the one marking a refused rate has. */
          className={
            "h-8 text-right font-semibold [&:not(:focus):not(.border-danger):not([hidden])]:border-primary/60 [&:not(:focus):not(.border-danger):not([hidden])]:bg-surface" +
            (isUnpriced(r)
              ? " [&:not(:focus):not(.border-danger):not([hidden])]:!border-warning [&:not(:focus):not(.border-danger):not([hidden])]:!bg-warning-soft"
              : "")
          }
          required={rateRequired(r)}
          /* FOC: the box reads 0.00 and is locked. The typed rate is kept on
             the line, untouched, so switching FOC off gives it back; the
             engine ignores it while FOC is on (`lineInrRate`). */
          readOnly={rateLock(r) || r.is_foc}
          /* MANUAL ENTRY NEEDED (0619, spec §3.2): an unpriced line's rate is
             AMBER at rest, before any Save — the operator is told which cell
             is missing rather than finding it by pressing Save. */
          data-manual-entry={isUnpriced(r) ? "" : undefined}
          inputMode="decimal"
          value={r.is_foc ? "0.00" : r.rate}
          onChange={(e) => setCost(r.key, { rate: e.target.value })}
          /* Alt+L takes the hint below without leaving the box. Alt, not
             Ctrl: every Ctrl+letter on a grid cell is either the browser's
             or the keyboard contract's (Ctrl+S, Ctrl+Del). */
          onKeyDown={(e) => {
            if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "l" || e.key === "L")) {
              e.preventDefault();
              applyLastRate(r);
            }
          }}
        />
        {errNode(r, "rate")}
        {(() => {
          /* FROM THE APPROVED SAMPLE (spec 2026-11-16): said while the box
             holds the sample's figure, and offered while it is blank. */
          if (r.is_foc) return null;
          const smp = sampleRateFor(sampleLineOf(r), sampleRates);
          if (!smp) return null;
          if (isSampleRate(r.rate, smp)) {
            return (
              // truncate-reveal: exempt -- the sample's name is in the span's own title
              <span
                className="mt-0.5 block truncate text-right text-[10.5px] leading-tight text-muted-foreground"
                title={`Rate from the approved sample ${smp.label}`}
              >
                from sample · {smp.label}
              </span>
            );
          }
          const offer = sampleDefaultFor(r, sampleRates);
          if (!offer) return null;
          return (
            <button
              type="button"
              tabIndex={-1}
              // truncate-reveal: exempt -- the whole value is in the button's own title and in the rate box once applied
              className="mt-0.5 block w-full truncate text-right text-[10.5px] leading-tight text-muted-foreground underline decoration-dotted underline-offset-2 hover:text-primary"
              title={`Use ₹ ${fmtNumber(offer.rate)} from the approved sample ${offer.label}`}
              onClick={() => {
                const patch = samplePatchFor(r, sampleRates);
                if (patch) setCost(r.key, patch);
              }}
            >
              sample ₹ {fmtNumber(offer.rate)}
            </button>
          );
        })()}
        {(() => {
          const l = sampleDefaultFor(r, sampleRates) ? null : lastRateOf(r);
          if (!l) return null;
          const money = l.currency_code ? `${fmtNumber(l.rate)} ${l.currency_code}` : `₹ ${fmtNumber(l.rate)}`;
          return (
            /* A BUTTON, OFF THE TAB PATH BY BEING A BUTTON (Tab lands on
               fields), `tabIndex={-1}` so a stray focus() never lands here
               either — the keyboard route is Alt+L on the box above. It
               names the budget the rate is from, so it can be checked. */
            <button
              type="button"
              tabIndex={-1}
              // truncate-reveal: exempt -- the whole value is in the button's own title and in the rate box once applied
              className="mt-0.5 block w-full truncate text-right text-[10.5px] leading-tight text-muted-foreground underline decoration-dotted underline-offset-2 hover:text-primary"
              title={`Use ${money} from budget ${l.budget} (Alt+L)`}
              onClick={() => applyLastRate(r)}
            >
              last {money}
              {l.budget ? ` · ${l.budget}` : ""}
            </button>
          );
        })()}
      </>
      ),
  });

  /**
   * A derived figure — or NOTHING when it cannot be computed. The sentence for
   * why belongs under the field that is missing (Phase 7), not here: this cell
   * used to print "Enter a rate" two columns from the Rate box it was about.
   */
  const figure = (v: number | { refused: string }) =>
    isRefusal(v) ? null : <span className="tabular-nums text-sm">{fmtNumber(v)}</span>;

  const inrRateCol: CostCol = {
    header: "INR Rate",
    cell: (r) => figure(lineInrRate(lineInput(r))),
  };

  const amountCol: CostCol = {
    header: "Amount",
    total: {
      kind: "sum",
      of: (r) => {
        // Size-wise Yes draws the sizes beneath; counting the group too would add them twice.
        if (r.group?.sizeWise) return 0;
        const a = rowAmount(r);
        // A REFUSED LINE CONTRIBUTES 0 TO THE BAND AND IS COUNTED ELSEWHERE.
        // The band is a running total of what is on screen; the authoritative
        // count of unanswered lines is the bottom bar's, where it can carry a
        // sentence.
        return isRefusal(a) ? 0 : a;
      },
    },
    cell: (r) => {
      const a = rowAmount(r);
      if (!isRefusal(a)) return figure(a);
      // THE ONE REFUSAL THAT BELONGS HERE: `base` — a percentage of a sales
      // value the order does not have yet. No field on the line can fix it,
      // so it sits on the amount it is keeping blank. Every other refusal is
      // under its own field.
      return a.field === "base" && shown(r) ? (
        <FieldError id={`${cellId(r, "base")}-error`}>{a.refused}</FieldError>
      ) : null;
    },
  };

  // ---- Process Rates' cells --------------------------------------------------

  const processName = (id: string | null) =>
    (id && data.processes.find((p) => p.id === id)?.name) || "";
  /** 0915 — "DYEING [WITH BIOWASH]" for a sub-process group, the plain name otherwise. */
  const groupProcessName = (g: { process_id: string | null; sub_category_id?: string | null }) => {
    const base = processName(g.process_id);
    const sub = g.sub_category_id ? data.subProcessNames?.[g.sub_category_id] : null;
    return sub ? `${base} [${sub}]` : base;
  };

  /**
   * The Process picker, narrowed to the processes the process master says apply
   * to this tab (`for_yarn` on Yarn, `for_garments` / `for_components` on
   * Garment Processes). The
   * held value survives the narrowing: `RecordPicker` keeps a row the record
   * already holds, the same rule as a disabled master row.
   */
  const processCol = (
    applies: (p: BudgetFormData["processes"][number]) => boolean = () => true,
  ): CostCol => ({
    header: "Process",
    // pick-once: exempt -- a process / stage / type on the line — a sequence repeats it by design
    cell: (r) => (
      <RecordPicker
        label="Process"
        compact
        disabled={bomLocked(r)}
        items={data.processes.filter((p) => applies(p) || p.id === r.process_id)}
        value={r.process_id}
        onChange={(id) => setCost(r.key, { process_id: id })}
      />
    ),
  });

  const uomCode = (id: string | null) =>
    (id && data.uoms.find((u) => u.id === id)?.code) || "";

  /**
   * "PER KGS", NOT "PER UNIT". 0573 stores `per_unit | flat` and nothing more:
   * which unit the charge is per is the line's own Unit, so the option is
   * labelled from it rather than stored beside it — two facts about one would
   * disagree the first time the Unit is changed.
   */
  const rateTypeLabel = (t: RateType, uomId: string | null) =>
    t === "flat" ? "Flat" : `Per ${uomCode(uomId) || "unit"}`;

  const rateTypeCol: CostCol = {
    header: "Rate Type",
    cell: (r) => (
      <Select
        compact
        className="h-8"
        disabled={rateLock(r)}
        value={r.rate_type}
        onChange={(e) => setCost(r.key, { rate_type: e.target.value as RateType })}
      >
        <option value="per_unit">{rateTypeLabel("per_unit", r.uom_id)}</option>
        <option value="flat">Flat</option>
      </Select>
    ),
  };

  const countCol = (header: string, key: "no_of_pcs" | "no_of_units"): CostCol => ({
    header,
    cell: (r) => (
      <>
        <Input
          {...errProps(r, key)}
          className="h-8 text-right"
          readOnly={rateLock(r)}
          inputMode="decimal"
          value={r[key]}
          onChange={(e) => setCost(r.key, { [key]: e.target.value })}
        />
        {errNode(r, key)}
      </>
    ),
  });

  /** Garment Reqd is DERIVED — target x pieces x units (`lineReqd`) — so it is
   *  printed, never typed. A typed Reqd beside the two counts it comes from
   *  would be three numbers stating two facts. THE PULLED QTY HAS NO BOX ON
   *  THIS GRID — Reqd is where it shows, so a refused quantity is said here;
   *  Pcs and Units carry their own. Its unit shares the cell (2026-09-22, the
   *  `qtyUnitCol` rule): the BOM's on a pulled line, a picker under the
   *  figure on a typed one. */
  const derivedReqdUnitCol: CostCol = {
    header: "Reqd",
    // pick-once: exempt -- the same material repeats across colour / size / component lines
    cell: (r) => (
      <>
        {bomLocked(r) ? (
          <span className="block text-right tabular-nums text-sm">
            {figure(lineReqd(lineInput(r)))}
            {r.uom_id && (
              <span className="text-muted-foreground"> {nameOf(data.uoms, r.uom_id)}</span>
            )}
          </span>
        ) : (
          <span className="block space-y-1">
            <span className="block text-right tabular-nums text-sm">
              {figure(lineReqd(lineInput(r)))}
              {r.uom_id && (
                <span className="text-muted-foreground"> {nameOf(data.uoms, r.uom_id)}</span>
              )}
            </span>
            {/* PCS by `blankRow`; the picker only if a started row somehow has none. */}
            {r.process_id && !r.uom_id && (
              <RecordPicker
                label="Unit"
                compact
                items={data.uoms}
                value={r.uom_id}
                onChange={(id) => setCost(r.key, { uom_id: id })}
              />
            )}
          </span>
        )}
        {errNode(r, "qty")}
      </>
    ),
  };

  /**
   * STAGE and COLOUR of a yarn purchase, READ-ONLY and in one 88px cell (user
   * 2026-09-19, screenshot 2952: "Stage, color field is missing in yarn
   * purchase"; chose "show them, read-only").
   *
   * THEY SAY WHAT THE FABRIC BOM DECIDED, AND TODAY THAT IS ALWAYS GREY. Its
   * `yarnPurchase` (lib/orders/fabric-bom) grosses every dyed shade back to the
   * GREY yarn it needs and buys that yarn in one lot (a26732c, "grey yarn one
   * lot"); the colour is priced one step later, as dyeing per yarn x shade on
   * Process Rates > Yarn Processes (c9c0dd8). `order_fabric_bom_yarns` stores
   * no stage because there is only ever one — so this names the rule rather
   * than reading a column. If the BOM ever buys DYED yarn per colour, that is a
   * stored stage and this constant is what must go.
   *
   * A HAND-ADDED LINE SHOWS NO STAGE: nothing behind it decided one, and
   * printing GREY there would claim what nobody said. Colour is the line's own
   * `combo`, on every line — blank today, since no yarn line carries one.
   *
   * Their own columns, straight after Yarn — the legacy line's Yarn / Stage /
   * Color order (screenshot 2954).
   *
   * DUPLICATED FROM THE FABRIC BOM'S YARN PROCESS (user 2026-09-19: "see the
   * stage is from yarn process of fabric bom ... just duplicate it there").
   * Stage is the same `LookupDialogPicker` over the same `yarn_stage` rows
   * (GREY / DYED) that `components/orders/yarn-process-grid.tsx` uses, and
   * Colour the same `<Select>` over the order's own colourways. A pulled line
   * arrives with both set from that yarn's first Yarn Process step (0590 —
   * `firstStep` in the budget service); the planner can change either.
   *
   * HISTORY, so nobody redoes it: a merged "Stage · Colour" cell, then a
   * two-row re-layout (reverted — "i just told to add new color and stage
   * field only"), then read-only text under the Yarn picker that a new
   * budget's blank row left empty. Every other column stays exactly where and
   * as wide as it was.
   */
  /** ONE STAGE COLUMN, TWO LISTS: `yarn_stage` on Yarn Purchases (the Fabric
   *  BOM's Yarn Process list), `fabric_stage` on Fabric Purchases (its Fabric
   *  Process list — GREIGE / DYED / WASH / PRINT). */
  type StageKind = "yarn_stage" | "fabric_stage";
  const stageOptions = (kind: StageKind, held: string | null) =>
    data.lookups.filter((l) => l.kind === kind && (!isInactive(l) || l.id === held));
  const stageCol = (kind: StageKind): CostCol => ({
    header: "Stage",
    // pick-once: exempt -- a process / stage / type on the line — a sequence repeats it by design
    cell: (r) =>
      // THE PICKER HAS NO READ-ONLY STATE — the Head column's own answer. A
      // pulled line's stage is the BOM's, so it shows as text too.
      !bomLocked(r) ? (
        <LookupDialogPicker
          kind={kind}
          label="Stage"
          compact
          options={stageOptions(kind, r.stage_id)}
          value={r.stage_id}
          // Picking GREIGE takes the colour with it: the column hides at that
          // stage (`colourCol.showFor`), and a colour a hidden box still held
          // would be saved with nothing on screen to say so.
          onChange={(id) =>
            setCost(r.key, { stage_id: id || null, ...(isGreigeStageId(id || null) ? { combo: null } : {}) })
          }
          canCreate={masterPerms.canCreate}
          canEdit={masterPerms.canEdit}
        />
      ) : (
        fact(data.lookups.find((l) => l.id === r.stage_id)?.name)
      ),
  });
  /** A line's colourways: its own order's, or every picked order's for a
   *  hand-added line that names none. The value it holds always survives the
   *  list (AGENTS.md "Disabled rows"), as on the Fabric BOM. */
  const colourOptions = (r: CostRow) => {
    const list = r.garment_order_id
      ? (orderById.get(r.garment_order_id)?.combos ?? [])
      : [...new Set(pickedFacts.flatMap((o) => o.combos))];
    return r.combo && !list.includes(r.combo) ? [...list, r.combo] : list;
  };
  /**
   * NO COLOUR AT GREIGE (client rule, 2026-09-21): greige is the raw,
   * uncoloured state — yarn off the spindle, cloth off the loom — so a
   * Colour box beside a GREIGE / GREY stage asks a question that has no
   * answer, and the operator was filling it anyway. The cell is hidden by
   * `showFor` (`withRowRules`): an empty cell under the header in the table,
   * no field at all in the card. It comes back the moment the stage is DYED,
   * WASH or PRINT — or blank, so a hand-added line with no stage yet can still
   * take one. "Is this greige" is `stageRank(...) === 0` (stage-routes.ts),
   * the SAME test the pull uses to give a GREY yarn purchase no colour
   * (service.ts "COLOUR ONLY FOR A COLOURED STAGE"), so screen and data agree.
   */
  const isGreigeStageId = (id: string | null) => {
    const stage = id ? data.lookups.find((l) => l.id === id) : undefined;
    return !!stage && stageRank(stage) === 0;
  };
  const colourCol: CostCol = {
    header: "Colour",
    showFor: (r) => !isGreigeStageId(r.stage_id),
    cell: (r) =>
      bomLocked(r) ? (
        fact(r.combo)
      ) : (
      <Select
        compact
        className="h-8"
        aria-label="Colour"
        value={r.combo ?? ""}
        onChange={(e) => setCost(r.key, { combo: e.target.value || null })}
      >
        <option value=""></option>
        {colourOptions(r).map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </Select>
      ),
  };

  /*
   * THE COLUMN WIDTHS — Phase 6, the house convention: every column takes one
   * of the seven `FIELD_WIDTH_CSS` steps, written as the step itself
   * (`FIELD_WIDTH_CSS.hug`) so `npm run check:grid-budget` can read and add
   * them. Every column declaring a width makes `ChildGrid` hug.
   *
   * THE BUDGET IS THE SMALLEST SUPPORTED PANE, not the client's: a 1366x768
   * laptop at 100% gives the editor 1155 CSS px (`check:grid-budget`). Row
   * chrome is # 40 + ✕ 32 = 72, so a table's columns may sum to at most
   * 1155 - 72 = 1083. Every grid takes `tableFrom="5xl"` (1024): `6xl` (1152)
   * clears that pane by 3px, and a scrollbar or one notch of zoom flips it to
   * cards. Each list states its sum against 1083.
   *
   * THE TIGHTER BUDGET IS THE CLIENT'S, NOT THE CHECK'S (2026-09-22). The
   * Purchase and Process tabs stand BESIDE a `Tabs side` rail that takes
   * 192px of the pane (tabs.tsx), and the client's pane is ~1,312 CSS px
   * (1920 @ 125%) — so the panel a grid gets there is 1,120, and a `5xl`
   * table wider than that is still a table (the container is over 1,024)
   * that runs off the edge. Screenshot 2998 showed exactly that. So every
   * cost grid on those two sections must also fit 1,120 with chrome:
   * COLUMNS <= 1,048. Each list states both sums.
   *
   * THE SAME DAY'S RE-CUT, three moves and no new step: the item and its
   * description are ONE cell (`identityCol`), the unit rides in the Reqd cell
   * (`qtyUnitCol`), and Ex Rate is `num` — a 4-digit number ("84.25") like
   * Curr beside it. And the ORDER: the typed Rate is the first box after the
   * BOM's facts, Curr · Ex Rate follow it, INR Rate · Amount are computed
   * beside them, and FOC · Import — exceptions, already off the Tab path
   * while off — stand at the row's end. The eye lands on the name, crosses
   * the facts, and hits the box; it no longer crosses nine cells to find it.
   */

  /* Yarn Purchases — 144 + 88 + 112 + 88 + 72 + 88 + 72 + 88 + 72 + 88 + 112
     = 1024, + 72 = 1096 <= 1155 -> 5xl. Re-cut from 1,312: FOC + Import merged
     (-56), Yarn party -> code, Description term -> hug (the Yarn picker names
     the yarn; the text is the pulled line's note), Curr and Rate -> num.
     2026-09-19: + Stage (hug 88, a picker) and Colour (hug 88, a select) after
     Yarn, and NOTHING else moved or narrowed — the user's rule for this change.
     That is 1200, + 72 = 1272: past the 1155px laptop pane, so this grid
     switches to a table from `7xl` (1280) instead of `5xl`. At or above 1280
     the 1272px table always fits (the client's screen gives ~1312); below it,
     one-frame cards — never a sideways scroll. 8px of headroom under 1280: the
     next column here needs a re-cut, not a wider threshold.
     2026-09-19 (client, shot 2957): Brand / Specifications REMOVED (-112) —
     the brand is already on the BOM line this row was pulled from. 1088, + 72
     = 1160: still 5px past the 1155 laptop pane, so `7xl` stays.
     Same day (user): FOC and Import split back into two `num` columns (72 +
     72 = 144 for the merged 88, +56) — 1144, + 72 = 1216, under the 1280 of
     `7xl`, so still one table there and one-frame cards below it.
     2026-09-21 (option A): Rate num -> hug (+16) — the one typed box on the
     row is not the narrowest cell on it. 1160, + 72 = 1232, still under 1280.
     2026-09-21 (user, "compact it"): STAYS `7xl`, and it is the one Budget grid
     that does. Fabric Purchases re-cut back to `5xl` (its description had a
     step to give); this one needs -61 to reach 1083 and no column has it —
     Yarn is already the step Yarn Processes uses, Stage / Colour / Description
     are at the label floor, FOC and Import are the user's own split. What
     changed instead is the CARD it draws below 1280: `costCard` now keeps the
     column widths (thirteen boxes folded onto two lines) rather than a
     `FieldGrid` of quarter-pane cells.
     2026-09-22: BACK TO `5xl`, by the three moves in the note above. Yarn +
     Description -> one `term` cell (+32 -88), Reqd + Unit -> one `range`
     (+24 -72), Ex Rate hug -> num (-16): 176 + 88 + 88 + 112 + 88 + 72 + 72
     + 88 + 112 + 72 + 72 = 1040, + 72 = 1112 <= 1120 (the client's panel
     beside the rail) and <= 1155. 8px of headroom on the client's screen:
     the next column here is a re-cut, never a wider threshold. */
  /**
   * A COLUMN NO ROW ON THE GRID NEEDS IS NOT DRAWN AT ALL. `showFor` blanks a
   * cell per row, which is the most a table can do while ANOTHER row still
   * needs the column — but when every line is GREIGE that left a "Colour"
   * header standing over an empty column (user 2026-09-21, screenshot 2977:
   * "greige stage near colour column is displaying"). So the column list is
   * cut to what the grid's rows can use: all greige, no Colour column; one
   * dyed line, the column is back with the greige cells blank. A hand-added
   * line with no stage yet counts as needing it. Filtered AFTER `withRowRules`
   * so the check script still measures the full-width table above.
   */
  const usedIn = (rows: CostRow[], cols: CostCol[]) =>
    cols.filter((c) => !c.showFor || rows.length === 0 || rows.some((r) => c.showFor!(r)));
  const usedColumns = (source: BudgetSource, cols: CostCol[]) =>
    usedIn(costs.filter((c) => c.source === source), cols);
  const yarnPurchaseColumns: CostCol[] = usedColumns("yarn", withRowRules([
    { ...identityCol("Yarn"), width: FIELD_WIDTH_CSS.term },
    { ...stageCol("yarn_stage"), width: FIELD_WIDTH_CSS.hug },
    { ...colourCol, width: FIELD_WIDTH_CSS.hug },
    { ...qtyUnitCol("Reqd"), width: FIELD_WIDTH_CSS.range },
    { ...rateCol("Rate"), width: FIELD_WIDTH_CSS.hug },
    { ...amountCol, width: FIELD_WIDTH_CSS.range },
    // FOC and Import in their OWN columns (user 2026-09-19: "foc and imports
    // toggle in separate field and cell"), at the END of the row (2026-09-22);
    // hidden 2026-09-24, back 2026-09-29 (client). 664 + 72 + 72 + 72 + 72 +
    // 88 = 1040, + 72 = 1112 <= 1120 beside the rail.
    { ...focCol, width: FIELD_WIDTH_CSS.num },
    { ...importCol, width: FIELD_WIDTH_CSS.num },
    // Curr · Ex Rate · INR Rate only once Import is on (client 2026-09-23).
    { ...importOnly(currencyCol), width: FIELD_WIDTH_CSS.num },
    { ...importOnly(exRateCol), width: FIELD_WIDTH_CSS.num },
    { ...importOnly(inrRateCol), width: FIELD_WIDTH_CSS.hug },
  ]));

  /* Fabric Purchases — 176 + 200 + 88 + 72 + 72 + 72 + 88 + 88 + 112 = 968,
     + 72 = 1040 <= 1155 -> 5xl.
     2026-09-19: + Stage (hug 88, a `fabric_stage` picker) and Colour (hug 88,
     the order's colourways) after Fabric — Yarn Purchases' change, the same
     way ("now fabric ... is also missing stage and color ... this also same").
     NOTHING else moved or narrowed that day: 1144, + 72 = 1216, so this grid
     was a table from `7xl` (1280) and one-frame cards below it. A pulled line
     arrives with GREIGE / DYED from its cloth source on the Fabric BOM and the
     colourway lot it is (the budget service's `fabricStageOf`).
     2026-09-21 (user, "compact it"): RE-CUT BACK TO `5xl`. On the 1155px
     laptop pane a `7xl` grid is ALWAYS cards, so this tab never showed its
     table there. Fabric & Colour party -> range (-88): with Stage and Colour
     in columns of their own, the text is the pulled slice label, and the
     Fabric picker names the fabric — the same step Accessories gives its
     Colour / Description. 176 + 88 + 88 + 112 + 88 + 72 + 72 + 72 + 88 + 88
     + 112 = 1056, + 72 = 1128 <= 1155 -> 5xl, 27px of headroom.
     Same day (option A): Rate num -> hug (+16) — 1072, + 72 = 1144, 11px.
     2026-09-22: 1144 was 24px PAST the client's 1,120 panel beside the rail
     (the note above), so it scrolled sideways there. The three moves:
     Fabric + "Fabric & Colour" -> one `term` cell (-112), Reqd + Unit -> one
     `range` (-48), Ex Rate -> num (-16): 176 + 88 + 88 + 112 + 88 + 72 + 72
     + 88 + 112 = 896, + 72 = 968.
     2026-09-24 (client): + Import (num 72) at the row's end, and Curr · Ex
     Rate · INR Rate only once it is on — the rule Yarn / Accessories
     Purchases and the process tabs already follow. 968 + 72 = 1040, + 72 =
     1112 <= 1120 beside the rail and <= 1155 -> 5xl. */
  const fabricPurchaseColumns: CostCol[] = usedColumns("fabric", withRowRules([
    { ...identityCol("Fabric"), width: FIELD_WIDTH_CSS.term },
    { ...stageCol("fabric_stage"), width: FIELD_WIDTH_CSS.hug },
    { ...colourCol, width: FIELD_WIDTH_CSS.hug },
    { ...qtyUnitCol("Reqd"), width: FIELD_WIDTH_CSS.range },
    { ...rateCol("Rate"), width: FIELD_WIDTH_CSS.hug },
    { ...amountCol, width: FIELD_WIDTH_CSS.range },
    // FOC + Import (client 2026-09-29) — FOC new on this grid. Same sum as
    // Yarn Purchases: 1040, + 72 = 1112 <= 1120 beside the rail.
    { ...focCol, width: FIELD_WIDTH_CSS.num },
    { ...importCol, width: FIELD_WIDTH_CSS.num },
    // Curr · Ex Rate · INR Rate only once Import is on (client 2026-09-24).
    { ...importOnly(currencyCol), width: FIELD_WIDTH_CSS.num },
    { ...importOnly(exRateCol), width: FIELD_WIDTH_CSS.num },
    { ...importOnly(inrRateCol), width: FIELD_WIDTH_CSS.hug },
  ]));

  /* Accessories Purchases — 144 + 112 + 72 + 88 + 88 + 72 + 88 + 72 + 88
     + 112 = 936, + 72 = 1008 <= 1155 -> 5xl. Brand / Specifications (88)
     REMOVED 2026-09-19 (client, shot 2957), as on Yarn Purchases.
     Same day (user): FOC and Import split back into two `num` columns (144
     for the merged 88, +56) — 992, + 72 = 1064 <= 1155, still 5xl. The merged
     "FOC · Import" cell was a Phase 6 re-cut to buy width; with Brand /
     Specifications gone, both grids can afford the two columns again.
     Colour / Description keeps `range`, because on a trim the colour is the
     fact that varies.
     2026-09-21 (option A): Rate num -> hug (+16) — 1008, + 72 = 1080.
     2026-09-22 (screenshot 2998): the Item and the Colour / Description said
     the same path on every line and only the size differed — and the Item
     column, declared 144, drew at ~340 because `table-fixed` was not in
     effect (child-grid.tsx, `hugWidth`). Item + variant -> one `name` cell
     (the widest step: "LABEL / WASHCARE LABEL / PRINTED / CUT & SEAL" is the
     fact that names the line, over "· M"), Reqd + Unit -> `range`, Ex Rate
     -> num: 288 + 112 + 88 + 72 + 72 + 88 + 112 + 72 + 72 = 976, + 72 =
     1048 <= 1120 and <= 1155 -> 5xl. */
  const accessoryPurchaseColumns: CostCol[] = usedColumns("material", withRowRules([
    { ...identityCol("Item"), width: FIELD_WIDTH_CSS.name },
    { ...qtyUnitCol("Reqd"), width: FIELD_WIDTH_CSS.range },
    { ...rateCol("Rate"), width: FIELD_WIDTH_CSS.hug },
    { ...amountCol, width: FIELD_WIDTH_CSS.range },
    // FOC and Import in their own columns, as on Yarn Purchases (user
    // 2026-09-19), at the row's end (2026-09-22); back 2026-09-29 (client).
    // 600 + 72 + 72 + 232 = 976, + 72 = 1048 <= 1120.
    { ...focCol, width: FIELD_WIDTH_CSS.num },
    { ...importCol, width: FIELD_WIDTH_CSS.num },
    // Curr · Ex Rate · INR Rate only once Import is on (client 2026-09-23).
    { ...importOnly(currencyCol), width: FIELD_WIDTH_CSS.num },
    { ...importOnly(exRateCol), width: FIELD_WIDTH_CSS.num },
    { ...importOnly(inrRateCol), width: FIELD_WIDTH_CSS.hug },
  ]));

  /* Yarn Processes — 112 + 112 + 88 + 72 + 88 + 72 + 88 + 72 + 88 + 88 + 88
     + 112 = 1080, + 72 = 1152 <= 1155 -> 5xl. Re-cut 2026-09-19 for the
     client's Rule 3 ("Yarn Description · Process · Shade · Dyed Weight ·
     Rate"): a YARN column joins, and the free-text column narrows to `hug`
     because on a pulled dyeing line it now carries just the shade. 3px of
     headroom — add a column here and something else must give. Rate Type
     `hug`: "Per KGS" is seven characters and the header two words.
     2026-09-22: 1152 was 32px past the client's 1,120 panel beside the rail
     (the note above the purchase grids). Reqd + Unit -> one `range` (-48),
     Ex Rate -> num (-16), Rate before Curr, FOC last: 112 + 112 + 88 + 112 +
     88 + 88 + 72 + 72 + 88 + 112 + 72 = 1016, + 72 = 1088. */
  /* 2026-09-24 (client, shot 3041): the stacked Import cell made an imported
     row six boxes tall, so Curr · Ex Rate · INR Rate are COLUMNS here, as on
     Purchase Rates — drawn only while a line on the grid is imported
     (`importOnly` + `usedColumns`). Paid for by Shade / Stage and Rate Type
     hug -> num (-32; a shade and "Per KGS" both truncate with a reveal), INR
     Rate num: 928 - 32 + 72 + 72 + 72 = 1112 <= 1120 beside the rail. */
  const yarnProcessColumns: CostCol[] = usedColumns("yarn_process", withRowRules([
    { ...itemCol("Yarn"), width: FIELD_WIDTH_CSS.range },
    { ...processCol((p) => p.for_yarn), width: FIELD_WIDTH_CSS.range },
    { ...descCol("Shade / Stage"), width: FIELD_WIDTH_CSS.num },
    { ...qtyUnitCol("Reqd"), width: FIELD_WIDTH_CSS.range },
    { ...rateTypeCol, width: FIELD_WIDTH_CSS.num },
    { ...rateCol("Charges"), width: FIELD_WIDTH_CSS.hug },
    { ...amountCol, width: FIELD_WIDTH_CSS.range },
    { ...importOnly(currencyCol), width: FIELD_WIDTH_CSS.num },
    { ...importOnly(exRateCol), width: FIELD_WIDTH_CSS.num },
    { ...importOnly(inrRateCol), width: FIELD_WIDTH_CSS.num },
  ]));

  /* Accessories Processes — the same steps as Yarn Processes: 1024, + 72 =
     1096 <= 1155 -> 5xl.
     2026-09-22, the same three moves and the same order as Yarn Processes:
     112 + 144 + 112 + 88 + 88 + 72 + 72 + 88 + 112 + 72 = 960, + 72 = 1032. */
  /* 2026-09-24: Curr · Ex Rate · INR Rate as columns, only while a line is
     imported — Yarn Processes' change. 872 + 72 + 72 + 72 = 1088 <= 1120. */
  const accessoryProcessColumns: CostCol[] = usedColumns("material_process", withRowRules([
    { ...processCol((p) => p.for_trims), width: FIELD_WIDTH_CSS.range },
    { ...itemCol("For"), width: FIELD_WIDTH_CSS.code },
    { ...qtyUnitCol("Reqd"), width: FIELD_WIDTH_CSS.range },
    { ...rateTypeCol, width: FIELD_WIDTH_CSS.hug },
    { ...rateCol("Charges"), width: FIELD_WIDTH_CSS.hug },
    { ...amountCol, width: FIELD_WIDTH_CSS.range },
    { ...importOnly(currencyCol), width: FIELD_WIDTH_CSS.num },
    { ...importOnly(exRateCol), width: FIELD_WIDTH_CSS.num },
    { ...importOnly(inrRateCol), width: FIELD_WIDTH_CSS.num },
  ]));

  /* Garment Processes — 112 + 112 + 112 + 72 + 88 + 88 + 88 + 72 + 88 + 88
     + 112 = 1032, + 72 = 1104 <= 1155 -> 5xl.
     THE CLIENT'S OWN COLUMNS (Process Rates blueprint): S No · Process · Type ·
     For · UOM · No of Pcs · No of Units · Reqd · FOC · Rate Type · Charge
     (INR). No currency — a garment step is job-worker labour quoted in rupees,
     so these lines are INR like CMT (`INR_ONLY_SOURCES`). The Curr / Ex Rate /
     INR Rate trio was added in Phase 2 for sameness, not because anyone asked,
     and it kept this grid from being a table at all (1,256 with it).
     Reqd is `hug`, not `num`: Cut Qty x pcs x units reaches five and six digits
     on a real order ("50,000").
     2026-09-22: Reqd + UOM -> one `range` cell (`derivedReqdUnitCol`), FOC
     last: 112 + 112 + 112 + 88 + 88 + 112 + 88 + 88 + 112 + 72 = 984, + 72
     = 1056. */
  /* 2026-09-24 (user, "Confirmed Field Removals"): Type, For and Rate Type
     are GONE from this grid, with FOC and Import. A garment step is charged
     Reqd × Charge in rupees — every stored line was already `per_unit`, and
     a new one is `per_unit` by `blankRow`, so nothing now prices it Flat.
     "For" held the line's "PROCESS · STYLE · COMPONENT" label — the only
     place a line said WHICH STYLE it is for — so the style moves into a
     Style Ref No column of its own, first, the way CMTs name their lines
     (multi-style isolation). A hand-added line has no style, so its first
     cell is its typed description, as on CMTs.
     112 + 112 + 88 + 72 + 88 + 88 + 88 = 648, + 72 = 720. */
  const garmentProcessColumns: CostCol[] = withRowRules([
    {
      header: "Style", // not "Style Ref No" (user 2026-09-29) — the same value
      width: FIELD_WIDTH_CSS.range,
      labelFor: (r) => (r.style_ref_no ? "Style" : "Description"),
      cell: (r) =>
        r.style_ref_no ? (
          <div className="min-w-0 leading-tight">
            <Truncated className="text-sm">{r.style_ref_no}</Truncated>
            {/* A component step names its part beneath — the description's
                third segment ("PROCESS · STYLE · COMPONENT", the service). */}
            {r.basis === "part" && (
              <Truncated className="text-xs text-muted-foreground">
                {r.description.split(" · ")[2] ?? ""}
              </Truncated>
            )}
          </div>
        ) : (
          <Input
            className="h-8"
            readOnly={!editable}
            value={r.description}
            onChange={(e) => setCost(r.key, { description: e.target.value })}
          />
        ),
    },
    { ...processCol((p) => p.for_garments || p.for_components), width: FIELD_WIDTH_CSS.range },
    { ...countCol("No of Pcs", "no_of_pcs"), width: FIELD_WIDTH_CSS.hug },
    { ...countCol("No of Units", "no_of_units"), width: FIELD_WIDTH_CSS.num },
    { ...derivedReqdUnitCol, width: FIELD_WIDTH_CSS.hug },
    { ...rateCol("Charge"), width: FIELD_WIDTH_CSS.hug },
    { ...amountCol, width: FIELD_WIDTH_CSS.hug },
  ]);

  /** One Fabric Processes group's lines — the first cell names the grain the
   *  group was split by, and is text: it came from the split, not a keyboard.
   *
   *  176 + 88 + 72 + 144 + 72 + 88 + 88 + 88 + 112 = 928, + 72 = 1000 <= 1155
   *  -> 5xl (Rate num -> hug on 2026-09-21, option A). It sits in the fold's panel, ~50px narrower than the pane (the
   *  panel's indent and the list's frame) — still 1,105 at the smallest pane,
   *  which this clears by 121. */
  const fabricLineColumns = (basis: string, lines: CostRow[]): CostCol[] =>
    usedIn(lines, withRowRules([
      {
        header: basis === "color" ? "Colour" : basis === "process" ? "Process" : "Fabric",
        width: FIELD_WIDTH_CSS.term,
        cell: (r) => <Truncated>{r.description}</Truncated>,
      },
      { ...qtyCol("Reqd"), width: FIELD_WIDTH_CSS.hug },
      // 2026-09-22: Rate before Curr · Ex Rate (num), FOC last — the order
      // every cost grid keeps. 176 + 88 + 144 + 88 + 72 + 72 + 88 + 112 + 72
      // = 912, + 72 = 984.
      { ...rateTypeCol, width: FIELD_WIDTH_CSS.code },
      { ...rateCol("Rate"), width: FIELD_WIDTH_CSS.hug },
      // 2026-09-24: Curr · Ex Rate · INR Rate as columns, only while a line
      // in this group is imported. 824 + 216 = 1040, clearing the fold
      // panel's ~1,070.
      { ...amountCol, width: FIELD_WIDTH_CSS.range },
      { ...importOnly(currencyCol), width: FIELD_WIDTH_CSS.num },
      { ...importOnly(exRateCol), width: FIELD_WIDTH_CSS.num },
      { ...importOnly(inrRateCol), width: FIELD_WIDTH_CSS.num },
    ]));

  // ---- CMTs -----------------------------------------------------------------
  //
  // One row per (order, style, coordinate), pulled (doc "Phase 3"). The style's
  // facts are looked up LIVE from the order rather than copied onto the line:
  // the line stores the style's KEY (`style_ref_no`) and the coordinate
  // (`item_id`), and a description or article corrected on the order reads
  // correctly here the next time the budget is opened.

  const styleOf = (r: CostRow) =>
    (r.garment_order_id &&
      r.style_ref_no &&
      orderById
        .get(r.garment_order_id)
        ?.styles?.find((st) => st.style_ref_no === r.style_ref_no)) ||
    null;
  /** A pulled CMT line is bound to a style; a hand-added one is not. */
  const styleBound = (r: CostRow) => !!r.style_ref_no;
  const coordinateName = (r: CostRow) =>
    (r.item_id && styleOf(r)?.coordinates.find((c) => c.id === r.item_id)?.name) || "";
  const hasBreakup = (r: CostRow) => hasBreakupRows(r.cmt_ops);

  /** Two facts in one cell, the second muted beneath — the blueprint's
   *  "Style / Article" and "SC No / Order No". */
  const twoTier = (top: string | null | undefined, bottom: string | null | undefined) => (
    <div className="min-w-0 leading-tight">
      <Truncated className="text-sm">{top ?? ""}</Truncated>
      <Truncated className="text-xs text-muted-foreground">{bottom ?? ""}</Truncated>
    </div>
  );

  /* CMTs — 112 + 176 + 144 + 144 + 88 + 88 + 88 + 88 + 112 = 1040, + 72 = 1112
     <= 1155 -> 5xl.
     A hand-added line shows its Description under "Style" in the table
     (its style cells are empty — `showFor`); the card layout below the
     threshold labels it as a Description. */
  const cmtColumns: CostCol[] = withRowRules([
    {
      header: "Style", // not "Style Ref No" (user 2026-09-29)
      width: FIELD_WIDTH_CSS.range,
      // A HAND-ADDED LINE HAS NO STYLE, so its first cell is what it IS — a
      // typed description, labelled as one.
      labelFor: (r) => (styleBound(r) ? "Style" : "Description"),
      cell: (r) =>
        styleBound(r) ? (
          <Truncated className="text-sm">{r.style_ref_no}</Truncated>
        ) : (
          <Input
            className="h-8"
            readOnly={!editable}
            value={r.description}
            onChange={(e) => setCost(r.key, { description: e.target.value })}
          />
        ),
    },
    {
      header: "Style / Article",
      // 2026-09-23: term -> code (-32) for Import; both lines are `Truncated`,
      // so a long style name still reveals whole on hover.
      width: FIELD_WIDTH_CSS.code,
      showFor: styleBound,
      cell: (r) => twoTier(styleOf(r)?.style_description, styleOf(r)?.article_no),
    },
    {
      header: "SC No / Order No",
      width: FIELD_WIDTH_CSS.code,
      showFor: styleBound,
      cell: (r) => {
        const o = r.garment_order_id ? orderById.get(r.garment_order_id) : null;
        return twoTier(o?.re_no ?? o?.sc_no, o?.po_no);
      },
    },
    {
      header: "Coordinate",
      // 2026-09-23: code -> range (-32) to pay for Import — "PIECES", "TOP",
      // "BOTTOM" are the coordinates this cell names.
      width: FIELD_WIDTH_CSS.range,
      showFor: styleBound,
      cell: (r) => <Truncated className="text-sm">{coordinateName(r)}</Truncated>,
    },
    {
      header: "Order Qty",
      width: FIELD_WIDTH_CSS.hug,
      showFor: styleBound,
      cell: (r) => {
        const q = styleOf(r)?.order_qty;
        return <span className="tabular-nums text-sm">{q == null ? "" : fmtNumber(q)}</span>;
      },
    },
    {
      header: "Cut Qty",
      width: FIELD_WIDTH_CSS.hug,
      // PULLED, the style's Cut Qty — pieces MADE, not ordered (doc "Phase 3":
      // 5321 against an Order Qty of 5028). Read-only, like every pulled
      // quantity: re-typing it is a second answer to an answered question. A
      // hand-added line has nothing to pull and types its own.
      requiredFor: (r) => !styleBound(r) && qtyRequired(r),
      cell: (r) => (
        <>
          <Input
            {...errProps(r, "qty")}
            className="h-8 text-right"
            required={!styleBound(r) && qtyRequired(r)}
            readOnly={!editable || styleBound(r)}
            inputMode="decimal"
            value={r.qty}
            onChange={(e) => setCost(r.key, { qty: e.target.value })}
          />
          {errNode(r, "qty")}
        </>
      ),
    },
    {
      header: "CMT Rate",
      width: FIELD_WIDTH_CSS.hug,
      requiredFor: rateRequired,
      cell: (r) => (
        <>
          <Input
            {...errProps(r, "rate")}
            className="h-8 text-right"
            required={rateRequired(r)}
            // WHILE A BREAKUP EXISTS THE RATE IS ITS TOTAL — shown here, edited
            // there. Two boxes that could each set the rate would disagree the
            // first time one of them was used (0574's check).
            readOnly={!editable || hasBreakup(r)}
            inputMode="decimal"
            value={r.rate}
            onChange={(e) => setCost(r.key, { rate: e.target.value })}
          />
          {errNode(r, "rate")}
        </>
      ),
    },
    {
      header: "Breakup",
      width: FIELD_WIDTH_CSS.hug,
      cell: (r) => (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full"
          // `data-row-open` PUTS IT ON THE ROW'S KEYBOARD AXIS — the Fabric BOM
          // Components [Click] precedent: a button that opens something the
          // keyboard cannot otherwise reach, so Tab and ← → land on it like a
          // cell. A marker, never a handler.
          data-row-open
          aria-label={`CMT breakup for ${r.style_ref_no ?? (r.description || "this line")}`}
          onClick={(e) => {
            // `currentTarget`, never `target` — the click can land on the text.
            setBreakupOrigin(e.currentTarget.getBoundingClientRect());
            setBreakupKey(r.key);
          }}
        >
          {hasBreakup(r) ? "Breakup ✓" : "Breakup"}
        </Button>
      ),
    },
    { ...amountCol, width: FIELD_WIDTH_CSS.range },
    /* 2026-09-23 (client): Import on CMTs — rupees unless imported
       (`rupeesOnly`). Coordinate and Style / Article give 32 each:
       1040 - 64 + 72 = 1048, + 72 = 1120 <= the 1120 panel beside the rail. */
  ]);

  /**
   * Write the line's operations, and its rate with them.
   *
   * The rate follows the TOTAL whenever there is one, so the breakup can never
   * disagree with the rate it explains (0574). When every box is cleared there
   * is no total — the rate is left as it last stood and the CMT Rate box opens
   * for typing again. A refused total (a negative figure) leaves it alone too:
   * the sheet prints the sentence, and a rate is not written from a refusal.
   */
  function setBreakup(key: string, ops: CmtOpRow[]) {
    touch(key);
    mutCosts((xs) =>
      xs.map((x) => {
        if (x.key !== key) return x;
        const next = { ...x, cmt_ops: ops };
        const total = cmtBreakupTotal(breakupOf(ops));
        return typeof total === "number" ? { ...next, rate: String(total) } : next;
      }),
    );
  }

  const breakupRow = breakupKey ? (costs.find((c) => c.key === breakupKey) ?? null) : null;
  /** "from sample SMP/…" while a line's breakup is exactly its sample's. */
  const sampleBreakupLabel = (r: CostRow): string | null => {
    const s = sampleCmtOpsFor(sampleLineOf(r), sampleRates);
    if (!s) return null;
    const key = (ops: { cmt_process_id: string | null; rate: number | null }[]) =>
      JSON.stringify(
        ops
          .filter((o) => o.cmt_process_id)
          .map((o) => [o.cmt_process_id, o.rate == null ? null : Math.round(o.rate * 10000) / 10000])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      );
    return key(breakupOf(r.cmt_ops)) === key(s.ops) ? `from sample ${s.label}` : null;
  };

  // ---- Other Expenses / Other Incomes ----------------------------------------

  /** A head picker's options: its own kind only, and a disabled head only when
   *  this line already holds it (AGENTS.md "Disabled rows"). */
  const headOptions = (kind: "expense_head" | "income_head", held: string | null) =>
    data.lookups.filter((l) => l.kind === kind && (!isInactive(l) || l.id === held));

  const headCol = (kind: "expense_head" | "income_head", header: string): CostCol => ({
    header,
    cell: (r) =>
      // THE PICKER HAS NO READ-ONLY STATE, so a budget that is no longer the
      // operator's shows the head as text — a read-only box, off the Tab path.
      editable ? (
        <LookupDialogPicker
          kind={kind}
          label={header}
          compact
          options={headOptions(kind, r.cost_head_id)}
          value={r.cost_head_id}
          onChange={(id) => setCost(r.key, { cost_head_id: id })}
          canCreate={masterPerms.canCreate}
          canEdit={masterPerms.canEdit}
        />
      ) : (
        <Input
          className="h-8"
          readOnly
          value={data.lookups.find((l) => l.id === r.cost_head_id)?.name ?? ""}
        />
      ),
  });

  /**
   * The Cut Qty of a scope — the whole group, one order, or one style — or the
   * sentence for why there isn't one. The same figure the Budget section and
   * the CMT lines read: within one budget "pieces made" is one number.
   */
  const scopeCutQty = (r: Pick<CostRow, "scope" | "garment_order_id" | "style_ref_no">) => {
    if (r.scope === "sq") return groupCutQty;
    const o = r.garment_order_id ? orderById.get(r.garment_order_id) : null;
    if (!o) return null;
    if (r.scope === "order") {
      return o.cut_qty ?? { refused: o.cut_refusal ?? `${o.sc_no ?? o.order_code ?? "This order"} has no Cut Qty yet` };
    }
    const st = r.style_ref_no ? o.styles?.find((x) => x.style_ref_no === r.style_ref_no) : null;
    if (!st) return null;
    return st.cut_qty ?? { refused: st.cut_refusal ?? `${st.style_ref_no} has no Cut Qty yet` };
  };

  /**
   * Re-scope a line and, on a Qty line, fill Qty with the new scope's Cut Qty.
   *
   * The fill happens HERE, on the operator's act of choosing, never in an effect
   * watching the scope — an effect would also fire on opening a saved budget and
   * overwrite every quantity someone had corrected. A refused Cut Qty leaves the
   * box blank and SAYS why, rather than filling in a number nobody can defend.
   * A scope not yet complete (Order Wise with no order picked) fills nothing.
   */
  function rescope(r: CostRow, patch: Partial<CostRow>) {
    const next = { ...r, ...patch };
    if (next.rate_type !== "per_unit") {
      setCost(r.key, patch);
      return;
    }
    const q = scopeCutQty(next);
    if (q == null) {
      setCost(r.key, patch);
      return;
    }
    if (isRefusal(q)) {
      setCost(r.key, { ...patch, qty: "" });
      // UNDER THIS ROW'S QTY, not a toast — the sentence is about the box
      // that was just left blank (Phase 7). Set after `setCost`, which clears
      // a row's note whenever its Qty changes.
      setRowNotes((n) => ({ ...n, [r.key]: q.refused }));
      return;
    }
    setCost(r.key, { ...patch, qty: String(q) });
  }

  /* `scopeCol` / `scopeOrderCol` / `scopeStyleCol` (Type · Order · Style) were
     REMOVED from the grid on 2026-09-21 (user) — see `expenseColumns`. A
     line's `scope` stays "sq" from the blank row; `rescope` is still what
     the Rate Type select goes through, so a legacy scoped line re-fills the
     way it always did. */

  /* "Per Pcs", not "Qty" (client spec, 2026-09-21, Other Expenses rate
     matrix: FLAT · PERCENTAGE · PER_PCS) — the word names the BASE the rate is
     multiplied by, as the other two do. The stored code is still `per_unit`
     (0573); an income's Basis list never offers it. */
  const RATE_TYPE_WORDS: Record<RateType, string> = {
    per_unit: "Per Pcs",
    flat: "Flat",
    percent: "Percentage",
  };

  const otherRateTypeCol = (header: string, types: readonly RateType[]): CostCol => ({
    header,
    cell: (r) => (
      <Select
        compact
        className="h-8"
        disabled={!editable}
        value={r.rate_type}
        onChange={(e) => {
          const rate_type = e.target.value as RateType;
          // BECOMING A QTY LINE FILLS ITS QTY from the scope, exactly as
          // choosing a scope does — a Qty line with no quantity is not priced.
          // BECOMING A PERCENTAGE widens a Style Wise line to its order: a
          // style has no sales value of its own to take a percentage of.
          rescope(
            r,
            rate_type === "percent" && r.scope === "style"
              ? { rate_type, scope: "order", style_ref_no: null }
              : { rate_type },
          );
        }}
      >
        {types.map((t) => (
          <option key={t} value={t}>
            {RATE_TYPE_WORDS[t]}
          </option>
        ))}
      </Select>
    ),
  });

  /**
   * Qty: typed on a Qty line; on a Flat line a 1 that is DISPLAY ONLY — a flat
   * charge is not multiplied (`lineAmount` never reads its quantity), and the
   * 1 says so rather than leaving the box to be read as missing. Not on a
   * percentage at all: there is no quantity in "2% of sales".
   */
  /**
   * QTY IS FETCHED, NEVER TYPED (user 2026-09-21: "other expenses – qty field
   * cut qty value need to fetch"). With Type / Order / Style gone from the
   * grid (same day) an expense line is budget-wide, and its quantity is the
   * pieces to be MADE — the group Cut Qty, the same figure the header's Cut Qty
   * and every CMT line read (`scopeCutQty`, which still answers a legacy
   * order- or style-scoped line by its own scope). A Flat line is 1; a
   * Percentage has no quantity. The figure reaches the engine and the save
   * through `expenseQty` on `enteredCosts` below, never through the row's
   * own `qty` — an effect writing it back on open would overwrite nothing
   * useful and mark every budget dirty. A refused Cut Qty is SAID under the
   * cell, and the line's own refusal ("Enter a quantity") follows it.
   */
  /**
   * THE RATE MATRIX (client spec, 2026-09-21) — three modes, one line shape,
   * and what each column does is decided by the Rate Type alone:
   *
   *   Per Pcs     Qty = cut qty, fetched   Rate typed (per pc)   Value = Qty x Rate
   *   Percentage  Qty = SALES VALUE (INR)  Rate typed (%)        Value = Sales x % / 100
   *   Flat        no Qty, no Rate          VALUE TYPED           Value = the sum
   *
   * (2026-09-24: the Flat sum is now typed in the RATE column — see
   * `otherRateCol`. The rest of this note is the 09-21 history.)
   *
   * The engine already computes all three (`lineAmount`: `percent` is a share
   * of `salesBase`, `flat` is the stored `rate` verbatim, `per_unit` is
   * qty x rate). What the spec changes is the GRID: on a Flat line the sum is
   * typed in the Value column itself (the spec: "Value / Amount Cell: EDITABLE
   * ... merchandisers type lump sums directly") and Qty / Rate stand down; on
   * a Percentage line the Qty column SHOWS the base — the sales value the
   * percentage is of — so 3% reads beside the number it is 3% of. The Flat
   * sum is still stored in `rate` (0573: "a flat line's amount is its rate"),
   * so nothing moves in the schema; the spec's `manual_amount` is that column.
   */
  const otherQtyCol: CostCol = {
    header: "Qty",
    labelFor: (r) => (r.rate_type === "percent" ? "Sales Value" : "Qty"),
    cell: (r) => {
      /* A FLAT LINE READS 1 (client 2026-09-24, shot 3047: "not yet show the
         qty"). One lump sum, once — display only, like the note above says:
         `lineAmount` never multiplies a flat charge, so the 1 is what the
         Value beside it already means, not a box to type. */
      if (r.rate_type === "flat") return factFigure(1);
      if (r.rate_type === "percent") {
        const base = salesBase(lineInput(r));
        return (
          <>
            {factFigure(isRefusal(base) ? null : base)}
            <FieldError>{isRefusal(base) ? base.refused : null}</FieldError>
          </>
        );
      }
      const q = scopeCutQty(r);
      return (
        <>
          {factFigure(q == null || isRefusal(q) ? null : q)}
          <FieldError>{q != null && isRefusal(q) ? q.refused : null}</FieldError>
        </>
      );
    },
  };

  /* THE RATE COLUMN IS THE ONE THAT IS TYPED, ON EVERY LINE (client
     2026-09-24, shot 3046: "why the rate entering field is in amount column").
     The 2026-09-21 matrix typed a Flat sum in the Value column; that put one
     row's box a column to the right of every other row's, so the Rate column
     read as a gap. A Flat line now types its lump sum in Rate (it binds
     `rate`, which IS the flat charge — 0573), and Value shows it back,
     computed like every other line. It also gives Other Incomes' Flat basis a
     box: that grid's Value was always computed, so a Flat income had none. */
  /* …AND BACK TO VALUE FOR A FLAT LINE (client 2026-09-30,
     doc/order/budgetupdate.md §7B: "Flat/lump-sum charges — Bank Charges,
     Testing Charges, Special Freight — allow direct numeric entry in the VALUE
     column, bypassing unit rate multipliers"; confirmed by the user the same
     day, knowing it reverses 09-24). A Flat line has no rate to multiply, so
     its box stands in the Value column — where the lump sum is read — and its
     Rate cell is a dash. Per-unit and percentage lines keep their box in Rate,
     as 09-24 asked. The box still binds `rate` (0573: a flat line's amount IS
     its rate), so nothing moves in the schema or the engine, and its required
     hold moves with it (`requiredFor` on each column). */
  const baseRateCol = rateCol("Rate");
  const otherRateCol: CostCol = {
    ...baseRateCol,
    labelFor: (r) => (r.rate_type === "percent" ? "%" : "Rate"),
    requiredFor: (r) => r.rate_type !== "flat" && (baseRateCol.requiredFor?.(r) ?? false),
    cell: (...args: Parameters<NonNullable<CostCol["cell"]>>) =>
      args[0].rate_type === "flat" ? (
        <span className="text-sm text-muted-foreground" aria-label="No rate — a lump sum">
          —
        </span>
      ) : (
        baseRateCol.cell(...args)
      ),
  };

  /** Value: computed — Qty x Rate, Sales x % / 100 — or, on a Flat line, TYPED. */
  const flatValueCol = (header: string): CostCol => ({
    ...amountCol,
    header,
    labelFor: (r) => (r.rate_type === "flat" ? "Amount" : header),
    requiredFor: (r) => r.rate_type === "flat" && (baseRateCol.requiredFor?.(r) ?? false),
    cell: (...args: Parameters<NonNullable<CostCol["cell"]>>) =>
      args[0].rate_type === "flat" ? baseRateCol.cell(...args) : amountCol.cell(...args),
  });
  const otherValueCol: CostCol = flatValueCol("Value (INR)");

  const valueCol: CostCol = flatValueCol("Value (INR)");

  /* Other Expenses — 144 + 112 + 112 + 112 + 112 + 112 + 72 + 72 + 72 + 112
     = 1032, + 72 = 1104 <= 1155 -> 5xl. Re-cut from 1,312: Order and Style are
     COLUMNS in the table even on an SQ Wise row (their cells stay empty —
     `showFor`), so they are paid for on every row; the text cells take the
     steps that pay for them. "Order Wise" and "Percentage" are ~10
     characters, which `range` holds with its chevron. */
  /* 2026-09-21 (user): DESCRIPTION, TYPE, ORDER AND STYLE REMOVED from the
     grid. A budget is one order's (2026-09-19), so an expense is budget-wide
     and the scope columns had one answer; the description column went with
     them. `scope` / `style_ref_no` / `description` stay in the row and the
     schema — a legacy line keeps what it saved and `scopeCutQty` still reads
     it — the grid just no longer asks. Qty is fetched (`otherQtyCol`) and
     `range` (it shows the INR sales value on a Percentage line), Rate `hug`
     (option A). 144 + 112 + 72 + 112 + 88 + 112 = 640, + 72 = 712 <= 1155
     -> 5xl. */
  /* 2026-09-23 (client, screenshot 3033): UOM REMOVED too. The Rate Type
     already names the unit ("Per Pcs"), the Qty is the Cut Qty in pieces, and
     a Percentage's "%" sits on the Rate header — the column only repeated
     them. New lines are stamped PCS (`blankRow`); a saved line keeps its unit.
     144 + 112 + 112 + 88 + 112 = 568, + 72 = 640 <= 1155 -> 5xl. */
  const expenseColumns: CostCol[] = withRowRules([
    { ...headCol("expense_head", "Cost Head"), width: FIELD_WIDTH_CSS.code },
    { ...otherRateTypeCol("Rate Type", ["per_unit", "flat", "percent"]), width: FIELD_WIDTH_CSS.range },
    { ...otherQtyCol, width: FIELD_WIDTH_CSS.range },
    { ...otherRateCol, width: FIELD_WIDTH_CSS.hug },
    { ...otherValueCol, width: FIELD_WIDTH_CSS.range },
  ]);

  /* Other Incomes — whole-budget scope, so no Type. 200 + 176 + 144 + 88 +
     112 = 720, + 72 = 792 <= 1155 -> 5xl. */
  const incomeColumns: CostCol[] = withRowRules([
    { ...headCol("income_head", "Income Head"), width: FIELD_WIDTH_CSS.party },
    { ...descCol("Description"), width: FIELD_WIDTH_CSS.term },
    { ...otherRateTypeCol("Basis", ["percent", "flat"]), width: FIELD_WIDTH_CSS.code },
    { ...{ ...otherRateCol, header: "Rate / %" }, width: FIELD_WIDTH_CSS.hug },
    { ...valueCol, width: FIELD_WIDTH_CSS.range },
  ]);

  /**
   * THE COST GRIDS — one literal `<ChildGrid>` each, its `tableFrom` and its
   * `…Columns` array written ON THE TAG, so `npm run check:grid-budget` can
   * read both (it measured none of them while they went through a helper).
   *
   * Every grid: a table from `5xl`, one-frame cards below it (`flatRows`),
   * never a sideways scroll.
   *
   * THE LAST LINE CAN GO, AND A BLANK ONE TAKES ITS PLACE. The pulled grids
   * keep `keepOne={false}` so a typed line, or a pulled line the BOM no longer
   * has, can be removed even when it is the last row — every other pulled line
   * keeps no ✕ at all (`pulledRowLocked`, 0591). The table never empties
   * (AGENTS.md, default rows): `removeCost` refills it with a blank row, which is
   * never saved. Other Expenses / Incomes keep `keepOne`, as before.
   *
   * No `label=` caption: the section, and the tab inside it, names each grid.
   */
  const rowsOf = (source: string) => costs.filter((c) => c.source === source);

  /**
   * SIZE-WISE RATE (user 2026-10-30, screenshot 3869). Accessories Purchases'
   * pulled lines of one trim that differ ONLY by size — same order, item, unit
   * and slice once its size is taken out — fold under one row. Which part of the
   * slice is the size is read against the Size master's names, so WHITE and BLACK
   * thread never fold; a stale line keeps its own row and its ✕. Plain consts, no
   * memo: one pass over the order's own lines (AGENTS.md, hooks above returns).
   */
  const sizeNames = new Set(
    data.lookups.filter((l) => l.kind === "size").map((l) => l.name.trim().toUpperCase()),
  );
  const sizeFolds = (() => {
    const byId = new Map<string, CostRow[]>();
    const meta = new Map<string, { sizes: string[]; base: string }>();
    const idOf = new Map<string, string>();
    for (const r of rowsOf("material")) {
      if (!r.from_bom || !r.item_id || staleKeys.has(r.key)) continue;
      const detail = lineDetail(nameOf(data.items, r.item_id), r.description);
      if (!detail) continue;
      const parts = detail.split(" · ").map((p) => p.trim());
      const at = parts.findIndex((p) => sizeNames.has(p.toUpperCase()));
      if (at < 0) continue;
      const base = parts.filter((_, i) => i !== at).join(" · ");
      const id = `${r.garment_order_id ?? ""}|${r.item_id}|${r.uom_id ?? ""}|${base.toUpperCase()}`;
      byId.set(id, [...(byId.get(id) ?? []), r]);
      const m = meta.get(id) ?? { sizes: [], base };
      m.sizes.push(parts[at]);
      meta.set(id, m);
      idOf.set(r.key, id);
    }
    // One size alone is not a fold — it stays the plain row it was.
    for (const [id, rows] of byId) if (rows.length < 2) byId.delete(id);
    return { byId, meta, idOf };
  })();
  const sizesDiffer = (g: SizeGroup) => {
    const rows = sizeFolds.byId.get(g.id) ?? [];
    return rows.some((m) => SIZE_RATE_TERMS.some((f) => m[f] !== rows[0][f]));
  };
  /** Off writes the first size's rate and terms to every size — the one rate
   *  the folded row then shows and edits. On changes nothing stored. */
  const setSizeWiseOf = (g: SizeGroup, on: boolean) => {
    setSizeWise((m) => new Map(m).set(g.id, on));
    const first = sizeFolds.byId.get(g.id)?.[0];
    if (!on && first && sizesDiffer(g)) {
      setCost(SIZE_GROUP + g.id, Object.fromEntries(SIZE_RATE_TERMS.map((f) => [f, first[f]])) as Partial<CostRow>);
    }
  };
  /** Amber "Manual Entry Needed" — on a folded row, while any size is unpriced. */
  const isUnpriced = (r: CostRow) =>
    r.group ? r.group.members.some((k) => unpricedKeys.has(k)) : unpricedKeys.has(r.key);
  /** A folded row's amount is its sizes' amounts added — their rates may differ. */
  const rowAmount = (r: CostRow): ReturnType<typeof amountOf> => {
    if (!r.group) return amountOf(r);
    let total = 0;
    for (const m of sizeFolds.byId.get(r.group.id) ?? []) {
      const a = amountOf(m);
      if (isRefusal(a)) return a;
      total += a;
    }
    return Math.round(total * 100) / 100;
  };
  /** Accessories Purchases' rows as drawn: each size group as one row, its
   *  sizes beneath it only while Size-wise is Yes. */
  const sizeFoldRows = (): CostRow[] => {
    const out: CostRow[] = [];
    const done = new Set<string>();
    for (const r of rowsOf("material")) {
      const id = sizeFolds.idOf.get(r.key);
      const rows = id ? sizeFolds.byId.get(id) : undefined;
      if (!id || !rows) {
        out.push(r);
        continue;
      }
      if (done.has(id)) continue;
      done.add(id);
      const { sizes, base } = sizeFolds.meta.get(id)!;
      const differ = rows.some((m) => SIZE_RATE_TERMS.some((f) => m[f] !== rows[0][f]));
      const group: SizeGroup = {
        id,
        members: rows.map((m) => m.key),
        sizes,
        base,
        sizeWise: sizeWise.get(id) ?? differ,
      };
      const qty = rows.reduce((t, m) => t + (Number(m.qty) || 0), 0);
      out.push({ ...rows[0], key: SIZE_GROUP + id, qty: String(Math.round(qty * 1000) / 1000), group });
      if (group.sizeWise) rows.forEach((m, i) => out.push({ ...m, sizeLabel: sizes[i] }));
    }
    return out;
  };
  /** A PULLED LINE CANNOT BE REMOVED (0591) — it is a cost the BOM says this
   *  order has, and the budget is the BOMs' answer with prices on it. A line
   *  that should not be paid for is FOC, not deleted. The one exception is a
   *  line the BOM no longer has (`staleKeys`), and a line typed by hand. */
  const pulledRowLocked = (r: CostRow) => r.from_bom && !staleKeys.has(r.key);
  const addCost = (source: BudgetSource) => mutCosts((xs) => [...xs, blankRow(source)]);
  /**
   * ENTER-ONLY ENTRY, THE COSTING SCREEN'S WAY (user 2026-10-24: "budgeting screen
   * also this add button remove and take reference to costing screen"). Every cost
   * grid passes `tailRow={isBlankLine}`: no "+ Add line", one blank row always
   * stands at the end, typing into it makes it a line and a fresh blank appears
   * under it, and Enter on it untouched leaves the table. `isBlankLine` is already
   * the save-side filter, so the blank is never saved, priced or counted.
   *
   * `setCosts`, NOT `mutCosts`: putting the blank back is not the operator's work,
   * so it must not arm "Unsaved changes" on a budget nobody touched.
   */
  const tailCost = (source: BudgetSource) => setCosts((xs) => [...xs, blankRow(source)]);
  const removeCost = (r: CostRow) => {
    if (staleKeys.has(r.key)) {
      setStaleKeys((s0) => {
        const next = new Set(s0);
        next.delete(r.key);
        return next;
      });
    }
    if (r.key in rowNotes) {
      setRowNotes((n) => {
        const next = { ...n };
        delete next[r.key];
        return next;
      });
    }
    mutCosts((xs) => {
      const rest = xs.filter((x) => x.key !== r.key);
      return isSeeded(r.source) && !rest.some((x) => x.source === r.source)
        ? [...rest, blankRow(r.source as BudgetSource)]
        : rest;
    });
  };

  const yarnPurchaseGrid = (
      <ChildGrid<CostRow>
        columns={yarnPurchaseColumns}
        rows={rowsOf("yarn")}
        tableFrom="5xl"
        flatRows
        renderMobileRow={(row, i) => costCard(yarnPurchaseColumns, row, i)}
        hideAdd={!editable}
        lockExisting={!editable}
        keepOne={false}
        lockRow={pulledRowLocked}
        onAdd={() => addCost("yarn")}
        tailRow={isBlankLine}
        onTail={() => tailCost("yarn")}
        onRemove={removeCost}
        addLabel="+ Add line"
      />
  );

  const fabricPurchaseGrid = (
      <ChildGrid<CostRow>
        columns={fabricPurchaseColumns}
        rows={rowsOf("fabric")}
        tableFrom="5xl"
        flatRows
        renderMobileRow={(row, i) => costCard(fabricPurchaseColumns, row, i)}
        hideAdd={!editable}
        lockExisting={!editable}
        keepOne={false}
        lockRow={pulledRowLocked}
        onAdd={() => addCost("fabric")}
        tailRow={isBlankLine}
        onTail={() => tailCost("fabric")}
        onRemove={removeCost}
        addLabel="+ Add line"
      />
  );

  const accessoryPurchaseGrid = (
      <ChildGrid<CostRow>
        columns={accessoryPurchaseColumns}
        rows={sizeFoldRows()}
        tableFrom="5xl"
        flatRows
        renderMobileRow={(row, i) => costCard(accessoryPurchaseColumns, row, i)}
        hideAdd={!editable}
        lockExisting={!editable}
        keepOne={false}
        lockRow={pulledRowLocked}
        onAdd={() => addCost("material")}
        tailRow={isBlankLine}
        onTail={() => tailCost("material")}
        onRemove={removeCost}
        addLabel="+ Add line"
      />
  );

  const yarnProcessGrid = (
      <ChildGrid<CostRow>
        columns={yarnProcessColumns}
        rows={rowsOf("yarn_process")}
        tableFrom="5xl"
        flatRows
        renderMobileRow={(row, i) => costCard(yarnProcessColumns, row, i)}
        hideAdd={!editable}
        lockExisting={!editable}
        keepOne={false}
        lockRow={pulledRowLocked}
        onAdd={() => addCost("yarn_process")}
        tailRow={isBlankLine}
        onTail={() => tailCost("yarn_process")}
        onRemove={removeCost}
        addLabel="+ Add line"
      />
  );

  const accessoryProcessGrid = (
      <ChildGrid<CostRow>
        columns={accessoryProcessColumns}
        rows={rowsOf("material_process")}
        tableFrom="5xl"
        flatRows
        renderMobileRow={(row, i) => costCard(accessoryProcessColumns, row, i)}
        hideAdd={!editable}
        lockExisting={!editable}
        keepOne={false}
        lockRow={pulledRowLocked}
        onAdd={() => addCost("material_process")}
        tailRow={isBlankLine}
        onTail={() => tailCost("material_process")}
        onRemove={removeCost}
        addLabel="+ Add line"
      />
  );

  // A GARMENT STEP TYPED BY HAND IS PRICED ONCE PER PROCESS — `blankFor`
  // stamps `basis` 'process', the Processwise grain.
  const garmentProcessGrid = (
      <ChildGrid<CostRow>
        columns={garmentProcessColumns}
        rows={rowsOf("garment_process")}
        tableFrom="5xl"
        flatRows
        renderMobileRow={(row, i) => costCard(garmentProcessColumns, row, i)}
        hideAdd={!editable}
        lockExisting={!editable}
        keepOne={false}
        lockRow={pulledRowLocked}
        onAdd={() => addCost("garment_process")}
        tailRow={isBlankLine}
        onTail={() => tailCost("garment_process")}
        onRemove={removeCost}
        addLabel="+ Add line"
      />
  );

  const cmtGrid = (
      <ChildGrid<CostRow>
        columns={cmtColumns}
        rows={rowsOf("cmt")}
        tableFrom="5xl"
        flatRows
        renderMobileRow={(row, i) => costCard(cmtColumns, row, i)}
        hideAdd={!editable}
        lockExisting={!editable}
        keepOne={false}
        lockRow={pulledRowLocked}
        onAdd={() => addCost("cmt")}
        tailRow={isBlankLine}
        onTail={() => tailCost("cmt")}
        onRemove={removeCost}
        addLabel="+ Add line"
      />
  );

  const expenseGrid = (
      <ChildGrid<CostRow>
        columns={expenseColumns}
        rows={rowsOf("expense")}
        tableFrom="5xl"
        flatRows
        renderMobileRow={(row, i) => costCard(expenseColumns, row, i)}
        hideAdd={!editable}
        lockExisting={!editable}
        keepOne={true}
        onAdd={() => addCost("expense")}
        tailRow={isBlankLine}
        onTail={() => tailCost("expense")}
        onRemove={removeCost}
        addLabel="+ Add line"
      />
  );

  const incomeGrid = (
      <ChildGrid<CostRow>
        columns={incomeColumns}
        rows={rowsOf("income")}
        tableFrom="5xl"
        flatRows
        renderMobileRow={(row, i) => costCard(incomeColumns, row, i)}
        hideAdd={!editable}
        lockExisting={!editable}
        keepOne={true}
        onAdd={() => addCost("income")}
        tailRow={isBlankLine}
        onTail={() => tailCost("income")}
        onRemove={removeCost}
        addLabel="+ Add line"
      />
  );

  // ---- Fabric Processes: the fold -------------------------------------------

  /** Every line of one process on one order, in the order the lines sit. */
  const fabricGroups: FabricGroup[] = [];
  for (const c of costs) {
    if (c.source !== "fabric_process") continue;
    const k = fabricGroupKey(c);
    const g = fabricGroups.find((x) => x.key === k);
    if (g) g.lines.push(c);
    else
      fabricGroups.push({
        key: k,
        garment_order_id: c.garment_order_id,
        process_id: c.process_id,
        sub_category_id: c.sub_category_id ?? null,
        lines: [c],
      });
  }
  const basisOf = (g: FabricGroup): BudgetLineBasis => g.lines[0]?.basis ?? "fabric";

  /** The group's one value, or "Mixed" — a summary cell is a single fact. */
  const oneOf = (vals: string[]) =>
    vals.length === 0 ? "" : vals.every((v) => v === vals[0]) ? vals[0] : "Mixed";

  /** Σ over the group, or the first line's sentence — never a part-sum. */
  const groupSum = (g: FabricGroup, f: (l: BudgetLineInput) => number | { refused: string }) => {
    // (`lineAmount` below is passed bare: a fabric process is never a percent line.)
    let n = 0;
    for (const l of g.lines) {
      const v = f(lineInput(l));
      if (isRefusal(v)) return v;
      n += v;
    }
    return Math.round(n * 1000) / 1000;
  };

  /** How many of the group's lines carry a rate — the Charges cell's word
   *  while the group is only part-priced. */
  const ratedOf = (g: FabricGroup) => g.lines.filter((l) => l.is_foc || l.rate.trim() !== "").length;

  /*
   * THE GROUP ROW IS THE GROUP'S HEADER LINE (2026-09-22, screenshot 3007):
   * everything about the group — including the one thing the operator SETS,
   * For — lives on it, and the panel beneath is the lines and nothing else.
   * For used to be drawn read-only here and then again as the panel's only
   * field, a labelled Select alone on a line 76px tall with ~900px of blank
   * beside it. `control` on the column is what lets a fold cell hold a
   * Select (process-fold-list.tsx says what that needed). Unit rides in the
   * Reqd cell like every grid's since this morning; Charges says its STATE
   * ("2 of 4 rated") rather than going blank on a part-priced group.
   *
   * Literal rems, not `FIELD_WIDTH_CSS` steps: the fold list is not a
   * `ChildGrid` and `check:grid-budget` does not measure it. 176 + 144 + 128
   * + 88 + 144 = 680, + 32 S No, well inside the 1,120 panel.
   */
  const fabricFoldColumns: FoldListColumn<FabricGroup>[] = [
    {
      header: "Process",
      width: "11rem",
      cell: (g) => <Truncated>{groupProcessName(g)}</Truncated>,
    },
    {
      header: "For",
      width: "9rem",
      control: true,
      // THE GRAIN THE LINES BELOW ARE SPLIT BY. Changing it re-splits them
      // (`refitFabricGroup`) and opens the group so the result is seen. The
      // breakdown's note for this group sits under the control — the field
      // whose change asked the question (Phase 7). `code` (144): the widest
      // option is "Processwise", one word, plus the chevron.
      cell: (g) => (
        <>
          <Select
            id={`bl-fold-${g.key}`}
            compact
            className="h-7"
            aria-label="For"
            disabled={!editable || isPending}
            value={basisOf(g)}
            onChange={(e) => refitFabricGroup(g, e.target.value as ProcessBasis)}
          >
            <option value="fabric">{BASIS_LABELS.fabric}</option>
            <option value="color">{BASIS_LABELS.color}</option>
            <option value="process">{BASIS_LABELS.process}</option>
          </Select>
          <FieldError id={`bl-fold-${g.key}-error`}>{foldNotes[g.key] ?? null}</FieldError>
        </>
      ),
    },
    {
      header: "Reqd",
      width: "8rem",
      align: "right",
      cell: (g) => (
        <span className="tabular-nums text-sm">
          {figure(groupSum(g, lineReqd))}
          {(() => {
            const u = oneOf(g.lines.map((l) => uomCode(l.uom_id)));
            return u ? <span className="text-muted-foreground"> {u}</span> : null;
          })()}
        </span>
      ),
    },
    {
      header: "Rate Type",
      width: "7rem",
      cell: (g) => (
        <span className="text-sm">
          {oneOf(g.lines.map((l) => rateTypeLabel(l.rate_type, l.uom_id)))}
        </span>
      ),
    },
    {
      header: "Charges",
      width: "9rem",
      align: "right",
      // THE GROUP'S AMOUNT, refusing on its first unpriced line — a charge
      // summed over the priced half would look finished. The refusal is
      // PRINTED AS A STATE, not left blank (2026-09-22): "2 of 4 rated" is
      // what a part-priced group is, and blank read as "nothing here".
      cell: (g) => {
        const a = groupSum(g, lineAmount);
        if (!isRefusal(a)) return figure(a);
        if (g.lines.length === 0) return null;
        return (
          <span className="text-xs text-muted-foreground">
            {ratedOf(g)} of {g.lines.length} rated
          </span>
        );
      },
    },
  ];

  /**
   * CHANGE HOW A FABRIC PROCESS IS PRICED — per fabric, per colour, or once for
   * the whole process. The group's lines are REPLACED by the engine's split of
   * the Fabric BOM's breakdown; they are never edited into shape, because the
   * three grains are three different sets of rows over one quantity.
   *
   * A RATE SURVIVES ONLY WHEN IT WAS ONE RATE (`carryRate`): a single price for
   * every fabric is still a single price per colour, but three different prices
   * have no answer for a line that merges them, and guessing one would be a
   * number nobody typed. So it carries or it goes blank — and a blank rate holds
   * the cursor on the line, which is how the operator learns it needs one.
   *
   * The breakdown is fetched on the first change and kept (see
   * `fabricBreakdown`): the Fabric BOM report is not cheap, and switching back
   * and forth is exactly what an operator comparing grains does.
   */
  function refitFabricGroup(g: FabricGroup, basis: ProcessBasis) {
    const ids = pickedOrders.map((o) => o.garment_order_id as string);
    const orderKey = [...ids].sort().join(",");
    // THE GROUP OPENS ON A CHANGE. For is a control in the fold ROW now, so it
    // can be changed on a shut group — and a re-split nobody can see is a
    // change nobody can check.
    setFabricOpenKey(g.key);
    start(async () => {
      let groups: FabricBreakdownGroup[];
      let refusals: string[];
      if (fabricBreakdown?.orderKey === orderKey) {
        ({ groups, refusals } = fabricBreakdown);
      } else {
        const res = await loadFabricProcessBreakdown(ids);
        if (!res.ok) {
          toastError(res.error);
          return;
        }
        ({ groups, refusals } = res);
        setFabricBreakdown({ orderKey, groups, refusals });
      }
      // 0915: the breakdown group of the SAME sub-process (a plain group has none).
      const src = groups.find(
        (x) =>
          x.garment_order_id === g.garment_order_id &&
          x.process_id === g.process_id &&
          (x.sub_category_id ?? null) === (g.sub_category_id ?? null),
      );
      // FROM HERE ON, WHAT THE BREAKDOWN SAID ABOUT THIS GROUP goes under its
      // For select — the field whose change asked the question (Phase 7). Only
      // the fetch failing above is a toast: that is the server, not the group.
      const note = (msg: string | null) =>
        setFoldNotes((n) => {
          const next = { ...n };
          if (msg) next[g.key] = msg;
          else delete next[g.key];
          return next;
        });
      if (!src) {
        note(
          `${groupProcessName(g) || "This process"} is no longer on the order's Fabric Plan — pull the costs again`,
        );
        return;
      }
      const split = splitFabricProcess(src.rows, basis);
      if (split.length === 0) {
        // AN EMPTY SPLIT NEVER WIPES THE GROUP. The lines on screen are the
        // last answer anyone had; replacing them with nothing would drop the
        // process's cost from the budget on a report that had nothing to say.
        note(
          refusals[0] ??
            `The Fabric Plan has no quantities for ${groupProcessName(g) || "this process"} — the lines are left as they were`,
        );
        return;
      }
      const carried = carryRate(g.lines.map(lineInput));
      // FOC IS A FACT ABOUT THE WHOLE PROCESS OR ABOUT NONE OF IT. `carryRate`
      // leaves it alone; a group whose every line was free stays free, and a
      // mixed one has no answer for a merged line, so it goes back to paid.
      const allFoc = g.lines.length > 0 && g.lines.every((l) => l.is_foc);
      const fresh = split.map((sp) =>
        rowOf(newKey(), {
          source: "fabric_process",
          garment_order_id: g.garment_order_id,
          process_id: g.process_id,
          sub_category_id: g.sub_category_id,
          uom_id: src.uom_id,
          item_id: sp.item_id,
          combo: sp.combo,
          basis: sp.basis,
          description: sp.description,
          qty: sp.qty,
          rate: carried?.rate ?? null,
          currency_code: carried?.currency_code ?? null,
          ex_rate: carried?.ex_rate ?? null,
          rate_type: carried?.rate_type ?? null,
          is_foc: allFoc,
          // Still the BOM's kilograms at another grain — locked, like the lines
          // it replaces (0591).
          from_bom: true,
        }),
      );
      // IN PLACE — the group keeps its position among the other groups, so the
      // fold row the operator is standing on does not jump down the list.
      mutCosts((xs) => {
        const inGroup = (x: CostRow) =>
          x.source === "fabric_process" && fabricGroupKey(x) === g.key;
        const at = xs.findIndex(inGroup);
        const rest = xs.filter((x) => !inGroup(x));
        const before = at < 0 ? rest.length : xs.slice(0, at).filter((x) => !inGroup(x)).length;
        return [...rest.slice(0, before), ...fresh, ...rest.slice(before)];
      });
      // THE REPORT'S OWN SENTENCES for weights it could not place — said, so a
      // re-split cannot look complete while a fabric's kilograms are missing
      // from it. One sentence and a count, as the Save gate does. A clean split
      // clears the group's note.
      note(
        refusals.length === 0
          ? null
          : refusals.length === 1
            ? refusals[0]
            : `${refusals[0]} — and ${refusals.length - 1} more the Fabric Plan could not place`,
      );
    });
  }

  const fabricProcessList = (
    <ProcessFoldList<FabricGroup>
      columns={fabricFoldColumns}
      rows={fabricGroups}
      openKey={fabricOpenKey}
      onToggle={setFabricOpenKey}
      hug
      ruled
      renderPanel={(g) => (
        /* 64rem: the `5xl` its grid's `tableFrom` needs, stated because the
           list hugs (`hug`) and a `ChildGrid` root cannot size a fit-content
           box — without it the open group would squeeze the grid to cards. */
        <div className="w-[64rem] max-w-full">
          {/* THE PANEL IS THE GRID (2026-09-22) — For moved up into the fold
              row (`fabricFoldColumns`). The group's lines come from the split,
              so this grid cannot grow — and it may be emptied, like every
              pulled grid. */}
          <ChildGrid<CostRow>
            columns={fabricLineColumns(basisOf(g), g.lines)}
            rows={g.lines}
            tableFrom="5xl"
            flatRows
            renderMobileRow={(row, i) => costCard(fabricLineColumns(basisOf(g), g.lines), row, i)}
            hideAdd
            lockExisting={!editable}
            keepOne={false}
            lockRow={pulledRowLocked}
            onAdd={() => false}
            onRemove={removeCost}
          />
        </div>
      )}
    />
  );

  // ---- the totals ----------------------------------------------------------

  /** The lines that SAVE — the seeded blanks dropped. Totals, validity and the
   *  payload all read this one list, so what is counted is what is written. */
  /** An expense Qty line's quantity is the group Cut Qty, FETCHED (see
   *  `otherQtyCol`) — resolved here so the engine, the validity and the save
   *  all read the same figure the cell shows. A refusal leaves the typed
   *  value alone, so the line refuses in the engine with its own sentence. */
  const expenseQty = (c: CostRow): CostRow => {
    if (c.source !== "expense" || c.rate_type !== "per_unit") return c;
    const q = scopeCutQty(c);
    return q == null || isRefusal(q) ? c : { ...c, qty: String(q) };
  };
  const enteredCosts = costs.filter((c) => !isBlankLine(c)).map(expenseQty);

  const { totals, sales, general } = budgetFigures({
    lines: enteredCosts,
    facts: pickedFacts,
    entryDate: form.budget_date || null,
  });
  /** The picked orders' one currency and rate, read off Order Entry — null when
   *  there is none (no order yet, or orders that disagree). */
  const orderCurrency = isRefusal(sales.currency) ? null : sales.currency;
  const orderRate = typeof sales.conv === "number" ? sales.conv : null;

  // ---- the Amendment Protocol's record --------------------------------------

  /** The budget's revision history, oldest first (service order) — never the editor's
   *  state, because only the reopen RPC ever writes a revision. FROM THE BUDGET'S WHOLE
   *  READ (2026-12-01), not the header list, whose revisions are cut to id + number; a
   *  reopen re-reads it (`reopen` below) so the new revision shows. */
  const revisions = editId && openedRevisions?.id === editId ? openedRevisions.revisions : [];
  const latestRevision = revisions.length > 0 ? revisions[revisions.length - 1] : null;
  /** What the latest reopen froze — the APPROVED figures the current ones are
   *  measured against in General. Absent until a budget has been reopened. */
  const baselineRows = latestRevision?.baseline
    ? compareToBaseline(latestRevision.baseline as Pick<BudgetBaseline, "general">, general)
    : null;


  // ---- the order facts -----------------------------------------------------

  /**
   * One fact about the group: the orders' shared value when they agree, else
   * `many`. DERIVED, never stored — the budget groups orders, and these belong
   * to the orders (doc/order/budget-purchase-rates.md, "The group model stays").
   * Blank with no order picked: an empty box, not a sentence about one.
   */
  const groupFact = (get: (o: BudgetableOrder) => string | null, many: string): string => {
    if (pickedFacts.length === 0) return "";
    const first = get(pickedFacts[0]);
    return pickedFacts.every((o) => get(o) === first) ? (first ?? "") : many;
  };
  const nOrders = `${pickedFacts.length} orders`;
  /** A header figure's text — blank when it refuses (the sentence is the
   *  Field's `error`) or when no order is picked. */
  const figureText = (v: number | string | { refused: string }) =>
    pickedFacts.length === 0 || isRefusal(v) ? "" : typeof v === "number" ? fmtNumber(v) : v;
  /** A header figure's refusal, for the Field's `error`. */
  const refusalOf = (v: number | string | { refused: string }) =>
    pickedFacts.length > 0 && isRefusal(v) ? v.refused : null;
  const asText = (v: number | string | { refused: string }) =>
    pickedFacts.length === 0
      ? ""
      : isRefusal(v)
        ? v.refused
        : typeof v === "number"
          ? fmtNumber(v)
          : v;

  // ---- validity ------------------------------------------------------------

  const firstUnpriced = totals.unpriced[0] ? enteredCosts[totals.unpriced[0].index] : null;
  const unscoped = enteredCosts.find(
    (c) =>
      c.source === "expense" &&
      ((c.scope !== "sq" && !c.garment_order_id) || (c.scope === "style" && !c.style_ref_no)),
  );

  const validity = sectionValidity({
    sections: [
      { key: "budget" },
      ...BUDGET_SECTIONS.map((s) => ({ key: s.key })),
      { key: "general" },
    ],
    values: form,
    fields: [
      { section: "budget", id: "bg-date", label: "Date", required: true, empty: (f) => !f.budget_date },
    ],
    extra: [
      ...(pickedOrders.length === 0
        ? [
            {
              section: "budget",
              label: "Orders",
              message: "Add at least one garment order.",
              kind: "custom" as const,
            },
          ]
        : []),
      ...(firstUnpriced
        ? [
            {
              // THE SECTION THAT HOLDS THE FIRST ONE, so a blocked Save lands on
              // the line rather than on a section that merely totals it.
              section: sectionOfSource(firstUnpriced.source),
              // THE FIELD, so a blocked Save lands the cursor in the very box
              // whose message is now showing under it (Phase 7).
              fieldId: totals.unpriced[0].field
                ? cellId(firstUnpriced, totals.unpriced[0].field)
                : undefined,
              label: "Cost lines",
              // The ENGINE'S sentence for the first one, and the count. A list of
              // eight identical messages is noise; one plus "and 7 more" is not.
              message:
                totals.unpriced.length === 1
                  ? totals.unpriced[0].reason
                  : `${totals.unpriced[0].reason} — and ${totals.unpriced.length - 1} more unpriced ${totals.unpriced.length === 2 ? "line" : "lines"}`,
              kind: "custom" as const,
            },
          ]
        : []),
      // A TYPE WITH NO SCOPE BEHIND IT. Type is not stored — the scope is — so
      // an Order Wise line saved without its order would come back as SQ Wise,
      // and be a percentage of the whole group's sales instead of one order's.
      ...(unscoped
        ? [
            {
              section: "expense",
              fieldId: cellId(unscoped, unscoped.garment_order_id ? "style" : "order"),
              label: "Other Expenses",
              message:
                unscoped.scope === "style" && unscoped.garment_order_id
                  ? "Choose the style this expense is for"
                  : "Choose the order this expense is for",
              kind: "custom" as const,
            },
          ]
        : []),
    ],
  });

  /**
   * A BLOCKED SAVE SAYS NOTHING OF ITS OWN — it turns every row's messages on
   * (`saveAttempted`) and takes the cursor to the first one, where the sentence
   * is already sitting under its field. It used to toast the sentence, which
   * named the problem and then vanished before the operator found the box.
   */
  const revealFirstProblem = () => {
    setSaveAttempted(true);
    const p = validity.first;
    if (!p) return;
    // `p.section` is the line's section (`sectionOfSource`); its kind card is
    // opened first. A Fabric Processes line also lives inside a group's FOLD, which is not in
    // the DOM while it is shut.
    if (firstUnpriced && p.section === sectionOfSource(firstUnpriced.source)) {
      openKindOf(firstUnpriced.source);
      if (firstUnpriced.source === "fabric_process") setFabricOpenKey(fabricGroupKey(firstUnpriced));
    }
    shellRef.current?.goToSection(p.section, p.fieldId ? { fieldId: p.fieldId } : "problem");
  };

  /**
   * THE UNPRICED LINES, WALKABLE (2026-09-22). `totals.unpriced` already lists
   * every line the engine refuses, in grid order with the field it refuses
   * on; this turns each into a jump — open the line's tab (and the fold, for
   * a Fabric Processes line), then land on its box by id — for the status
   * line's "Next missing" and its "Which lines?" list. `revealFirstProblem`
   * above is the same jump for the FIRST one; this is the rest of them.
   *
   * "Next" is relative to the row holding the cursor, read off the active
   * element's id (`cellId` stamps `bl-<key>-<field>` on every box), so an
   * operator on line 7 goes to the first unpriced line AFTER 7, wrapping to
   * the top — never back to line 1 each press.
   */
  const unratedLines = totals.unpriced.flatMap((u) => {
    const row = enteredCosts[u.index];
    if (!row) return [];
    const field: LineField = u.field ?? "rate";
    const tab =
      PURCHASE_TABS.find((t) => t.source === row.source)?.label ??
      PROCESS_TABS.find((t) => t.source === row.source)?.label ??
      BUDGET_SECTIONS.find((s) => (s.sources as readonly string[]).includes(row.source))?.label ??
      "";
    const name =
      row.description?.trim() ||
      (row.item_id && nameOf(data.items, row.item_id)) ||
      `Line ${u.index + 1}`;
    return [
      {
        key: row.key,
        label: `${tab} · ${name}`,
        /* THE SPEC'S SENTENCE (0619) — the same words the Amendment Entry page
           prints for this line (`lib/orders/amendments/manual-entry.ts`). */
        message: manualEntryMessage({ source: row.source, name, field }),
        go: () => {
          const section = sectionOfSource(row.source);
          openKindOf(row.source);
          if (row.source === "fabric_process") setFabricOpenKey(fabricGroupKey(row));
          shellRef.current?.goToSection(section, { fieldId: cellId(row, field) });
        },
      },
    ];
  });
  const unpricedKeys = new Set(unratedLines.map((l) => l.key));
  /**
   * LAND A MANUAL ENTRY NEEDED JUMP (`?line=&field=`, 0619). The line is named
   * by what it IS (`budgetLineKey`) — the row keys are this screen's counters
   * and change on every open. Run once the rows exist; a key that names no
   * line says so rather than dropping the operator on the first field.
   */
  const landPendingJump = () => {
    const j = pendingJump.current;
    if (!j || mode !== "edit") return;
    pendingJump.current = null;
    const row = enteredCosts.find((c) => budgetLineKey(c as unknown as BudgetScopeLine) === j.line);
    if (!row) {
      toastError("That line is no longer on this budget — refresh it from the BOMs");
      return;
    }
    const section = sectionOfSource(row.source);
    openKindOf(row.source);
    if (row.source === "fabric_process") setFabricOpenKey(fabricGroupKey(row));
    shellRef.current?.goToSection(section, { fieldId: cellId(row, (j.field as LineField) || "rate") });
  };
  const nextUnrated = () => {
    if (unratedLines.length === 0) return;
    const held = /^bl-(k\d+)-/.exec(document.activeElement?.id ?? "")?.[1];
    const at = held ? unratedLines.findIndex((l) => l.key === held) : -1;
    unratedLines[(at + 1) % unratedLines.length].go();
  };
  const unratedStatus = totals.unratedNotice
    ? { ...unratedSummaryOf(enteredCosts.map(lineInput), totals.unpriced), lines: unratedLines, onNext: nextUnrated }
    : undefined;

  // ---- sections ------------------------------------------------------------

  const sections: FullScreenSection[] = [
    {
      key: "budget",
      label: "Budget",
      icon: Coins,
      // The orders live in this section now, so it is done once it has both.
      done: !!form.budget_date && pickedOrders.length > 0,
      content: (
        <SectionBody title="Budget">
          {/* WIDTHS, NOT TWELFTHS (Phase 6, the house convention — commits
              794b29e / 77fb979 / 8f37c22). Each field takes one of the seven
              `FIELD_WIDTH` steps by the KIND of value it holds, so a
              three-letter currency no longer spans a sixth of the pane.

              COMPACT BOXES, MORE OF THEM PER ROW (2026-09-19, four rounds in
              one day — keep all three in mind before changing this):
                1. each row cut to its own widths ended at 712 / 900 / 272 /
                   912px — a ragged edge, no column under another (shot 2946);
                2. stretching the fields to the pane filled it but blew a
                   3-letter Currency up to ~190px (shot 2947);
                3. the user: "compact the field size using the skill". So the
                   boxes keep their width STEP (raagam-screen-layout) and the
                   pane is used by putting the order facts on ONE row instead
                   of stretching any box.

                track     A term 176   B term 176   C party 200   D hug 88    E hug 88   then
                budget    Entry No     Date         Group         Currency    Exch. rate SQ Description (name 288)
                orders    SQ No        RE No        Customer      Order Qty   Cut Qty    Unit (hug 88)

                budget  176 + 176 + 200 + 88 + 88 + 288 = 1016 + 5 x 12 = 1076
                orders  176 + 176 + 200 + 88 + 88 + 88  =  816 + 5 x 12 =  876

              4. SQ DESCRIPTION MOVED UP beside the exchange rate (user, shot
                 2948): with it on the orders row the two rows ended 400px
                 apart (776 / 1176) and the gap sat right after Exchange rate.
                 Up here they end 200px apart and the widest row is 100px
                 narrower. It is an order fact on the budget's row — accepted
                 for the balance; every other order fact stays below.
              5. NO REMARK BOX (user, shot 2951: "no need remarks in new
                 budget"). It came with the first build (70c25a8, 2026-08-17),
                 was never in the client's budget blueprint, and no budget had
                 one. Only the editor dropped it: `order_budgets.remark` and the
                 optional schema field stay, so no migration was needed. The
                 approver's remark (`decision_remark`, mandatory on a reject)
                 and the Reopen remark are different fields and are untouched.

              The first five columns are shared, so Currency sits over Order
              Qty and Exchange rate over Cut Qty. The two rows split by WHO owns
              the value: the budget's own fields above, facts read off the
              picked orders below.

              A and B are `term`, not `code`: a document number in this house
              is "HO/RE/26-27/0001", 16 characters, ~150px — `code` (144)
              clipped the RE No, and Entry No followed the same series.

              6. CURRENCY, EXCHANGE RATE AND SQ DESCRIPTION REMOVED (client,
                 2026-09-19, shot 2957), then Group (same day).
              7. ONE LINE (user, shot 2959: "align it in single line using the
                 required skill"). With four boxes gone, the two rows were two
                 short lines — Entry No · Date alone above the order facts. They
                 are one FieldRow now, and the two boxes whose values are short
                 took the step that fits the VALUE (raagam-screen-layout: width
                 by the kind of value), which is what makes the line fit:

              8. SQ NO REMOVED, SQ QTY RENAMED CUT QTY (client, 2026-09-23): the
                 legacy "SQ" wording is gone from the budget. The line is now

                   Entry No  hug   88   a plain serial (0593), "1" … "9999"
                   Date      code 144   the house step for a date box
                   RE No     term 176   "HO/RE/26-27/0001"; the picker
                   Customer  party 200
                   Order Qty hug   88
                   Cut Qty   hug   88
                   Unit      num   72   "PCS" / "SETS"; a one-word label

                   88 + 144 + 176 + 200 + 88 + 88 + 72 = 856,
                   + 6 x 12 gaps = 928.

              THE CAP IS DEFINITE — 60rem, 960px: the 928 line plus 32px of
              slack so a sub-pixel font metric cannot wrap it. On any pane
              wider than 928 it is one line; narrower, the LAST box, Unit,
              folds onto a second line like any `FieldRow` — never a sideways
              scroll. Never
              `max-w-fit`: inside a container-query ancestor a content-sized cap
              resolves to zero (the Vendor bug, 8f37c22). */}
          <div className="max-w-[60rem]">
            <FieldRow>
              {/* THE BUDGET'S OWN NUMBER — a plain serial, 1, 2, 3 … (client,
                  2026-09-19), given by the database on first save (0593's
                  `trg_ob_assign_code`). A new budget shows the number it will
                  most likely get: one past the highest on the list. That is a
                  prediction, not a reservation — two people saving at once, or
                  a unit's budgets this user cannot see, can move it, and the
                  saved number is the database's. */}
              <Field label="Entry No" w="hug" htmlFor="bg-code">
                <Input id="bg-code" readOnly value={editCode ?? (editId ? "" : nextEntryNo)} />
              </Field>
              <Field
                label="Date"
                required
                w="code"
                htmlFor="bg-date"
                error={saveAttempted && !form.budget_date ? "Enter the budget date" : null}
              >
                <Input
                  id="bg-date"
                  type="date"
                  readOnly={!editable}
                  value={form.budget_date}
                  onChange={(e) => set({ budget_date: e.target.value })}
                />
              </Field>
              {/* NO GROUP BOX (client, 2026-09-19): a budget is one order's and
                  is known by its Entry No and RE No. `order_budgets.description`
                  stays in the schema and in what an older budget saved; the
                  editor just no longer asks for it. */}
              {/* NO CURRENCY, EXCHANGE RATE OR SQ DESCRIPTION (client, 2026-09-19,
                  screenshot 2957). Currency and rate are the ORDER's, fetched
                  from Order Entry and shown in the Sales bar below, which is
                  where they are used; a second, read-only copy up here was one
                  more box to read. SQ Description went because an order is
                  known by its RE No, never by its description text. */}
              {/* THE ORDER FACTS — read off the picked order, read-only, and so
                  off the Tab path by `readOnly` alone. The RE No is the one
                  picker. No SQ No (client, 2026-09-23). */}
              <Field label="RE No" required w="term" htmlFor="bg-re" error={reMessage}>
                {/* A budget saved over SEVERAL orders (the old grid allowed it)
                    shows them as text rather than a picker that could only
                    hold one of them. */}
                {editable && pickedFacts.length <= 1 ? (
                  <RecordPicker
                    id="bg-re"
                    label="RE No"
                    /* `compact` — the Field above already prints "RE No *";
                       without it the picker drew its own caption as well and
                       the label showed twice (screenshot 2958). */
                    compact
                    required
                    items={reOptions}
                    value={heldOrder?.garment_order_id ?? null}
                    onChange={(id) => pickReNo(id || null)}
                  />
                ) : (
                  <Input id="bg-re" readOnly value={groupFact((o) => o.re_no, nOrders)} />
                )}
              </Field>
              <Field label="Customer" w="party" htmlFor="bg-cust">
                <Input id="bg-cust" readOnly value={groupFact((o) => o.customer_name, "Mixed")} />
              </Field>
              {/* TWO QUANTITIES, AND PHASE 1 SHOWED THE WRONG ONE UNDER THIS NAME.
                  Order Qty is what was ORDERED (Σ po_qty — Avg Price divides by
                  it); Cut Qty is what will be MADE (order + excess + rejection +
                  approval — CMT and garment processes are priced on it). The
                  blueprint's own figures need both: 5028 sold, 5321 made.

                  A REFUSAL IS THE FIELD'S `error`, under the box, and the box
                  stays blank (Phase 7) — it used to be the box's VALUE, clipped
                  to 88px, with the whole sentence hidden in a hover `title`. */}
              <Field label="Order Qty" w="hug" htmlFor="bg-qty" error={refusalOf(sales.qty)}>
                <Input id="bg-qty" readOnly className="text-right" value={figureText(sales.qty)} />
              </Field>
              <Field label="Cut Qty" w="hug" htmlFor="bg-cutqty" error={refusalOf(groupCutQty)}>
                <Input id="bg-cutqty" readOnly className="text-right" value={figureText(groupCutQty)} />
              </Field>
              <Field label="Unit" w="num" htmlFor="bg-unit">
                <Input id="bg-unit" readOnly value={asText(sales.unit)} />
              </Field>
            </FieldRow>
          </div>

          {/* An APPROVED budget says so in the lock banner above every section
              (`locked`, below); this note is left to the other read-only states. */}
          {!editable && status !== "approved" && (
            <p className="mt-3 rounded-md border border-border bg-surface-muted px-3 py-2 text-xs text-muted-foreground">
              {status === "submitted"
                ? "This budget is with the approver. It cannot be changed until it comes back."
                : "This budget cannot be changed."}
            </p>
          )}

          {editable && status === "draft" && reviseNote && (
            <p className="mt-3 rounded-md border border-warning bg-warning-soft px-3 py-2 text-xs text-foreground" role="status">
              <b>Sent back to revise:</b> {reviseNote} — change the budget and send it for approval again. The revision
              stays open; nothing was reverted.
            </p>
          )}
          {editable && amendScope && (
            <p className="mt-3 rounded-md border border-info bg-info-soft px-3 py-2 text-xs text-info" role="status">
              Revision {amendScope.entryNo ?? ""} did not pick Order Budget — Expenses (overheads, freight), CMT and
              every rate the approved version priced stay as approved. Lines it did not price are open for their rate.
            </p>
          )}
          {/* UNASSIGNED STOCK (client 2026-11-20, No. 28): informational, never a hold. */}
          {editable && freeCover.size > 0 && (
            <p className="mt-3 rounded-md border border-info bg-info-soft px-3 py-2 text-xs text-foreground" role="status">
              {(() => {
                const s = freeStockSummary(freeCover);
                return (
                  <>
                    <b>Unassigned stock in store:</b> {s.lines} purchase line{s.lines === 1 ? "" : "s"} can be covered from
                    General stock{s.fully ? ` (${s.fully} in full)` : ""} — each shows Stock · Net under its Reqd. Budget only
                    the net deficit; move the stock to this order with Stock Transfer before it is used elsewhere. The Reqd
                    stays the BOM&apos;s and the stock is not reserved by this budget.
                  </>
                );
              })()}
            </p>
          )}
          {editable && freeStockError && (
            <p className="mt-3 text-xs text-muted-foreground" role="status">
              {freeStockError}
            </p>
          )}
          {/* NO "⚠️ Manual Entry Needed" LIST HERE ANY MORE (user 2026-10-22:
              "intha error a remove pannidu"). It printed the same missing rates
              the summary bar already counts — "55 rates missing … Which lines?"
              — eight at a time with a "Go to field" each; the bar's list and its
              Next missing are the one way to them now. */}

          {revisions.length > 0 && <RevisionHistory revisions={revisions} />}
        </SectionBody>
      ),
    },
    /* OTHER INCOMES IS GONE FROM THE RAIL (client, 2026-09-19, shot 2957):
       duty drawback and export incentives are not added to an order budget by
       the merchandiser. Hidden here, not deleted from the engine: `income`
       stays a source (the partition check, and any line an older budget
       holds), it just has no table to type one into. */
    ...BUDGET_SECTIONS.filter((s) => s.key !== "income").flatMap((s): FullScreenSection[] => {
      const lines = enteredCosts.filter((c) => (s.sources as readonly string[]).includes(c.source));
      /** THE STRIP CARRIES A COUNT even though the rail does not (operator
       *  rule 2): one tab is mounted at a time, and a line refusing on a closed
       *  tab is otherwise invisible from here. */
      const tabProblems = (source: string) =>
        totals.unpriced.filter((u) => enteredCosts[u.index]?.source === source).length;
      /** The rail row's second line: how many lines the tab holds, or that it
       *  holds none — so an empty tab and a fully-rated one no longer look
       *  alike (both draw no badge). AND THE RUPEES SO FAR (2026-09-22): the
       *  sum of the tab's priced lines, the same "refused counts 0" the
       *  Amount column's totals band uses, so progress reads as money as
       *  well as a count — "17 lines · ₹ 2,14,300".
       *  THE OPEN RATES WIN THE LINE WHILE THERE ARE ANY (user 2026-09-24,
       *  the Components-style rail): the rail no longer draws a red badge —
       *  its dot turns amber instead — so the count moves here, "17 lines · 3
       *  to rate", and the rupees come back once every line is priced. */
      const tabMeta = (source: string) => {
        const own = lines.filter((c) => c.source === source);
        const n = own.length;
        if (n === 0) return "no lines";
        const open = tabProblems(source);
        if (open > 0) return `${n} ${n === 1 ? "line" : "lines"} · ${open} to rate`;
        const sum = own.reduce((acc, r) => {
          const a = amountOf(r);
          return acc + (isRefusal(a) ? 0 : a);
        }, 0);
        return `${n} ${n === 1 ? "line" : "lines"} · ₹ ${fmtNumber(sum)}`;
      };
      /*
       * PURCHASE RATES AND PROCESS RATES ARE ONE RAIL ROW EACH, and their kinds
       * are a card list INSIDE the section, beside the grid — Fabric BOM ▸
       * Manual's shape (client 2026-10-14). See `KIND_GROUP_OF`.
       *
       * A KIND CARD CARRIES ITS OWN PROBLEM COUNT — the lines still to rate on
       * that grid — so a refusal on a kind the operator is not standing on is
       * visible beside the grid; the rail row carries the section's total.
       */
      if (s.key === "purchase" || s.key === "process") {
        const allKinds = s.key === "purchase" ? PURCHASE_TABS : PROCESS_TABS;
        /* ONLY WHAT THE ORDER PLANNED (client 2026-11-25: "no plan, hide it").
           A kind with no line on this budget is not drawn. A line comes from
           the order's plans (Fabric Plan, Accessories Plan, the process
           routes) or is typed here, so a hidden kind is one with nothing to
           rate. On an editable budget the operator can bring the empty ones
           back (`showEmptyKinds`) to add a line the plan does not carry; on a
           submitted or approved one, nothing comes back, and a section with
           nothing planned at all leaves the rail. */
        const hasLines = (source: string) => lines.some((c) => c.source === source);
        const emptyKinds = allKinds.filter((t) => !hasLines(t.source));
        const kinds =
          editable && showEmptyKinds[s.key] ? allKinds : allKinds.filter((t) => hasLines(t.source));
        if (kinds.length === 0 && !editable) return [];
        const gridOf = (source: string) =>
          source === "yarn"
            ? yarnPurchaseGrid
            : source === "fabric"
              ? fabricPurchaseGrid
              : source === "material"
                ? accessoryPurchaseGrid
                : source === "yarn_process"
                  ? yarnProcessGrid
                  : source === "fabric_process"
                    ? fabricProcessList
                    : source === "material_process"
                      ? accessoryProcessGrid
                      : garmentProcessGrid;
        const current: (typeof allKinds)[number] | undefined =
          kinds.find((t) => t.source === openKind[s.key]) ?? kinds[0];
        /* ↑/↓ walk the cards, as on ChildGrid's rail. Tab stays on fields. */
        const onCardKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          e.stopPropagation();
          const next = kinds[(i + (e.key === "ArrowDown" ? 1 : kinds.length - 1)) % kinds.length];
          setOpenKind((m) => ({ ...m, [s.key]: next.source }));
          const list = e.currentTarget.parentElement;
          window.setTimeout(() => list?.querySelector<HTMLElement>(`[data-kind="${next.source}"]`)?.focus(), 0);
        };
        return [
          {
            key: s.key,
            label: s.label,
            icon: SECTION_ICONS[s.key],
            done: lines.length > 0,
            problems: kinds.reduce((n, t) => n + tabProblems(t.source), 0),
            content: (
              <SectionBody title={s.label}>
                <div className="flex gap-4 max-md:flex-col">
                  {/* THE KIND CARDS — the same box, edge, dot and blue open
                      ring as Fabric BOM ▸ Manual's fabric list (the skin's
                      `[data-md-list-item]` / `[aria-current]` rules draw it). */}
                  {/* `data-md-list` — the list marker `listHop` (lib/focus.ts)
                      reads: ← from a rate field's left edge lands on the open
                      card, ← again on the section rail, → back into the grid
                      (user 2026-10-22). */}
                  <div data-md-list data-focus-optional className="flex w-[180px] shrink-0 flex-col self-start max-md:w-full">
                    {kinds.map((t, i) => {
                      const isOpen = t.source === current?.source;
                      const problems = tabProblems(t.source);
                      const has = lines.some((c) => c.source === t.source);
                      return (
                        <button
                          key={t.source}
                          type="button"
                          data-kind={t.source}
                          data-md-list-item=""
                          aria-current={isOpen ? "true" : undefined}
                          tabIndex={isOpen ? 0 : -1}
                          onClick={() => setOpenKind((m) => ({ ...m, [s.key]: t.source }))}
                          onKeyDown={(e) => onCardKey(e, i)}
                          className={cn(
                            "w-full border-b border-l-[3px] border-b-border px-3 py-2 text-left transition-colors last:border-b-0 focus-visible:outline-none",
                            isOpen ? "border-l-primary bg-surface" : "border-l-transparent hover:bg-surface-muted",
                          )}
                        >
                          <div className="flex min-h-7 items-center gap-2">
                            <span
                              aria-hidden
                              className={cn("h-1.5 w-1.5 shrink-0 rounded-full", has ? "bg-accent" : "bg-border-strong")}
                            />
                            <span className="min-w-0 flex-1">
                              <Truncated className="block text-[12.5px] font-medium leading-tight text-foreground">
                                {t.label}
                              </Truncated>
                              <Truncated className="block text-[10px] leading-tight text-muted-foreground">
                                {tabMeta(t.source)}
                              </Truncated>
                            </span>
                            {problems > 0 && (
                              <span
                                className="grid h-4 min-w-4 shrink-0 place-items-center rounded-full bg-danger-soft px-1 text-[10px] font-bold leading-none text-danger"
                                aria-label={`${problems} to rate`}
                              >
                                {problems}
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                    {/* OUTSIDE the cards' `data-md-list-item`s, so ↑↓ never land
                        on it. A text link, not a button: it changes what is
                        shown, not what is stored. */}
                    {editable && emptyKinds.length > 0 && (
                      <button
                        type="button"
                        tabIndex={-1}
                        className="mt-1 px-3 py-1.5 text-left text-xs text-muted-foreground hover:text-foreground hover:underline"
                        onClick={() => setShowEmptyKinds((m) => ({ ...m, [s.key]: !m[s.key] }))}
                      >
                        {showEmptyKinds[s.key]
                          ? "Hide empty"
                          : `Show ${emptyKinds.length} empty (${emptyKinds.map((t) => t.label.replace(/ (Purchases|Processes)$/, "")).join(", ")})`}
                      </button>
                    )}
                  </div>
                  {/* THE SPREADSHEET LOOK (client 2026-10-05, the
                      `erp-sheet-grid` skill on every Budgeting table): ruled
                      cells, grey sentence-case header, borderless in-cell
                      controls, "Actions" over the ✕, and the four rounded
                      outer corners. Covers the Fabric Processes fold's
                      per-group grid too. Below `5xl` the grids are cards,
                      which the sheet rules do not touch. Yarn / Fabric Purchases and every Process grid
                      take the flat, borderless cell (user 2026-10-08, erp-sheet-grid). */}
                  <div
                    className="min-w-0 flex-1"
                    data-grid-style="sheet"
                    data-grid-cells={s.key === "process" || current?.source === "yarn" || current?.source === "fabric" ? "flat" : undefined}
                  >
                    {current ? (
                      gridOf(current.source)
                    ) : (
                      <p className="py-2 text-sm text-muted-foreground">Nothing planned here for this order.</p>
                    )}
                  </div>
                </div>
              </SectionBody>
            ),
          },
        ];
      }

      if (s.key === "cmt") {
        return [{
          key: s.key,
          label: s.label,
          icon: SECTION_ICONS[s.key],
          done: lines.length > 0,
          content: (
            <SectionBody title={s.label}>
              {editable && ownLocked && <OwnSectionLockedNote entryNo={amendScope?.entryNo ?? null} />}
              <LockScope locked={ownLocked}><div data-grid-style="sheet" data-grid-cells="flat">{cmtGrid}</div></LockScope>
            </SectionBody>
          ),
        }];
      }

      return [{
        key: s.key,
        label: s.label,
        icon: SECTION_ICONS[s.key],
        done: lines.length > 0,
        content: (
          <SectionBody title={s.label}>
            {editable && ownLocked && <OwnSectionLockedNote entryNo={amendScope?.entryNo ?? null} />}
            <LockScope locked={ownLocked}><div data-grid-style="sheet" data-grid-cells={s.key === "income" ? undefined : "flat"}>{s.key === "income" ? incomeGrid : expenseGrid}</div></LockScope>
          </SectionBody>
        ),
      }];
    }),
    {
      // THE LAST ROW, READ-ONLY — the category matrix and the bottom line.
      // `done` when the profit resolves: that is the one question this page
      // exists to answer, and a refused profit is a budget still missing a fact.
      key: "general",
      label: "General",
      icon: PieChart,
      done: !isRefusal(totals.profit),
      content: (
        <SectionBody title="General">
          <BudgetGeneral summary={general} baseline={baselineRows} />
        </SectionBody>
      ),
    },
  ];

  // ---- the Amendment Protocol ----------------------------------------------

  /**
   * REOPEN AN APPROVED BUDGET — Amendment Protocol (doc/order/budget.md §4.4).
   *
   * The baseline — the approved figures and lines as they stood — is frozen
   * by the SERVER from the stored budget, through `figures.ts`, the assembly
   * this screen also reads. Built there rather than here so a stale tab cannot
   * freeze figures that were never approved.
   *
   * ONE CALL. The RPC inserts the revision and moves the budget to draft in one
   * transaction; two calls could leave a revision with no reopen, or a reopen
   * nobody can explain.
   */
  function reopen(answers: ReopenAnswers) {
    if (!editId) return;
    start(async () => {
      const res = await reopenBudget(editId, answers);
      if (!res.ok) {
        toastError(res.error);
        return;
      }
      setReopenOpen(false);
      setStatus("draft");
      setDirty(false);
      success(
        `Budget reopened${res.revisionNo ? ` as Revision ${res.revisionNo}` : ""} — its orders are unlocked until it is approved again`,
      );
      /* THE NEW REVISION'S BASELINE (2026-12-01). The history comes from the budget's
         whole read, not the header list, so it is read again here; only the history is
         taken — the grid the operator is looking at is left exactly as it is. */
      const reopenedId = editId;
      void loadOrderBudget(reopenedId).then((r) => {
        if (r.ok && r.budget) setOpenedRevisions({ id: reopenedId, revisions: r.budget.revisions ?? [] });
      });
      router.refresh();
    });
  }

  // ---- saving --------------------------------------------------------------

  function payloadOf(): Parameters<typeof createOrderBudget>[0] {
    return {
      budget_date: form.budget_date,
      description: form.description || null,
      // THE ORDERS' TERMS, SNAPSHOT — approval routing (`currency_code` in the
      // flow context) and the approver's screen read these. A group with no
      // single rate stores 1, the column's own default: nothing converts
      // through it (`inrValue` uses each order's rate).
      currency_code: orderCurrency,
      exchange_rate: orderRate ?? 1,
      orders: pickedOrders.map((o, i) => {
        const oo = orderById.get(o.garment_order_id as string);
        return {
          sno: i + 1,
          garment_order_id: o.garment_order_id as string,
          // THE SNAPSHOT, taken at save. 0428: an approved budget must keep
          // meaning what it meant.
          sales_value: oo?.sales_value ?? null,
          sales_refusal: oo?.sales_refusal ?? null,
        };
      }),
      // `enteredCosts`, NOT `costs` — the seeded blank rows are dropped here.
      lines: enteredCosts.map((c, i) => ({
        sno: i + 1,
        source: c.source as BudgetSource,
        garment_order_id: c.garment_order_id,
        item_id: c.item_id,
        description: c.description || null,
        qty: numOrNull(c.qty),
        uom_id: c.uom_id,
        rate: numOrNull(c.rate),
        notes: null,
        specification: c.specification || null,
        // NULL TOGETHER OR NOT AT ALL (0572's check) — an INR line sends no rate.
        currency_code: rupeesOnly(c.source, c.is_import) ? null : c.currency_code || null,
        ex_rate:
          rupeesOnly(c.source, c.is_import) || !c.currency_code ? null : numOrNull(c.ex_rate),
        is_foc: c.is_foc,
        is_import: c.is_import,
        process_id: c.process_id,
        basis: c.basis,
        combo: c.combo,
        rate_type: c.rate_type,
        no_of_pcs: numOrNull(c.no_of_pcs),
        no_of_units: numOrNull(c.no_of_units),
        style_ref_no: c.style_ref_no,
        component_id: c.component_id,
        sub_category_id: c.sub_category_id,
        cost_head_id: c.cost_head_id,
        stage_id: c.stage_id,
        from_bom: c.from_bom,
        // 0771 — the operations, blank end row dropped. The schema derives
        // `rate` from them when any is picked, so the two cannot disagree.
        cmt_ops: breakupOf(c.cmt_ops),
      })),
    };
  }

  function submit() {
    setSaveAttempted(true);
    /* PERMISSION OVERRIDE (0653): on an approved budget, Save asks for the
       reason first and the same save runs with it. A refusal keeps the form. */
    const doSave = (o?: OverrideSaveRequest) => start(async () => {
      const res = editId
        ? await updateOrderBudget(editId, payloadOf(), o)
        : await createOrderBudget(payloadOf());
      if (res.ok) {
        success(
          (editId ? "Budget updated" : "Budget created") +
            (o ? " — recorded in the Override Edit Report" : ""),
        );
        setDirty(false);
        setMode("list");
        router.refresh();
      } else {
        toastError(res.error);
      }
    });
    if (budgetOverride) {
      overrideCommit.request(budgetOverride, doSave);
      return;
    }
    doSave();
  }

  /** Save, then send to the approver — never one without the other. Submitting a
   *  budget whose latest edits are only in the browser is how an approver ends up
   *  approving a document nobody can reproduce. */
  function saveAndSubmit() {
    setSaveAttempted(true);
    start(async () => {
      const res = editId
        ? await updateOrderBudget(editId, payloadOf())
        : await createOrderBudget(payloadOf());
      if (!res.ok) {
        toastError(res.error);
        return;
      }
      const sent = await submitBudget(res.id as string);
      if (!sent.ok) {
        toastError(sent.error);
        return;
      }
      success("Budget sent for approval");
      setDirty(false);
      setMode("list");
      router.refresh();
    });
  }

  /** The card's Send — the SAVED budget as it stands; nothing is open to save. */
  function sendFromCard(id: string) {
    start(async () => {
      const sent = await submitBudget(id);
      if (!sent.ok) {
        toastError(sent.error);
        return;
      }
      success("Budget sent for approval");
      router.refresh();
    });
  }

  function remove(id: string) {
    start(async () => {
      const res = await deleteOrderBudget(id);
      if (res.ok) {
        success("Budget deleted");
        router.refresh();
      } else {
        toastError(res.error);
      }
    });
  }

  // ---- the list ------------------------------------------------------------

  /** The budget a queue card stands for — the one `in_budget` names. A
   *  submitted or approved budget is not deletable (with the approver / what
   *  purchase acts on), nor one ever reopened (0576's audit history):
   *  `canDeleteBudget` says so, as it did for the table's row action. */
  const budgetOfCard = (o: BudgetableOrder) =>
    o.in_budget ? (budgets.find((x) => x.id === o.in_budget?.id) ?? null) : null;

  /* NOT SENT WHILE THE BUDGET TRAILS ITS BOMs (0591) — a pending refresh or a
     line the BOM no longer has. `submitBudget` refuses it anyway; the button
     just does not offer what the server will refuse. */
  /* SHOWN WHENEVER IT COULD EVER APPLY, GREYED WITH ITS REASON UNTIL IT DOES
     (client 2026-10-05: "I couldn't find the send for approval in budget").
     It used to be HIDDEN by every one of these, so a budget with one unrated
     line or a BOM drift had no Send at all and nothing saying why — the
     operator went looking for a button that did not exist. Same rule as the
     row actions' greyed pencil: hiding is for permission only. The FIRST
     blocker is the one named, in the order the operator has to clear them. */
  const showSubmit = editable && canTransition(status, "submitted");
  const submitBlocker: string | null = !showSubmit
    ? null
    : enteredCosts.length === 0
      ? "Add the budget's cost lines first"
      : staleKeys.size > 0
          ? `Remove the ${staleKeys.size} ${staleKeys.size === 1 ? "line" : "lines"} marked "No longer on the BOM" first`
          : !validity.canSave
            ? (validity.first?.message ?? "Fill in every rate before sending")
            : null;
  const canSubmit = showSubmit && submitBlocker == null;

  return (
    <>
      {embed && mode === "list" && (
        <EmbeddedEditorWait found={budgets.some((b) => b.id === embed.id)} returnHref={embed.returnHref} what="budget" />
      )}
      <div className="space-y-4" hidden={!!embed || landing}>
        {/* ONE LIST — the orders, as cards (user 2026-09-20, screenshot 2964:
            the page "listing two type, hold the card type listing, remove the
            budget … section"). The Budgets table and its search box are gone:
            every budget is reached through its order's card, which opens it,
            and deleted there too. "+ New Budget" sits on the list band. */}

        <BudgetQueue
          /* THE SAMPLE ENTRY BAND (2026-11-30, Orders wave) — the queue draws it. */
          band={{
            title: "Budgeting",
            actions: perms.canCreate ? (
              <Button size="md" onClick={openNew}>
                + New Budget
              </Button>
            ) : undefined,
          }}
          orders={data.orders}
          onOpen={openForOrder}
          canDelete={perms.canDelete}
          canDeleteRow={(o) => !!budgetOfCard(o) && canDeleteBudget(budgetOfCard(o)!)}
          onDelete={(o) => {
            const b = budgetOfCard(o);
            if (b) remove(b.id);
          }}
          canSend={perms.canEdit}
          onSend={(o) => {
            const b = budgetOfCard(o);
            if (b) sendFromCard(b.id);
          }}
          isPending={isPending}
        />
      </div>

      <MasterFullScreen
        ref={shellRef}
        mount="overlay"
        open={mode === "edit"}
        onClose={() => setMode("list")}
        modeLabel={
          <>
            {editId ? "Editing" : "New"}{" "}
            <span className="font-semibold text-foreground">budget</span>
          </>
        }
        header={{
          // The way out, said on the band (user 2026-10-22: "back button venum").
          back: "Budgets",
          initials: "BG",
          // The order it budgets, now that there is no Group to name it by.
          title:
            (pickedFacts.length === 1 ? (pickedFacts[0].re_no ?? pickedFacts[0].order_code) : null) ??
            (form.description || (editId ? "Budget" : "New budget")),
          badges: (
            <span className="flex items-center gap-2">
              {/* No editId = never saved = Draft; a saved `draft` reads Under Progress. */}
              <StatusPill tone={budgetStatusTone(editId ? status : null)}>
                {budgetStatusText(editId ? status : null)}
              </StatusPill>
              {latestRevision && (
                <span className="text-[11px] font-medium text-muted-foreground">
                  Revision {latestRevision.revision_no}
                </span>
              )}
              {dirty && <span className="text-[11px] font-medium text-warning">● Unsaved</span>}
            </span>
          ),
          meta: (
            <>
              <span>
                {pickedOrders.length} {pickedOrders.length === 1 ? "order" : "orders"}
              </span>
              <span>· {enteredCosts.length} cost lines</span>
              {form.budget_date && <span>· {fmtDate(form.budget_date)}</span>}
              {editable && staleKeys.size > 0 && (
                <span className="font-medium text-warning">
                  · {staleKeys.size} {staleKeys.size === 1 ? "line is" : "lines are"} no longer on the BOM
                </span>
              )}
            </>
          ),
          // SUBMIT LIVES HERE, NOT IN THE FOOTER. See the file header:
          // `submitTargetOf` reads the footer's last enabled button, so Enter off
          // the last field would otherwise send the document for approval.
          right: editable ? (
            <span className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isPending}
                onClick={(e) => {
                  // `currentTarget`, never `target` — the click can land on the
                  // icon or the text node inside the button.
                  setCopyOrigin(e.currentTarget.getBoundingClientRect());
                  setCopyOpen(true);
                }}
              >
                <Copy className="h-4 w-4" aria-hidden />
                Copy From
              </Button>
              {showSubmit && (
                /* The reason sits on a WRAPPER: a disabled <button> receives no
                   mouse events in Chrome, so its own `title` never shows. */
                <span title={submitBlocker ?? undefined} className="inline-flex">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={saveAndSubmit}
                    disabled={!canSubmit || isPending}
                    aria-description={submitBlocker ?? undefined}
                  >
                    <Send className="h-4 w-4" aria-hidden />
                    Save &amp; Send
                  </Button>
                </span>
              )}
            </span>
          ) : canReopen(status) && perms.canApprove && editId ? (
            // THE ONLY WAY BACK FROM APPROVED, and the approver's alone. In the
            // header for the reason Submit is: a workflow act never sits in the
            // footer, where Enter off the last field would reach it.
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isPending}
              onClick={(e) => {
                setReopenOrigin(e.currentTarget.getBoundingClientRect());
                setReopenOpen(true);
              }}
            >
              <RotateCcw className="h-4 w-4" aria-hidden />
              Reopen (Amendment)
            </Button>
          ) : undefined,
        }}
        /* NO SAVE THAT CANNOT SAVE (user 2026-09-24). A budget that is not
           draft / rejected used to keep a dimmed "Save budget" whose click ran
           `revealFirstProblem` — which returns silently on a valid budget, so
           on an approved one the button did nothing at all. Now:
            - APPROVED: `locked` — the banner on every section and the one-Close
              footer, with "+ Raise Revision" to the register when the budget
              is for ONE order (a multi-order budget has no single order to
              pick, so it says the words without the link);
            - any other read-only state (with the approver): `viewOnly`.
           The approver's Reopen stays in the header — it is not a field. */
        locked={
          budgetOverride
            ? /* OVERRIDE EDIT MODE (0653): every section lifted; the budget
                 stays approved and the save is audited. */
              {
                message: <OverrideBanner override={budgetOverride} />,
                open: sections.map((sec) => sec.key),
              }
            : editId && status === "approved"
            ? {
                message: "This budget is approved — it and its orders are read-only. To change them, raise a revision.",
                action:
                  pickedOrders.length === 1 && pickedOrders[0].garment_order_id ? (
                    <RaiseRevisionLink orderId={pickedOrders[0].garment_order_id} />
                  ) : undefined,
              }
            : false
        }
        viewOnly={!editable && status !== "approved"}
        sections={sections}
        summary={<BudgetSummaryBar totals={totals} sales={sales} unrated={unratedStatus} />}
        footer={{
          status: dirty ? "Unsaved changes" : editId ? "All changes saved" : "New budget",
          onCancel: () => setMode("list"),
          onSave: submit,
          saveLabel: budgetOverride ? "Commit Changes (Override)" : "Save budget",
          canSave: validity.canSave && editable,
          onBlockedSave: revealFirstProblem,
          isPending,
        }}
      />

      {/* PERMISSION OVERRIDE (0653) — "Commit Changes (Override)". */}
      {overrideCommit.dialog}

      <CopyFromSheet
        open={copyOpen}
        onClose={() => setCopyOpen(false)}
        excludeId={editId}
        origin={copyOrigin}
        isPending={isPending}
        onCopy={copyFrom}
      />

      {reopenOpen && (
        <ReopenBudgetSheet
          onClose={() => setReopenOpen(false)}
          origin={reopenOrigin}
          isPending={isPending}
          budgetLabel={editCode ?? (form.description || "budget")}
          onReopen={reopen}
        />
      )}

      <CmtBreakupSheet
        open={!!breakupRow}
        onClose={() => setBreakupKey(null)}
        origin={breakupOrigin}
        title={
          breakupRow
            ? [
                "CMT breakup",
                breakupRow.style_ref_no ?? breakupRow.description,
                coordinateName(breakupRow),
                /* FROM THE APPROVED SAMPLE (2026-11-16): said while the breakup
                   is still exactly the sample's operations. */
                sampleBreakupLabel(breakupRow),
              ]
                .filter(Boolean)
                .join(" · ")
            : "CMT breakup"
        }
        rows={breakupRow?.cmt_ops ?? []}
        options={data.cmtProcesses}
        editable={editable}
        onChange={(ops) => breakupRow && setBreakup(breakupRow.key, ops)}
      />
    </>
  );
}

const SOURCE_LABEL = Object.fromEntries(AMENDMENT_SOURCES.map((x) => [x.value, x.label]));
const TYPE_LABEL = Object.fromEntries(AMENDMENT_TYPES.map((x) => [x.value, x.label]));

/**
 * Every reopen of this budget, newest first — who, when, why. Read-only, and
 * text only: the history is append-only in the database (0576), so nothing
 * here is a field.
 *
 * Rows of text rather than a table (a screen composes, it does not draw): four
 * short facts and a sentence, with nothing to sort or select.
 */
function RevisionHistory({ revisions }: { revisions: OrderBudget["revisions"] }) {
  return (
    <div className="mt-5">
      <h3 className="mb-2 text-[13px] font-bold uppercase tracking-wide text-foreground">
        Revisions
      </h3>
      <ol className="divide-y divide-border rounded-lg border border-border">
        {[...revisions].reverse().map((r) => (
          <li key={r.id} className="space-y-0.5 px-3 py-2">
            <div className="flex flex-wrap items-baseline gap-x-3 text-sm">
              <span className="font-semibold">Revision {r.revision_no}</span>
              <span>{SOURCE_LABEL[r.source] ?? r.source}</span>
              <span>{TYPE_LABEL[r.amendment_type] ?? r.amendment_type}</span>
              <span className="text-xs text-muted-foreground">
                {[r.reopened_by_name, fmtDateTime(r.reopened_at)].filter(Boolean).join(" · ")}
              </span>
            </div>
            <p className="text-sm text-muted-foreground">{r.reason}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}

function OwnSectionLockedNote({ entryNo }: { entryNo: string | null }) {
  return (
    <p className="mb-2 rounded-md border border-border bg-surface-muted px-3 py-2 text-xs text-muted-foreground">
      Read-only under revision {entryNo ?? ""} — it did not pick Order Budget. Use + Add module on the revision to
      open Order Budget.
    </p>
  );
}
