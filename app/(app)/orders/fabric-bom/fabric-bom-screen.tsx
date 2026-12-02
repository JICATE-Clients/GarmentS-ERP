"use client";

/**
 * Orders ▸ Fabric BOM — step 3 of the client's order flow (0426).
 *
 * TWO SURFACES, one route. `mode === "list"` is the merchandiser's work queue —
 * one row per confirmed garment ORDER, not one per document, so an order with no
 * BOM is visible as "Pending" rather than absent. `mode === "edit"` is the
 * editor, a full-screen takeover for the reason the Material BOM records: a page
 * mount left the module sidebar beside the section rail, putting two navigation
 * lists on screen and leaving ~1090px for a wide grid.
 *
 * ## THE LINE GRID IS ONE ROW PER FABRIC (client, 2026-08-17)
 *
 * It shipped as `forceCards`, on the reading that 14 columns cannot fit and that
 * the responsive table would answer with a horizontal scrollbar — the operator
 * fills the first cell, then drags a bar to reach the last one with the first
 * scrolled out of sight (the operator's five, rule 4).
 *
 * BOTH HALVES OF THAT WERE TRUE AND THE CONCLUSION WAS STILL WRONG. Cards cost
 * FOUR bands of screen per line, so three fabrics filled the viewport and the
 * operator could not see one line against the next — while the pane itself sat
 * inside two inches of empty margin on either side, because `max-w-[1180px]`
 * caps every rail editor.
 *
 * The scrollbar was never caused by the number of columns; it is caused by their
 * declared widths summing past the pane. So the fix is the two things that
 * changes: the section sets `wide` (lifting the cap to 1720px) and every column
 * is declared narrow enough that the sum fits inside it. Rule 4 is honoured
 * rather than worked around — there is still no sideways scroll, and below the
 * breakpoint `ChildGrid` falls back to stacked cards by itself.
 *
 * WHAT MUST NOT BE ADDED BACK IS A WIDE COLUMN. `Fabric` is the single flexible
 * one on purpose; give a second column its slack and the sum grows past 1720 and
 * the scrollbar returns, on a screen nobody re-measures.
 */

import { RaiseRevisionLink } from "@/components/orders/raise-revision-link";
import { OverrideBanner, useOverrideCommit, type OverrideSaveRequest } from "@/components/orders/override-commit";
import { SourceTag } from "@/components/orders/source-tag";
import { areaOverride } from "@/lib/orders/overrides/override-modules";
import type { OverrideEditState } from "@/lib/orders/overrides/types";
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Layers,
  ListChecks,
  Shapes,
  Waypoints,
  Ruler,
  Spool,
  Copy,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { RowHoverRemove } from "@/components/ui/row-hover-remove";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
/* A Combobox, so the Manual sheet's Table width cell PICKS rather than accepts:
   typed text in one is a SEARCH and is never committed (`commit` in
   combobox.tsx). That is what makes the declared dia list mean something. */
import { Combobox } from "@/components/ui/combobox";
import { Textarea } from "@/components/ui/textarea";
import { Field, FieldGrid, FieldRow, RequiredScope } from "@/components/ui/field";
import type { FieldSize } from "@/lib/ui/sizes";
import {
  ChildGrid,
  GRID_HEADER_TEXT,
  gridKeyNav,
  RowRemoveChip,
  type ChildGridColumn,
} from "@/components/masters/child-grid";
import { StyleIdentityBand } from "@/components/orders/style-identity-band";
import {
  MasterFullScreen,
  SectionBody,
  type FullScreenSection,
  type MasterFullScreenHandle,
} from "@/components/masters/master-full-screen";
import { RecordPicker } from "@/components/masters/record-picker";
import { Sheet } from "@/components/ui/sheet";
import { CopySourceCard, CopySourceChooser } from "@/components/orders/copy-source-chooser";
import { SampleThumb } from "@/components/sales/sample-thumb";
import { SubSheetFooter } from "@/components/orders/sub-sheet-footer";
import { Truncated } from "@/components/ui/truncated";
import { Toggle } from "@/components/ui/toggle";
import { useToast } from "@/components/ui/toast";
import { loadFabricBomOrderContext } from "@/lib/orders/fabric-bom/order-context-actions";
import { sharedCall } from "@/lib/shared-call";
import { PATTERN_STATUSES } from "@/lib/orders/cad-lifecycle/types";
import { planPatternFill, type PatternFillEntry, type PatternFillLine } from "@/lib/orders/fabric-bom/pattern-fill";
import {
  diaText,
  fabricFormOf,
  patternLineFor,
  planComponentFill,
  type ComponentAddition,
} from "@/lib/orders/fabric-bom/pattern-components";
import { cn } from "@/lib/utils";
import { today as calendarToday } from "@/lib/calendar";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { maxRowKey, useKeptTyping } from "@/lib/use-kept-typing";
import { useOpenIntent } from "@/lib/use-open-intent";
import { useTabResume } from "@/lib/workspace-tabs";
import { useEditorPresence, useRecordLanding } from "@/lib/editor-presence";
import { useEmbeddedEditor, type EmbedTarget } from "@/lib/use-embedded-editor";
import { EmbeddedEditorWait } from "@/components/orders/embedded-editor-wait";
import { sectionValidity } from "@/lib/screens/validity";
import { fmtDate, fmtNumber } from "@/lib/format";
import { sortBySize } from "@/lib/masters/size-order";
/* THE QUEUE, WHOLE — the filter bar, the counted Status facet, the summary
   sentence and the six-across cards, shared with Material BOM rather than
   drawn a second time here. See the header comment on that file. */
import { BomQueue } from "@/components/orders/bom-queue";
import type { CardStat } from "@/components/masters/mobile-card-list";
/* THE BASIS VOCABULARY IS NO LONGER IMPORTED (0494). `FABRIC_BASES`,
   `FABRIC_BASIS_LABELS`, `fabricBasisOf` and `FabricBasis` all served the line's
   Split cell and the line explosion behind it; `requirementRows` now hardcodes
   `colour_size`, because grams are stated per size and fabric is dyed per
   colourway. They are still exported and still used by the ENGINE — only this
   screen stopped needing them. */
import {
  fabricRequirementRows,
  fabricSlices,
  isRefusal,
} from "@/lib/orders/fabric-bom/requirement";
import type { OrderProductionInput } from "@/lib/orders/material-bom/requirement";
import {
  KNIT_TYPE_OPTIONS,
  type FabricBom,
  type OrderFabricSeedRow,
  type OrderPalette,
} from "@/lib/orders/fabric-bom/types";
/* THE ORDER'S OWN TWO DESCRIPTIONS, borrowed rather than restated (screenshot
   2581). `gsmRange` already prints legacy's exact "175 - 185" form, and
   `ITEM_SUB_TYPE_OPTIONS` is the Solid / Melange / Yarn Dyed vocabulary the
   order stores — re-deriving either here is how the two screens come to
   disagree about the same structure. */
import { gsmRange, ITEM_SUB_TYPE_OPTIONS } from "@/lib/orders/amendments/combo-rules";
/* THE MANUAL TAB'S ARITHMETIC, all of it (0494). Not one line of it is written
   here: `check-fabric-bom.mts` vectors these, and the server action reads the
   same `consumptionMap` and `gramsFor` when it stores the requirement — so the
   weight the planner works from and the figure a purchase order is checked
   against cannot be derived twice. */
import {
  CALC_MODE_OPTIONS,
  calcModeOf,
  calculatedGrams,
  averageWeightKg,
  consumptionMap,
  effectiveLength,
  consQtyOf,
  gramsFor,
  manualProblem,
  componentIdsOf,
  mappedFormsOf,
  mappedPanelsFor,
  panelKeyOf,
  panelTaken,
  samePanels,
  takenPanels,
  widthFormOfFabricForm,
  type ManualPanel,
  unassignedCombos,
  type ManualSizeInput,
} from "@/lib/orders/fabric-bom/manual";
/* The footer for an overlay with NO SAVE OF ITS OWN — the same one Combos ▸
   Structure Details and Quantities ▸ Assortments use, and for the same reason:
   the rows it edits are written by THIS screen's Save. It exists because three
   overlays that correctly had no footer were all reported as "missing save
   button" (client 2026-08-14). */
/* Fabric Process (0492). The grid decides COLUMNS and nothing about where it
   sits — this screen supplies the box, one card per fabric. See its header for
   why that shape rather than the Style ▸ Process [Click] button. */
import { FabricProcessGrid } from "@/components/orders/fabric-process-grid";
import {
  blankFabricProcess,
  blankFabricProcessScope,
  colouredStageIds,
  processRowInScope,
  routeStepCount,
  /* 0570 — every stage fault in the whole document, as sentences. The SAME
     function the server action reads, so "what the grid warns about", "what
     Save refuses" and "what the action refuses" are one rule with one
     wording. See its header for why the picker narrowing is not a guard. */
  stageRouteProblems,
  stageRank,
  type FabricProcessRow,
  type FabricProcessScope,
} from "@/lib/orders/fabric-bom/processes";
/* FILL FROM APPROVED SAMPLE (user 2026-11-16) — the rule and its read. */
import { sampleFabricBomFill } from "@/lib/orders/sample-link/fabric-bom-fill";
import { loadOrderSampleFabrics } from "@/lib/orders/sample-link/fabric-actions";
/* PRINT CHECKPOINTS A + B and the per-branch print gate (client 2026-09-19) —
   the same functions the server's guard reads. */
import { printRouteProblems, printedGroup } from "@/lib/orders/fabric-bom/print-route";
import { diaKey, knitLabel, knitTypesOfDia, manualDiaKnitProblems } from "@/lib/orders/fabric-bom/dia-knit";
/* WHERE THIS FABRIC COMES FROM (0564, `doc/order/fabriprocess.md` §2) — the
   planner's Default Rule 1 / Rule 2 choice, declared PER FABRIC because one
   order legitimately knits the body and buys greige rolls for the collar rib.
   The screen states it; `suppressedBySource` is what the demand engine reads. */
import {
  FABRIC_SOURCES,
  FABRIC_SOURCE_LABELS,
  asFabricSource,
  effectiveFabricSource,
  sourceFromRoute,
  stepSuppressedBySource,
  suppressedBySource,
  type FabricSource,
} from "@/lib/orders/fabric-bom/fabric-source";
/* Yarn Process (0493). NO grid component beside `FabricProcessGrid`: this tab
   flattened to four columns on the client's spec, so its cells live here with
   the dia and palette columns rather than in a file of their own. */
import { YarnProcessGrid } from "@/components/orders/yarn-process-grid";
/* LEGACY'S `[+]` ROW, for BOTH route tabs (client 2026-09-03, screenshots 2652 +
   2653). One component rather than two accordions, and it is not a `ChildGrid`
   for a structural reason its own header states: a `<tr>` cannot carry a panel
   beneath its cells, and a panel outside `data-grid-row` is invisible to Tab. */
import {
  ProcessFoldList,
  type FoldListColumn,
} from "@/components/orders/process-fold-list";
import {
  comboKey,
  compositionsBuyingYarn,
  conversionDetailsFromDraft,
  conversionDetailsToDraft,
  deriveYarnRows,
  yarnRowAnswered,
  type FabricComposition,
  type FabricGross,
  type RouteStage,
  type YarnAnswer,
  type YarnRow,
  type YarnStageRow,
} from "@/lib/orders/fabric-bom/yarn-process";
import {
  claimedColoursOf,
  conversionDetailsOf,
  conversionStepLossesOf,
  conversionLinksOf,
  conversionStepProblems,
  linkedLooseFabricIds,
  planConversions,
  withoutConversionSteps,
  yarnPurchaseWithConversion,
} from "@/lib/orders/fabric-bom/loose-conversion";
import { colorLossesFromDraft, colorLossesToDraft } from "@/lib/orders/fabric-bom/color-loss";
import { yarnStageProblems } from "@/lib/orders/fabric-bom/yarn-stage-routes";
import type {
  BomTaskRow,
  FabricBomCopySource,
  FabricBomFormData,
} from "@/lib/orders/fabric-bom/service";
import {
  createFabricBom,
  deleteFabricBom,
  loadBomYarnComposition,
  loadFabricBom,
  updateFabricBom,
} from "@/lib/orders/fabric-bom/actions";
/* `ClothText` — the read-only cell the Components tree already draws, borrowed
   for the Fabric Process row rather than redefined (2026-09-03). */
import { ClothText, ComponentMapBody } from "@/components/orders/component-map-sheet";
import {
  YarnDyedSheet,
  repeatPositionLabel,
  type YdCombinationRow,
} from "@/components/orders/yarn-dyed-panels";
import { FabricBomReportsSheet } from "@/components/orders/fabric-bom-reports-sheet";
import { withYdRepeatBlend, yarnShadesFrom, type YdRepeatRow } from "@/lib/orders/fabric-bom/yarn-dyed";
import {
  isPieceDyed,
  isYarnDyed,
  missingFabricLineFields,
  sameFabricType,
} from "@/lib/orders/fabric-bom/fabric-line-rules";
import type { FabricOption } from "@/lib/orders/fabric-bom/fabric-options";
import { FabricQuickCreateSheet } from "@/components/masters/fabric-quick-create-sheet";
import {
  declaredPanelsFor,
  seedFabricItemOk,
  fabricFormLabel,
  layoutTypeLabel,
  fabricGroupKey,
  panelGroupKey,
  panelKey,
  rollUp,
  ydPartKey,
  type StyleComponentDecl,
} from "@/lib/orders/fabric-bom/component-map";
import { nextYdPartName, ydPartProblems, ydPartsOf } from "@/lib/orders/fabric-bom/yd-part";

/**
 * REACT KEYS FOR NEW ROWS — a module counter, NOT a `useRef` (2026-09-02).
 *
 * ## WHY IT MOVED OUT OF THE COMPONENT
 *
 * It was `const keySeq = useRef(0)` with `newKey = () => \`k${keySeq.current++}\``,
 * and that produced three ERROR-level React Compiler lints the moment the panel
 * and yarn-dyed handlers became FACTORIES — `panelHandlers(anchor)` and
 * `ydFor(anchor)` are CALLED DURING RENDER (once for the [Detail] popup, once
 * per style in the Components section), and the closures they hand back call
 * `newKey()`. The compiler cannot prove a closure returned by a render-phase
 * call is never invoked during render, so it reports "Cannot access refs during
 * render" — and then skips compiling the whole component, which surfaces as a
 * third error against an untouched `descriptorFor` ("existing memoization could
 * not be preserved").
 *
 * Verified as a regression rather than a pre-existing warning: linting
 * `git show HEAD:` of this file reports 0 of the three.
 *
 * ## A COUNTER IS ENOUGH, AND A REF WAS ALWAYS MORE THAN WAS NEEDED
 *
 * These keys exist so `ChildGrid` can tell one unsaved row from another. React
 * compares keys only among SIBLINGS in one list, so they need to be unique, not
 * to start at zero or to be per-mount — and a monotonic module counter is
 * strictly MORE unique than a per-mount one. Nothing reads the number.
 *
 * Never a database id: a row that has not been saved has none, which is the
 * whole reason this exists.
 */
let keySeq = 0;
const nextKey = () => `k${keySeq++}`;

/**
 * The five reads an order pick needs — production, palette, component
 * declarations, fabric seed, pattern — as ONE server action shared by the five
 * effects below (`sharedCall`). They stay five effects, each keyed and guarded
 * as before and each reading only its own part, so a part that fails to read
 * still blocks nothing else; they just stop queueing behind one another
 * (server actions run one at a time). See `loadFabricBomOrderContext`.
 */
const orderContext = (garmentOrderId: string) =>
  sharedCall(`fabric-bom-order:${garmentOrderId}`, () => loadFabricBomOrderContext(garmentOrderId));

/**
 * IS THE `Source` CONTROL OFFERED? (client, 2026-09-16 — "just hide it, if may
 * need can enable it".)
 *
 * 0564 built it for the client's own Rule 1 / Rule 2 spec earlier the same day:
 * a fabric bought as ready-knitted greige or as finished dyed rolls buys no
 * yarn and runs no Knitting, so the demand shifts to the purchased roll weight.
 * Real and useful — for a factory that buys cloth. This one knits its own, so
 * the control is one nobody would ever move.
 *
 * HIDDEN, NOT DELETED, and the distinction is the whole point of the flag.
 * Everything behind it stays: the column, its CHECK, `suppressedBySource`,
 * `routeForSource`, `yarnPurchase`'s exclusion and their vectors. Flip this to
 * `true` and the feature is back, with no migration and nothing to rebuild.
 *
 * SAFE BECAUSE THE DEFAULT IS THE ANSWER. Every scope row reads `yarn_knit`
 * whether or not anything can set it — the column default, `asFabricSource`'s
 * fallback and `blankFabricProcessScope` all say so — and `yarn_knit`
 * suppresses nothing. So hiding this changes no figure on any document; it
 * removes a choice, not a behaviour. That is exactly what made it safe to hide
 * and what would make it unsafe to hide the `Assort Colour-Wise` toggle beside
 * it, whose off-state is not its stored state.
 */
const SHOW_FABRIC_SOURCE = false;

/**
 * FABRIC PLAN ▸ DIA / SIZE WIDTH DETAILS IS HIDDEN "FOR NOW" (user 2026-10-16,
 * screenshot 3580: "the last table hide it"). Only the panel goes: the rows
 * still load and save untouched, nothing requires them, and flipping this back
 * to `true` restores the panel with nothing to rebuild.
 */
const SHOW_DIA_PANEL = false;

type Perms = { canCreate: boolean; canEdit: boolean; canDelete: boolean };

/** One editable line. `key` is React's, never the database id — `ChildGrid`
 *  requires it and a new row has no id to offer. */
type LineRow = {
  key: string;
  id: string | null;
  style_ref_no: string;
  combo: string;
  structure_id: string | null;
  /* THE PANEL AND ITS COORDINATE, added by 0495 for the Components mapping.
     A PAIR: the Style declares FRONT BODY *of* PIECES, so the component alone
     does not identify a panel. `coordinate_id` is filled FROM the chosen panel
     (`availablePanels` offers every declared coordinate's panels), never picked
     separately — the declaration already pairs them. */
  coordinate_id: string | null;
  component_id: string | null;
  /**
   * WHICH PANEL ROW OF THE [Detail] SHEET THIS LINE BELONGS TO — client-side
   * only, never stored and never sent (0495).
   *
   * A panel is N lines, one per colourway, normally gathered by their shared
   * `component_id`. That works for every line that HAS one and fails for the
   * moment between "+ Add part" and the operator choosing a panel: those N
   * lines all carry `component_id: null`, so grouping by it would draw them as N
   * separate blank rows — one click of Add, four rows. Grouping every null
   * together is the opposite failure: two Adds merge into one row and the second
   * looks like it did nothing.
   *
   * So a blank panel gets one uid shared by its lines, and a mapped one is
   * gathered by its component as before. DERIVED ON LOAD rather than stored: the
   * database already answers this for a saved line, and a column would be a
   * second, staler copy of the component id.
   */
  panel_uid: string;
  item_id: string | null;
  /** YD PART (0596) — which allocation of a yarn-dyed fabric this panel is cut
   *  from (TOP, BOTTOM, …). "" = the fabric's only part. See `ydPartKey`. */
  yd_part: string;
  fabric_type: string;
  /* Legacy Components ▸ "Required Color". `combo` is the ASSORT colour; this is
     the colour the panel is required in within it. Edited on the [Detail]
     sheet as well as in the line's own Colour cell — one field, two doors. */
  color_name: string;
  /** 'open' | 'tubular' — legacy's "Type" (0495). Mandatory once a fabric is named. */
  fabric_form: string;
  /**
   * 'open_width' | 'tubular' (0530) — the PANEL's chosen Layout Type, entered
   * BEFORE its Component and gating that picker. NOT `fabric_form` above,
   * which is a colourway-row field entered after Component and answers a
   * different question — see the migration's own header for all three
   * Open/Tubular-shaped columns in this module and why none of them merge.
   */
  layout_type: string | null;
  required_print: string;
  specification: string;
  /* THE UNIT SURVIVED ITS THREE NEIGHBOURS (client, 2026-09-01). 0494 moved the
     requirement onto the manual ENTRIES, so `consumption`, `wastage_pct` and
     `requirement_basis` stopped being read — `requirementRows` iterates entries
     and hardcodes the 'colour_size' basis. This one is still live: `entryFabric`
     resolves `uom_id` off the lines sharing a structure and stamps it on every
     requirement row, refusals included. All four columns remain on
     `order_fabric_bom_lines`; only the cells are gone. */
  /** Yarn-dyed only (0513 · 0514) — the UOM the stripe repeat ratio is in, from
   *  the UOM MASTER. `consumption_uom_id` below is the unit the consumption
   *  FIGURE is in and is auto-filled off the fabric master: two UOM references
   *  on one row, answering two different questions. */
  mixing_uom_id: string | null;
  no_of_colors: number | null;
  consumption_uom_id: string | null;
  /**
   * CARRIED, NOT SHOWN — AND THAT IS THE WHOLE POINT (2026-09-16).
   *
   * Neither has a cell: the client removed `consumption`'s on 2026-09-01 and
   * `dia`'s with it, and neither is being put back here. They are in this type
   * so that a SAVE RE-SENDS WHAT WAS ALREADY STORED, which is exactly what the
   * removal note above this block said would be required "with a stored value".
   *
   * THE PRECONDITION THAT MADE THE REMOVAL SAFE HAS LAPSED. That note justified
   * dropping the three columns by measuring them: "catalog-verified NULL on
   * every one of the 0 stored lines". The table had no rows, so the check was
   * VACUOUS — it proved nothing and reads as proof. `seedFabricBomFromCad`
   * (`lib/orders/cad/actions.ts`) is the writer that made it non-vacuous: it
   * updates `consumption`, `dia` and `consumption_uom_id` on these rows from a
   * submitted CAD marker. The unit was still in the payload and the other two
   * were not, so every Save deleted-and-reinserted the lines with both nulled —
   * silently, leaving "— KGS" where a figure had been.
   *
   * Both are read: `requirement.ts` reads `line.consumption`, and `lines.dia`
   * is CAD's own round trip (`cad/service.ts` labels with it, `cad/weights.ts`
   * tests markers for agreement on it). NOTE `lines.dia` IS NOT THE DIA THE
   * REPORTS PRINT — those read `order_fabric_bom_manual_sizes.dia`, a different
   * column at a different grain. Three dia stores in this module; do not fold.
   *
   * `dia` is a string for the reason `ManualSizeRow` states (a controlled
   * `<Input>` needs one) and to be cell-ready; `consumption` stays a number
   * because nothing types it here and nothing should.
   */
  dia: string;
  consumption: number | null;
  notes: string;
};

/**
 * One size row of a Manual ENTRY (0494).
 *
 * EVERY MEASUREMENT IS A STRING HERE AND A NUMBER IN THE DATABASE, exactly as
 * `DiaRow` records for `dia` and for the same reason: a controlled `<Input>`
 * cannot hold "1." or "" as a number, so the form keeps text and `numOrNull`
 * converts once, in `submit`.
 *
 * `size_id` IS NOT TYPED AND IS NOT PICKED. These rows are DERIVED — one per
 * size the ORDER states — so the grid has no "+ Add" and no ✕, and the planner
 * fills measurements into a list they cannot lengthen. Same shape Color/Print
 * Details' read-only panels take, one degree along: there the whole panel is the
 * order's, here the order supplies the ROWS and the planner supplies the CELLS.
 */
type ManualSizeRow = {
  key: string;
  size_id: string | null;
  /** The knitting / finishing diameter — prepopulated from the dias declared on
   *  Color/Print Details, and editable (client spec, point 5). */
  dia: string;
  /** The commercial width the cloth is purchased at. A SECOND width, not a
   *  restatement of the dia. */
  purchase_width: string;
  /** GRAMS per garment. Typed in direct mode, derived in calculated. */
  grams: string;
  /**
   * The PANEL width on the cutting table — the calculated mode's own input, and
   * what the weight multiplies. NOT `dia`, which is the roll's diameter and a
   * constraint; 0495 renamed this from `width` because one word for both is how
   * a later reader multiplies by the wrong one and gets a plausible number.
   */
  table_width: string;
  length: string;
  /** The cutting allowance ADDED TO THE LENGTH (0524) — `effectiveLength`
   *  records the same-day 0523→0524 reversal on this field. */
  length_tolerance: string;
  /** "Cons Qty" — units of cloth per garment. BLANK MEANS 1 (`consQtyOf`). */
  cons_qty: string;
  /**
   * THE "Widths" [Click] POPUP'S OWN FIELD (0526) — legacy's "Width Details"
   * sub-form shows eight columns (screenshot 2681: Width | Width Tolerance |
   * Width | Calculated Width | Final Width | Width For Calc | Finished Width
   * | Purchase Width), but the operator's own correction is that only TWO are
   * real: this and `purchase_width` above. 0525 shipped `roll_width` /
   * `roll_width_tolerance` for the first pair instead — wrong, reverted the
   * same day. The other six columns are not stored anywhere.
   */
  finished_width: string;
};

/**
 * One Manual ENTRY (0494) — a fabric structure, a SET of panels, and a gram
 * weight per size. **The tab's counting unit.**
 *
 * `panels` IS A SET, and that is the whole reason this is not a fabric
 * line. The client's Scenario A groups Front Body, Back Body and Sleeve at one
 * combined 180 g; a per-component row could not hold that without inventing a
 * split between them, and the invented number would drive a purchase.
 *
 * `id` is the DATABASE id and `key` is React's — a new entry has none of the
 * first and always has the second, exactly as `LineRow` records.
 */
type ManualEntryRow = {
  key: string;
  id: string | null;
  /** Which style this weight is for; "" = every style (0495). BY VALUE, like
   *  every style reference in orders. */
  style_ref_no: string;
  /** 'open_width' | 'tubular' | "" — the physical state of the cloth. */
  width_form: string;
  /**
   * THE CLOTH THIS WEIGHT IS FOR — `items.id`, and the entry's key since 0522
   * (client 2026-09-03, legacy screenshots 2666 · 2667: the Manual row leads
   * with a Fabric column and has no Structure column).
   */
  item_id: string | null;
  /** YD PART (0596) — which allocation of a yarn-dyed fabric this piece weight
   *  is for. "" while the fabric has only one. */
  yd_part: string;
  /** DERIVED FROM `item_id`, never typed — the fabric's `items.category_id`.
   *  Held on the row because the GSM lookup and the size explosion both key by
   *  it; the server re-derives it on save, so a stale value cannot survive. */
  structure_id: string | null;
  /** 'direct' | 'calculated'. */
  calc_mode: string;
  /** Legacy's "Component Proc. Loss %". */
  wastage_pct: string;
  /** Legacy's "EndBit Loss %" — a second allowance on the same row (0522). */
  endbit_loss_pct: string;
  /** The knitting gauge (0762) — "" while unnamed. Read by the knitter's PO. */
  gauge_id: string;
  /** Loop length in mm (0762) — "" while untyped. Read by the knitter's PO. */
  loop_length: string;
  /** Legacy's "Assort Color wise" checkbox (0522). */
  assort_color_wise: boolean;
  /** The colourways this entry's weight is for, when `assort_color_wise` is on
   *  (0567). Plain strings: a combo is text on this whole document (0426), not
   *  a uuid. Read ONLY while the toggle is on — the engine passes
   *  `assort_color_wise ? combos : null`, so an empty set under a toggle that
   *  is off means nothing, and an empty set under a toggle that is ON is
   *  refused rather than read as "every colourway". */
  combos: string[];
  /** Legacy's "Size Wise" toggle (0523). TRUE gives every size its own row;
   *  FALSE — THE DEFAULT since 2026-09-04 — asks once and writes the answer to
   *  every size. See `blankManualEntry` below. */
  size_wise: boolean;
  /** 0955 — the approved-sample fill filled this entry (the rail's SAMPLE tag). */
  from_sample: boolean;
  /** WHICH PANELS THIS WEIGHT COVERS — (coordinate, component) PAIRS since
   *  0569. A Set item declares one component under TWO coordinates (TOP's ALL
   *  BODY and BOTTOM's ALL BODY), so the component id alone cannot say which
   *  panel is meant — see `ManualPanel`. */
  panels: ManualPanel[];
  sizes: ManualSizeRow[];
};

/**
 * A size row as the sheet's grid renders it — the stored row PLUS what the order
 * calls that size and whether the order still states it.
 *
 * SPREAD, NOT NESTED. `ChildGrid<T>` constrains `T extends { key: string }`, so a
 * `{ row, label }` wrapper would have to carry a second key meaning the same
 * thing as the one inside it — two identities for one row, which is how a grid
 * comes to re-mount every row on a render nobody expected. The derived fields
 * ride alongside, and every write goes through `setSizeCell`, which addresses
 * the state by key.
 */
type ManualDisplayRow = ManualSizeRow & { label: string; declared: boolean };

/**
 * GONE FROM THE LINE, AND THE COLUMNS ARE WHY (client screenshot 2581,
 * 2026-09-01): legacy's FabricAllocation tab carries no Dia, no required-by date
 * and no rate, and the instruction was "only from legacy screen field, no more
 * extra field".
 *
 * `dia`, `required_by` and `rate` are STILL COLUMNS ON `order_fabric_bom_lines`.
 * Dropping them would be destructive for a UI-only change, and 0490 argues for
 * `dia` at length. They were catalog-verified NULL on every one of the 0 stored
 * lines before the cells went, which is the convention 0408 / 0430 / 0434 use —
 * with a stored value they would have had to stay in this type, loaded and
 * re-sent, or the next Save would blank them.
 *
 * REMOVING THE LINE'S Dia REVERSES `579b56c`, from earlier the same day. The
 * declared list it picked from is NOT removed: Color/Print Details ▸ Dia / Size
 * Width Details is one of legacy's own four panels (screenshot 2577).
 */

/**
 * One Color/Print Details ▸ Dia / Size Width Details row (0490).
 *
 * `dia` IS A STRING HERE AND A NUMBER IN THE DATABASE, like every numeric cell
 * on this screen. A controlled `<Input>` cannot hold "1." or "" as a number, so
 * the form keeps text and `numOrNull` converts once, in `submit` — the same
 * shape `consumption`, `wastage_pct`, `rate` and the line's own `dia` all use.
 */
type DiaRow = {
  key: string;
  knit_type: string;
  dia: string;
};

/**
 * One row of a READ-ONLY palette panel — a colour, a yarn colour or a print.
 *
 * ONE VALUE, NOT `{ type, value }` (client 2026-09-01: "the fields or screens
 * for Yarn Dyeing and Dyeing Print are not required on this tab and should be
 * left out", alongside "all the color, yarn color and roll-form print details
 * … must automatically auto-fill"). The two panels were Yarn Dyeing and Fabric
 * Dyeing, each carrying the DYEING TYPE — Y/D, Melange, Dyed — beside its
 * colour. That type is how a colour is ACHIEVED, and a fabric BOM answers
 * "which fabric, in which colour, how much": how it gets that colour is step
 * 4's question, planned on Fabric Plan. So the type column goes and the panels
 * become plain lists of what the order declared.
 *
 * The value survives because it is the half the BOM consumes. Nothing is lost
 * from the ORDER, which still declares the type on its own Color/Print tab.
 */
type PaletteRow = { key: string; value: string };

/**
 * DEDUPED, WHICH THE TYPE COLUMN USED TO MAKE UNNECESSARY. WHITE dyed and WHITE
 * melange are two legitimate rows on the order's tab and one colour here — with
 * the type gone, listing both would print WHITE twice with nothing to tell them
 * apart. Folded case-insensitively because these values are stored in capitals
 * (AGENTS.md, "CAPITALS") and a row that predates that rule must not read as a
 * second colour.
 *
 * A ROW WITH NO COLOUR CONTRIBUTES NOTHING. The service already drops rows that
 * say nothing at all, but one naming only a dye TYPE said something there and
 * says nothing here — it would arrive as a blank line under a heading.
 *
 * DEDUPING IS DONE HERE, NOT IN THE SERVICE, deliberately: the service reports
 * what the order declared, faithfully, and the panel decides how to present it.
 * `getOrderPalette` still carries `dye_type` for the same reason — a later
 * reader may want it, and narrowing a service to today's screen is how the next
 * consumer ends up writing a second query.
 */
/**
 * The same list as `paletteRows`, for the EDITABLE panels (2026-09-02).
 *
 * TWO DIFFERENCES FROM ITS READ-ONLY TWIN, both deliberate:
 *
 * - **A blank row instead of the dash row** (client 2026-09-02: Yarn Colour and
 *   Roll form prints "came without one row also so add one row as default").
 *   `DASH_ROW` exists because an empty READ-ONLY `ChildGrid` renders nothing at
 *   all and read as unbuilt (screenshot 2580); an editable grid needs the
 *   opposite thing — a row to type in. This is the same call `setLines` and
 *   `setDias` already make on this screen, and their stated reason is the
 *   keyboard rather than the look: "an empty grid has no field for Tab to land
 *   on, so its only affordance would be a button Tab never visits" (AGENTS.md,
 *   `enterNestedGrid`). A blank row costs nothing at save — `paletteDiff` drops
 *   it — so the seed cannot store an empty colour.
 * - **A key that does not encode the value.** `paletteRows` keys on the colour
 *   itself (`c${NAME}`), which is stable and correct for a derived list — and
 *   fatal for a typed one: the key would change on every keystroke, React would
 *   discard the input, and the field would lose focus after one character. The
 *   key is minted once, from the position, and never read again.
 *
 * Still deduped, for the reason its twin gives — WHITE dyed and WHITE melange
 * are two stored rows and one colour on this tab, and `paletteDiff` treats the
 * panel as a set of names for exactly that reason.
 */
const editableRows = (rows: OrderPalette["yarn"] | undefined): PaletteRow[] => {
  const seen = new Set<string>();
  const out: PaletteRow[] = [];
  for (const r of rows ?? []) {
    const v = (r.color_name ?? "").trim();
    if (!v) continue;
    const k = v.toUpperCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ key: `p${out.length}`, value: v });
  }
  return out.length ? out : [{ key: "p0", value: "" }];
};

/**
 * ONE EMPTY ROW, WHICH IS WHAT A COLOUR PANEL LOOKS LIKE BEFORE ANYONE TYPES
 * (client 2026-09-03: the three tables must start with a row, not with none).
 *
 * `editableRows` below already ends `out.length ? out : [{ key: "p0", ... }]`,
 * so a panel seeded FROM AN ORDER has always had its blank row. The gap was
 * earlier than that: `paletteDraft` is null until an order is picked and
 * `loadOrderPalette` answers, so on a fresh BOM the three tables rendered
 * `paletteEdit?.fabric ?? []` ' + EM + ' zero rows, a header and a button.
 *
 * A FUNCTION, NOT A SHARED CONSTANT. Each panel needs its own array and its own
 * row object; one frozen literal handed to all three would give them one
 * identity, and the first edit would appear to change all three at once.
 */
const blankPalette = (): PaletteRow[] => [{ key: "p0", value: "" }];

/** The prints panel's half of `editableRows` — a print names itself. */
const editablePrintRows = (rows: OrderPalette["prints"] | undefined): PaletteRow[] => {
  const seen = new Set<string>();
  const out: PaletteRow[] = [];
  for (const r of rows ?? []) {
    const v = (r.print_name ?? "").trim();
    if (!v) continue;
    const k = v.toUpperCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ key: `p${out.length}`, value: v });
  }
  return out.length ? out : [{ key: "p0", value: "" }];
};

/**
 * REMARK LEFT THE SCREEN ON 2026-09-01 (client: "no more need remarks screen").
 *
 * THE COLUMN AND ITS STORED ROWS ARE NOT TOUCHED, which is this repo's standing
 * treatment for a withdrawn field (see the "Initiated" and "Type" withdrawals on
 * the Garment Order screen). What changes is that the form no longer HOLDS a
 * remark, and `submit` sends `null` rather than a value it never collected.
 *
 * THE ZOD KEY AND `headerOnly`'s LINE ARE STILL THERE, deliberately and
 * temporarily: both live in `lib/orders/fabric-bom/{types,actions}.ts`, which
 * another session is mid-edit in, and reaching into an unfinished file to delete
 * two lines risks their work for no gain here. Sending `null` reaches the same
 * end — `order_fabric_boms` holds no remarks today (0 rows), so nothing stored
 * is being nulled. Finish the removal in those two files once they land.
 */
type Form = { garment_order_id: string | null; bom_date: string };

/**
 * THE FACTORY'S CALENDAR DATE — `lib/calendar`, not a hand-rolled one.
 *
 * This was `new Date().toISOString().slice(0, 10)`, which is the UTC day. On a
 * UTC+5:30 business that is WRONG BEFORE 05:30 EVERY MORNING: at 02:00 IST the
 * UTC date is still yesterday, so a fabric BOM opened in the early shift
 * defaulted to yesterday's date and the no-future-date ceiling below would have
 * refused today's. That is the trap [[raagam-utc-vs-local-today]] records and
 * `lib/calendar.ts` exists to end — it formats in `Asia/Kolkata`, so it answers
 * the same day the operator's own calendar does.
 *
 * DELIBERATELY THE SHARED ONE, not a copy of Order Entry's machine-local
 * helper. That screen builds the date from the browser's own local parts; this
 * takes the factory's. They agree for every operator sitting at the factory,
 * and where they could differ — an operator abroad — the factory's date is the
 * one a business document should carry.
 */
const today = () => calendarToday();
const BLANK = (): Form => ({ garment_order_id: null, bom_date: today() });

const blankDia = (key: string): DiaRow => ({ key, knit_type: "", dia: "" });

/* The blank end rows of the four Colour / Print panels (`PaletteTable`'s
   `tailRow`). At module scope so the table's tail effect sees a stable function. */
const isBlankPaletteRow = (r: PaletteRow) => !r.value.trim();
const isBlankDiaRow = (r: DiaRow) => !r.knit_type && !r.dia.trim();

/**
 * ONE COLOUR/PRINT PANEL, AS A HAND-ROLLED TABLE (client 2026-09-03, asked
 * three times: the four panels side by side in a single row).
 *
 * ## WHY THIS IS NOT A `ChildGrid`, WHICH IS THE FIRST THING TO CHECK
 *
 * `ChildGrid` draws a TABLE only above a container-query threshold and stacked
 * CARDS below it: `@lg` (512px) by default, `@md` (448px) with `narrow`, then
 * 1024 / 1152 / 1280 through `tableFrom`. There is nothing lower, and no
 * force-table escape hatch.
 *
 * Four panels across an ~1180px pane give each one ~286px, and at the widths
 * this brief asks for (210 / 210 / 210 / 280) they are narrower still. Every
 * grid falls under 448, so all four render as cards: no frame, no header, no
 * ordinal or remove column, and the Dia panel's two columns stacked instead of
 * side by side. That is not a hypothesis — it shipped on 2026-09-03 and was
 * reported back the same day. Four real `ChildGrid` tables would need
 * 4 × 448 + gaps = 1828px, past even the `wide` cap of 1720.
 *
 * So the layout and the primitive genuinely cannot both be had, and the layout
 * is what was asked for three times.
 *
 * ## WHAT IT COSTS, STATED PLAINLY
 *
 * This is a 23rd hand-rolled grid in a codebase whose AGENTS.md names the other
 * ~22 as the reason a keyboard fix had to be made twice. That cost is paid down
 * rather than ignored: the contract is MARKER-driven, not component-driven, so
 * every marker is emitted here and the keyboard behaves as it does in any
 * `ChildGrid`:
 *
 *   `data-grid-body` + `gridKeyNav`  —  arrows, Enter, the "+ Add" hand-off
 *   `data-grid-row`                  —  the row axis those keys walk
 *   `data-row-remove` + aria-label   —  Ctrl+Del drives this by `.click()`
 *   `data-row-add`                   —  what Enter off the last field lands on
 *
 * What is genuinely lost is `ChildGrid`'s stacked-card fallback below the
 * breakpoint. These panels hold ONE input each, so a 210px column is legible on
 * a phone where a fourteen-column grid would not be — which is the reason the
 * fallback exists at all.
 *
 * ## THE CELLS ARE STILL THE COLUMNS'
 *
 * `columns[].cell` is untouched and rendered as-is, so the pickers, the Input
 * wiring and the per-row filters keep ONE definition shared with every other
 * reader of those column arrays. Only the chrome is written here.
 */
function PaletteTable<T extends { key: string }>({
  label,
  columns,
  rows,
  onAdd,
  onRemove,
  addLabel,
  width,
  tailRow,
  onTail,
}: {
  label: string;
  columns: ChildGridColumn<T>[];
  rows: readonly T[];
  onAdd: () => void;
  onRemove: (row: T) => void;
  addLabel: string;
  /** The panel's cap — a STATIC literal per call site, never interpolated:
   *  Tailwind scans source text, so a computed class compiles to no CSS. */
  width: string;
  /**
   * ENTER-ONLY ENTRY — `ChildGrid`'s `tailRow`, for this hand-rolled table (user
   * 2026-10-24, screenshot 105728: "intha add buttons lam vendam costing la irukka
   * mari"). One blank row always stands at the end and no "+ Add" is drawn; typing
   * into it makes it a line and the grid puts a fresh blank under it; Enter on it
   * untouched leaves the table (`data-row-tail`). The server drops blank rows
   * (`paletteDiff`, `normalizeDias`).
   */
  tailRow?: (row: T) => boolean;
  /** Puts the blank row back WITHOUT marking the form dirty. Defaults to `onAdd`. */
  onTail?: () => void;
}) {
  /* Same shape as `ChildGrid`'s tail effect, `tailStuck` included: a predicate the
     added row does not satisfy adds ONE row and stops instead of looping. */
  const hasTail = !!tailRow && rows.some((r) => tailRow(r));
  const tailStuck = useRef(false);
  const onTailRef = useRef(onTail ?? onAdd);
  useEffect(() => {
    onTailRef.current = onTail ?? onAdd;
  });
  useEffect(() => {
    if (!tailRow) return;
    if (hasTail) {
      tailStuck.current = false;
      return;
    }
    if (tailStuck.current) return;
    tailStuck.current = true;
    onTailRef.current();
  }, [tailRow, hasTail, rows.length]);
  return (
    /* `max-sm:max-w-none`: stacked on a phone (see the row of four), each
       panel takes the line rather than its desktop cap. */
    <div className={cn("min-w-0 flex-1", width, "max-sm:max-w-none")}>
      <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      {/* A SPREADSHEET GRID (user 2026-10-03, `erp-sheet-grid` on Fabric BOM ▸
          Fabric Colour / Yarn Colour / Roll Form Prints / Dia). The marker is
          the whole look — gridlines on every cell, grey header, the input
          borderless and square IN the cell with a blue inset on focus and a
          red one on error. So the cells carry no padding or border classes of
          their own any more, the frame lost its rounded border, and the ✕
          column is headed "Actions" like every other sheet grid. */}
      {/* PLAIN CELLS (user 2026-10-22, screenshot 114948: erp-sheet-grid on the
          Fabric Plan module) — `flat` takes the green box off every cell. */}
      <div data-grid-style="sheet" data-grid-cells="flat">
        <table className="w-full table-fixed text-sm">
          <colgroup>
            {/* 36px of ordinal and 56px of Actions — the 3.5rem "Actions"
                fits in sentence case. The data columns share what is left
                EQUALLY rather than taking their declared `width`: those were
                sized for a half-pane cell and total more than a panel holds. */}
            <col className="w-9" />
            {columns.map((c) => (
              <col key={c.header} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th className="text-center text-[12.5px] font-semibold text-foreground">#</th>
              {columns.map((c) => (
                <th key={c.header} className="text-left text-[12.5px] font-semibold text-foreground">
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          {/* THE TWO MARKERS THAT MAKE THIS A GRID TO THE KEYBOARD. `gridKeyNav`
              reads `data-grid-body` for the row axis and drives a row's own
              `data-row-remove` on Ctrl+Del; without them this would be a table
              the arrows walk as plain fields. */}
          <tbody data-grid-body onKeyDown={(e) => gridKeyNav(e)}>
            {rows.map((row, i) => (
              <tr key={row.key} data-grid-row {...(tailRow?.(row) ? { "data-row-tail": "" } : {})}>
                <td className="text-center text-xs tabular-nums text-muted-foreground">
                  {i + 1}
                </td>
                {/* NO ACTIONS COLUMN (user 2026-10-12, `erp-row-hover-remove`): the
                    row's ✕ rides in its LAST cell and shows only on row hover. */}
                {columns.map((c, ci) =>
                  ci === columns.length - 1 ? (
                    <td key={c.header}>
                      <div className="flex items-center gap-1 pr-1">
                        <div className="min-w-0 flex-1">{c.cell(row, ci)}</div>
                        <RowHoverRemove label={`Remove ${label.toLowerCase()} row ${i + 1}`} onClick={() => onRemove(row)} />
                      </div>
                    </td>
                  ) : (
                    <td key={c.header}>{c.cell(row, ci)}</td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* `data-row-add` IS WHAT ENTER STEERS BY (AGENTS.md, "Add a grid row"):
          Enter or Tab off the last field lands here and a second Enter adds.
          Not drawn under `tailRow` — the blank end row replaces it. */}
      {!tailRow && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-row-add
          className="mt-2"
          onClick={onAdd}
        >
          {addLabel}
        </Button>
      )}
    </div>
  );
}


/**
 * What the ORDER says about a line's cloth — legacy FabricAllocation's two
 * description columns (screenshot 2581), plus the nominal GSM the Manual tab's
 * weight formula needs. See `descriptorFor`.
 *
 * `gsmNum` IS NOT `gsm`. The first is a number to multiply; the second is
 * legacy's printed RANGE, "175 - 185", which has none. They ride on one record
 * because they come off one seed row and share one abstain rule — a parallel
 * index would be free to drift to a looser key, and the pairs it would then
 * guess at are real (four of them, catalog-verified 2026-09-01).
 *
 * AT MODULE SCOPE so `descriptorFor`'s closure over `NO_DESCRIPTOR` is stable —
 * a literal rebuilt each render is a dependency `react-hooks/exhaustive-deps` is
 * right to object to.
 */
type Descriptor = { gsm: string; sub: string; gsmNum: number | null };
const NO_DESCRIPTOR: Descriptor = { gsm: "", sub: "", gsmNum: null };

/** A size the order states and this entry has no measurements for yet. */
const blankManualSize = (key: string, size_id: string | null, dia = ""): ManualSizeRow => ({
  key,
  size_id,
  /* PREPOPULATED WHERE THE BOM DECLARES EXACTLY ONE (client spec, point 5:
     "when Dia sizes are defined in the Color Print Details tab, they should
     automatically prepopulate the Dia field here but remain editable"). The
     caller resolves it; with two or more declared there is no single answer and
     guessing one would put a diameter the planner never chose in front of the
     knitting programme. */
  dia,
  purchase_width: "",
  grams: "",
  table_width: "",
  length: "",
  length_tolerance: "",
  cons_qty: "",
  finished_width: "",
});

const blankManualEntry = (key: string, style_ref_no = ""): ManualEntryRow => ({
  key,
  id: null,
  /* SEEDED FROM THE STYLE WHOSE SHEET OPENED IT (0495), never left blank there.
     An entry added from inside a style's overlay is for that style; making the
     planner re-state it would be asking them to repeat what the surface they
     are standing on already says — and a blank would silently mean "every
     style", which is the one answer they did not give. */
  style_ref_no,
  width_form: "",
  item_id: null,
  yd_part: "",
  /* NOT SEEDED. It is derived from the fabric the planner is about to pick, and
     a blank row has picked none — `setEntryCell` writes both together. */
  structure_id: null,
  /* DIRECT, the client's stated primary method — "the planner directly inputs
     the weight of the components in grams". The one default here, and it is a
     default about HOW a figure is reached, never about the figure itself: an
     unfilled entry still refuses by name. */
  calc_mode: "direct",
  wastage_pct: "",
  endbit_loss_pct: "",
  gauge_id: "",
  loop_length: "",
  assort_color_wise: false,
  combos: [],
  /* FALSE (client, 2026-09-04: "its auto enabled so disable it" — reversing
     the earlier default). A new entry now asks once and fans the answer to
     every size; the planner switches this ON only when the sizes genuinely
     differ. */
  size_wise: false,
  // 0955. TYPED until `fillFromSample` fills it.
  from_sample: false,
  panels: [],
  sizes: [],
});

/** AT MODULE SCOPE so `styleDecls` keeps one identity while no order is picked
 *  — a fresh `[]` per render would re-run every `useMemo` that reads it. Same
 *  reason `NO_DESCRIPTOR` above is hoisted. */
/**
 * A Yarn Dyed Details row AS THE FORM HOLDS IT (0512) — the panel's own fields
 * plus the three that say which cloth it is about.
 *
 * THE ADDRESS IS ON THE ROW, not implied by which overlay is open. A Save writes
 * every row of the document at once, so a row that could not say where it
 * belongs would have to be re-associated from UI state at the moment of saving —
 * exactly the shape that loses rows once the overlay is closed.
 */
/** Which cloth a Yarn Dyed row is about — (style, structure, fabric), the same
 *  three fields `fabricGroupKey` reads. Named once because four things carry it:
 *  the two row types below, the reader beside them, and the blank-row factories. */
type YdAddress = {
  style_ref_no: string;
  structure_id: string | null;
  item_id: string | null;
  /** YD PART (0596) — the fourth part of the address: a Top and a Bottom cut
   *  from one yarn-dyed cloth keep separate Yarn Dyed Details. */
  yd_part: string;
};

type YdRepeat = YdRepeatRow & YdAddress;

type YdCombination = YdCombinationRow & YdAddress;

/** The group address, in the same shape `fabricGroupKey` reads — ONE statement
 *  of "which cloth is this about", shared with `detailLines`. */
const ydAddress = (r: YdAddress) => fabricGroupKey(r);

/** A fabric line's own address, for the two factories below. A `LineRow` already
 *  has the three fields; this narrows it rather than passing the whole row, so a
 *  factory cannot start reading a field that is not part of the address. */
const ydAddressOf = (l: YdAddress): YdAddress => ({
  style_ref_no: l.style_ref_no,
  structure_id: l.structure_id,
  item_id: l.item_id,
  yd_part: l.yd_part,
});

/**
 * A BLANK Repeats ROW (0512), for one fabric group.
 *
 * TWO CALLERS AND ONE DEFINITION: the panel's "+ Add repeat", and the seed the
 * [Detail] button plants before the popup opens (`openDetail`). They were one
 * caller until 2026-09-11 and the second is what made this a factory — an
 * inline literal copied beside the first is how a seeded row and an added row
 * come to differ in a field nobody compares.
 *
 * EVERY KEY IS BLANK EXCEPT `dye_type`, AND THAT ONE IS SAFE — checked, not
 * assumed. The `erp-table-default-row` rule is that a stamped default turns its
 * clause in the save-side filter into the constant `true`; `ydRepeatFilled`
 * (`lib/orders/fabric-bom/actions.ts`) tests `yarn_item_id`, `color_name`,
 * `value` and `twisted_yarn` and never `dye_type`, so "dyed" cannot make an
 * untouched row look answered. Adding a clause on `dye_type` there would break
 * that, which is why this says so here as well as in the filter.
 */
const blankYdRepeat = (key: string, address: YdAddress): YdRepeat => ({
  key,
  ...address,
  sno: 0,
  yarn_item_id: null,
  dye_type: "dyed" as const,
  color_name: "",
  uom_id: null,
  value: null,
  twisted_yarn: "",
});

/** As `blankYdRepeat`, for a Combinations row. `ydCombinationFilled` tests both
 *  of its typed fields, so a blank one is dropped on save. `colors` starts
 *  empty — the nested Color breakdown (0560) is reference only and has no
 *  seeded row of its own; see `CombinationsPanel`'s own "+ Add color". */
const blankYdCombination = (key: string, address: YdAddress): YdCombination => ({
  key,
  ...address,
  combo: "",
  yd_combo_name: "",
  colors: [],
});

const EMPTY_DECLS: StyleComponentDecl[] = [];

const blankLine = (key: string): LineRow => ({
  key,
  id: null,
  style_ref_no: "",
  combo: "",
  structure_id: null,
  coordinate_id: null,
  component_id: null,
  /* ITS OWN KEY, so an untouched blank line is a panel of one. `addPanel`
     overwrites this with one uid shared across the colourways it creates. */
  panel_uid: key,
  item_id: null,
  yd_part: "",
  fabric_type: "",
  color_name: "",
  fabric_form: "",
  layout_type: null,
  required_print: "",
  specification: "",
  mixing_uom_id: null,
  no_of_colors: null,
  consumption_uom_id: null,
  /* BLANK, as every key here must be: the save-side filter is
     `item_id !== null || consumption != null`, so a stamped consumption would
     turn that second clause into the constant `true` and insert phantom lines. */
  dia: "",
  consumption: null,
  // DEFAULTED TO COLOUR, and this is the one default in the file. Fabric is dyed
  // per colourway, so colour-wise is not a guess about what the operator meant —
  // it is the only basis that is right for the ordinary case, and the engine
  // still refuses a line that has been cleared back to blank.
  notes: "",
});

/**
 * AN ALLOCATION ROW NOTHING HAS BEEN TYPED INTO — the Fabric Allocation grid's
 * blank end row (ENTER-ONLY ENTRY, user 2026-10-24: "costing la irukka mari fabric
 * layum add button vendam enter key press panna add aagaramari venum").
 *
 * Reads only the row's three typed cells. `style_ref_no` is NOT one of them: the
 * grid stamps its section's style on the blank row itself. The Type cell's narrowing
 * is `typeFilter`, not the line, so it cannot make a row non-blank. The save drops
 * such a line by itself (`item_id !== null || consumption != null` in the action).
 */
const isBlankAllocation = (l: LineRow) => !l.structure_id && !l.item_id && !l.mixing_uom_id;

/**
 * THE ROW NO LONGER HAS ONE WIDTH, AND THE INSTRUCTION THAT SAID SO IS KEPT HERE.
 *
 * `const CELL = "5rem"` sized every cell identically from 2026-08-18, on the
 * client's own instruction, because fourteen columns had to fit a ~1260px pane
 * and a per-column width invited the next person to nudge one cell and push the
 * row out of the table layout entirely.
 *
 * SIX COLUMNS CAME OFF ON 2026-09-01 — Dia, Req. by, Rate and Style Ref No to
 * the legacy FabricAllocation field list, then Cons., Wast.% and Split once 0494
 * moved the requirement onto the manual entries. At eight columns the constraint
 * that produced the rule is gone, and the rule outlived it: the client's own
 * screenshot 2595 shows the cost, a row reading `'HITE` / `1X…` / `BA…` / `CO…`
 * with the pane half empty beside it. Every cell being equally unreadable was
 * never what "the same width" was for.
 *
 * Each column now states a width sized to its real content, and the total is a
 * budget with a hard ceiling — see the `Fabric` column, which carries the
 * arithmetic and the reason `table-fixed` rules out the flexible alternative.
 */

/** The text counterpart of `numOrNull`, for the two columns 0566 made text.
 *  Trim only — the CAPITALS are the schema's job (`capsTextNullable`), so the
 *  screen never has two opinions about how a typed value is normalised. */
const textOrNull = (v: string): string | null => v.trim() || null;

const numOrNull = (v: string): number | null => {
  const t = v.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

/**
 * The separator that joins a fabric's address keys.
 *
 * A CONTROL CHARACTER, so a combo or component name containing the separator
 * cannot forge another row's key — the same reasoning, and the same character,
 * as `SEP` in lib/orders/material-bom/requirement.ts.
 *
 * WRITTEN AS AN ESCAPE, NEVER AS A RAW BYTE. A literal NUL in a source file
 * makes git treat that file as BINARY: no diff, no three-way merge, and a
 * conflict it simply refuses to resolve. That is exactly what happened to both
 * of these screens on 2026-08-18 and it is invisible until the day two branches
 * touch the same file.
 */
const SEP = "\u0000";

/** The Yarn Process tab's answer for "no fabric named yet" — derived, never
 *  stored (see `comp`). */
const EMPTY_COMPOSITION = {
  forFabrics: "",
  compositions: [] as FabricComposition[],
  yarns: [] as { id: string; name: string; inactive: boolean }[],
};

export function FabricBomScreen({
  tasks,
  copySourceList,
  data,
  perms,
  orderLocks,
  raiseFor = {},
  overrideState = null,
  embed = null,
}: {
  tasks: BomTaskRow[];
  /* No `boms` (2026-12-01): every plan with all twelve child tables used to ride in with
     the page, only to open one or to list Copy-from sources. The menu now gets this light
     list; a plan is read when it is opened or copied from (`loadFabricBom`). */
  copySourceList: FabricBomCopySource[];
  data: FabricBomFormData;
  perms: Perms;
  /** EMBEDDED in an amendment — open this order's BOM, hide the queue, return on close. */
  embed?: EmbedTarget | null;
  /** Garment orders locked by an approved budget → the banner's sentence
   *  (Phase 5, `orderLockMessages`). Absent key = unlocked. */
  orderLocks: Record<string, string>;
  /**
   * Locked document -> the APPROVED order its "+ Raise Revision" links to
   * (`orderLocks`, lib/orders/order-locks.ts). Approved locks only: an
   * amending order already has its revision. Absent key = no link.
   */
  raiseFor?: Record<string, string>;
  /** The caller's live PERMISSION-OVERRIDE keys (0653) — null without one. With
   *  a Fabric BOM key, an approved order's BOM opens in override edit mode. */
  overrideState?: OverrideEditState | null;
}) {
  const router = useRouter();
  const { success, warning, error: toastError } = useToast();
  const [isPending, start] = useTransition();
  /* PERMISSION OVERRIDE (0653) — the "Commit Changes (Override)" dialog. */
  const overrideCommit = useOverrideCommit();

  const [mode, setMode] = useState<"list" | "edit">("list");
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(BLANK);
  const [lines, setLines] = useState<LineRow[]>([]);
  const [dias, setDias] = useState<DiaRow[]>([]);
  /**
   * YARN DYED DETAILS (0512) — the [Detail] overlay's two TYPED panels.
   *
   * TOP-LEVEL ARRAYS, ADDRESSED BY THE FABRIC GROUP, exactly as the table is
   * (0512's header states why at length). Not a field on `LineRow`: the overlay
   * is opened for a GROUP of N colourway lines and the yarn composition is the
   * same in all of them, so hanging it off a line would ask the same question
   * once per colour. The address travels ON the row so a Save can write it
   * without knowing which group was open.
   */
  const [ydRepeats, setYdRepeats] = useState<YdRepeat[]>([]);
  const [ydCombinations, setYdCombinations] = useState<YdCombination[]>([]);
  /* THE MANUAL ENTRIES (0494) — a TOP-LEVEL child of the document, not a field
     on a line. An entry groups several components at one combined weight, so it
     belongs to the BOM and to no single fabric line. */
  const [entries, setEntries] = useState<ManualEntryRow[]>([]);
  /**
   * Every fabric's route, in ONE FLAT ARRAY keyed by `item_id` (0492).
   *
   * KEYED TO THE FABRIC, NOT TO A LINE. A rib used for a collar and the same
   * rib used for a cuff are two BOM lines and one route — they are knitted,
   * dyed and compacted identically — so grouping by line would ask the operator
   * to enter one route several times with nothing to say the copies were meant
   * to agree (client spec 2026-09-01: "separate sections for each unique fabric
   * structure").
   *
   * Not a `Record<itemId, rows[]>`, and the difference matters when the last
   * line naming a fabric is removed: a map would keep an entry under a key
   * nothing renders any more, invisible until the next save resolved it to
   * nothing. A flat list makes the orphan a row the filter simply does not
   * match — and `normalizeProcesses` drops exactly those.
   */
  const [procs, setProcs] = useState<FabricProcessRow[]>([]);
  /**
   * ONE FABRIC'S TWO SPLIT TOGGLES (0528) — legacy's `[Assort Color]` /
   * `[Components]` on the Fabric Process outer row, read as CONTROLS. A flat
   * list for the same reason `procs` is one: a fabric no line names any more
   * should not keep a scope entry alive under a key nothing renders.
   */
  const [procScopes, setProcScopes] = useState<FabricProcessScope[]>([]);
  /**
   * Yarn Process — THE ANSWERS ONLY, keyed by yarn id (0493).
   *
   * NOT THE ROWS. The rows are derived on every render from the fabrics' own
   * compositions (`yarnRows` below), because the client's rule is that "the
   * planner cannot manually add new yarns here" — so there is no list for this
   * screen to own. What the planner types is a process and a loss per yarn, and
   * that is what this holds.
   *
   * KEYED BY YARN ID AND NOT BY POSITION, which is what makes the derivation
   * safe: adding a fabric line re-derives the list in a different order and with
   * new members, and every answer stays on the yarn it was typed against. A
   * positional array would silently move a dyeing instruction from one yarn to
   * another — invisible, and expensive.
   *
   * A `Record` rather than a `Map`: it is React state, and mutating a Map in
   * place would not re-render.
   */
  const [yarnAnswers, setYarnAnswers] = useState<Record<string, YarnAnswer>>({});
  /**
   * FABRICS CREATED FROM THE FABRIC CELL'S "+ Add", UNTIL THE SERVER LIST CATCHES
   * UP (client 2026-09-02, "with the crud action").
   *
   * `createMaterial` returns an id and `router.refresh()` re-fetches the page's
   * props, but not in the same tick — and in between, the id just committed to
   * the line resolves against nothing. That is not a cosmetic flicker here: the
   * Fabric cell would render EMPTY on a row that names a fabric, the `Type`
   * column would print a dash, and [Detail] would go back to disabled, all
   * looking exactly like a create that silently failed. The optimistic row is
   * what makes the picked fabric visible the instant it exists.
   *
   * MERGED IN ONE PLACE, and every reader goes through `fabrics` below rather
   * than `data.fabrics` — a second, unmerged reader is how `fabricTypeOf` and
   * the picker would come to disagree about whether a cloth exists.
   */
  const [newFabrics, setNewFabrics] = useState<FabricOption[]>([]);
  /**
   * THE `Type` A PLANNER STATES BEFORE THEY PICK A CLOTH (client 2026-09-03,
   * "the type and uom and no of color field allow manual entry too").
   *
   * NOT STORED, AND THAT IS THE WHOLE DESIGN. `Type` is a property of the CLOTH
   * — `items.fabric_type_id`, set on all 14 — so a column here would let the
   * line and the master disagree about one fact with nothing to arbitrate, and
   * [Detail], the mandatory Mixing Uom, the Components tree and the Yarn
   * Process rows all read that fact. What the operator actually needs is the
   * cell to accept entry, and the useful thing for it to DO is NARROW the row's
   * Fabric picker; the instant a fabric is named the cloth answers and this is
   * ignored. So the cell is editable exactly while there is nothing to derive
   * from. It is the ONE conditional control left on this row — the two mixing
   * cells and [Detail] were all unconditioned on 2026-09-03 — and it survives
   * because it withdraws into an ANSWER rather than into a blank: the operator
   * loses the dropdown and gains the word the cloth put there.
   *
   * KEYED BY `allocationKeyOf`, like `setAlloc`, never by index: adding a line
   * re-derives `allocationRows` in a different order and a positional key would
   * move one row's narrowing onto another. The key contains `item_id`, so
   * naming a fabric orphans the entry by construction — which is correct, since
   * that is exactly when the cell stops reading it.
   *
   * NOTHING DOWNSTREAM MAY READ IT except the picker's scope and the two mixing
   * cells' visibility. The Save gate, both server actions, `factsForLine` and
   * the requirement engine go on reading the FABRIC, so an unsaved narrowing
   * can never reach a stored row or a computed quantity.
   */
  const [typeFilter, setTypeFilter] = useState<Record<string, string>>({});
  /** Which STRUCTURE the open "New Fabric" sheet is creating under — the id
   *  doubles as "the sheet is open", because a sheet with no structure has
   *  nothing to file the cloth under and is never opened. */
  const [fabricAddFor, setFabricAddFor] = useState<string | null>(null);
  /**
   * WHICH MANUAL ENTRY'S COMPONENTS ARE BEING CHOSEN — legacy's [Click] on the
   * Components cell (client 2026-09-03, screenshot 2667).
   *
   * BY ENTRY KEY, never by index: `mutEntries` rebuilds the array on every edit,
   * so an index would point at a different fabric the moment a row above it was
   * removed. The same reason every other write on this tab addresses by key.
   */
  const [componentsFor, setComponentsFor] = useState<string | null>(null);
  /** THE COMPONENTS BUTTON'S OWN RECT, so its sheet grows out of THAT button
   *  rather than the middle of the screen — the same mechanism
   *  `garment-order-screen.tsx`'s Style ▸ Process sheet uses (`processOrigin`),
   *  applied here for the same reason: "a surface's size is a function of
   *  what is ON it, not of how it is opened" (operator instruction,
   *  2026-09-03: apply this to every [Click]-opened sheet on this tab). */
  const [componentsOrigin, setComponentsOrigin] = useState<DOMRect | null>(null);
  /** The entry whose Assort Colour picker is open, and the button it grew from
   *  — the same pair `componentsFor` / `componentsOrigin` keep above. */
  const [assortFor, setAssortFor] = useState<string | null>(null);
  const [assortOrigin, setAssortOrigin] = useState<DOMRect | null>(null);
  /** The picker hands us its `commit` so a save selects the new fabric and
   *  closes the list in one step. A ref because the sheet outlives the callback
   *  (the same shape `bank-picker.tsx` uses). */
  const fabricAddCommit = useRef<((id: string) => void) | null>(null);
  /**
   * THE FABRIC MASTER AS THIS SCREEN SEES IT — the server's list plus anything
   * created here that has not come back yet.
   *
   * SELF-CLEANING, with no effect to clear it: once `router.refresh()` lands,
   * the real row is in `data.fabrics` and the pending copy filters itself out by
   * id. An effect that emptied `newFabrics` instead would have to fire on data
   * it does not own, and would race the very refresh it is watching for.
   */
  const fabrics = useMemo(() => {
    if (!newFabrics.length) return data.fabrics;
    const have = new Set(data.fabrics.map((f) => f.id));
    const pending = newFabrics.filter((f) => !have.has(f.id));
    return pending.length ? [...data.fabrics, ...pending] : data.fabrics;
  }, [data.fabrics, newFabrics]);
  const [dirty, setDirty] = useState(false);
  /* NO `search` STATE HERE ANY MORE — the queue owns its own search and its own
     Status filter (`BomQueue`). A screen holding the box's value while the list
     that reads it lives elsewhere is how the two come to disagree. */

  /**
   * THE SCREEN REGISTERS ITS OWN UNSAVED GUARD.
   *
   * `MasterFullScreen` calls `useModalGuard(open)` on an overlay mount, and
   * `confirmDiscard()` deliberately does not read that one — an open overlay is
   * not the same thing as edited data. Keyed on `dirty`, never on
   * `mode === "edit"`: that would pin the silent PWA auto-update off for as long
   * as the operator sits on the screen.
   */
  useUnsavedGuard(dirty || isPending);
  /* OPEN ONE RECORD FROM A LINK — `?open=<garment order id>` (0616, the
     Amendment Entry page's "Open …" buttons). Above every early return, like
     every hook; an id this unit cannot see opens nothing. */
  /* LAND IN THE RECORD, NOT ON THE LIST (user 2026-11-17, same fix as Order
     Entry — see `landing` in garment-order-screen.tsx). A `?open=` link painted
     the list and the sidebar menu first, because `useOpenIntent` opens from an
     effect. While the record is on its way the list is hidden and the sidebar
     held down; cleared in the same render that opens the editor, whose own
     `useEditorPresence` takes over in that commit. Server half:
     `OPENS_FULL_EDITOR` in lib/editor-presence.ts. */
  const openParams = useSearchParams();
  const [landing, setLanding] = useState(() => {
    const id = openParams.get("open");
    return !embed && !!id && tasks.some((x) => x.id === id);
  });
  useEditorPresence(landing);
  useOpenIntent((orderId) => {
    const t = tasks.find((x) => x.id === orderId);
    if (t) openTask(t);
    setLanding(false);
  });
  /* A PLAN ON ITS WAY (2026-12-01). A plan is read when it is opened or copied from, so
     between the click and the editor the page shows "Opening the record…" (the line a
     remembered record reopens behind) rather than a list that does nothing. `openSeq`
     drops a slow answer the operator has already clicked past. Above every early return. */
  const [openingPlan, setOpeningPlan] = useState(false);
  useRecordLanding(openingPlan);
  const openSeq = useRef(0);
  /* THE TAB REMEMBERS THE OPEN FABRIC PLAN (user 2026-11-17: "order entry
     reference eduthu ithaum athu mari correct pannu") — Order Entry's
     `useTabResume`, keyed on the ORDER, which is what `?open=` above takes:
     a saved plan reopens it, a new one starts it again for that order.
     Leaving and coming back through the menu lands in the plan, not the list. */
  const tabPath = usePathname();
  useTabResume(tabPath, !embed && mode === "edit" && form.garment_order_id ? `?open=${form.garment_order_id}` : null);
  /* UNSAVED TYPING COMES BACK WITH THE PLAN (user 2026-12-01, "New Order Comes
     Back" A · 2). Keyed by the order, which is what the tab reopens — a plan not
     saved yet has no id of its own. Off inside a Revision's workspace, which
     has its own way back. */
  useKeptTyping({
    storageKey: form.garment_order_id ? `${tabPath}:${form.garment_order_id}` : null,
    open: !embed && mode === "edit",
    dirty,
    value: { form, lines, dias, ydRepeats, ydCombinations, entries, procs, procScopes, yarnAnswers },
    onRestore: (v) => {
      // Row keys come from a counter that restarts with the page.
      keySeq = Math.max(keySeq, maxRowKey(v, "k") + 1);
      setForm(v.form);
      setLines(v.lines);
      setDias(v.dias);
      setYdRepeats(v.ydRepeats);
      setYdCombinations(v.ydCombinations);
      setEntries(v.entries);
      setProcs(v.procs);
      setProcScopes(v.procScopes);
      setYarnAnswers(v.yarnAnswers);
      setDirty(true);
      success("Your unsaved changes are back");
    },
  });
  /* EMBEDDED IN THE AMENDMENT WORKSPACE (2026-09-23). */
  useEmbeddedEditor({
    embed,
    mode,
    open: (orderId) => {
      const t = tasks.find((x) => x.id === orderId);
      if (t) openTask(t);
    },
  });

  const shellRef = useRef<MasterFullScreenHandle>(null);
  const newKey = nextKey;

  const set = (patch: Partial<Form>) => {
    setForm((f) => ({ ...f, ...patch }));
    setDirty(true);
  };
  const mut = (fn: (xs: LineRow[]) => LineRow[]) => {
    setLines(fn);
    setDirty(true);
  };
  /* THE MUTATORS, PAIRING `setDirty` for `mutDias`' stated reason: the unsaved
     guard is keyed on `dirty`, so a mutator that forgets it lets a silent PWA
     auto-update reload the tab over a half-typed repeat. */
  const mutYdRepeats = (fn: (xs: YdRepeat[]) => YdRepeat[]) => {
    setYdRepeats(fn);
    setDirty(true);
  };
  const mutYdCombinations = (fn: (xs: YdCombination[]) => YdCombination[]) => {
    setYdCombinations(fn);
    setDirty(true);
  };

  const setCell = (key: string, patch: Partial<LineRow>) =>
    mut((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  /* THE SAME `setDirty` PAIRING AS `mut` ABOVE, and it is not optional: the
     unsaved guard is keyed on `dirty`, so a mutator that forgets it lets a
     silent PWA auto-update reload the tab over a half-typed dia (AGENTS.md,
     "Auto-reload guard"). */
  const mutDias = (fn: (xs: DiaRow[]) => DiaRow[]) => {
    setDias(fn);
    setDirty(true);
  };
  const setDiaCell = (key: string, patch: Partial<DiaRow>) =>
    mutDias((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  /* ONE MUTATOR (0493), pairing `setDirty` for the reason stated above
     `mutDias`. One and not two because there is only one thing to change: a
     yarn's answer. The rows themselves are derived and nothing on this screen
     may add or remove one. */
  const setYarnStages = (yarnId: string, stages: YarnStageRow[]) => {
    setYarnAnswers((prev) => ({ ...prev, [yarnId]: { stages } }));
    setDirty(true);
  };

  /**
   * One cell of one size of one fabric line (0491).
   *
   * THROUGH `mut`, so `dirty` is set — the pairing the two mutators above both
   * carry a warning about, and it matters more here than anywhere else on this
   * screen: the Manual sheet is inside an OVERLAY, so the operator cannot see
   * the "● Unsaved" badge while they are typing into it.
   *
   * KEYED BY LINE AND THEN BY SIZE ROW. `lineKey` is React's row key, not a
   * database id — a brand-new line has no id, and the whole sheet has to work
   * before the document has ever been saved.
   */
  /* THE SAME `setDirty` PAIRING AS `mut`, and it is not optional: the unsaved
     guard is keyed on `dirty`, so a mutator that forgets it lets a silent PWA
     auto-update reload the tab over a half-typed gram weight (AGENTS.md,
     "Auto-reload guard"). It matters more here than anywhere else on this
     screen, because the size sheet is inside an OVERLAY — the planner cannot see
     the "● Unsaved" badge while they are typing into it. */
  const mutEntries = (fn: (xs: ManualEntryRow[]) => ManualEntryRow[]) => {
    setEntries(fn);
    setDirty(true);
  };
  /** One fabric off the Manual grid — the entry bar's own ✕ and the grid's
   *  `onRemove` both call this, so the two can never remove differently. */
  const removeManualEntry = (e: ManualEntryRow) =>
    mutEntries((xs) => xs.filter((x) => x.key !== e.key));
  const setEntryCell = (key: string, patch: Partial<ManualEntryRow>) =>
    mutEntries((xs) => xs.map((e) => (e.key === key ? { ...e, ...patch } : e)));
  /**
   * Write one cell of one size row — AND CREATE THAT ROW IF IT IS NOT THERE YET.
   *
   * The grid's rows are DERIVED (`manualSizeRows`): a size the order declares
   * and the entry has never been given a value for is drawn as a row that does
   * not exist in `entries`. So the first keystroke in it is what brings it into
   * being, carrying the key it was drawn with — see the note there for why the
   * key must not be re-minted here.
   *
   * IT TAKES THE ROW, NOT THE KEY, because creating one needs the `size_id` and
   * the `dia` the derived row was standing there showing, and only the row
   * carries them.
   */
  const setSizeCell = (
    entryKey: string,
    row: ManualDisplayRow,
    patch: Partial<ManualSizeRow>,
  ) =>
    mutEntries((xs) =>
      xs.map((e) => {
        if (e.key !== entryKey) return e;
        if (e.sizes.some((z) => z.key === row.key))
          return { ...e, sizes: e.sizes.map((z) => (z.key === row.key ? { ...z, ...patch } : z)) };
        return {
          ...e,
          sizes: [...e.sizes, { ...blankManualSize(row.key, row.size_id, row.dia), ...patch }],
        };
      }),
    );
  /* THE SAME `setDirty` PAIRING AGAIN, and it is not optional here either — a
     mutator that forgets it lets a silent PWA auto-update reload the tab over a
     half-typed route (AGENTS.md, "Auto-reload guard"). */
  const mutProcs = (fn: (xs: FabricProcessRow[]) => FabricProcessRow[]) => {
    setProcs(fn);
    setDirty(true);
  };
  /**
   * ONE FABRIC'S ROUTE REPLACED, THE REST LEFT ALONE.
   *
   * `FabricProcessGrid` is handed only its own fabric's rows and hands back only
   * its own fabric's rows, so the splice happens here: everything belonging to
   * another fabric is kept in place and `next` takes over for this one. Written
   * as a filter-plus-concat rather than an index splice because the grid may
   * have added, removed or reordered — there is no position to preserve.
   *
   * ORDER WITHIN A FABRIC IS THE ROUTE'S ORDER (knitting before dyeing) and is
   * carried by `next`; order BETWEEN fabrics never matters, since
   * `normalizeProcesses` renumbers per fabric.
   */
  const setFabricProcs = (itemId: string, next: FabricProcessRow[]) =>
    mutProcs((xs) => [...xs.filter((x) => x.item_id !== itemId), ...next]);

  /**
   * ONE FABRIC'S SCOPE, WRITTEN OR CLEARED.
   *
   * A fabric with no entry reads as both toggles off (`blankFabricProcessScope`
   * only stands in on the READ side, in `scopeFor` below) — so this never
   * inserts a false/false row, matching `normalizeProcessScopes`'s own refusal
   * to persist one.
   */
  const setFabricScope = (itemId: string, patch: Partial<FabricProcessScope>) => {
    setProcScopes((xs) => {
      const current = xs.find((x) => x.item_id === itemId) ?? blankFabricProcessScope(itemId);
      const next = { ...current, ...patch };
      const rest = xs.filter((x) => x.item_id !== itemId);
      /* WHAT COUNTS AS "THIS FABRIC HAS SOMETHING TO SAY" GAINED A THIRD ANSWER
         (0564). Until the procurement source existed, an absent row meant both
         toggles off and nothing else; it now ALSO has to mean `yarn_knit`, so a
         fabric whose only non-default fact is "we buy the greige rolls" must
         keep its row or the choice evaporates on the next keystroke. Same test
         the server's `normalizeProcessScopes` applies — the two are one
         statement written twice and must be changed together. */
      const worthARow =
        next.assort_color_wise || next.component_wise || next.source !== "yarn_knit";
      return worthARow ? [...rest, next] : rest;
    });
    setDirty(true);
  };
  const scopeFor = (itemId: string): FabricProcessScope =>
    procScopes.find((x) => x.item_id === itemId) ?? blankFabricProcessScope(itemId);

  // ---- the picked order ----------------------------------------------------

  /**
   * THE ANSWER IS STORED WITH THE QUESTION IT ANSWERS.
   *
   * One state cell holding `{ forOrder, order, error }`, not three cells the
   * effect has to keep in step. Two things fall out of that, and the second is
   * why it is written this way rather than the obvious way:
   *
   *  - **No stale flash.** `order` is only read when `forOrder` matches the
   *    order currently picked, so switching orders shows "Reading the order…"
   *    rather than the previous order's quantities until the reply lands. With
   *    three cells that gap is a real render, and the requirement preview would
   *    spend it multiplying this order's lines by that order's target. (The
   *    Calculated Quantities SECTION that used to show it went on 2026-09-01;
   *    `preview` survives it and still feeds Yarn Process through
   *    `fabricGross`, so the hazard is unchanged.)
   *  - **The effect sets state only in its CALLBACK.** Clearing three cells
   *    synchronously in the effect body is what `react-hooks/set-state-in-effect`
   *    is about, and the rule is right here — the clear was a second render that
   *    existed only to undo the first.
   */
  const [loaded, setLoaded] = useState<{
    forOrder: string;
    order: OrderProductionInput | null;
    error: string | null;
  } | null>(null);

  const current = loaded && loaded.forOrder === form.garment_order_id ? loaded : null;
  const order = current?.order ?? null;
  const orderErr = current?.error ?? null;
  const orderLoading = !!form.garment_order_id && !current;

  /* THE APPROVAL LOCK (Phase 5). A plain const off the page's map, never a
     hook — the server guard and 0576's triggers are the lock; this is the
     banner and the read-only fields `MasterFullScreen` derives from it. */
  const lockMessage = form.garment_order_id ? orderLocks[form.garment_order_id] : undefined;
  /* PERMISSION OVERRIDE (0653) — also a plain const: non-null only on an
     APPROVED order (`raiseFor`) the caller holds a live Fabric BOM key for. */
  const bomOverride = form.garment_order_id
    ? areaOverride(overrideState, "fabric_bom", raiseFor[form.garment_order_id])
    : null;

  /**
   * One round trip per ORDER, not per keystroke.
   *
   * The requirement recalculates as the operator types, but only the LINE moves
   * — the order's approval quantities do not — so this fires on the order id
   * and nothing else. `cancelled` guards the operator picking a second order
   * before the first answers, which would otherwise leave the slower reply
   * overwriting the faster one.
   */
  useEffect(() => {
    const id = form.garment_order_id;
    if (!id) return;
    let cancelled = false;
    orderContext(id).then(({ production: res }) => {
      if (cancelled) return;
      setLoaded(
        res.ok
          ? { forOrder: id, order: res.order, error: null }
          : { forOrder: id, order: null, error: res.error },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [form.garment_order_id]);

  /**
   * THE ORDER'S PALETTE — Color/Print Details' three read-only panels (0490).
   *
   * KEYED THE SAME WAY `loaded` IS, and for the same reason: one cell holding
   * `{ forOrder, palette }` cannot show the previous order's colours while the
   * new order's reply is in flight. Two cells would spend that gap telling the
   * operator this BOM must cover a palette belonging to a different order —
   * worse here than on the production strip, because a colour list carries no
   * figure to look wrong.
   *
   * A SEPARATE READ, DELIBERATELY. `loadOrderProduction` beside it feeds the
   * requirement arithmetic; this feeds three lists nothing computes from. Folded
   * together, a dyeing table that failed to read would block a BOM that never
   * needed it — see `loadOrderPalette`. Since 2026-11-25 it travels in the same
   * request as the others (`orderContext`), but settles on its own, so that
   * isolation is unchanged; only the queueing behind each other is gone.
   */
  /**
   * THE PALETTE, EDITABLE (client 2026-09-02: the three read-only panels
   * "make it user also update").
   *
   * ## THE ORDER STILL OWNS THE LIST. THIS IS A DRAFT OF IT.
   *
   * 0490's one-list design is unchanged and is the reason this state exists at
   * all rather than three panels writing straight through: what the operator
   * types has to survive until Save, and Save writes
   * `garment_order_amendment_dyeings` / `_prints` — the ORDER's tables. See
   * `lib/orders/fabric-bom/palette.ts`. The alternative the client was shown and
   * did not take was a BOM-local copy, which would let these panels show a
   * colour the Fabric Lines grid beneath them could not offer.
   *
   * ## KEYED BY ORDER, LIKE `paletteState` ABOVE IT
   *
   * Same cell-per-order shape and the same reason: a draft belonging to the
   * previous order must never be shown against the new one, and here it would be
   * worse than a stale read — the next Save would write those colours onto the
   * order now selected.
   *
   * ## SEEDED FROM THE LOAD, NOT DERIVED ON EVERY RENDER
   *
   * A derived list cannot be typed into. The seeding happens in the same effect
   * that loads the palette, so it runs exactly when the order changes and never
   * clobbers an edit in progress.
   */
  const [paletteDraft, setPaletteDraft] = useState<{
    /** `string | null`, the same as `Form.garment_order_id` — see
     *  `mutPalette`, which starts a draft before an order is named. */
    forOrder: string | null;
    fabric: PaletteRow[];
    yarn: PaletteRow[];
    prints: PaletteRow[];
  } | null>(null);

  const paletteEdit =
    paletteDraft && paletteDraft.forOrder === form.garment_order_id ? paletteDraft : null;

  /* ONE MUTATOR PER PANEL, pairing `setDirty` for the reason `mutDias` states.
     A palette edit is unsaved work like any other, and without this the silent
     auto-updater would reload the tab over it (AGENTS.md, "Auto-reload guard"). */
  const mutPalette = (
    panel: "fabric" | "yarn" | "prints",
    fn: (xs: PaletteRow[]) => PaletteRow[],
    /* FALSE ONLY for the blank end row the panel puts back (`PaletteTable`'s
       `onTail`) — that is not the operator's work and must not arm the guard. */
    markDirty = true,
  ) => {
    /**
     * IT CREATES THE DRAFT WHEN THERE IS NONE, and that is the other half of
     * the default row (2026-09-03).
     *
     * This used to read `d ? {...} : d` — a no-op while `paletteDraft` was
     * null. So even once the three tables drew their blank row, typing in it
     * went nowhere: the row was there, the keystrokes were not kept, and the
     * field cleared itself on the next render. A row the operator cannot type
     * into is worse than no row, because it looks like the feature works.
     *
     * `forOrder` IS ALLOWED TO BE NULL, matching `Form.garment_order_id`. The
     * guard on `paletteEdit` below is an identity test, not a truthiness one,
     * so a draft started with no order (null) is read back only while no order
     * is picked — and the loader replaces it wholesale the moment one is,
     * which is the existing rule and is right: the order's palette is the
     * source, and anything typed before an order was named was typed against
     * no order at all.
     */
    setPaletteDraft((d) => {
      const base =
        d && d.forOrder === form.garment_order_id
          ? d
          : {
              forOrder: form.garment_order_id,
              fabric: blankPalette(),
              yarn: blankPalette(),
              prints: blankPalette(),
            };
      return { ...base, [panel]: fn(base[panel]) };
    });
    if (markDirty) setDirty(true);
  };
  /** The palette panel's blank end row, put back without dirtying the form. */
  const tailPalette = (panel: "fabric" | "yarn" | "prints") =>
    mutPalette(panel, (xs) => [...xs, { key: newKey(), value: "" }], false);
  const setPaletteCell = (panel: "fabric" | "yarn" | "prints", key: string, value: string) =>
    mutPalette(panel, (xs) => xs.map((x) => (x.key === key ? { ...x, value } : x)));

  const [paletteState, setPaletteState] = useState<{
    forOrder: string;
    palette: OrderPalette;
  } | null>(null);

  useEffect(() => {
    const id = form.garment_order_id;
    if (!id) return;
    let cancelled = false;
    orderContext(id).then(({ palette: res }) => {
      if (cancelled || !res.ok) return;
      setPaletteState({ forOrder: id, palette: res.palette });
      /* THE EDITABLE DRAFT IS SEEDED HERE AND NOWHERE ELSE (2026-09-02), so it
         is re-seeded exactly when the order changes. `editableRows` drops the
         dash placeholder the read-only panels used: a dash is how an empty
         table says "nothing declared", and an editable grid says it with an
         empty grid and its own "+ Add" button. */
      setPaletteDraft({
        forOrder: id,
        fabric: editableRows(res.palette.fabric),
        yarn: editableRows(res.palette.yarn),
        prints: editablePrintRows(res.palette.prints),
      });
    });
    return () => {
      cancelled = true;
    };
  }, [form.garment_order_id]);

  const palette =
    paletteState && paletteState.forOrder === form.garment_order_id
      ? paletteState.palette
      : null;


  /**
   * THE ORDER'S PANEL-TO-FABRIC DECLARATION — the Components mapping rules
   * (0495).
   *
   * KEYED ON `forOrder` like `loaded` and `paletteState`, and for their reason:
   * one cell holding `{ forOrder, decls }` cannot offer the PREVIOUS order's
   * panels while the new order's reply is in flight. That matters more here than
   * on the palette, because this list is not merely displayed — it is what the
   * Component picker offers, so a stale one would let an operator map a panel
   * belonging to another order and the mapping would save.
   *
   * A SEPARATE READ, deliberately (same request since 2026-11-25, settling on
   * its own — see `orderContext`), for the reason `loadOrderPalette` beside
   * it already records: folded together, a declaration table that failed to read
   * would block a palette that never needed it.
   */
  const [declState, setDeclState] = useState<{
    forOrder: string;
    decls: StyleComponentDecl[];
  } | null>(null);

  useEffect(() => {
    const id = form.garment_order_id;
    if (!id) return;
    let cancelled = false;
    orderContext(id).then(({ decls: res }) => {
      if (cancelled || !res.ok) return;
      setDeclState({ forOrder: id, decls: res.decls });
    });
    return () => {
      cancelled = true;
    };
  }, [form.garment_order_id]);

  const styleDecls =
    declState && declState.forOrder === form.garment_order_id ? declState.decls : EMPTY_DECLS;

  /** Which fabric line's [Detail] popup is open — Yarn Dyed Details (0512).
   *  It opened the components tree until 2026-09-02; that tree is the
   *  Components rail section now, and this popup is legacy's own [Detail]. */
  const [detailKey, setDetailKey] = useState<string | null>(null);
  const detailLine = lines.find((l) => l.key === detailKey) ?? null;
  /** The Fabric BOM Entry Register / Yarn & Fabric Requirement reports —
   *  read-only, so the BOM id it is open FOR is the only state needed (no
   *  origin rect, no unsaved guard: see `FabricBomReportsSheet`'s own
   *  header). Holds a bom_id rather than a bare flag because it is now
   *  reachable two ways — the editor's own "Reports" button (`editId`) and
   *  the queue card's Reports action, straight off the list, with no editor
   *  open at all. */
  const [reportsBomId, setReportsBomId] = useState<string | null>(null);
  /** The [Detail] button's own rect, so its sheet grows out of that button —
   *  same mechanism as `componentsOrigin` below (AGENTS.md,
   *  "A sub-detail Sheet's size"). */
  const [detailOrigin, setDetailOrigin] = useState<DOMRect | null>(null);

  /**
   * OPEN THE [Detail] POPUP ON A LINE, ON ONE BLANK ROW PER TYPED PANEL
   * (`erp-table-default-row`; 2026-09-11).
   *
   * ## WHY THE SEED IS HERE AND NOT `seedRow`'s JOB
   *
   * Both panels pass `seedRow` and both still do — it is what puts a fresh row
   * back when the operator deletes the last one. What it could not do is open
   * the popup on one, and the reason is the mount that never ends: `Sheet` keeps
   * its children in the DOM while closed and `Tabs` mounts the ACTIVE panel, so
   * the Repeats grid exists, empty, from the moment this screen renders — with
   * no line selected. `seedRow` fires once per EMPTY SPELL (`seeded` in
   * `child-grid.tsx`), that spell began at page load, and its rows never left
   * zero while the popup was shut. By the time a line was clicked the seed had
   * already been spent on nothing, and the panel opened with no row at all.
   *
   * That is the case the skill names: "`seedRow` is the primitive answer, and it
   * is not always the right one — seed the STATE in the open handlers instead."
   * Seeding here also RE-ARMS the grid, because its row count goes 0 → 1 as the
   * popup opens, which is what makes the delete-the-last-row net work again.
   *
   * ## IT DOES NOT SET `dirty`
   *
   * `setYdRepeats` directly, never `mutYdRepeats`: a row nobody has typed in is
   * not unsaved work, and flagging it would arm `useUnsavedGuard` against the
   * silent auto-update every time an operator merely LOOKED at a fabric line.
   * The row costs nothing at save either — `ydRepeatFilled` and
   * `ydCombinationFilled` drop it server-side, the same division `dias` and the
   * manual entries already record.
   *
   * ## ONE ROW, NOT ONE PER OPENING
   *
   * Guarded on the group already having rows, so reopening a line the planner
   * has worked on adds nothing and a line they opened and left keeps its single
   * blank rather than collecting one per visit.
   *
   * ## …OR ONE ROW PER DECLARED COLOUR (client 2026-09-12)
   *
   * When the LINE'S OWN `no_of_colors` (0513) is set, the seed is that many
   * rows instead of one, each `color_name` pre-filled `Color 1` / `Color 2` /
   * … — so a planner who has already told the Fabric Line how many colours
   * this cloth carries does not then have to hand-add every row before
   * mapping them. Still governed by the SAME guard as the one-row case: it
   * only fires on a group with zero repeats, never re-seeds or tops up a
   * group the planner has already started mapping (typing over `Color 2`, or
   * deleting a row, both leave the group non-empty and this stays out of it
   * from then on). No count declared falls back to the one blank row above —
   * this does not guess a count nobody stated.
   */
  function openDetail(line: LineRow, origin: DOMRect | null) {
    const address = ydAddressOf(line);
    const key = ydAddress(address);
    const colourCount = line.no_of_colors && line.no_of_colors > 0 ? line.no_of_colors : 1;
    /* THE KEYS ARE MINTED OUT HERE, not inside the updaters. `newKey()` advances
       a counter, and an updater React may call more than once must not be the
       thing that advances it — the guard below also RETURNS `xs` unchanged on
       most openings, so a key minted inside would be spent on nothing. */
    const repeatKeys = Array.from({ length: colourCount }, () => newKey());
    const comboKey = newKey();
    setYdRepeats((xs) =>
      xs.some((r) => ydAddress(r) === key)
        ? xs
        : [
            ...xs,
            ...repeatKeys.map((repeatKey, i) => ({
              ...blankYdRepeat(repeatKey, address),
              sno: line.no_of_colors ? i + 1 : 0,
              color_name: line.no_of_colors ? `Color ${i + 1}` : "",
            })),
          ],
    );
    setYdCombinations((xs) =>
      xs.some((r) => ydAddress(r) === key) ? xs : [...xs, blankYdCombination(comboKey, address)],
    );
    setDetailOrigin(origin);
    setDetailKey(line.key);
  }

  /**
   * WHICH YARN, AND WHICH FABRIC, HAS ITS ROUTE UNFOLDED — legacy's `[+]`
   * (client 2026-09-03, screenshots 2652 + 2653: "list the yarn — if the yarn is
   * clicked show the S No / Stage / Process / For / Descriptions / Loss %", and
   * the same for the fabric).
   *
   * BOTH TABS USED TO DRAW EVERY PANEL AT ONCE, which is what the request is
   * about: eight yarns and six fabrics each carrying a five- or seven-column
   * grid is a wall the operator scrolls to find the one line they came for, and
   * legacy has never drawn it that way.
   *
   * TWO STATES, NOT ONE. The tabs are two sections of one rail and an operator
   * moves between them; a shared key would shut the yarn they were working on
   * because they glanced at a fabric.
   *
   * `null` IS EVERYTHING SHUT, and that is the mount state — the client's
   * standing rule from Combos ▸ Structure Details (2026-08-19): "instead of open
   * one section the sections should be in closed state, because it's making
   * confusion for the user". Keyed on the SUBJECT's id (`item_id`), which is
   * stable across every edit these screens allow — an accordion keyed on
   * something that mutates when a cell is filled is orphaned by an ordinary
   * edit, which is how the Colourways accordion lost its split on 2026-09-03.
   */
  const [openYarnId, setOpenYarnId] = useState<string | null>(null);
  const [openFabricId, setOpenFabricId] = useState<string | null>(null);


  /**
   * Every line of one style — THE COMPONENTS TREE'S SCOPE, and the one statement
   * of it. Read by `componentStyles` and so by every tree the rail draws.
   *
   * ## THE SCOPE IS THE STYLE, NOT THE FABRIC, AND THE SCREENSHOT IS WHY
   *
   * This reasoning was written on `detailLines`, which the [Detail] popup used
   * until 2026-09-02; that binding is gone but the RULE is not — it is what this
   * grouping implements, and the next reader finding a per-style grouping in a
   * file that keys everything else on the fabric needs it here.
   *
   * The tree was once scoped `fabricGroupKey(l) === fabricGroupKey(anchor)` —
   * (style, structure, fabric) — so a style knitted from two cloths needed the
   * tree opened twice, once per fabric line. Legacy's Components tab is ONE tree
   * per STYLE: its four panel rows are FRONT BODY / BACK / LEFT SLEEVE on SINGLE
   * JERSEY and NECK on 1X1 LYCRA RIB, in one list (legacy screenshot 2613). A
   * tree whose top two levels each held exactly one row would not be that tree.
   *
   * ## THE PANEL GROUPING STILL HOLDS AT THIS WIDTH
   *
   * The tree groups its lines by `component_id ?? panel_uid`, and a component is
   * taken at most once per style — that is `availablePanels`' rule 3, whose scope
   * 0495 records as "the STYLE, across fabrics" for exactly this reason. So
   * widening the input cannot merge two different panels into one row, and it is
   * what finally makes rule 3 VISIBLE: the panels it excludes are now on screen,
   * under the fabric that took them.
   *
   * ## COMPARED CASE-FOLDED, NOT BY `fabricGroupKey`'s KEY
   *
   * `style_ref_no` is free text on a line and stored in capitals (AGENTS.md), but
   * a line typed before that rule may not be — and a style that matched on one
   * screen and not here would draw a tree missing half its panels, which reads as
   * data loss rather than as a filter.
   *
   * ## THREE SCOPES, THREE FUNCTIONS — CITE EACH OTHER, DO NOT FOLD
   *
   * `fabricGroupKey` is NOT deleted and must not be reused here: Fabric Lines
   * groups by it, and so do the Yarn Dyed Details rows (0512), because how a
   * cloth's yarn is dyed is a fact about the CLOTH. Fabric Process keys on the
   * fabric alone (`item_id`). Same note `componentsTakenUnder` carries.
   */
  const linesOfStyle = (ref: string) => {
    const k = ref.trim().toUpperCase();
    return lines.filter((l) => l.style_ref_no.trim().toUpperCase() === k);
  };

  /**
   * THE PANEL HANDLERS, AS A FACTORY OVER THE LINE THEY ARE ANCHORED TO
   * (2026-09-02).
   *
   * They closed over `detailLine` / `detailLines` — the row the [Detail] popup
   * was opened from — which was the only caller while the popup was the only
   * mount. The Components rail row added today renders one tree PER STYLE with
   * no clicked row at all, so the scope has to be passed in rather than read
   * from a single piece of screen state.
   *
   * A FACTORY AND NOT THREE MORE FUNCTIONS. Add, remove and patch all need the
   * same two things — which lines are in scope, and which line a new one is
   * seeded from — so splitting them would be three places to keep that pairing
   * right. The popup calls it with the clicked row; the section calls it with
   * the style's first line.
   */
  const panelHandlers = (anchor: LineRow | null) => {
    const scope = anchor ? linesOfStyle(anchor.style_ref_no) : [];
    /* `panelGroupKey` — the SAME key the sheet groups its rows by. The bare
       `component_id ?? panel_uid` this used to be patched a Set item's TOP and
       BOTTOM ALL BODY together, whichever row was typed on. */
    const inScope = (x: LineRow, panelAddr: string) =>
      scope.some((d) => d.key === x.key) && panelGroupKey(x) === panelAddr;

    return {
      /** Patch every colourway of one panel — Component, Coordinate, Open/Tubular. */
      patchPanel: (panelAddr: string, patch: Partial<LineRow>) =>
        mut((xs) => xs.map((x) => (inScope(x, panelAddr) ? { ...x, ...patch } : x))),

      addPanel: (seed: { component_id: string | null; coordinate_id: string | null }) => {
        if (!anchor) return;
        const combos = [...new Set(scope.map((l) => l.combo))];
        const forCombos = combos.length ? combos : [anchor.combo];
        /* ONE UID FOR THE WHOLE PANEL — see `LineRow.panel_uid`. Taken before
           the map so all N colourways share it; `newKey()` inside the map would
           give each its own and one Add would draw as N blank rows. */
        const panelUid = newKey();
        mut((xs) => [
          ...xs,
          ...forCombos.map((combo) => ({
            ...blankLine(newKey()),
            panel_uid: panelUid,
            style_ref_no: anchor.style_ref_no,
            combo,
            /* THE ANCHOR'S CLOTH. On the popup that is the row the operator
               clicked; on the rail row it is the style's first line, which is
               the only defensible default when the tree spans several fabrics
               and nothing was clicked. Either way a new panel lands on a stated
               fabric rather than on none. */
            structure_id: anchor.structure_id,
            item_id: anchor.item_id,
            fabric_type: anchor.fabric_type,
            consumption_uom_id: anchor.consumption_uom_id,
            component_id: seed.component_id,
            coordinate_id: seed.coordinate_id,
          })),
        ]);
      },


  /** Remove a panel — and every colourway's line for it. */
      removePanel: (panelAddr: string) =>
        mut((xs) => xs.filter((x) => !inScope(x, panelAddr))),
    };
  };


  /**
   * Patch ONE colourway's line — Required Colour / Print, the Fabric and its
   * Type, and the Assort colour that may carry a style with it.
   *
   * `specification` is still IN the patch type and is no longer sent by any
   * cell: the client replaced that column with `Conv. Item` on 2026-09-03
   * (component-map-sheet.tsx). The field keeps its round trip through `LineRow`
   * so a value typed before then survives the next Save.
   *
   * SCOPE-FREE, unlike the panel handlers above: it is keyed on the line, so it
   * needs no anchor and both mounts of the Components tree pass the same
   * function. It was written inline at the popup's call site; naming it is what
   * let the rail row reuse it instead of growing a second copy of the
   * style-follows-colourway rule.
   *
   * THE STYLE RIDES WITH THE COLOURWAY, written on the CHANGE and never in an
   * effect — an effect also fires when a SAVED BOM is opened and would rewrite
   * every stored line's style on load. `styleForCombo` abstains where two styles
   * share a colourway name, and a blank style legitimately means "every style"
   * to `fabricSlices`.
   */
  const patchLine = (key: string, patch: Partial<LineRow>) =>
    setCell(
      key,
      patch.combo === undefined
        ? patch
        : { ...patch, style_ref_no: styleForCombo(patch.combo ?? "") },
    );

  /**
   * WHAT A LINE'S CLOTH IS CALLED — one derivation, both mounts.
   *
   * It was written inline at the popup's call site. The Components rail row
   * needs the same answers, and a second copy of this is precisely how two
   * surfaces come to print different Fabric Types for one line — the failure
   * `bomStatusTone` records app-wide and `fabricGroupKey` records in this
   * module. `structureName`, `descriptorFor` and the fabric master's own name
   * already answer each half for the Fabric Lines grid; this only gathers them.
   */
  /**
   * SOLID · MELANGE · YARN DYED, off the fabric the planner picked — THE one
   * derivation of it (0513).
   *
   * The cell has had three sources (`fabric_type` on the line, `item_sub_type` on
   * the order's combo structure, and this) and the file records why each of the
   * first two was wrong. What is new is that the answer is no longer only a
   * label: it decides whether Mixing Uom and No Of Colors exist on the row, and
   * whether the [Detail] popup has anything to show. So it is read here, by the
   * grid's `Type` cell, by `factsForLine` for the Components tree, by the Save
   * gate and by `problems` — five readers, one function.
   */
  const fabricTypeOf = (itemId: string | null): string =>
    (itemId ? (fabrics.find((f) => f.id === itemId)?.fabric_type ?? null) : null) ?? "";

  /**
   * `styleRefFor` — Fabric Lines' own "line's style, else the order's" — WAS
   * HERE AND IS GONE (operator request, 2026-09-04: remove Style Ref No,
   * Style No and Style Color from this row). Its only two callers were those
   * columns' cells; a new fabric line still gets the order's style directly
   * off `orderIdentity` (`+ Add fabric`'s handler), which never went through
   * this function. `orderIdentity` itself stays — `styleIdentityFor` still
   * reads it elsewhere in this file (Manual, Components, the Combos rail) —
   * this is only the one reader that was local to this row.
   */
  const factsForLine = (l: { key: string }) => {
    const line = lines.find((x) => x.key === l.key);
    const d = line ? descriptorFor(line) : null;
    return {
      structure: line ? structureName(line) : "",
      /* LEGACY'S `Structure Type` — the structure master's own knit family,
         carried on the picker row by `getStructureRows` (2026-09-02). It is a
         property of the STRUCTURE, not of the order or of the line, so it is
         looked up by `structure_id` and not derived from anything on the BOM. */
      structureType: line?.structure_id
        ? (data.structures.find((x) => x.id === line.structure_id)?.knit ?? "")
        : "",
      /**
       * THE FABRIC MASTER'S `fabric_type`, WHICH IS NOW ALSO WHAT THE GRID SHOWS.
       *
       * IT READ THE ORDER'S `item_sub_type` UNTIL 2026-09-02, and the grid's own
       * `Type` cell read the fabric master — the same word on two surfaces from
       * two sources, which is the exact shape of the 2581 defect the old comment
       * here was written to prevent. `fabricTypeOf` is the single derivation now,
       * so the Components tree and the Fabric Lines row cannot disagree.
       *
       * THE FABRIC IS THE RIGHT KEY, and the client's own rule decides it:
       * "structure stays, fabric changes" — a solid body and a melange sleeve are
       * two lines of the SAME structure, so any answer keyed on the structure
       * gives both the same word and the column stops distinguishing the thing it
       * exists to distinguish. It also has to be the fabric because this value
       * now GATES two mandatory cells (0513): a gate keyed on the structure would
       * demand a mixing ratio for a solid sleeve.
       */
      fabricType: fabricTypeOf(line?.item_id ?? null),
      fabric: line ? fabricName(line) : "",
      gsm: d?.gsm ?? "",
    };
  };

  /**
   * `bomFabricOptions` STOOD HERE AND IS DELETED (client 2026-09-02, third
   * telling: "Structure — that structure based on fabrics will list fabric
   * field").
   *
   * It was `fabrics.filter((f) => lines.some((l) => l.item_id === f.id))` — the
   * cloths this BOM already plans — on the client's own earlier instruction,
   * "Fabric from previous tab fabric line". The Components tree's Fabric picker
   * read it, and the reasoning was that a panel may only point at cloth the
   * document is actually buying.
   *
   * ## THE REASON IT MADE SENSE HAS SINCE EVAPORATED
   *
   * It was written when Components mapped panels onto lines the planner had
   * already created on Fabric Lines. Since the order now SEEDS the lines,
   * Components rows ARE fabric lines and there is no earlier tab that has named
   * a cloth first — so the list was empty on every seeded BOM, and the picker
   * showed nothing at all (screenshot 2643). Worse, it was self-referential:
   * the only way into `bomFabricOptions` is setting `item_id`, and the only
   * control that sets it here was the picker fed by `bomFabricOptions`.
   *
   * So the Components picker reads the MASTER, narrowed by the row's own
   * structure — the same list, from the same source, as the Fabric Lines cell
   * (`fabricItemsFor`). One field, two tabs, one behaviour. Nothing is lost:
   * picking a cloth here IS naming it on that line, which is the fabric line,
   * so a panel still cannot point at cloth with no line behind it.
   *
   * Deleted rather than left unused — an option list nothing renders is a second
   * answer waiting for a caller.
   */

  /**
   * THE STYLES THE COMPONENTS SECTION DRAWS A TREE FOR — legacy's outer band.
   *
   * DERIVED FROM THE LINES, not from the order's styles, and the difference is
   * the point: this section maps the panels of cloth this BOM actually plans, so
   * a style the order declares but the BOM has no line for has nothing to map
   * and no tree. The reverse — a line whose style could not be resolved — still
   * gets one, under "(no style)", because its panels are real work.
   *
   * INSERTION ORDER, which is the order Fabric Lines lists them in. Sorting
   * would put the tree in a different order from the grid the operator just came
   * from, for no gain.
   */
  const componentStyles = useMemo(() => {
    const out: { ref: string; anchor: LineRow; lines: LineRow[] }[] = [];
    const byRef = new Map<string, (typeof out)[number]>();
    for (const l of lines) {
      const k = l.style_ref_no.trim().toUpperCase();
      let g = byRef.get(k);
      if (!g) {
        // THE FIRST LINE IS THE ANCHOR — what "+ Add part" seeds a new panel's
        // cloth from when no row was clicked. See `panelHandlers`.
        g = { ref: l.style_ref_no.trim(), anchor: l, lines: [] };
        byRef.set(k, g);
        out.push(g);
      }
      g.lines.push(l);
    }
    return out;
  }, [lines]);

  /**
   * ADD ONE PANEL — which is N LINES, one per colourway (0495).
   *
   * The fan-out the grain decision bought, made explicit rather than hidden. The
   * colourways come from the lines already in this fabric's group, so a fabric
   * carrying WHITE and BLACK gains a WHITE and a BLACK row for the new panel and
   * they stay in step with every other panel of that cloth.
   *
   * A GROUP WITH NO COLOURWAY STILL GAINS ONE ROW. `combos` may be empty on an
   * order whose colourways are not entered yet, and a button that silently added
   * nothing would read as broken — the "declining grid" case AGENTS.md names, but
   * without the refusal being visible anywhere.
   */

  /**
   * The order's declared colours and prints — what the two auto-filled cells
   * offer. Both lists are the ORDER's, never a master: "empty and explain, never
   * a silent fallback" (AGENTS.md, Nominated vendors).
   *
   * READ FROM THE DRAFT, NOT FROM THE LOADED PALETTE (2026-09-02), and this is
   * the half that is easy to miss when the panels become editable. They used to
   * read `palette` — what the server last sent — so a colour typed into the
   * Colour panel would not be offered by a fabric line's Colour cell until the
   * BOM had been saved and reopened. The operator would have added NAVY on one
   * tab and found the tab below it refusing to accept NAVY, with nothing on
   * screen explaining why.
   *
   * `paletteEdit` falls back to the loaded lists while the draft is still null
   * (the window between picking an order and its palette arriving), so the cells
   * never offer less than they did before.
   */
  const declaredColours = useMemo(
    () =>
      [
        ...new Set(
          (paletteEdit
            ? [...paletteEdit.yarn, ...paletteEdit.fabric].map((r) => r.value)
            : [...(palette?.yarn ?? []), ...(palette?.fabric ?? [])].map((d) => d.color_name ?? "")
          )
            .map((v) => v.trim())
            .filter(Boolean),
        ),
      ].sort(),
    [paletteEdit, palette],
  );

  /**
   * THE YARN COLOUR SECTION ONLY, for Yarn Dyed Details' Color cells
   * (`colourOptionsFor`, `yarn-dyed-panels.tsx`) — `declaredColours` above
   * mixes in the Colour (fabric-dye) section too, which is a different
   * vocabulary from the one this popup's stripes/combinations are dyed with.
   * Same "read the draft, not the loaded palette" reasoning as
   * `declaredColours` — a Yarn Colour typed on this same BOM's Color/Print
   * Details must be offered here before the BOM is saved and reopened.
   */
  const declaredYarnColours = useMemo(
    () =>
      [
        ...new Set(
          (paletteEdit
            ? paletteEdit.yarn.map((r) => r.value)
            : (palette?.yarn ?? []).map((d) => d.color_name ?? "")
          )
            .map((v) => v.trim())
            .filter(Boolean),
        ),
      ].sort(),
    [paletteEdit, palette],
  );

  /**
   * REQUIRED COLOR, FOR A YARN-DYED FABRIC, IS THE FABRIC'S OWN YD COMBO NAMES
   * — not the order's general dye/yarn palette above (doc/order/comboname.md
   * §1, "selecting a yarn-dyed fabric for a panel ... automatically filters
   * the Required Color / Component Color dropdown to pull options directly
   * from the created YD Combo Names"). A Yarn Dyed Combo Name ("C01 - GREEN /
   * RED") names a whole stripe combination, which is what a yarn-dyed panel's
   * colourway actually needs to say — "NAVY" alone does not identify which of
   * the fabric's several dyed colours the panel is cut from.
   *
   * SCOPED TO THE GROUP, THE SAME (style, structure, fabric) KEY
   * `fabricGroupKey`/`ydAddress` already use for Yarn Dyed Details itself —
   * two fabrics on one style may each declare their own combos, and offering
   * one fabric's names on the other's panel would be exactly the "un-scoped
   * cascading filter" AGENTS.md's Cascading filters section warns about.
   *
   * NOT GATED ON THE FABRIC MASTER'S Solid / Melange / Yarn Dyed Type. Yarn
   * Dyed Details' [Detail] popup is reachable from every fabric line
   * unconditionally, so a fabric classified Solid on the master can still
   * carry a real Combo (screenshot 2874/2875, 2026-09-15 — "SOLID THREE-
   * THREAD FLEECE" with Combo PARISIAN NIGHT named "ROJA"). This returns
   * whatever combo names the group has declared, full stop; the caller
   * (`component-map-sheet.tsx`'s Required Color cell) is what decides to use
   * them when non-empty and fall back to `colourOptions` otherwise — an empty
   * return here is simply "no combos declared for this group yet", not a
   * refusal.
   */
  const ydComboOptionsByGroup = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const c of ydCombinations) {
      const name = (c.yd_combo_name ?? "").trim();
      if (!name) continue;
      const key = fabricGroupKey(c);
      const arr = m.get(key);
      if (arr) {
        if (!arr.includes(name)) arr.push(name);
      } else {
        m.set(key, [name]);
      }
    }
    return m;
  }, [ydCombinations]);
  const ydComboOptionsFor = (l: {
    style_ref_no: string | null;
    structure_id: string | null;
    item_id: string | null;
  }) => ydComboOptionsByGroup.get(fabricGroupKey(l)) ?? [];

  const declaredPrints = useMemo(
    () =>
      [
        ...new Set(
          (paletteEdit
            ? paletteEdit.prints.map((r) => r.value)
            : (palette?.prints ?? []).map((p) => p.print_name ?? "")
          )
            .map((v) => v.trim())
            .filter(Boolean),
        ),
      ].sort(),
    [paletteEdit, palette],
  );

  /**
   * THE ORDER'S FABRIC TREE, HELD RATHER THAN FETCHED ON A CLICK.
   *
   * The Seed button has always read these rows; what is new is that two COLUMNS
   * read them too — `GSM Range` and `Type`, legacy FabricAllocation's own
   * (client screenshot 2581, 2026-09-01). A descriptor that only arrived when
   * the button was pressed would leave both cells blank on every SAVED BOM the
   * operator merely opens, which is most of them.
   *
   * KEYED ON `forOrder` like `loaded` and `paletteState`, for their reason: two
   * separate cells would spend the in-flight gap printing the PREVIOUS order's
   * GSM beside this order's fabrics, and a GSM that belongs to another order
   * reads exactly like one that belongs to this one.
   *
   * THIS IS NOW THE ONLY READER OF THE ORDER'S TREE. `seedFromOrder` used it
   * too and was removed from the UI on 2026-09-01, so nothing creates rows from
   * these any more — they are read for the GSM Range and Type cells
   * (`descriptorFor`) and to scope the Structure picker (`orderStructures`).
   * The load stays on the order pick for that reason: both are needed when a
   * SAVED BOM is merely opened, not only after a button is pressed.
   */
  const [seedState, setSeedState] = useState<{
    forOrder: string;
    rows: OrderFabricSeedRow[];
  } | null>(null);

  useEffect(() => {
    const id = form.garment_order_id;
    if (!id) return;
    let cancelled = false;
    orderContext(id).then(({ seed: res }) => {
      if (cancelled || !res.ok) return;
      setSeedState({ forOrder: id, rows: res.rows });
    });
    return () => {
      cancelled = true;
    };
  }, [form.garment_order_id]);

  const seedRows =
    seedState && seedState.forOrder === form.garment_order_id ? seedState.rows : null;

  /* NO CAD / PATTERN GATE ON CREATING A FABRIC BOM (0646, user 2026-09-26:
     "remove the condition, no need it now"). 0628/0641 opened a new BOM
     read-only until every style's pattern was Ready; the trigger is dropped
     and so is the early check that mirrored it. */

  const pickedOrder = useMemo(
    () => data.orders.find((o) => o.id === form.garment_order_id) ?? null,
    [data.orders, form.garment_order_id],
  );

  // ---- opening and closing -------------------------------------------------

  function openNew(garmentOrderId: string | null) {
    setEditId(null);
    setForm({ ...BLANK(), garment_order_id: garmentOrderId });
    // ONE BLANK LINE, never the empty state. Entering the first line must cost
    // no click — and an empty grid has no field for Tab to land on, so its only
    // affordance would be a button Tab never visits (AGENTS.md, enterNestedGrid).
    setLines([blankLine(newKey())]);
    // ONE BLANK DIA ROW, for `blankLine`'s reason exactly — an empty grid has no
    // field for Tab to land on.
    setDias([blankDia(newKey())]);
    /* NO SEED ROW HERE. A repeat cannot be addressed until a fabric group exists
       to address it to — so the blank row is planted by `openDetail`, at the one
       moment the line IS known, and not on a document that names no fabric yet.

       `seedRow` was named here as the mechanism until 2026-09-11 and could never
       have been: the panel is mounted with no anchor from page load, so its one
       seed per empty spell was spent before a line was ever clicked. See
       `openDetail`. */
    setYdRepeats([]);
    setYdCombinations([]);
    /* NO BLANK ROUTE ROW, and this is the deliberate exception to the two above.
       A route is per FABRIC, and a new BOM's one fabric line names nothing yet —
       seeding a step against it would put a row under a card headed "(no fabric
       named)". `FabricProcessGrid` passes `seedRow`, so each fabric's card opens
       on a blank step the moment it is rendered, which is where that rule
       belongs. */
    setProcs([]);
    setProcScopes([]);
    /* NO BLANK YARN, and not for `setProcs`' reason above but for a stronger
       one (0493): there is no such thing as a blank yarn row. The rows are
       derived from the fabrics' compositions, so a new BOM with no fabric named
       has none — and gets a sentence saying so rather than an empty box. */
    setYarnAnswers({});
    /* ONE BLANK MANUAL ENTRY (0494), which is `blankLine`'s rule rather than
       `setProcs`' exception: an entry names a structure directly, so a blank one
       is a row the planner can type into and not a card headed "(no fabric
       named)". Its SIZES stay empty — they are seeded when the sheet is opened,
       once the entry's structure is known. */
    setEntries([blankManualEntry(newKey())]);
    setDirty(false);
    setMode("edit");
  }

  /**
   * READ ONE PLAN, THEN HAND IT ON (2026-12-01). The plan used to be found in `boms`,
   * every plan with every child, read with the page. A failed or missing read opens
   * NOTHING — never a blank plan over a real one, which a Save would then write back.
   */
  function fetchPlan(bomId: string, then: (b: FabricBom) => void) {
    const seq = ++openSeq.current;
    setOpeningPlan(true);
    loadFabricBom(bomId)
      .then((r) => {
        if (seq !== openSeq.current) return;
        setOpeningPlan(false);
        if (!r.ok) toastError(r.error);
        else if (r.bom) then(r.bom);
        else toastError("This plan could not be found. It may have been deleted — refresh the page.");
      })
      .catch(() => {
        if (seq !== openSeq.current) return;
        setOpeningPlan(false);
        toastError("This plan didn't load. Check the connection and try again.");
      });
  }

  function openExisting(bomId: string) {
    fetchPlan(bomId, openLoaded);
  }

  /** Fill the editor from a plan already read (`openExisting`). */
  function openLoaded(b: FabricBom) {
    setEditId(b.id);
    setForm({
      garment_order_id: b.garment_order_id,
      bom_date: b.bom_date,
    });
    const loadedLines: LineRow[] = (b.lines ?? []).map((l) => ({
        key: newKey(),
        id: l.id,
        style_ref_no: l.style_ref_no ?? "",
        combo: l.combo ?? "",
        structure_id: l.structure_id,
        coordinate_id: l.coordinate_id,
        component_id: l.component_id,
        /* The PAIR, not the component: a Set item's TOP and BOTTOM ALL BODY
           share a component id, and one uid across both is two panels drawn
           under one React key. */
        panel_uid: l.component_id
          ? panelKey({ coordinate_id: l.coordinate_id, component_id: l.component_id })
          : `p${l.id}`,
        item_id: l.item_id,
        yd_part: l.yd_part ?? "",
        fabric_type: l.fabric_type ?? "",
        color_name: l.color_name ?? "",
        fabric_form: l.fabric_form ?? "",
        layout_type: l.layout_type ?? null,
        required_print: l.required_print ?? "",
        specification: l.specification ?? "",
        mixing_uom_id: l.mixing_uom_id ?? null,
        no_of_colors: l.no_of_colors ?? null,
        consumption_uom_id: l.consumption_uom_id,
        /* LOADED SO THE NEXT SAVE CAN RE-SEND THEM — see `LineRow`. A stored 0
           becomes "0" and not "", the same call `ManualSizeRow` makes. */
        dia: l.dia == null ? "" : String(l.dia),
        consumption: l.consumption ?? null,
        notes: l.notes ?? "",
    }));
    setLines(loadedLines);
    /* THE MANUAL ENTRIES (0494), numbers stringified once — see `ManualSizeRow`.
       A stored 0 becomes "0" and not "", because it is a value the planner typed
       and blanking it on reopen would silently un-answer a cell.

       THE SIZES ARE NOT RE-DERIVED HERE. What the database holds is what the
       planner entered; the seeding effect below adds a row for any size the
       order has GAINED since, and `manualSizeRows` keeps one the order has since
       dropped, tagged. Re-deriving on load would do both silently and lose the
       second. */
    setEntries(
      (b.manualEntries ?? []).map((e) => ({
        key: newKey(),
        id: e.id,
        style_ref_no: e.style_ref_no ?? "",
        width_form: e.width_form ?? "",
        item_id: e.item_id,
        yd_part: e.yd_part ?? "",
        structure_id: e.structure_id,
        calc_mode: e.calc_mode ?? "direct",
        wastage_pct: e.wastage_pct == null ? "" : String(e.wastage_pct),
        endbit_loss_pct: e.endbit_loss_pct == null ? "" : String(e.endbit_loss_pct),
        gauge_id: e.gauge_id ?? "",
        loop_length: e.loop_length == null ? "" : String(e.loop_length),
        assort_color_wise: e.assort_color_wise ?? false,
        /* 0567's nested child, flattened to the strings the grid ticks. */
        combos: (e.combos ?? []).map((c) => c.combo),
        /* SAME REVERSED DEFAULT AS `blankManualEntry`, for a NULL stored value
           (a legacy row saved before this column existed) — never disagreeing
           with what a brand-new entry now starts as. A row that itself was
           saved with `size_wise = true` still reads true; only the fallback
           for "nothing was ever saved here" flipped. */
        size_wise: e.size_wise ?? false,
        from_sample: e.from_sample ?? false,
        /* THE PAIR AS STORED (0569). A row written before that migration —
           or one its backfill could not settle — carries a null coordinate,
           which stays null here: it means "unstated", and `panelTaken` reads it
           as a claim on the component under every coordinate. */
        panels: (e.components ?? []).map((c) => ({
          coordinate_id: c.coordinate_id ?? null,
          component_id: c.component_id,
        })),
        sizes: (e.sizes ?? []).map((z) => ({
          key: newKey(),
          size_id: z.size_id,
          dia: z.dia == null ? "" : String(z.dia),
          purchase_width: z.purchase_width == null ? "" : String(z.purchase_width),
          grams: z.grams == null ? "" : String(z.grams),
          table_width: z.table_width == null ? "" : String(z.table_width),
          length: z.length == null ? "" : String(z.length),
          length_tolerance: z.length_tolerance == null ? "" : String(z.length_tolerance),
          cons_qty: z.cons_qty == null ? "" : String(z.cons_qty),
          finished_width: z.finished_width == null ? "" : String(z.finished_width),
        })),
      })),
    );
    if ((b.manualEntries ?? []).length === 0) setEntries([blankManualEntry(newKey())]);
    if ((b.lines ?? []).length === 0) setLines([blankLine(newKey())]);

    /* THE ROUTES (0492). NOTHING TO RE-ATTACH — they name their fabric by
       `item_id`, a stable master id, so they load straight across. The first
       cut keyed them to a BOM line and had to rebuild a `line_id` -> React key
       map here; re-keying to the fabric deleted that step rather than tidying
       it. */
    setProcs(
      (b.processes ?? []).map((p) => ({
        key: newKey(),
        item_id: p.item_id,
        combo: p.combo,
        component_id: p.component_id,
        /* 0697 — which cloth layout this step belongs to; null = every layout. */
        layout: p.layout ?? null,
        stage_id: p.stage_id,
        process_id: p.process_id,
        /* 0583 — "DYEING [WITH BIOWASH]". */
        sub_category_id: p.sub_category_id ?? null,
        loss_for_id: p.loss_for_id,
        /* Text, like every numeric cell on this screen: a controlled `<Input>`
           cannot hold "1." or "" as a number, so the form keeps text and the
           boundary converts once. */
        loss_pct: p.loss_pct == null ? "" : String(p.loss_pct),
        type_id: p.type_id,
        /* 0606 — ASSORT COLOR-WISE LOSS, the map held as text like `loss_pct`. */
        color_wise_loss: !!p.color_wise_loss,
        color_losses: colorLossesToDraft(p.color_losses),
      })),
    );
    /* THE TWO SPLIT TOGGLES (0528). Straight across, same reason as the routes
       just above — `item_id` is a stable master id. */
    setProcScopes(
      (b.processScopes ?? []).map((s) => ({
        item_id: s.item_id,
        assort_color_wise: s.assort_color_wise,
        component_wise: s.component_wise,
        /* 0564 — a BOM saved before the column existed reads as `yarn_knit`,
           the in-house route this app has always assumed. The fallback is the
           same default `blankFabricProcessScope` states, so a row read back and
           a row never written describe the same fabric. */
        source: (s.source ?? "yarn_knit") as FabricSource,
      })),
    );

    /* THE YARN DYED PANELS (0512). Straight across, because unlike the yarn
       ANSWERS below these rows are not re-derived from anything — they are what
       the planner typed, and the fabric group they name is what puts them back
       in front of the right [Detail] overlay. */
    setYdRepeats(
      (b.ydRepeats ?? []).map((r) => ({
        key: newKey(),
        style_ref_no: r.style_ref_no ?? "",
        structure_id: r.structure_id,
        item_id: r.item_id,
        yd_part: r.yd_part ?? "",
        sno: r.sno ?? 0,
        yarn_item_id: r.yarn_item_id,
        dye_type: r.dye_type === "grey" ? ("grey" as const) : ("dyed" as const),
        color_name: r.color_name ?? "",
        uom_id: r.uom_id,
        value: r.value,
        twisted_yarn: r.twisted_yarn ?? "",
      })),
    );
    setYdCombinations(
      (b.ydCombinations ?? []).map((r) => ({
        key: newKey(),
        style_ref_no: r.style_ref_no ?? "",
        structure_id: r.structure_id,
        item_id: r.item_id,
        yd_part: r.yd_part ?? "",
        combo: r.combo ?? "",
        yd_combo_name: r.yd_combo_name ?? "",
        // `colors` arrives pre-sorted by `sno` (service.ts) — a fresh client
        // key per row, same as every other loaded grid in this screen.
        colors: (r.colors ?? []).map((c) => ({
          key: newKey(),
          yarn_color: c.yarn_color ?? "",
          /* LOADED SO THE NEXT SAVE CAN RE-SEND IT — see the field's own note. */
          dyeing_loss_pct: c.dyeing_loss_pct ?? null,
        })),
      })),
    );

    const saved = b.dias ?? [];
    setDias(
      saved.length
        ? saved.map((d) => ({
            key: newKey(),
            knit_type: d.knit_type ?? "",
            dia: d.dia == null ? "" : String(d.dia),
          }))
        : [blankDia(newKey())],
    );

    /* THE ANSWERS, KEYED BY YARN (0493) — not rows. The rows come back by
       re-deriving from the fabrics this document names, so a saved BOM whose
       fabric has since lost a yarn from its composition simply stops showing
       that yarn, and one whose fabric GAINED a yarn shows it immediately with
       nothing filled in. Storing the list instead would freeze the composition
       as it stood on the day the BOM was saved. */
    setYarnAnswers(
      Object.fromEntries(
        (b.yarns ?? []).map((y) => [
          y.item_id,
          {
            stages: (y.stages ?? []).map((st) => ({
              key: newKey(),
              stage_id: st.stage_id,
              process_id: st.process_id,
              /* THE `For` COLUMN'S LABEL, A LOOKUP ID SINCE 0520. Null passes
                 straight through: the picker's empty value IS null. */
              loss_for_id: st.loss_for_id ?? null,
              /* THE `For` COLUMN'S ARITHMETIC (0504, restored 0529) — which
                 colourway this step applies to. `""` for "every colourway",
                 the `<select>` cell's empty value. */
              combo: st.combo ?? "",
              description: st.description ?? "",
              /* Text, like every numeric cell on this screen: a controlled
                 `<Input>` cannot hold "1." or "" as a number, so the form keeps
                 text and the boundary converts once. */
              loss_pct: st.loss_pct == null ? "" : String(st.loss_pct),
              /* 0606 — ASSORT COLOR-WISE LOSS. */
              color_wise_loss: !!st.color_wise_loss,
              color_losses: colorLossesToDraft(st.color_losses),
              /* 0633 — LOOSE FABRIC CONVERSION's source. */
              source_loose_fabric_id: st.source_loose_fabric_id ?? null,
              /* 0645 — its per-colour Details. */
              conversion_details: conversionDetailsToDraft(st.conversion_details),
            })),
          },
        ]),
      ),
    );

    setDirty(false);
    setMode("edit");
  }

  function openTask(t: BomTaskRow) {
    if (t.bom_id) openExisting(t.bom_id);
    else openNew(t.id);
  }

  // ---- seeding from the order's own combo tree -----------------------------

  /**
   * `seedFromOrder` IS GONE (client 2026-09-03) — the button that called it
   * was removed from Fabric Lines, and a fetch-and-toast wrapper with no
   * caller is dead code that still reads as a feature.
   *
   * WHAT IT WAS: `loadOrderFabricSeed(orderId)`, then `setSeedState` with the
   * fresh rows (so the derived GSM Range and Type cells followed an amended
   * order), then `applySeed`, then a toast naming the count — or
   * "Every panel on this order is already on the BOM" when it added nothing,
   * because an action that does nothing and says nothing reads as broken.
   * Every one of those four calls survives here for other callers, so
   * restoring it is re-assembling them, not rebuilding anything.
   *
   * THE AUTOMATIC FIRST FILL IS UNTOUCHED. `applySeed` below still runs from
   * the `seededFor` effect, so a new BOM opened against an order arrives
   * with that order's panels; only the manual re-run has gone.
   */

  /**
   * The seeding itself, WITHOUT the fetch or the toasts.
   *
   * IT HAD TWO CALLERS AND NOW HAS ONE: the automatic first fill (the
   * `seededFor` effect). The split is kept anyway — it is what let the
   * removed button and the automatic path share ONE definition of what a
   * seeded line is, and it is why putting the button back is a wrapper
   * rather than a second copy of these rules. The returned count is what a
   * caller needs to say how many lines it added; the automatic path ignores
   * it and stays silent.
   *
   * ## ADDITIVE. IT NEVER REMOVES OR OVERWRITES A LINE
   *
   * "Already have" is the four keys that ADDRESS a fabric — style, colourway,
   * structure, panel — the same tuple `order_fabric_bom_lines` uses to point
   * at the order's tree (0426). Two lines differing only in fabric are two
   * deliberate lines and both stay.
   *
   * ## WHAT IT DELIBERATELY DOES NOT SEED
   *
   * The FABRIC. The order names a structure and never a cloth, and the client
   * chose to keep that cell typed rather than have it guess from a sibling
   * line (2026-09-02) — so a seeded row arrives with its panel, its colourway
   * and its print, and the planner names the cloth. `Fabric Type` is not
   * seeded either, for the reason it is not a stored cell at all: it reads off
   * the fabric that is picked, so seeding it would be the second source that
   * `fabricTypeOf` exists to prevent.
   *
   * NOT A HOOK OF ANY KIND. It is called from an effect below and from the
   * button, and this component returns early further down; AGENTS.md's standing
   * rule is that every hook lives above that line, and a plain function cannot
   * break it.
   */
  function applySeed(rows: OrderFabricSeedRow[]): number {
    /* THE COORDINATE IS PART OF THE ADDRESS — a Set item seeds TOP's and
       BOTTOM's ALL BODY on one structure, and without it the second read as
       "already held" once the first was. */
    const addressOf = (l: {
      style_ref_no: string | null;
      combo: string | null;
      structure_id: string | null;
      coordinate_id: string | null;
      component_id: string | null;
    }) =>
      [l.style_ref_no ?? "", l.combo ?? "", l.structure_id ?? "", l.coordinate_id ?? "", l.component_id ?? ""]
        .map((v) => v.trim().toUpperCase())
        .join(SEP);

    const held = new Set(lines.map(addressOf));
    const fresh = rows.filter((r) => !held.has(addressOf(r)));
    if (fresh.length === 0) return 0;

    /* ONE UID PER PANEL, SHARED BY ITS COLOURWAYS — `LineRow.panel_uid`'s rule.
       A panel that has a component groups by that component and never reads
       this; a structure the order declares with NO parts seeds one line per
       colourway carrying `component_id: null`, and those must not draw as N
       separate blank panel rows in the Components tree. Keyed on
       (style, structure, panel) so two structures never share one. */
    const uidOf = new Map<string, string>();
    const panelUid = (r: OrderFabricSeedRow) => {
      const k = [r.style_ref_no ?? "", r.structure_id ?? "", r.coordinate_id ?? "", r.component_id ?? ""]
        .map((v) => v.trim().toUpperCase())
        .join(SEP);
      let u = uidOf.get(k);
      if (!u) {
        u = newKey();
        uidOf.set(k, u);
      }
      return u;
    };

    mut((xs) => [
      // Drop the untouched scaffolding row the grid seeds, so a fresh BOM does
      // not begin with a blank line above the seeded ones.
      ...xs.filter((l) => l.item_id || l.consumption_uom_id || l.structure_id),
      ...fresh.map((r) => ({
        ...blankLine(newKey()),
        panel_uid: panelUid(r),
        style_ref_no: r.style_ref_no ?? "",
        combo: r.combo ?? "",
        structure_id: r.structure_id,
        /* THE PAIR, NEVER HALF OF IT — the Style declares FRONT BODY *of*
           PIECES, so a seeded line carrying the panel and not its coordinate
           shows "—" in the Components tree's first cell. That is the state
           screenshot 2636 was taken in. */
        coordinate_id: r.coordinate_id,
        component_id: r.component_id,
        /* THE CLOTH THE ORDER ALREADY NAMES (2026-11-16) — a style based on an
           approved sample carries its fabric item on the component declaration.
           Taken only for an active fabric of this line's own structure; else the
           Fabric cell stays blank for the operator. The unit follows the
           fabric, as a hand pick's does. */
        ...(seedFabricItemOk(r.item_id, r.structure_id, fabrics)
          ? {
              item_id: r.item_id,
              consumption_uom_id: fabrics.find((f) => f.id === r.item_id)?.base_uom_id ?? null,
            }
          : {}),
        color_name: r.color_name ?? "",
        /* THE ORDER'S "Roll form print" LANDS ON Required Print — the mapping
           the client chose over a column of its own (2026-09-02), because
           Components already has that cell and two cells carrying one fact is
           how they come to disagree. */
        required_print: r.print_name ?? "",
      })),
    ]);
    return fresh.length;
  }

  /**
   * THE FIRST FILL, ONCE, ON A NEW BOM (client 2026-09-02: seed on picking the
   * order AND keep the button).
   *
   * AN EFFECT IS THE ONLY PLACE IT CAN LIVE, and that is exactly the shape this
   * file warns about everywhere else ("WRITTEN ON THE CHANGE, NEVER IN AN
   * EFFECT — an effect also fires when a saved BOM is opened and would rewrite
   * stored lines on load"). The warning is honoured by three guards rather than
   * waived, because the order pick cannot do this itself: `seedRows` arrives
   * from a server action a round trip AFTER the pick, so at the moment of the
   * change there is nothing to seed from.
   *
   *   1. `editId === null` — a SAVED BOM is never touched, which is the failure
   *      the rule names by name.
   *   2. The grid is still the untouched scaffolding row `openNew` puts there.
   *      Anything typed, picked or added by hand means the planner has started,
   *      and their work is not something a background fill may reorganise.
   *   3. `seededFor` — once per order id, so a re-render or a refetch does not
   *      fill twice. `applySeed` is additive and would not duplicate, but "it
   *      would be harmless" is not a reason to run it.
   *
   * The button stays for everything this deliberately will not do: a half-typed
   * BOM, a saved one, and an order amended after the BOM was started.
   */
  const seededFor = useRef<string | null>(null);
  useEffect(() => {
    const id = form.garment_order_id;
    if (!id || editId !== null || !seedRows || seededFor.current === id) return;
    const untouched =
      lines.length === 1 &&
      !lines[0].item_id &&
      !lines[0].structure_id &&
      !lines[0].component_id &&
      !lines[0].style_ref_no.trim();
    if (!untouched) return;
    seededFor.current = id;
    /**
     * THIS DISABLE APPEARED WITH NO CODE CHANGE, and that is worth a sentence.
     * `applySeed` sets state, and until 2026-09-03 it had a second caller — the
     * "Seed from order" button — so the rule could not prove the setState was
     * effect-only. With the button gone this call is the only one, and the rule
     * now fires on an effect that has not moved.
     *
     * IT IS THE NARROW CASE THE RULE ALLOWS FOR, not a shrug at it. The cascade
     * the rule guards against is an effect that re-runs and re-sets; this one is
     * fenced three ways — `seededFor` makes it once per order id, `editId`
     * excludes a saved BOM, and `untouched` excludes a grid anyone has typed in.
     * It is a one-shot fill of a new document from data that arrives
     * asynchronously, which cannot be done during render.
     */
    // eslint-disable-next-line react-hooks/set-state-in-effect
    applySeed(seedRows);
    // `applySeed` is re-created every render and reads `lines`, so depending on
    // it would re-run this on every keystroke. The three guards above are what
    // make the narrow list correct rather than merely quiet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.garment_order_id, editId, seedRows]);

  const comboOptions = pickedOrder?.combos ?? [];

  // ---- the order's own descriptors for a line (client screenshot 2581) ------

  /**
   * `GSM Range` AND `Type`, READ OFF THE ORDER — legacy FabricAllocation's own
   * two description columns (client screenshot 2581, 2026-09-01).
   *
   * DERIVED, NEVER STORED. `garment_order_amendment_combo_structures` already
   * holds `gsm`, `gsm_tolerance` and `item_sub_type` per structure, so copying
   * them onto the BOM line would be a second place for them to disagree with the
   * order — the argument `getOrderFabricSeed`'s own header makes, and the same
   * one 0490 makes for not copying the palette.
   *
   * `Type` HERE IS `item_sub_type`, NOT `fabric_type`, and getting that backwards
   * is what this change fixes. 0408 puts both words on one table: `fabric_type`
   * is Main Fabric vs Trims Fabric, `item_sub_type` is Solid / Melange / Yarn
   * Dyed. Legacy's `Type` cell reads "Solid", so it is the second one — the
   * screen rendered the first for as long as the column existed.
   *
   * MATCHED ON (style, colourway, structure), because that is the row those
   * three values live on. The component is deliberately NOT part of the key:
   * every panel cut from one structure shares its GSM, so keying on it would
   * make a line with no component answer nothing.
   *
   * IT ABSTAINS RATHER THAN GUESSES, and the catalog says that is not
   * theoretical. A line naming no colourway matches every colourway that uses
   * the structure, and on 2026-09-01 FOUR live (style, structure) pairs had
   * colourways declaring DIFFERENT gsm or sub-type — BOYS T SHIRT and
   * STL/26-27/0007 among them. Answering with the first match would print one
   * colourway's GSM against another's fabric, and a guessed GSM reads exactly
   * like a declared one. So: one distinct answer or a dash.
   *
   * MOVED ABOVE `allocationKeyOf` ON 2026-09-04 (client "Type-Based Fabric
   * Listing" spec) — the grouping key now reads `.sub` off this function, so
   * it has to exist before the grouping does. Nothing about the derivation
   * itself changed; only where it sits in the file.
   */
  /* AN IIFE, NOT A `useMemo` (2026-09-02). It memoised a FUNCTION, and the
     React Compiler cannot preserve that: it reported "existing memoization could
     not be preserved" and SKIPPED OPTIMIZING THE WHOLE COMPONENT — one
     error-level lint that silently cost this heavy screen its compilation. 0 of
     these at HEAD; the component grew past what the compiler could prove today.

     AGENTS.md's remedy for the same shape one rule over: "drop the memo and make
     it a plain const". The IIFE keeps what the memo was actually buying — the
     two indexes are built ONCE PER RENDER rather than once per call, and
     `factsForLine` calls this per line — while costing a rebuild on renders
     where `seedRows` did not change. That pass is over the order's own combo
     tree (tens of rows), which is the "cheap pass" the rule describes. */
  const descriptorFor = (() => {
    const key = (style: string | null, combo: string | null, structure: string | null) =>
      [style ?? "", combo ?? "", structure ?? ""].map((v) => v.trim().toUpperCase()).join(SEP);

    /* TWO INDEXES OVER ONE LIST. The exact one answers a line that names its
       colourway; the loose one collects every colourway using the structure, so
       the blank-combo case can test whether they agree instead of picking one. */
    const exact = new Map<string, Descriptor>();
    const loose = new Map<string, { gsm: Set<string>; sub: Set<string>; num: Set<number> }>();
    /* THIRD INDEX: THE STRUCTURE ALONE (client 2026-09-02, "if i choose Structure
       field it show the gsm from that order combo tab gsm here").

       The two above are both keyed on `style_ref_no`, so a line that does not yet
       name a style matched NEITHER and the cell printed a dash however complete
       the order's own composition was. Choosing a structure is exactly when the
       operator expects the weight to appear, and the order states it per
       (style, combo, structure) — so with no style named, "every style that uses
       this structure" is the honest scope.

       IT IS A FALLBACK, NOT A REPLACEMENT, and the order matters: a line that
       DOES name a style must keep getting that style's answer, because the four
       live (style, structure) pairs that disagree are the whole reason the
       abstain rule exists. This only answers where the sharper keys could not. */
    const byStructure = new Map<
      string,
      { gsm: Set<string>; sub: Set<string>; num: Set<number> }
    >();

    const blank = () => ({
      gsm: new Set<string>(),
      sub: new Set<string>(),
      num: new Set<number>(),
    });

    for (const r of seedRows ?? []) {
      const gsm = gsmRange(r.gsm, r.gsm_tolerance);
      const sub = ITEM_SUB_TYPE_OPTIONS.find((o) => o.value === r.item_sub_type)?.label ?? "";
      exact.set(key(r.style_ref_no, r.combo, r.structure_id), { gsm, sub, gsmNum: r.gsm ?? null });
      const lk = key(r.style_ref_no, null, r.structure_id);
      const seen = loose.get(lk) ?? blank();
      seen.gsm.add(gsm);
      seen.sub.add(sub);
      if (r.gsm != null) seen.num.add(r.gsm);
      loose.set(lk, seen);

      const sk = key(null, null, r.structure_id);
      const anyStyle = byStructure.get(sk) ?? blank();
      anyStyle.gsm.add(gsm);
      anyStyle.sub.add(sub);
      if (r.gsm != null) anyStyle.num.add(r.gsm);
      byStructure.set(sk, anyStyle);
    }

    const one = (s: Set<string>) => (s.size === 1 ? [...s][0] : "");
    /* THE SAME ABSTAIN RULE ON THE NUMBER, and it must stay the same one. A
       `gsmNum` that answered where `gsm` prints a dash would put a GUESSED
       weight in front of the operator on exactly the four (style, structure)
       pairs the comment above says disagree — and a weight carries no visible
       sign of which colourway it came from. */
    const oneNum = (s: Set<number>) => (s.size === 1 ? [...s][0] : null);

    return (l: LineRow): Descriptor => {
      if (!l.structure_id) return NO_DESCRIPTOR;
      if (l.combo.trim()) {
        return exact.get(key(l.style_ref_no, l.combo, l.structure_id)) ?? NO_DESCRIPTOR;
      }
      const seen =
        loose.get(key(l.style_ref_no, null, l.structure_id)) ??
        /* THE STRUCTURE-ONLY FALLBACK. Reached when the line names no style, or
           names one the order's composition does not mention — both of which
           print a dash otherwise, on a row whose structure the order describes
           perfectly well. The abstain rule below is unchanged, so a structure
           whose colourways disagree still answers with a dash rather than
           picking one. */
        byStructure.get(key(null, null, l.structure_id));
      return seen
        ? { gsm: one(seen.gsm), sub: one(seen.sub), gsmNum: oneNum(seen.num) }
        : NO_DESCRIPTOR;
    };
  })();

  // ---- the line grid -------------------------------------------------------

  /**
   * FABRIC LINES DRAWS ONE ROW PER **ALLOCATION**, NOT PER PANEL (client
   * 2026-09-02, screenshot 2645: "why this much fabric lines adding
   * automatically — fix the error").
   *
   * ## WHAT THE OPERATOR SAW, AND WHY IT WAS NOT A SEEDING BUG
   *
   * The order declares 13 panels — 3 colourways × (3 jersey panels + 1 rib) plus
   * one contrast back body — and the seed created exactly 13 lines. Verified
   * against the catalog: 13 panels, **6 allocations**. Nothing duplicated.
   *
   * What was wrong is that this tab drew all 13. It has no Component column —
   * legacy's FabricAllocation row has none either — so rows 1, 2 and 3 were
   * identical in every visible cell: same Structure, same GSM Range, same Style
   * Ref, same Style No, same Style Color. Three rows the screen gave the
   * operator no way to tell apart, each demanding its own Fabric. That reads as
   * a bug because on this tab it *is* one.
   *
   * ## THE GRAIN WAS LEGACY'S OWN — SUPERSEDED 2026-09-04 BY "TYPE-BASED
   * ## FABRIC LISTING"
   *
   * An allocation used to be (style, colourway, structure, **fabric**), full
   * stop. The client's later spec asks for one further collapse: "the system
   * scans the colour combos … to determine how many times to list a fabric
   * based on its active Dyeing Types (Solid, Melange, Yarn Dyed)". Three combos
   * that are all Solid list the fabric ONCE; a fabric split across Solid,
   * Melange and Yarn Dyed lists THREE times — one per type actually present,
   * never one per combo. The reason is physical, not cosmetic: each Dyeing Type
   * implies a different manufacturing route and different required fields
   * (Yarn Dyed alone needs the Mixing/Yarn Detail sub-panel), so consolidating
   * combos that share a route is correct and splitting combos that don't is
   * required, not optional.
   *
   * `dyeingKeyOf` below is the mechanism: it reads the SAME `descriptorFor(l)
   * .sub` the `Type`-adjacent GSM Range cell already derives from the order's
   * own combo structures (never re-derived — one function, read twice), and
   * groups by it INSTEAD OF by `combo` whenever it resolves to an answer.
   * `descriptorFor` already abstains (returns "") when a structure's colourways
   * disagree on GSM/sub-type in a way this function cannot itself resolve —
   * that abstention is preserved here as a FALLBACK to the old per-combo key,
   * never as a reason to guess which type a line belongs to.
   *
   * The FABRIC still splits an allocation in two on its own — "structure stays,
   * fabric changes" is unchanged and composes with the type key exactly the way
   * it always composed with the combo key: two lines of one Dyeing-Type group
   * become two allocation rows the moment their fabrics differ.
   *
   * This REVERSES the "show every panel row" answer of an hour earlier
   * (2026-09-02), and does so on the client seeing it: that answer was given
   * against a 4-row preview.
   *
   * ## NOTHING BELOW THIS TAB CHANGES
   *
   * `lines` is still one row per panel and is what Save writes, what the
   * Components tree reads, and what the requirement explodes. This is a VIEW —
   * the same call `PanelGroup` already makes one tab over, where N colourway
   * lines draw as one panel row. Two groupings of one array, each for the
   * question its own tab asks.
   */
  /**
   * THE DYEING-TYPE KEY, WITH A COMBO FALLBACK.
   *
   * `descriptorFor(l).sub` is the label ("Solid"/"Melange"/"Yarn Dyed") the
   * order's OWN combo structures state for this line's (style, combo,
   * structure) — the exact match, never the loose/abstaining one, because a
   * line naming its own combo has an unambiguous answer to read. A prefix
   * distinguishes the two branches so a Dyeing Type label can never collide
   * with a combo name that happens to read the same.
   */
  const dyeingKeyOf = (l: LineRow): string => {
    const sub = descriptorFor(l).sub;
    return sub ? `TYPE:${sub}` : `COMBO:${l.combo}`;
  };

  /* THE YD PART IS THE FIFTH PART OF THE KEY (0596) — a Top and a Bottom cut
     from one yarn-dyed cloth are two allocation rows, not one. It is "" on
     every other fabric (nothing assigns a part to a non-yarn-dyed cloth), so
     the key of every row that existed before 0596 is unchanged. */
  const allocationKeyOf = (l: LineRow) =>
    [l.style_ref_no, dyeingKeyOf(l), l.structure_id ?? "", l.item_id ?? "", l.yd_part]
      .map((v) => v.trim().toUpperCase())
      .join(SEP);

  /**
   * One representative line per allocation, in first-seen order.
   *
   * THE REPRESENTATIVE IS A REAL MEMBER, not a synthesised row: every cell on
   * this grid reads a field that is group-wide by construction (structure,
   * fabric, style, the mixing cells), so the first member's value IS the
   * group's. The per-PANEL fields that genuinely vary — component, coordinate,
   * required print, open/tubular — have no column here, which is what makes one
   * representative honest rather than a rollUp that would have to say
   * "(mixed)". `specification` was in that list until 2026-09-03 and is now
   * stored-only, with no cell on ANY tab — see `MapLine.specification`.
   *
   * COLOURWAY IS NO LONGER GROUP-WIDE, since 2026-09-04: an allocation can now
   * span several combos that share one Dyeing Type. `Style Ref No` and
   * `Style No` / `Article No` stay safe (they are STYLE-wide, not per-combo),
   * but `Style Color` — legacy's own combo-derived cell — is not, and its
   * column reads a roll-up rather than the representative's own value. See
   * that cell's own note.
   *
   * A PLAIN CONST, NOT A `useMemo`, since 2026-09-04. `allocationKeyOf` now
   * closes over `descriptorFor`, itself rebuilt every render (see its own
   * comment), so `useMemo`'s dependency array could never honestly name
   * anything that stayed stable across renders — the exact "existing
   * memoization could not be preserved" shape AGENTS.md's hooks rule already
   * has a remedy for: drop the memo. The loop below is over `lines`, which is
   * the same order of magnitude `descriptorFor`'s own "cheap pass" already
   * accepts paying once a render.
   */
  const allocationRows = (() => {
    const seen = new Set<string>();
    const out: LineRow[] = [];
    for (const l of lines) {
      const k = allocationKeyOf(l);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(l);
    }
    return out;
  })();

  /**
   * Every underlying line an allocation ROW stands for — the read half of
   * `setAlloc`'s write. Needed since 2026-09-04: a row can now be several
   * combos sharing one Dyeing Type, so a cell that genuinely varies per combo
   * (`Style Color`) has to read every member to say so, the same way
   * `rollUp` already does one tab over on the Components tree.
   */
  const allocationMembers = (row: LineRow) => {
    const k = allocationKeyOf(row);
    return lines.filter((x) => allocationKeyOf(x) === k);
  };

  /**
   * Write a cell to EVERY panel of the allocation, never to the one row drawn.
   *
   * This is what makes the grouping safe rather than merely tidier. Patching the
   * representative alone would set the fabric on one of three panels and leave
   * the other two blank — invisible on this tab, and the Save gate would then
   * refuse the document naming a line the operator cannot see. Every cell here
   * goes through it; `setCell` stays for the Components tree, which edits ONE
   * colourway's line on purpose.
   */
  const setAlloc = (row: LineRow, patch: Partial<LineRow>) => {
    const k = allocationKeyOf(row);
    mut((xs) => xs.map((x) => (allocationKeyOf(x) === k ? { ...x, ...patch } : x)));
  };

  /** Remove an allocation — and every panel under it, for `setAlloc`'s reason.
   *  A row the operator deletes must not leave lines behind that only the
   *  Components tab can see. */
  const removeAlloc = (row: LineRow) => {
    const k = allocationKeyOf(row);
    mut((xs) => xs.filter((x) => allocationKeyOf(x) !== k));
  };

  /**
   * REFUSES A STRUCTURE/FABRIC PICK THAT WOULD SILENTLY MERGE THIS ROW INTO
   * ANOTHER (client-reported, 2026-09-04: a freshly added row picks the same
   * Structure and Fabric an existing row already holds, and the row "hides"
   * with no message).
   *
   * `allocationRows`' dedup is correct for two PANELS that share a route — that
   * IS the Type-Based Fabric Listing design — but wrong the instant the
   * operator is the one typing a row into collision: the just-completed row
   * drops out of view with no error, no toast, nothing, because the dedup was
   * built for panels arriving already-grouped, not for a row changing key
   * under the operator's own click. And it is not merely a display gap — the
   * row survives in `lines` either way, so the silent case also risks a hidden
   * duplicate reaching Save (AGENTS.md: "an empty result reads as a real
   * answer" is the same failure one level up).
   *
   * Compares the row's key AFTER the patch against every OTHER row's key
   * BEFORE it — never the row's own — so re-confirming a value the row
   * already holds is never refused.
   */
  const collidesWith = (row: LineRow, patch: Partial<LineRow>): number | null => {
    const nextKey = allocationKeyOf({ ...row, ...patch });
    const idx = allocationRows.findIndex(
      (x) => x.key !== row.key && allocationKeyOf(x) === nextKey,
    );
    return idx === -1 ? null : idx + 1;
  };

  /**
   * A YARN-DYED FABRIC MAY BE ALLOCATED MORE THAN ONCE (client ticket
   * 2026-09-19, 0596) — a Top and a Bottom knitted from the same cloth to
   * different stripe ratios. Everything else keeps the collision refusal above.
   *
   * The fabric's type is the MASTER's (`fabricTypeOf`), the same gate the
   * yarn-dyed cells and the server's `yarnDyedProblem` read.
   */
  const isYdFabric = (itemId: string | null) => !!itemId && isYarnDyed(fabricTypeOf(itemId));

  /** The YD Parts one fabric carries in one style — `ydPartsOf`, the same
   *  reading the Save gate and the server make. */
  const partsOfFabric = (itemId: string | null, styleRefNo: string) =>
    itemId ? ydPartsOf(lines, itemId, styleRefNo) : [];

  /**
   * ACCEPTS A SECOND PICK OF A YARN-DYED FABRIC instead of refusing it.
   *
   * The new row gets the next free placeholder ("PART 2") and, if the row it
   * collided with has no part yet, THAT row becomes "PART 1" — so both are
   * visibly separate the moment the pick lands, and the Save gate's "every part
   * named" rule is satisfied until the planner renames them TOP / BOTTOM.
   * Returns the part the new row should carry, or null when the fabric is not
   * yarn-dyed or is not allocated anywhere else yet (the caller then behaves as
   * before).
   *
   * SIBLINGS ARE FOUND BY THE CLOTH, NOT BY `collidesWith`. A just-added row has
   * no colourway yet, so its dyeing half of the key can read `COMBO:` where the
   * existing row reads `TYPE:Yarn Dyed` — the keys differ, nothing collides, and
   * without this the two allocations would silently share one part and one set
   * of Yarn Dyed Details.
   */
  const acceptSecondYdPick = (row: LineRow, itemId: string): string | null => {
    if (!isYdFabric(itemId)) return null;
    const siblings = allocationRows.filter(
      (x) =>
        x.key !== row.key &&
        x.item_id === itemId &&
        (x.structure_id ?? "") === (row.structure_id ?? "") &&
        x.style_ref_no.trim().toUpperCase() === row.style_ref_no.trim().toUpperCase(),
    );
    if (siblings.length === 0) return null;
    const taken = siblings.map((x) => x.yd_part);
    const unnamed = siblings.find((x) => !ydPartKey(x.yd_part));
    if (unnamed) {
      renameAllocPart(unnamed, "PART 1");
      taken.push("PART 1");
    }
    return nextYdPartName(taken);
  };

  /**
   * RENAMING A PART RENAMES EVERYTHING ADDRESSED BY IT — the allocation's lines,
   * its Yarn Dyed Details (Repeats and Combinations) and the Manual entries that
   * weigh it. Without the cascade, typing TOP over PART 1 would leave that
   * part's stripes and piece weight filed under a name no row has any more.
   */
  const renameAllocPart = (row: LineRow, next: string) => {
    const from = ydPartKey(row.yd_part);
    const style = row.style_ref_no.trim().toUpperCase();
    const sameCloth = (r: { style_ref_no: string; structure_id: string | null; item_id: string | null; yd_part: string }) =>
      r.item_id === row.item_id &&
      (r.structure_id ?? "") === (row.structure_id ?? "") &&
      r.style_ref_no.trim().toUpperCase() === style &&
      ydPartKey(r.yd_part) === from;
    setAlloc(row, { yd_part: next });
    mutYdRepeats((xs) => xs.map((r) => (sameCloth(r) ? { ...r, yd_part: next } : r)));
    mutYdCombinations((xs) => xs.map((r) => (sameCloth(r) ? { ...r, yd_part: next } : r)));
    mutEntries((xs) =>
      xs.map((e) =>
        e.item_id === row.item_id &&
        ydPartKey(e.yd_part) === from &&
        (!e.style_ref_no.trim() || !style || e.style_ref_no.trim().toUpperCase() === style)
          ? { ...e, yd_part: next }
          : e,
      ),
    );
  };

  /**
   * The three names a Fabric Process card is headed with (0492).
   *
   * RESOLVED THROUGH THE SCREEN'S OWN OPTION LISTS, which is safe HERE and is
   * not safe on the seed — `getOrderFabricSeed` resolves names server-side
   * precisely because a structure the order names but the master has since
   * deactivated would resolve to nothing in these lists. That risk does not
   * apply to a heading: these lists carry inactive rows (the "Disabled rows"
   * rule keeps them, so a saved line's own value stays resolvable), and a
   * heading that falls back to a dash costs a label, not a silently unlabelled
   * seeded row.
   */
  const fabricById = useMemo(
    () => new Map(fabrics.map((f) => [f.id, f.name] as const)),
    [fabrics],
  );
  const structureById = useMemo(
    () => new Map(data.structures.map((r) => [r.id, r.name] as const)),
    [data.structures],
  );
  const componentById = useMemo(
    () => new Map(data.components.map((r) => [r.id, r.name] as const)),
    [data.components],
  );
  const fabricName = (l: LineRow) => (l.item_id ? fabricById.get(l.item_id) ?? "" : "");
  const structureName = (l: LineRow) =>
    l.structure_id ? structureById.get(l.structure_id) ?? "" : "";
  const componentName = (l: LineRow) =>
    l.component_id ? componentById.get(l.component_id) ?? "" : "";

  /**
   * WHICH STYLE A COLOURWAY BELONGS TO — and it ABSTAINS rather than guesses.
   *
   * The Style column is gone from Fabric Lines (client spec, 2026-09-01:
   * exclude Style Ref Number), so the colourway is the only thing the operator
   * picks and `style_ref_no` has to follow it. The order's own tree
   * (`seedRows`) is what knows the pairing; nothing is stored twice.
   *
   * A COLOURWAY NAME IS NOT UNIQUE ACROSS STYLES. Two styles on one order can
   * both have a NAVY, and picking a style for such a combo would silently
   * narrow the line to one of them. So the second, disagreeing style poisons the
   * entry to `null` and the lookup answers `""` — which `fabricSlices` already
   * reads as "every style", the honest answer. `""` is also what an unknown
   * combo gets, so the two cases need no branch at the call site.
   */
  const styleByCombo = useMemo(() => {
    const m = new Map<string, string | null>();
    for (const r of seedRows ?? []) {
      const combo = (r.combo ?? "").trim();
      const style = (r.style_ref_no ?? "").trim();
      if (!combo || !style) continue;
      if (!m.has(combo)) m.set(combo, style);
      else if (m.get(combo) !== style) m.set(combo, null);
    }
    return m;
  }, [seedRows]);
  const styleForCombo = (combo: string) => styleByCombo.get(combo.trim()) ?? "";

  /**
   * STYLE REF NO / STYLE NO / ARTICLE NO, READ-ONLY, FROM THE RE NUMBER
   * (client spec, 2026-09-01: "auto-populate based on the selected RE (Arry)
   * Number… No manual entry is permitted").
   *
   * IN THE HEADER, NOT IN THE GRID. The same spec excludes Style Ref No from
   * the line columns, and these three describe the DOCUMENT rather than a
   * fabric — repeating them down every row is the "redundant legacy columns…
   * if already in the header" the client struck off the Combos overlay for
   * exactly this reason.
   *
   * IT ABSTAINS ON A MULTI-STYLE ORDER, like `styleByCombo` above and every
   * other derivation on this screen. All 7 live orders declare exactly one
   * style (catalog 2026-09-01), but "+ Add style" exists on Order Info, so
   * naming the first of several in a header the operator cannot correct would
   * be a confident lie about which style this BOM is for. With more than one it
   * simply does not claim.
   */
  /* AN IIFE, NOT A `useMemo` — the same conversion `descriptorFor` above already
     carries, and for the same reason. The React Compiler reported "Compilation
     Skipped: Existing memoization could not be preserved" against this hook once
     `styleRefFor` began reading it from inside the column cells, and a skipped
     component loses the compiler's memoisation for EVERYTHING in the file, not
     just this value. Recomputing is a walk over `seedRows` — a handful of rows —
     against the cost of the whole screen falling out of compilation. */
  const orderIdentity = (() => {
    const seen = new Map<string, { ref: string; style: string; article: string }>();
    for (const r of seedRows ?? []) {
      const ref = (r.style_ref_no ?? "").trim();
      if (!ref) continue;
      seen.set(ref, {
        ref,
        style: (r.style ?? "").trim(),
        article: (r.article_no ?? "").trim(),
      });
    }
    return seen.size === 1 ? [...seen.values()][0] : null;
  })();

  /**
   * FABRIC ALLOCATION, ONE SECTION PER STYLE (client 2026-09-18: "the fabric
   * allocation … support single style only").
   *
   * It did. Every line already carried its style and `allocationKeyOf` already
   * kept two styles' rows apart — but the grid showed no style anywhere (Style
   * Ref No / Style No / Style Color left the row on 2026-09-04), the band above
   * it abstains on more than one style, and "+ Add fabric" could only stamp
   * `orderIdentity`, which is blank there. So a two-style order drew two
   * identical-looking SINGLE JERSEY rows, and a new row landed on "every style"
   * with no way to say otherwise.
   *
   * NOW THE SAME SHAPE AS COMPONENTS AND MANUAL: a style band, then that
   * style's own grid, whose "+ Add fabric" stamps THAT style. Styles in the
   * order's own sequence (`seedRows`), then any a line holds that the order no
   * longer declares — never hidden, since those rows still save. A line with NO
   * style ("every style" to `fabricSlices`) gets an "All styles" section last,
   * shown only while it has rows.
   *
   * NULL WITH ONE STYLE OR NONE, and the tab renders exactly as before — one
   * band, one grid. A plain const for `allocationRows`' reason (no memo whose
   * dependencies could be named honestly).
   */
  const allocationStyleGroups = (() => {
    const keyOf = (s: string | null | undefined) => (s ?? "").trim().toUpperCase();
    const refs: string[] = [];
    const seen = new Set<string>();
    const add = (ref: string | null | undefined) => {
      const k = keyOf(ref);
      if (!k || seen.has(k)) return;
      seen.add(k);
      refs.push((ref ?? "").trim());
    };
    for (const r of seedRows ?? []) add(r.style_ref_no);
    for (const l of allocationRows) add(l.style_ref_no);
    if (refs.length <= 1) return null;
    const groups = refs.map((ref) => ({
      key: keyOf(ref),
      ref,
      rows: allocationRows.filter((l) => keyOf(l.style_ref_no) === keyOf(ref)),
    }));
    const unscoped = allocationRows.filter((l) => !keyOf(l.style_ref_no));
    /* A BLANK ROW ALONE IS NOT A SECTION — each style's grid keeps its own blank
       end row (`isBlankAllocation`), so an untouched unstyled line would only
       draw an empty "All styles" band. */
    if (unscoped.some((l) => !isBlankAllocation(l))) groups.push({ key: "", ref: "", rows: unscoped });
    return groups;
  })();

  /**
   * STYLE NO AND ARTICLE NO FOR ONE STYLE REF — the Components tree's top level
   * (client 2026-09-02, legacy screenshot 2613: `StyleRefNo | StyleNo |
   * ArticleNo`).
   *
   * SEPARATE FROM `orderIdentity` ABOVE, AND DELIBERATELY SO. That one ABSTAINS
   * when the order declares more than one style, because it feeds a header the
   * operator cannot correct and naming the first of several would be a confident
   * lie about which style this BOM is for. This one is asked ABOUT a style the
   * caller already holds, so there is nothing to guess — and abstaining here
   * would blank the very row legacy puts at the top of the tree, on exactly the
   * multi-style orders where it is most needed.
   */
  const styleIdentityFor = (ref: string) => {
    const k = ref.trim().toUpperCase();
    if (!k) return null;
    for (const r of seedRows ?? []) {
      if ((r.style_ref_no ?? "").trim().toUpperCase() !== k) continue;
      return {
        ref: (r.style_ref_no ?? "").trim(),
        style: (r.style ?? "").trim(),
        article: (r.article_no ?? "").trim(),
      };
    }
    return null;
  };

  /**
   * ONE CARD PER UNIQUE FABRIC — the axis Fabric Process is grouped by (0492).
   *
   * A rib used for a collar and the same rib used for a cuff are two BOM lines
   * and ONE route: they are knitted, dyed and compacted identically. So the
   * section is derived from the lines by `item_id` rather than rendered per
   * line, and each card carries the lines behind it so it can say what the
   * fabric is used FOR — the colourways, panels and structures that share it.
   *
   * AN ORPHANED ROUTE STILL GETS A CARD, with no lines under it. `procs` is a
   * flat array keyed by `item_id`, so removing the last line naming a fabric
   * leaves its route addressing nothing — and `normalizeProcesses` drops exactly
   * those on the next save. A card that simply vanished would take the warning
   * with it; the heading says the route is about to be dropped instead, which is
   * the operator's one chance to put the line back. That is the whole reason
   * `procs` is flat rather than a `Record<itemId, rows[]>` — see its own note.
   *
   * LINES FIRST, ORPHANS LAST, because the first group follows the order the
   * Fabric Lines grid is in and a doomed route is not what should head the pane.
   */
  const fabricGroups = useMemo(() => {
    const byId = new Map<string, { item_id: string; name: string; lines: LineRow[] }>();
    const group = (id: string) => {
      let g = byId.get(id);
      if (!g) {
        g = { item_id: id, name: fabricById.get(id) ?? "", lines: [] };
        byId.set(id, g);
      }
      return g;
    };
    for (const l of lines) if (l.item_id) group(l.item_id).lines.push(l);
    for (const p of procs) if (p.item_id) group(p.item_id);
    return [...byId.values()];
  }, [lines, procs, fabricById]);


  // ---- shared with Fabric Lines: the declared dias, and the order's structures

  /**
   * THE DIAS THIS BOM DECLARES, AS OPTIONS.
   *
   * 0490 built `order_fabric_bom_dias` as the vocabulary a WIDTH is stated in.
   * Its consumer is the Manual sheet's **Dia** cell, which screenshot 2586 draws
   * as a picker and which the client's spec says must "automatically prepopulate
   * … but remain editable".
   *
   * DEDUPED BY THE NUMBER, NOT BY THE ROW. Circular 60 and Woven 60 are two
   * legitimate declarations and one diameter — the cell stores a number, so
   * offering it twice would be two options writing the same value and the
   * planner would have to guess which. The knit types that declared it become
   * the sublabel, so nothing is lost from the reading.
   *
   * NORMALISED THROUGH `numOrNull`, so a declared "60.00" and a declared "60"
   * are one option rather than two identical-looking rows — which is also what
   * makes the held-value test below reliable.
   *
   * A ROW WITH NOTHING TYPED IN IT IS NOT AN OPTION. `normalizeDias`
   * deliberately stores a knit type with no dia, and an option whose value is ""
   * would be an entry that clears the cell while looking like a choice.
   *
   * DE-DUPLICATED ON THE TEXT SINCE 0566, not on `numOrNull`. That parse is what
   * silently dropped `23CM` and `25BOX` from this list while the panel showed
   * them plainly (client 2026-09-16, screenshots 2884 · 2885) — the dia is a
   * label now, so the label is the identity. Upper-cased for the compare only,
   * which costs nothing because `Input` has already upper-cased what was typed
   * and `capsTextNullable` stores it that way.
   */
  const declaredDiaOptions = useMemo(() => {
    const kinds = new Map<string, string[]>();
    for (const d of dias) {
      const key = diaKey(d.dia);
      if (!key) continue;
      const seen = kinds.get(key) ?? [];
      if (d.knit_type && !seen.includes(d.knit_type)) seen.push(d.knit_type);
      kinds.set(key, seen);
    }
    /* `codes` KEEPS THE FAMILIES, not just their labels, so `diaOptionsFor`
       can scope the list to one fabric's family (`dia-knit.ts`). */
    return [...kinds].map(([value, codes]) => ({
      value,
      label: value,
      sublabel: codes.length ? codes.map(knitLabel).join(" · ") : undefined,
      codes,
    }));
  }, [dias]);

  /**
   * THE VALUE A CELL ALREADY HOLDS ALWAYS SURVIVES — AGENTS.md, "Disabled rows":
   * "the one row that survives is the one the record already holds… Dropping it
   * would show a filled field as empty and blank the FK on the next save."
   *
   * SHARPER HERE THAN ON A MASTER, because the list is edited on THIS screen in
   * a section the planner can open at any moment. Deleting a declared dia would
   * otherwise silently empty every size row citing it, and the save writes what
   * the form holds — so the next Save would make the loss permanent.
   */
  /**
   * HOW A DIA READS ON THE MANUAL GRID — `74" Open Width`, `28" Tubular`,
   * `23 CM` (client 2026-09-16).
   *
   * DISPLAY ONLY. It never touches what is stored: `dia` is text since 0566 and
   * saves exactly as the operator typed it. Decorating the STORED value would
   * make the next save write `74" Open Width` into the column and the option
   * list stop matching it — the value a picker shows and the value it holds
   * have to be the same string.
   *
   * THE INCHES MARK IS ONLY ADDED TO A BARE NUMBER, and that is the whole care
   * here. Before 0566 every dia was a number and `"` was always right; now a
   * planner can write `23 CM`, and appending `"` to that produces `23 CM"` —
   * a width in centimetres labelled as inches, which is worse than no unit at
   * all. The client's own three examples say the same thing: the two bare
   * numbers get `"` and the one that carries its unit does not.
   *
   * THE FORM COMES FROM THE ENTRY, not from the declared list. A dia is
   * document-level vocabulary (`order_fabric_bom_dias`, shared by every entry);
   * whether THIS cloth reaches cutting slit or as a tube is `width_form` on the
   * entry, so the same declared `74` legitimately reads `74" Open Width` on one
   * entry and `74" Tubular` on another. Its `knit_type` stays the sublabel —
   * that says how the cloth is MADE and is a different axis again (0490).
   */
  const diaDisplay = (dia: string, widthForm: string | null) => {
    const v = dia.trim();
    if (!v) return "";
    const bare = /^\d+(\.\d+)?$/.test(v);
    const form = layoutTypeLabel(widthForm);
    return [bare ? `${v}"` : v, form].filter(Boolean).join(" ");
  };

  /**
   * THE DIAS ONE FABRIC MAY PICK — its OWN knit family's only (client
   * 2026-09-19: "if the fabric is circular, circular dias only; if flat, flat
   * only"). `knit` is the fabric's structure family (`entryKnitCode`); with
   * none set there is nothing to scope by and every declared dia stays on
   * offer, as before. An UNTYPED dia is not offered to a typed fabric — it has
   * not been said to be either.
   *
   * A HELD VALUE OF THE WRONG FAMILY SURVIVES, TAGGED, for the reason above:
   * dropping it would show the cell empty and the next Save would blank it.
   * It is not left standing silently either — `manualBlockers` refuses Save on
   * it with `diaKnitProblem`, the sentence the server returns too.
   */
  const diaOptionsFor = (held: string, knit: string | null) => {
    const scoped = (knit ? declaredDiaOptions.filter((o) => o.codes.includes(knit)) : declaredDiaOptions).map(
      ({ codes: _codes, ...o }) => o,
    );
    const v = held.trim();
    if (!v || scoped.some((o) => o.value === diaKey(v))) return scoped;
    const kinds = knitTypesOfDia(v, dias);
    const sublabel =
      knit && kinds.length && !kinds.includes(knit)
        ? `${kinds.map(knitLabel).join(" / ")} — not ${knitLabel(knit)}`
        : kinds.length
          ? `${kinds.map(knitLabel).join(" / ")}`
          : "not declared";
    return [...scoped, { value: v, label: v, sublabel }];
  };

  /**
   * THE STRUCTURES THIS ORDER USES — the client's rule that a BOM's structures
   * are "strictly restricted to what is in the order".
   *
   * NARROWED FROM THE MASTER BY THE ORDER'S OWN TREE (`seedRows`), never
   * filtered in SQL: the "Disabled rows" rule's second half applies exactly here
   * — an option list that narrows must still be able to show the value a record
   * already holds, or a structure dropped from the order would blank the entry
   * citing it on the next save. So a held value survives, tagged.
   */
  const orderStructures = useMemo(() => {
    const ids = new Set((seedRows ?? []).map((r) => r.structure_id).filter(Boolean));
    return data.structures.filter((x) => ids.has(x.id));
  }, [data.structures, seedRows]);

  const structureItemsFor = (held: string | null) => {
    if (!held || orderStructures.some((x) => x.id === held)) return orderStructures;
    const row = data.structures.find((x) => x.id === held);
    return row
      ? [...orderStructures, { ...row, name: `${row.name} (not on this order)` }]
      : orderStructures;
  };

  /**
   * THE FABRICS OF ONE STRUCTURE (client 2026-09-02: "the first structure field
   * based fabric only need to list in that fabric field with the crud action").
   *
   * The row names a Structure and then a Fabric, and the two are the same fact
   * at two grains — a Structure here IS a fabric CATEGORY (0405 · 0415), and
   * every fabric carries the category its own name is built from. So the list is
   * `items.category_id === line.structure_id`, and offering the other thirteen
   * cloths was offering twelve lines that cannot be right.
   *
   * ## THE HELD FABRIC ALWAYS SURVIVES
   *
   * Same rule as `structureItemsFor` above and as AGENTS.md's *Disabled rows*:
   * change the Structure on a row that already names a fabric and the narrowing
   * would resolve that fabric to nothing — the cell renders empty and the next
   * Save writes that emptiness over a real FK. It stays, tagged, and picking
   * anything else replaces it.
   *
   * ## WITH NO STRUCTURE, EVERY FABRIC — AND THAT IS NOT THE USUAL FALLBACK
   *
   * The nominated-vendor rule says a guard phrased as "restrict only in case X"
   * leaks through every state that is not X, and that a blank parent must offer
   * NOTHING. It says so because a vendor list narrowed to nothing is still
   * satisfiable by filling in the supply type. Here it would not be: `Fabric` is
   * MANDATORY and `Structure` is not, so a row with no structure and no offer is
   * a row that can never be saved and has nothing on screen to say why — the
   * "unsatisfiable, and the only way on is the mouse" failure the required-hold
   * rule records. A line seeded from the order always has its structure; only a
   * hand-added row can be here, and it is one pick away from being scoped.
   */
  /**
   * THE FABRIC TYPE VOCABULARY AS NAMES — Solid · Yarn Dyed · Printed · Melange
   * (0515), read from `config_lookups` kind `fabric_type`.
   *
   * NAMES, because `fabricTypeOf` returns a name and the Components cell
   * compares against it. Sorted by the service, so the order is the master's.
   * Blank names are dropped rather than rendered as an unpickable empty option.
   */
  const fabricTypeNames = useMemo(
    () =>
      data.fabricCreate.fabricTypes
        .map((t) => (t.name ?? "").trim())
        .filter(Boolean),
    [data.fabricCreate.fabricTypes],
  );

  /**
   * A FABRIC'S STRUCTURE — `items.category_id`, resolved for ONE cloth.
   *
   * The Components tree narrows its picker per row and so needs the answer a
   * fabric at a time; `fabricItemsFor` below scopes a whole LIST in one pass and
   * reads the column directly. Two operations over one column, stated here so
   * the next reader does not add a third derivation of "which structure is this
   * cloth" — same call `fabricTypeOf` records for the type.
   */
  const fabricStructureOf = (itemId: string | null) =>
    itemId ? (fabrics.find((f) => f.id === itemId)?.category_id ?? null) : null;

  /**
   * THE KNIT FAMILY A FABRIC IS MADE IN — `circular` / `flat_knit` / `woven`,
   * off its STRUCTURE master (`categories.fabric_structure_id`), never off the
   * dias it picked. What Finish Dia is scoped by; see `dia-knit.ts`.
   */
  const knitCodeOfFabric = (itemId: string | null): string | null => {
    const structureId = fabricStructureOf(itemId);
    return structureId ? (data.structures.find((x) => x.id === structureId)?.knitCode ?? null) : null;
  };
  const entryKnitCode = (e: ManualEntryRow): string | null =>
    knitCodeOfFabric(e.item_id) ??
    (e.structure_id ? (data.structures.find((x) => x.id === e.structure_id)?.knitCode ?? null) : null);

  /**
   * WHAT THIS ROW SAYS ITS CLOTH IS — the fabric's own type, else the one the
   * planner stated in the `Type` cell while no fabric is named.
   *
   * THE ORDER IS NOT NEGOTIABLE. The cloth wins whenever there is a cloth: a
   * stated type is a question ("show me yarn-dyed jerseys"), a fabric's type is
   * an answer, and letting the question outrank the answer is the two-sources
   * problem `typeFilter`'s own note refuses to create.
   *
   * READ BY THE PICKER'S SCOPE AND BY THE MIXING CELLS' VISIBILITY, and by
   * nothing else — see `typeFilter`. In particular NOT by `mandatory` on Mixing
   * Uom, which stays keyed on the fabric: a planner who has said "Yarn Dyed" and
   * not yet chosen the cloth must not be held on a field whose premise nothing
   * has established (`missingFabricLineFields` refuses to make that demand too).
   */
  const rowType = (line: LineRow): string =>
    line.item_id ? fabricTypeOf(line.item_id) : (typeFilter[allocationKeyOf(line)] ?? "");

  const fabricItemsFor = (line: LineRow) => {
    const held = line.item_id;
    /* NARROWED BY THE STATED TYPE ONLY WHILE NOTHING IS HELD — `rowType` returns
       the FABRIC's type once one is picked, and a filter equal to the held row's
       own type cannot exclude it. So the held-value survival below needs no
       second exemption: this filter is structurally incapable of hiding a value
       the line already carries (AGENTS.md, Disabled rows / Cascading filters). */
    const want = held ? "" : rowType(line);
    const byType = (xs: FabricOption[]) =>
      want ? xs.filter((f) => sameFabricType(f.fabric_type, want)) : xs;
    if (!line.structure_id) return byType(fabrics);
    const scoped = byType(fabrics.filter((f) => f.category_id === line.structure_id));
    if (!held || scoped.some((f) => f.id === held)) return scoped;
    const row = fabrics.find((f) => f.id === held);
    return row ? [...scoped, { ...row, name: `${row.name} (other structure)` }] : scoped;
  };

  // ---- Manual (0494) — the client's size-wise gram entries ------------------

  /**
   * THE SIZES THE ORDER STATES, taken from the ORDER and never typed.
   *
   * `fabricSlices('colour_size', …)` is the same explosion the requirement runs,
   * so the grid asks for a weight on exactly the rows the requirement will
   * demand one for — and the two cannot drift, because there is one function. A
   * list built from the sizes MASTER instead would offer sizes this order does
   * not sell and stay silent about one it does.
   *
   * UNSCOPED, because an ENTRY is unscoped: it names a structure and the panels
   * it covers, never a style or a colourway, so it applies to every slice of the
   * order. That is also why this is one list for the document rather than one
   * per row — 0491 computed it per line, which was a property of the grain it
   * got wrong.
   *
   * DEDUPED BY `size_id`, and the qty SUMMED across colourways: the explosion is
   * one row per (colourway, size), and Formula 1 multiplies the ORDER quantity
   * for a size. A size is a size — its gram weight does not depend on what
   * colour the cloth is dyed.
   *
   * A REFUSAL BECOMES AN EMPTY LIST, deliberately, and it is not swallowed: the
   * same refusal is already printed against every entry in Calculated
   * Quantities, and the pane says "this style states no sizes" in its own words.
   */
  const { sizes: orderSizesByStyle, why: orderSizesWhy } = useMemo(() => {
    const out = new Map<string, { size_id: string; label: string; qty: number }[]>();
    /* WHY A STYLE HAS NO SIZES (user 2026-11-12, GOA-0073). The refusal used to
       become a bare `[]`, and the pane then said "this style states no sizes yet"
       on an order that had every size — the real reason was an Approval Qty row
       left on a renamed colour ("Combo WHITE is not on the Combos tab"). */
    const why = new Map<string, string>();
    if (!order) return { sizes: out, why };
    /* EVERY STYLE THE ORDER NAMES, PLUS "" FOR THE UNSCOPED CASE, computed
       EAGERLY. A lazy cache filled on first call is what the React Compiler's
       `react-hooks/immutability` rule refuses, and it is right to: a Map created
       during render and written to afterwards is state the compiler cannot
       reason about. There are a handful of styles on an order, so building all
       of them costs one explosion each and removes the question. */
    const refs = ["", ...(pickedOrder?.styleRows ?? []).map((r) => r.style_ref_no)];
    for (const ref of refs) {
      const key = ref.trim().toUpperCase();
      if (out.has(key)) continue;
      /* SCOPED TO THE STYLE (0495), with blank meaning every style — the reading
         `fabricSlices` has given `style_ref_no` since 0426. Two styles on one
         order legitimately carry different size runs, so an order-wide list
         would ask a tee for a size only the polo sells. */
      const slices = fabricSlices("colour_size", { style_ref_no: key || null, combo: null }, order);
      if (isRefusal(slices)) {
        out.set(key, []);
        why.set(key, slices.refused);
        continue;
      }
      const seen = new Map<string, { size_id: string; label: string; qty: number }>();
      for (const sl of slices) {
        if (!sl.size_id) continue;
        const s0 = seen.get(sl.size_id);
        /* THE QTY IS SUMMED ACROSS COLOURWAYS. The explosion is one row per
           (colourway, size) and Formula 1 multiplies the ORDER quantity for a
           size — a size is a size, and its gram weight does not depend on what
           colour the cloth is dyed. */
        if (s0) s0.qty += sl.qty;
        else
          seen.set(sl.size_id, {
            size_id: sl.size_id,
            label: order.sizeNames?.[sl.size_id] ?? "—",
            qty: sl.qty,
          });
      }
      /* IN SIZE ORDER (2026-09-26 audit): the slices arrive in database order,
         so XL could head the Manual rows above S. */
      out.set(key, sortBySize([...seen.values()], (z) => z.label));
    }
    return { sizes: out, why };
  }, [order, pickedOrder]);

  /** Why `orderSizesFor` came back empty, when the explosion refused. */
  const orderSizesRefusal = (styleRef: string) =>
    orderSizesWhy.get(styleRef.trim().toUpperCase()) ?? null;

  /** One style's sizes. An unknown ref answers `[]` rather than throwing: an
   *  entry may name a style the order has since dropped, and `manualProblem`
   *  turns an empty list into a sentence rather than a crash. */
  const orderSizesFor = (styleRef: string) =>
    orderSizesByStyle.get(styleRef.trim().toUpperCase()) ?? [];

  /**
   * The order's nominal GSM for one structure — what the CALCULATED mode
   * multiplies.
   *
   * ONE DISTINCT ANSWER OR NOTHING. It has to be the same abstain rule
   * `descriptorFor` applies to the printed GSM range, and the same one
   * `gsmByStructureOf` applies on the server: three readers of one fact, and a
   * screen that answered where the server abstains would show the planner a
   * weight the save then refuses. Four live (style, structure) pairs disagreed
   * on GSM on 2026-09-01, so this is not theoretical.
   */
  const gsmForStructure = (structureId: string | null): number | null => {
    if (!structureId) return null;
    const seen = new Set<number>();
    for (const r of seedRows ?? []) {
      if (r.structure_id === structureId && r.gsm != null) seen.add(r.gsm);
    }
    return seen.size === 1 ? [...seen][0] : null;
  };


  /**
   * THE ONE DIA A NEW SIZE ROW OPENS WITH (client spec, point 5).
   *
   * "When Dia sizes are defined in the Color Print Details tab, they should
   * automatically prepopulate the Dia field here but remain editable."
   *
   * ONLY WHERE THERE IS EXACTLY ONE, and the abstain is the whole care here.
   * With two or more declared there is no single answer, and a guessed diameter
   * is one the planner never chose standing in a cell that decides the knitting
   * programme. The cell still PICKS from all of them, so nothing is harder to
   * reach — it just starts empty rather than starting wrong.
   */
  /* PER FABRIC FAMILY since 2026-09-19: "exactly one" is counted among the dias
     this fabric may pick, so a circular jersey on an order declaring one
     circular and one flat dia still opens on its one circular dia — and never
     on the flat one. */
  const defaultDiaFor = (knit: string | null) => {
    const scoped = knit ? declaredDiaOptions.filter((o) => o.codes.includes(knit)) : declaredDiaOptions;
    return scoped.length === 1 ? scoped[0].value : "";
  };

  /** One entry's rows, as `manual.ts` wants them. Text to numbers, once. */
  const sizeInputsOf = (e: ManualEntryRow): ManualSizeInput[] =>
    e.sizes.map((z) => ({
      size_id: z.size_id,
      dia: textOrNull(z.dia),
      purchase_width: numOrNull(z.purchase_width),
      grams: numOrNull(z.grams),
      table_width: numOrNull(z.table_width),
      length: numOrNull(z.length),
      length_tolerance: numOrNull(z.length_tolerance),
      cons_qty: numOrNull(z.cons_qty),
    }));

  /**
   * THE STYLE LEVEL — legacy's first, and the client's "Header Section (Style
   * Details)" (0495).
   *
   * READ ENTIRELY FROM THE ORDER, stored nowhere. `garment_order_amendment_styles`
   * already carries the ref, the Style master's code, the article number and the
   * unit kind, and 0426's rule holds: a copy on the BOM is a second place to
   * disagree with the order, and the order is the one that is right.
   *
   * ONE EXTRA ROW FOR "EVERY STYLE", and only when there is NOWHERE ELSE TO PUT
   * THE ENTRY. An entry whose `style_ref_no` is blank applies to every style —
   * the reading 0426 gave the column, the state every entry stored before 0495
   * is in, and the state the seeded blank entry starts in, because `startNew`
   * mints it before an order has been picked. Without a home those entries would
   * be reachable from no style at all: invisible, still planning, and destroyed
   * by the next Save. It is the "a held value always survives" rule, applied to
   * a whole level.
   *
   * ON A SINGLE-STYLE ORDER THE HOME IS THAT STYLE, AND THE EXTRA ROW IS A LIE
   * (client 2026-09-03, screenshots 2657-2659: "what is every style, remove
   * this, need to show that order style only"). "Every style" and "the only
   * style" are the same set, so the row offered the planner a choice between two
   * names for one thing — and it was there on EVERY new BOM, because the seeded
   * blank entry is unscoped by construction. `soleStyleRef` is what makes the
   * blank entry resolve to the declared style instead of growing a row beside
   * it; `entriesForStyle` reads the same value, so the row and its contents
   * cannot disagree about where an entry lives.
   *
   * IT IS DERIVED, NOT STAMPED. Re-pointing the entry's `style_ref_no` in an
   * effect would be `react-hooks/set-state-in-effect` (the rule that made the
   * size rows derived in the first place), and it would write a scope onto a
   * row the planner never scoped. Nothing about what is SAVED changes: a blank
   * ref still stores NULL, which on a one-style order means that style.
   *
   * WITH TWO OR MORE STYLES THE ROW STAYS, unchanged. There the choice is real —
   * an unscoped entry belongs to all of them and to none of them in particular —
   * and dropping it would orphan exactly the legacy rows it was written for.
   */
  const soleStyleRef =
    (pickedOrder?.styleRows ?? []).length === 1
      ? ((pickedOrder?.styleRows?.[0]?.style_ref_no ?? "").trim().toUpperCase() || null)
      : null;

  const manualStyleRows = useMemo(() => {
    const declared = (pickedOrder?.styleRows ?? []).map((r) => ({
      key: r.style_ref_no,
      style_ref_no: r.style_ref_no,
      style_no: r.style_no,
      article_no: r.article_no,
      unit_kind: r.unit_kind,
      unscoped: false,
    }));
    /* `soleStyleRef` ADOPTS THEM, so there is nothing left to strand — see the
       note above. `declared.length === 1` rather than the derived constant only
       because this hook must not close over a value computed outside it. */
    const adopts = declared.length === 1 && !!declared[0].style_ref_no.trim();
    const hasUnscoped = !adopts && entries.some((e) => !e.style_ref_no.trim());
    return hasUnscoped
      ? [
          ...declared,
          {
            key: "",
            style_ref_no: "",
            style_no: null,
            article_no: null,
            unit_kind: null,
            unscoped: true,
          },
        ]
      : declared;
  }, [pickedOrder, entries]);

  type ManualStyleRow = (typeof manualStyleRows)[number];

  /**
   * The entries one style row owns.
   *
   * Blank ref = the "every style" row — EXCEPT on a single-style order, where
   * the declared style adopts the unscoped entries and no such row is drawn.
   * See `soleStyleRef`: this is the reading half of that one decision, and it
   * has to be here rather than at the call sites because `manualStylePane`,
   * its per-entry problem message and the rail's dot all ask this same
   * question.
   */
  const entriesForStyle = (ref: string) => {
    const k = ref.trim().toUpperCase();
    return entries.filter((e) => {
      const own = e.style_ref_no.trim().toUpperCase();
      return own === k || (!own && k !== "" && k === soleStyleRef);
    });
  };

  /*
   * `combosForStyle` AND `unitKindLabel` WERE HERE AND ARE GONE (2026-09-03).
   *
   * Both existed for ONE consumer — the meta line at the top of the Manual
   * style pane, "Style No … · Article … · Pcs · Colours: BLUE" — which the
   * client removed as unnecessary wording. Neither had a second reader, so they
   * went with it rather than standing as two derivations nothing derives.
   *
   * NEITHER FACT IS LOST, and neither was ever stored here. The colourways are
   * the slices the requirement already explodes into, off `seedRows`; the unit
   * is `garment_order_amendment_styles.unit_kind` (0471) on the order. These
   * were read-only restatements, never a second source. Anything needing them
   * again should read them the same way rather than restoring a formatter for a
   * sentence that no longer exists.
   *
   * `diaTypeOf` BELOW IS NOT ONE OF THEM — it feeds a grid cell, not the line
   * that went, and stays.
   */

  /**
   * Circular / Flat / Woven — the spec's "Component Type / Dia Type".
   *
   * DERIVED FROM THE DIAS THIS BOM DECLARES (0490), not stored and not typed.
   * A dia row states its knit type, and a size row picks a dia; so the type is
   * already answered the moment a dia is chosen, and asking for it again would
   * be a second answer free to contradict the first.
   *
   * IT ABSTAINS WHERE THE ENTRY'S SIZES DISAGREE, and prints the declaration
   * where they agree. An entry knitted at 60 circular on one size and 28 flat on
   * another is a real (if unusual) state, and naming one of them would be a
   * guess about the other.
   */
  const diaTypeOf = (e: ManualEntryRow): string => {
    const kinds = new Set<string>();
    for (const z of e.sizes) {
      const n = numOrNull(z.dia);
      if (n == null) continue;
      for (const d of dias) {
        if (numOrNull(d.dia) === n && d.knit_type) kinds.add(d.knit_type);
      }
    }
    if (kinds.size !== 1) return "";
    return KNIT_TYPE_OPTIONS.find((o) => o.value === [...kinds][0])?.label ?? "";
  };

  /**
   * Open Width / Tubular — the spec's "Assort Widths".
   *
   * A LOOKUP-FREE PAIR, like `calc_mode` beside it: two fixed answers the
   * business does not add to are a constraint, not a master.
   */
  const WIDTH_FORM_OPTIONS = [
    { value: "open_width", label: "Open Width" },
    { value: "tubular", label: "Tubular" },
  ];

  /**
   * The rows one entry's size grid shows, in the ORDER's size order.
   *
   * A STORED SIZE THE ORDER NO LONGER STATES IS KEPT, tagged. Same rule as "the
   * one row that survives is the one the record already holds" (AGENTS.md,
   * Disabled rows), and sharper here because the two lists are maintained on
   * different screens: an order amended to drop XXL would otherwise hide a
   * weight the planner had typed, and the next Save — which sends what the form
   * holds — would make that loss permanent.
   */
  const manualSizeRows = (e: ManualEntryRow): ManualDisplayRow[] => {
    const bySizeId = new Map(e.sizes.map((z) => [z.size_id, z]));
    const out: ManualDisplayRow[] = [];
    const used = new Set<string>();
    for (const z of orderSizesFor(e.style_ref_no)) {
      const row = bySizeId.get(z.size_id);
      /* A DECLARED SIZE WITH NOTHING STORED IS SHOWN ANYWAY, as a row that does
         not exist yet — `setSizeCell` materialises it on the first keystroke.

         THIS USED TO BE WRITTEN INTO STATE. `openManual` appended a blank
         `ManualSizeRow` per missing size on the way into the sheet, and when the
         sheet went (client 2026-09-03, the split) that hook went with it — there
         is no "opening" left to hang it on, and the effect that replaced it is
         banned outright: `react-hooks/set-state-in-effect` (React Compiler)
         refuses a `setState` in an effect body, and it is right to. The rows
         were never data. `normalizeManualSizes` deleted every one of them again
         on save, which is what a rendering concern living in state looks like.

         THE KEY IS DERIVED FROM THE SIZE, not minted. `newKey()` would hand the
         grid a different key on every render and re-mount the row under the
         cursor; it is also the key the materialised row KEEPS, so the first
         keystroke does not swap one identity for another and take the focus
         with it. */
      if (!row) {
        out.push({
          ...blankManualSize(`size:${z.size_id}`, z.size_id, defaultDiaFor(entryKnitCode(e))),
          label: z.label,
          declared: true,
        });
        continue;
      }
      used.add(row.key);
      out.push({ ...row, label: z.label, declared: true });
    }
    for (const z of e.sizes) {
      if (used.has(z.key)) continue;
      out.push({
        ...z,
        label: (z.size_id && order?.sizeNames?.[z.size_id]) || "—",
        declared: false,
      });
    }
    return out;
  };

  /**
   * A MANUAL FABRIC THAT FABRIC ALLOCATION NO LONGER NAMES (user 2026-11-12,
   * HO/RE/26-27/0022: "SOLID SINGLE JERSEY … we not used").
   *
   * The auto-list effect below ADDS an entry the moment a fabric is picked on
   * Fabric Allocation and never takes one away — so a fabric picked and then
   * changed there (SOLID → MELANGE) stayed on Manual, with its weights, as a
   * third fabric beside the header's "2 fabric lines". Flagged, never deleted
   * by itself: the planner may have typed weights into it, and only they know
   * whether it was a mistake or a fabric still to be allocated.
   *
   * Same style, or a line naming no style (a "Copy from" line), counts as named.
   */
  const notOnAllocation = (e: ManualEntryRow) =>
    !!e.item_id &&
    !lines.some(
      (l) =>
        l.item_id === e.item_id &&
        (!l.style_ref_no.trim() ||
          l.style_ref_no.trim().toUpperCase() === e.style_ref_no.trim().toUpperCase()),
    );

  /** How many of the order's sizes this entry has a weight for — what the
   *  style list's n/m counts and what lights the section's quiet dot. */
  const manualAnswered = (e: ManualEntryRow) =>
    Object.keys(consumptionMap(e.calc_mode, sizeInputsOf(e), gsmForStructure(e.structure_id)))
      .length;


  /**
   * ONE ROW OF THE COMPONENTS SHEET — a declared (coordinate, component) pair,
   * with the two names already resolved.
   *
   * `key` is `panelKeyOf`'s, which is what the tick list, the toggle and the
   * de-duplication on save all compare by. A Set item therefore offers TOP's
   * ALL BODY and BOTTOM's ALL BODY as two rows that tick independently — the
   * defect this whole pair exists to fix (client 2026-09-17, Order #9).
   */
  type PanelOptionRow = {
    key: string;
    panel: ManualPanel;
    label: string;
    inactive: boolean;
    /** "" where the pair states no coordinate — a legacy row, or a style that
     *  declares none. The sheet groups those under their own heading. */
    coordinate: string;
  };

  /** One entry, as `manual.ts`'s rules want it. */
  const entryLike = (e: ManualEntryRow) => ({
    style_ref_no: e.style_ref_no.trim() || null,
    item_id: e.item_id,
    structure_id: e.structure_id,
    calc_mode: e.calc_mode,
    panels: e.panels,
    /* PASSED SINCE 2026-09-16. Omitting it is what left `manualProblem`'s
       colour-wise branch unreachable; the rule's type now refuses the omission
       so this line cannot be dropped again without the build saying so. */
    assort_color_wise: e.assort_color_wise,
    /* AND THE SET ITSELF. Passing the flag without this is what made the gate
       refuse a correctly ticked entry — see `ManualEntryLike.combos`. */
    combos: e.combos,
    sizes: sizeInputsOf(e),
  });

  /**
   * THE COMPONENT OPTIONS ONE ENTRY MAY STILL CHOOSE FROM (client spec, point 5:
   * "once a component is saved under a fabric entry, it must automatically
   * disappear from the available dropdown selection of any subsequent fabric
   * entries").
   *
   * IT IS NOT TIDINESS — it is what makes the arithmetic add up. Entries are the
   * counting unit, so the garment's fabric weight is their sum, and that sum is
   * only right while the entries partition the panels: a component in two
   * entries is its cloth bought twice.
   *
   * THIS ENTRY'S OWN CHOICES ALWAYS SURVIVE (`takenComponentIds`' `exceptKey`),
   * or opening a saved entry would show it as having selected nothing and the
   * first edit would clear it — the "a held value always survives" rule, in the
   * one place where forgetting it silently deletes an answer.
   */
  const componentOptionsFor = (e: ManualEntryRow): PanelOptionRow[] => {
    const taken = takenPanels(
      entries.map((x) => ({
        key: x.key,
        style_ref_no: x.style_ref_no.trim() || null,
        panels: x.panels,
      })),
      { key: e.key, style_ref_no: e.style_ref_no.trim() || null },
    );
    /* THE "FAB RAIL" LAYOUT FILTER (0527) WAS HERE — RULE 4, retired
       2026-09-05 along with the per-style Layout Type declaration it read
       (see `component-map.ts`'s own note where `componentsHiddenForLayout`
       used to be). This picker now offers everything rules 2/2b/3 below and
       `takenComponentIds` above allow, unfiltered by Layout Type. */
    const selected = new Set(e.panels.map(panelKeyOf));
    /* THE BASE LIST IS NOW THE STYLE'S OWN DECLARATION, not the whole
       `components` master (client, screenshot 2709: "need to show the
       respective components only from the ... components tab" — ALL BODY,
       POCKET and WAIST ROPE, three real master rows with nothing declared
       for this style at all, sat in this list with no way to tell them
       apart from FRONT BODY or SLEEVE). `declaredPanelsFor` is the SAME
       function the Components TAB itself reads for rule 2 — scoped to
       (style, structure), the identical scope `unallocatedComponentsFor`
       above already reads, so the picker and the advisory can never
       disagree about what "this fabric's components" means.

       ALREADY-TICKED SURVIVES THE NARROWING TOO, same reason it survives
       `hidden` below: a component ticked before a style's declaration
       changed (or before this narrowing existed) must not silently vanish
       from its own entry's list and blank the choice on the next Save —
       `availablePanels`' own "the held panel must survive rule 2 as well"
       rule, one module over. */
    /* THE DECLARED PAIRS, NOT A SET OF COMPONENT IDS (0569). Reducing them to
       ids is what collapsed a Set item: `declaredPanelsFor` already returns one
       option per (coordinate, component), so TOP's ALL BODY and BOTTOM's ALL
       BODY arrive here as two — and were merged into one row by the `Set` that
       used to stand in this spot. The order's own `sno` is the order they come
       in, which is the order they are listed and grouped in. */
    /* THE TAB'S OWN MAPPING FIRST, BY ROLL FORM (user 2026-09-22, screenshot
       3008): where Fabric BOM ▸ Components maps panels to this cloth, the list
       is those panels in this entry's form (`mappedPanelsFor`, the read
       `fabricDefaultsFor` seeds from) — an Open Width entry is not offered a
       panel the tab cuts Tubular. The declaration by structure stays the
       fallback for a cloth the tab maps nothing to yet. */
    const styleRef = e.style_ref_no.trim() || null;
    const declared = mappedPanelsFor(lines, styleRef, e.item_id, null).length
      ? mappedPanelsFor(lines, styleRef, e.item_id, e.width_form || null)
      : declaredPanelsFor(styleDecls, styleRef, e.structure_id);

    /* A HELD PANEL THE DECLARATION NO LONGER LISTS SURVIVES, appended last —
       `availablePanels`' own rule one module over, and the one that matters most
       here: a legacy entry's coordinate-less panel is in `selected` and in no
       declaration, so without this it would vanish from its own sheet and the
       next Save would write that emptiness. */
    const held = e.panels.filter((p) => !declared.some((d) => panelKeyOf(d) === panelKeyOf(p)));

    return [...declared, ...held]
      .filter((p) => selected.has(panelKeyOf(p)) || !panelTaken(taken, p))
      .map((p) => ({ panel: p, component: data.components.find((c) => c.id === p.component_id) }))
      .filter(
        (r): r is { panel: ManualPanel; component: (typeof data.components)[number] } =>
          !!r.component,
      )
      /* `{ id, label }`, which is `MultiSelectOption` — not the `{ value, label }`
         a `Combobox` takes. Two option shapes in one file, and the type checker
         is the only thing that tells them apart.

         `inactive` IS ALREADY RESOLVED. `getComponentRows` reads all three
         spellings of the flag through `isInactive()` on the server, so the
         screen passes the boolean through rather than re-deriving it — the
         "read it through one function" half of the Disabled rows rule. */
      .map(({ panel, component }) => ({
        key: panelKeyOf(panel),
        panel,
        label: component.name,
        inactive: component.inactive,
        /* The coordinate's own name, resolved once here rather than looked up
           per row while rendering — and "" where the pair states none, which
           the sheet draws as its own unnamed group. */
        coordinate: panel.coordinate_id ? coordinateNameById(panel.coordinate_id) ?? "" : "",
      }));
  };

  /**
   * THE "FAB RAIL" REMAINDER — which of this style's declared panels for one
   * fabric STRUCTURE are not yet covered by any Manual entry.
   *
   * A COVERAGE FACT, NOT A PICKER FILTER. `declaredPanelsFor` is rule 2's own
   * bounded universe (the style's declared panels for this structure);
   * subtracting `takenComponentIds` (already allocated anywhere in the style)
   * leaves exactly what nobody has claimed yet. Deliberately does NOT also
   * subtract `componentsHiddenForLayout` — that hides options from ONE entry's
   * own picker by its OWN Layout Type choice, which is a different question
   * from "does the style still need this panel covered by something".
   *
   * `exceptKey` mirrors `takenComponentIds`' own parameter: pass the entry
   * being edited so its own (possibly still-empty) choices don't count against
   * it; omit it for a style-wide read (the advisory line below).
   */
  const unallocatedComponentsFor = (
    styleRefNo: string,
    structureId: string | null,
    exceptKey = "__unallocated_advisory__",
  ) => {
    const ref = styleRefNo.trim() || null;
    const declared = declaredPanelsFor(styleDecls, ref, structureId);
    const taken = takenPanels(
      entries.map((x) => ({
        key: x.key,
        style_ref_no: x.style_ref_no.trim() || null,
        panels: x.panels,
      })),
      { key: exceptKey, style_ref_no: ref },
    );
    return declared.filter((p) => !panelTaken(taken, p));
  };

  /**
   * LEGACY'S "Coordinate" COLUMN (client 2026-09-03, screenshot 2680: the
   * [Click] ▸ Components popup, `PIECES | FRONT BODY1 | ✓`) — READ-ONLY, the
   * same call the Components TAB's own `coordinateName` already makes for the
   * identical cell: a component's coordinate is a property of the STYLE's
   * declared pairing (`garment_order_amendment_style_components`), not of the
   * component in isolation, so an editable box here would be a second place
   * for it to disagree with the order.
   *
   * REUSES DATA THIS SCREEN ALREADY HOLDS — `styleDecls` and `data.coordinates`
   * are fetched once for the whole order and already passed to the Components
   * tab as `decls=` / `coordinates=` (below); this is the same lookup, not a
   * second fetch. `null` style_ref_no in a declaration means "every style", so
   * it matches after a style-scoped row fails to.
   */
  const coordinateNameById = (coordinateId: string): string | null =>
    data.coordinates?.find((c) => c.id === coordinateId)?.name ?? null;

  /** A panel as a sentence, for prose that has no heading to group under —
   *  "ALL BODY (TOP)". The coordinate is in brackets rather than leading,
   *  because the panel is what the planner is looking for and the coordinate is
   *  which of two identically-named ones it is. */
  const panelLabelOf = (p: ManualPanel): string => {
    const name = componentById.get(p.component_id) ?? "";
    const coord = p.coordinate_id ? coordinateNameById(p.coordinate_id) : null;
    return coord ? `${name} (${coord})` : name;
  };

  /**
   * The entry's own grid — one row per size, and THE COLUMNS DEPEND ON THE MODE.
   *
   * Direct asks for the weight; calculated asks for the measurements and shows
   * the weight it derives. Building two lists rather than disabling half of one
   * is the honest shape: a greyed box says "you may edit this once something
   * else is true", and in direct mode Width and Length are not fields that are
   * temporarily unavailable — they are not part of the question being asked.
   *
   * `entryKey` IS CLOSED OVER RATHER THAN READ OFF THE ROW, because a
   * `ManualSizeRow` does not know which entry it belongs to. The columns are
   * therefore built per entry; that is cheap (one entry's sizes) and it is
   * what keeps `ManualSizeRow` a pure measurement record instead of carrying a
   * parent pointer the state already expresses.
   */
  const sizeColumns = (e: ManualEntryRow): ChildGridColumn<ManualDisplayRow>[] => {
    const mode = calcModeOf(e.calc_mode);
    const gsm = gsmForStructure(e.structure_id);
    /**
     * A KEYSTROKE, WRITTEN TO ONE SIZE OR TO ALL OF THEM (0523).
     *
     * With "Size Wise" off the grid shows a single row and the planner is
     * answering for the whole size run, so the figure is written to EVERY size —
     * which is what keeps the toggle a property of the QUESTION and not of the
     * stored data. Every size still ends up with its own row carrying its own
     * figure, identical to what five keystrokes would have produced, so nothing
     * downstream has to know the toggle exists.
     *
     * `setSizeCell` IS FUNCTIONAL, so the fan-out composes: each call maps over
     * the entries and materialises the row it addresses, and React applies them
     * in order. Writing one merged patch instead would need this to know how
     * `setSizeCell` materialises a row that has never been typed into. */
    const set = (r: ManualDisplayRow, patch: Partial<ManualSizeRow>) => {
      if (e.size_wise) return setSizeCell(e.key, r, patch);
      for (const row of manualSizeRows(e)) setSizeCell(e.key, row, patch);
    };

    /** This row as the arithmetic wants it, built once per cell rather than
     *  four times. */
    const inputOf = (r: ManualDisplayRow): ManualSizeInput => ({
      size_id: r.size_id,
      dia: textOrNull(r.dia),
      purchase_width: numOrNull(r.purchase_width),
      grams: numOrNull(r.grams),
      table_width: numOrNull(r.table_width),
      length: numOrNull(r.length),
      length_tolerance: numOrNull(r.length_tolerance),
      cons_qty: numOrNull(r.cons_qty),
    });

    /**
     * HIDDEN IN DIRECT MODE, VISIBLE ONLY IN CALCULATED — REVERSED BACK
     * 2026-09-04, undoing 0524's "always visible" call from hours earlier.
     * 0524 had these five columns always on screen, on the operator's
     * explicit instruction that day to match legacy's full band regardless of
     * mode. The client's later, formal redesign spec restates the ORIGINAL
     * written words, unchanged and just as explicit: *"when the user toggles
     * the system to Calculated mode, the Piece Weight field is locked to
     * read-only, and the following input fields are revealed"* — i.e. in
     * Direct mode these are not merely unlocked, they are not part of the
     * question being asked at all, and 99.9% of entries never see them. If
     * this is ever revisited again, that is why "the column used to always
     * show" is not by itself a reason to revert it a third time — check
     * which spec is current. `mode` still decides whether Cons Wt is a typed
     * field or a computed span (below); it now ALSO decides whether this
     * whole array is spread into the grid at all (see the `return` below).
     *
     * ORDER, LABELS AND THE TOLERANCE'S TARGET ALL REVERTED 2026-09-03 (0524),
     * hours after 0523 moved the allowance to the width. `effectiveLength` in
     * ./manual.ts carries the arithmetic's history; this array's SEQUENCE AND
     * WORDING are legacy's own `Width | Length | Length Tolerance | Length |
     * Calculated Wt` band, field for field and label for label (operator
     * instruction, 2026-09-03 19:58 screenshot: same labels, same order,
     * verbatim) — "Length Tolerance" sits beside Length here, not beside
     * Width, because that is what it now modifies, and the derived cell after
     * it is headed "Length" again rather than "Calc. length", matching
     * legacy's own repeat. `Calc. width (in)` is dropped: it existed only
     * because 0523 needed an inches reading on the WIDTH, and legacy's band
     * has no inches column at all.
     */
    const measured: ChildGridColumn<ManualDisplayRow>[] = [
      {
        /* THE PANEL WIDTH — the spec's "Width (cm): the physical width of the
           pattern block", stored as `table_width`. Distinct from the `Dia`
           column, which is the ROLL's diameter and a constraint: the panels must
           fit across it. One word for both is how a reader multiplies by 60
           where 55 was meant. PLAIN, with no tolerance and no derived cell of
           its own — the allowance is on the length now, not here. */
        header: "Width",
        width: "4.5rem",
        align: "right",
        cell: (r) => (
          <Input
            className="h-8 text-right"
            inputMode="decimal"
            aria-label="Width (cm)"
            value={r.table_width}
            onChange={(ev) => set(r, { table_width: ev.target.value })}
          />
        ),
      },
      {
        /* The pattern length, in centimetres. */
        header: "Length",
        width: "4.5rem",
        align: "right",
        cell: (r) => (
          <Input
            className="h-8 text-right"
            inputMode="decimal"
            aria-label="Length (cm)"
            value={r.length}
            onChange={(ev) => set(r, { length: ev.target.value })}
          />
        ),
      },
      {
        /* THE ALLOWANCE, ON THE LENGTH (0524, reverting 0523's few hours on the
           width) — see `effectiveLength` for the full history. LABEL IS
           LEGACY'S OWN "Length Tolerance", verbatim (operator instruction,
           2026-09-03) — it was abbreviated to "Tol." before; the field is
           unchanged, only the printed word. */
        header: "Length Tolerance",
        width: "5rem",
        align: "right",
        cell: (r) => (
          <Input
            className="h-8 text-right"
            inputMode="decimal"
            aria-label="Length tolerance (cm)"
            value={r.length_tolerance}
            onChange={(ev) => set(r, { length_tolerance: ev.target.value })}
          />
        ),
      },
      {
        /* Length + Tolerance, derived — the figure the weight actually
           multiplies. Text rather than a readOnly box: a derived value was not
           typed, so it is not a field. LEGACY REPEATS "Length" FOR THIS SAME
           CELL, and the header below is now that same literal word (operator
           instruction, 2026-09-03) — this was "Calc. length" before, renamed
           distinctly so the two headers would not match; the operator's
           instruction is to keep them matching, as legacy does. */
        header: "Length",
        width: "4.5rem",
        align: "right",
        cell: (r) => {
          const l = effectiveLength(numOrNull(r.length), numOrNull(r.length_tolerance));
          return <span className="tabular-nums text-sm">{l == null ? "—" : fmtNumber(l)}</span>;
        },
      },
      {
        /* THE FORMULA'S OUTPUT, shown beside the inputs that produced it —
           legacy's own "Calculated Wt" column. `Cons Wt` two along holds the
           same figure in this mode; that is legacy's shape and not a
           duplication to tidy away, because the two mean different things: this
           is what the formula says, and that is what the document uses. */
        header: "Calculated Wt",
        width: "5rem",
        align: "right",
        cell: (r) => {
          const g = calculatedGrams(inputOf(r), gsm);
          /* A DASH, NEVER 0.000, when the GSM or a measurement is missing. The
             order supplies the GSM and `gsmForStructure` abstains where its
             colourways disagree, so a zero here would read as "this size needs
             no cloth" in the column everything downstream multiplies. */
          return <span className="tabular-nums text-sm">{g == null ? "—" : fmtNumber(g)}</span>;
        },
      },
    ];

    return [
      {
        header: "Size",
        width: "4.5rem",
        cell: (r) => (
          <Truncated>
            {/* "ALL SIZES" WHILE THE TOGGLE IS OFF. The row shown is a real size
                row — the first one — but it is standing for every size, and
                printing "S" over a figure that covers the whole run is the one
                thing that would make the toggle read as a filter. */}
            {!e.size_wise ? (
              "All sizes"
            ) : (
              <>
                {/* TAGGED WHEN THE ORDER NO LONGER STATES IT — the same wording
                    shape as the dia's "not declared". A value the record already
                    holds always survives, and reads as the exception it is
                    rather than being silently dropped. */}
                {r.label}
                {r.declared ? "" : "  (not on the order)"}
              </>
            )}
          </Truncated>
        ),
      },
      {
        /* PICKS FROM THE DIAS THIS BOM DECLARES (0490), and prepopulated from
           them where exactly one is declared — the client's own instruction,
           "they should automatically prepopulate the Dia field here but remain
           editable". A Combobox, so typed text is a SEARCH and never a stored
           value; `diaOptionsFor` keeps a held value visible and tagged.
           HEADER RENAMED "TableWidth" → "Finish Dia" (client redesign, point
           2): "the physical width or diameter of the finished fabric roll …
           required by the cutting room". That is exactly what this column
           already IS — `dia`, the roll's finished diameter/width constraint,
           never `table_width` (the panel width the formula multiplies, in
           `measured` below) — so only the printed word changes; the field
           stays `dia`, unrenamed. */
        header: "Finish Dia",
        // pick-once: exempt -- the same material repeats across colour / size / component lines
        /* 8rem, up from 5.5 (2026-10-05): a stored dia reads `72" Open
           Width`, ~100px of text plus the ▼ slot. At 5.5rem it only fitted
           because `fill` was stretching the column; hugging, it would cut
           the value. */
        width: "8rem",
        cell: (r) => (
          <Combobox
            compact
            inputClassName="h-8"
            /* `value` STAYS THE STORED STRING and only `label` is decorated —
               see `diaDisplay`. Rewriting `value` would save the decoration. */
            options={diaOptionsFor(r.dia, entryKnitCode(e)).map((o) => ({
              ...o,
              label: diaDisplay(o.value, e.width_form),
            }))}
            value={r.dia}
            onChange={(v) => set(r, { dia: v })}
            clearable
          />
        ),
      },
      /* CALCULATED MODE ONLY — see the docblock on `measured` above. Direct
         mode (99.9% of entries) skips straight from Finish Dia to Cons Qty /
         Cons Wt; the five measurement columns are not spread in at all. */
      ...(mode === "calculated" ? measured : []),
      {
        /**
         * "Cons Qty" — UNITS OF CLOTH PER GARMENT, AND A FIELD SINCE 0523.
         *
         * The client's spec: *"the physical length or unit quantity of fabric
         * consumed per single garment piece (e.g. 1.25 metres per t-shirt) …
         * the field is fully editable and acts as a manual override"*, and
         * `Net Weight = Order Quantity x Cons Qty x Cons Wt`.
         *
         * IT USED TO BE THIS COLUMN'S HEADING OVER SOMETHING ELSE ENTIRELY —
         * `netKg(orderQty, grams)`, a weight in kilograms — so the multiplier
         * the formula names had nowhere to be typed and the column that
         * appeared to hold it held an output.
         *
         * NOT `required`, because BLANK MEANS 1 (`consQtyOf`) and one panel set
         * per garment is the ordinary case. A star here would hold the cursor on
         * a cell whose empty state is already the right answer.
         */
        header: "Cons Qty",
        width: "4.5rem",
        align: "right",
        cell: (r) => (
          <Input
            className="h-8 text-right"
            inputMode="decimal"
            aria-label="Cons Qty"
            value={r.cons_qty}
            onChange={(ev) => set(r, { cons_qty: ev.target.value })}
          />
        ),
      },
      {
        /**
         * "Cons Wt" — THE PIECE WEIGHT IN GRAMS, typed in Direct and locked in
         * Calculated (client 2026-09-03: *"the field remains fully unlocked for
         * direct keyboard input, allowing the user to type the physical piece
         * weight directly from the offline CAD report"*, and *"if the user
         * toggles the mode to Calculated, the system locks the Cons Wt field and
         * dynamically computes the piece weight"*).
         *
         * IT WAS DERIVED IN BOTH MODES until 0523 — it printed
         * `grossKg(netKg(...))`, the order's whole gross weight — so the one
         * figure the CAD room actually supplies had no cell, and the column
         * named after it showed a total instead. The typed value is not a
         * fallback for when the formula cannot run: Direct is the mode used
         * 99.9% of the time, and the formula is the estimate offered when nobody
         * has a CAD figure.
         *
         * REQUIRED IN DIRECT MODE ONLY, because that is the only mode in which
         * it is a field. In calculated mode the measurements are what the star
         * belongs on — and a star over a derived cell would hold the cursor on a
         * box nothing can be typed into (AGENTS.md: a readOnly field never
         * holds, "which is why a composed name requires its SOURCES instead").
         */
        header: "Cons Wt",
        width: "5rem",
        align: "right",
        required: mode === "direct",
        cell: (r) =>
          mode === "direct" ? (
            <Input
              className="h-8 text-right"
              required
              inputMode="decimal"
              aria-label="Cons Wt (grams)"
              value={r.grams}
              onChange={(ev) => set(r, { grams: ev.target.value })}
            />
          ) : (
            (() => {
              const g = calculatedGrams(inputOf(r), gsm);
              return (
                <span className="tabular-nums text-sm">{g == null ? "—" : fmtNumber(g)}</span>
              );
            })()
          ),
      },
      /* "Conv. Item" IS GONE (client redesign, point 1: "unit conversions are
         now calculated automatically on-save"). It was a genuine stub — a
         disabled button with nothing behind it, never a real destination —
         so unlike Widths above, nothing is thrown away by removing it.
         Cons Wt is now THE LAST COLUMN of the grid. */
    ];
    /* PURCH. WIDTH / ORDER QTY / NET WT / REQ. WT WERE HERE, TRAILING AFTER
       Conv. Item — this screen's own additions beyond legacy's 11-column band.
       Removed from the grid 2026-09-03 on the operator's explicit instruction.
       The underlying figures are not lost: `purchase_width` is still stored
       (still a field on `ManualSizeInput`/`FabricBomManualSize`, just not
       shown here), and Net/Required weight are computed independently for the
       actual purchase requirement by `fabricRequirementRows` in
       `requirement.ts`, which this screen never fed — see this file's own
       header comment, "THIS MODULE DOES NOT MULTIPLY THE ORDER". */
  };


  /**
   * ONE STYLE'S DETAIL PANE — legacy's second and third levels (screenshot
   * 2650), and what used to be a Sheet.
   *
   * THE REQUIRED SCOPE IS THE ONE THING THIS MOVE HAD TO GET RIGHT. `ChildGrid`
   * wraps every CELL in a `RequiredScope`, and that scope follows the RENDER
   * tree — which is exactly why this content used to live behind a `Sheet`,
   * whose portal resets it (the New Yarn / Purity defect, 2026-08-06). Two
   * independent things make it safe here: `renderMobileRow` is called INSTEAD
   * of the `columns.map()` that wraps cells, so no cell scope stands above it
   * at all; and the style grid declares `columns={[]}`, so there is no
   * `required` column one could have carried.
   */
  /**
   * THE FABRICS THE MANUAL TAB OFFERS — THIS BOM'S OWN FABRIC LINES.
   *
   * ## THE CLIENT ASKED FOR BOTH READINGS AND HAS NOW SETTLED IT
   *
   * On 2026-09-03 they said *"that fabric field needs to be one search with
   * global understanding — whatever the user searches it should understand,
   * needs to fetch the right fabric"* and, an hour later, *"it will list the
   * previous tab give fabrics"*. Those pull opposite ways and this cell was
   * built on the first, reasoning that the master CONTAINS everything the
   * second names. Shown the result — a picker offering nine cloths on a BOM
   * with no fabric lines — they were explicit (screenshot 2670): *"this manual
   * tab fabric field fetch from the fabric master but it should get from fabric
   * lines tab"*. The later instruction wins.
   *
   * IT IS ALSO THE RULE THE DOCUMENT NEEDS. A Manual entry states the weight of
   * a cloth THIS BOM CUTS: `entryFabric` (actions.ts) attributes that weight to
   * a fabric line, and the yarn split divides it across that fabric's
   * composition. A cloth with no line behind it is a weight with nothing to
   * attribute it to — the requirement engine would refuse it on save, which is
   * a worse way to learn than not being offered it.
   *
   * SEARCH IS NOT WHAT NARROWS — the picker still matches on every word the
   * operator types, over whatever it is given. Scoping the CANDIDATES and
   * understanding the QUERY are independent, so the first instruction survives
   * this change intact.
   *
   * ## WHY `bomFabricOptions`' TWO OBJECTIONS DO NOT APPLY HERE
   *
   * That list was deleted on 2026-09-02 (see the note where it stood) for two
   * reasons, and only one of them was ever about this tab:
   *
   *  - **Self-reference.** On COMPONENTS it was fatal: the only way a cloth
   *    entered the list was being picked, and the only control that picked it
   *    read from the list. Here there is no such loop — this picker sets
   *    `entry.item_id`, never a LINE's, and the lines are named on Fabric Lines
   *    and Components. Nothing this cell does can add to its own options.
   *  - **Empty on a seeded BOM.** That one is REAL and is live right now: the
   *    order in screenshot 2670 has 0 fabric lines, so this list is empty on it.
   *    It is answered rather than dodged — the picker carries an `emptyHint`
   *    naming the tab that fills it. Empty-and-explain, never a silent fallback
   *    to the master: a fallback would make the scoping advisory and the
   *    operator would never learn which tab actually owns the answer.
   *
   * NOT NARROWED BY STRUCTURE, which is unchanged and is the difference between
   * this cell and the Fabric Lines one. There a row states its Structure first
   * and the cloth is chosen under it; here the cloth is the FIRST thing chosen
   * and the structure is derived from it (0522). A structure narrowing would
   * need a parent this row does not have.
   */
  const manualFabricOptions = (held: string | null) => {
    /* THE MASTER ROWS, FILTERED BY THE LINES — not rows rebuilt from the lines.
       `setEntryFabric` reads `category_id` off the row it is handed and
       `entryFabric` (server) reads `base_uom_id`, so the option has to be the
       whole master row; a `{id, name}` shaped from a line would set the
       structure to null and lose the unit the requirement is stored in. */
    const named = new Set(lines.map((l) => l.item_id).filter(Boolean));
    const scoped = fabrics.filter((f) => named.has(f.id));
    if (!held || scoped.some((f) => f.id === held)) return scoped;
    /* THE HELD CLOTH ALWAYS SURVIVES — AGENTS.md, "Disabled rows", and it
       matters MORE now than under the master: a planner who names a cloth here
       and then removes its line on Fabric Lines would otherwise watch this cell
       empty itself, and the next Save would write that emptiness over a real FK.
       Re-admitted AFTER the filter, so one row keeping its value never widens
       the list for any other. */
    const row = fabrics.find((f) => f.id === held);
    return row ? [...scoped, row] : scoped;
  };

  /** The entry's cloth, resolved once. Null while none is named. */
  const entryFabricRow = (e: ManualEntryRow) =>
    e.item_id ? (fabrics.find((f) => f.id === e.item_id) ?? null) : null;

  /**
   * A FABRIC'S OWN DEFAULTS — the structure it derives, the "Fab Rail"
   * leftover components, and the Roll form rolled up from the Components tab.
   * ONE DERIVATION, TWO CALLERS: `setEntryFabric` (one entry, the moment the
   * planner picks a fabric by hand) and the auto-seed effect below (many
   * entries at once, one per fabric already named on Components/Fabric
   * Lines) — so a hand-picked entry and an auto-seeded one can never disagree
   * about what a fabric defaults to.
   *
   * COMPONENTS ARE THE COMPONENTS TAB'S ANSWER, BY ROLL FORM (user
   * 2026-09-22, screenshot 3008: "the components need to auto list based on
   * the type open width / tubular"). That tab already maps every panel to
   * its cloth AND says whether that cloth is cut Open Width or Tubular
   * (`order_fabric_bom_lines.item_id` + `fabric_form`, 0495), so an entry
   * (style, fabric, roll form) LISTS the panels mapped to its cloth in its
   * form — `mappedPanelsFor` (manual.ts) — minus what a sibling entry already
   * holds. A jersey cut Open Width for the body and Tubular for the sleeve
   * is two entries with two lists, not one entry with a blank form.
   *
   * THE DECLARATION BY STRUCTURE IS THE FALLBACK, not the rule: a cloth the
   * Components tab maps nothing to (named on Manual by hand before that tab
   * is filled) still pre-ticks the style's declared panels for its structure
   * (`unallocatedComponentsFor`), as it did before 09-22 — empty on a fresh
   * structure, so a split entry pre-ticks only what is left.
   *
   * ROLL FORM (client screenshots 2705/2706: Manual's Roll form and the
   * Components tab's own "Type" were two independent blanks for the same
   * fabric): the form the tab cuts this fabric in — `mappedFormsOf`, the
   * `fabric_form` vocabulary ('open'/'tubular') translated to `width_form`'s
   * ('open_width'/'tubular'). `width_form` is still its OWN column — it
   * answers a different question from `fabric_form` and one module's note
   * already argues why they were kept apart — this only reads one to DEFAULT
   * the other. Pass `widthForm` to ask for THAT form's list (the seed, one
   * entry per form); omit it and the fabric's one form is the default, or —
   * two forms — the one whose panels are still unclaimed, else no default
   * rather than a guess (`solePanel`'s "abstain rather than pick one").
   */
  const fabricDefaultsFor = (styleRefNo: string, id: string, exceptKey?: string, widthForm?: string) => {
    const structureId = fabrics.find((f) => f.id === id)?.category_id ?? null;
    const styleRef = styleRefNo.trim() || null;
    const taken = takenPanels(
      entries.map((x) => ({ key: x.key, style_ref_no: x.style_ref_no.trim() || null, panels: x.panels })),
      { key: exceptKey ?? "__fabric_defaults__", style_ref_no: styleRef },
    );
    const free = (ps: ManualPanel[]) => ps.filter((p) => !panelTaken(taken, p));
    const forms = mappedFormsOf(lines, styleRef, id);
    let form = widthForm ?? "";
    if (!form) {
      const open = forms.filter((f) => free(mappedPanelsFor(lines, styleRef, id, f)).length > 0);
      form = forms.length === 1 ? forms[0] : open.length === 1 ? open[0] : "";
    }
    const mapped = mappedPanelsFor(lines, styleRef, id, form || null);
    /* THE PAIRS THEMSELVES (0569), no longer flattened to component ids: the
       mapping (or the declaration) is what says which coordinate each panel
       belongs to, so a seeded entry carries it without anybody having to
       choose. */
    const panels = mappedPanelsFor(lines, styleRef, id, null).length
      ? free(mapped)
      : unallocatedComponentsFor(styleRefNo, structureId, exceptKey);
    return { structureId, panels, widthForm: form };
  };

  /**
   * THE ROLL FORM CHANGED — THE LIST FOLLOWS WHILE IT IS STILL THE TAB'S. An
   * entry whose panels are exactly what `fabricDefaultsFor` listed for its
   * old form (or nothing yet) re-lists for the new one; a list the planner
   * has edited is theirs and stays — "a default, never data loss"
   * (`setEntryFabric`'s own rule, one function down).
   */
  const setEntryForm = (e: ManualEntryRow, widthForm: string) => {
    const patch: Partial<ManualEntryRow> = { width_form: widthForm };
    if (e.item_id) {
      const before = fabricDefaultsFor(e.style_ref_no, e.item_id, e.key, e.width_form).panels;
      if (e.panels.length === 0 || samePanels(e.panels, before)) {
        patch.panels = fabricDefaultsFor(e.style_ref_no, e.item_id, e.key, widthForm).panels;
      }
    }
    setEntryCell(e.key, patch);
  };

  /**
   * PICKING THE CLOTH WRITES THE STRUCTURE WITH IT (0522).
   *
   * `items.category_id` IS the structure (0405 · 0415 · 0426), so the two are
   * one fact and are set in one call — the server re-derives it on save, and
   * this keeps the screen's own GSM and size lookups right in the meantime.
   * Clearing the cloth clears the structure, or the entry would keep planning
   * against a structure nothing on the row names.
   *
   * ALSO SEEDS COMPONENTS AND ROLL FORM FROM `fabricDefaultsFor`, ONLY where
   * the entry doesn't already have an answer of its own — component_ids only
   * when still empty, width_form only when still blank. Never fires on an
   * entry that already has a choice, saved or typed: this writes a DEFAULT,
   * and overwriting an existing answer because the fabric changed would be
   * auto-populate turning into data loss (`solePanel`'s own rule, one module
   * over).
   */
  const setEntryFabric = (e: ManualEntryRow, id: string | null) => {
    if (!id) {
      setEntryCell(e.key, { item_id: null, structure_id: null });
      return;
    }
    const d = fabricDefaultsFor(e.style_ref_no, id, e.key);
    /* A SPLIT YARN-DYED CLOTH (0596) STARTS ON THE FIRST PART NO OTHER ENTRY
       WEIGHS YET — the natural next answer, and still a pick the planner can
       change. A cloth with one part carries that part (usually ""). */
    const parts = partsOfFabric(id, e.style_ref_no);
    const unweighed = parts.find(
      (p) =>
        !entries.some(
          (x) => x.key !== e.key && x.item_id === id && ydPartKey(x.yd_part) === p,
        ),
    );
    const patch: Partial<ManualEntryRow> = {
      item_id: id,
      structure_id: d.structureId,
      yd_part: parts.length > 1 ? (unweighed ?? "") : (parts[0] ?? ""),
    };
    if (e.panels.length === 0) patch.panels = d.panels;
    if (!e.width_form && d.widthForm) patch.width_form = d.widthForm;
    setEntryCell(e.key, patch);
  };

  /**
   * AUTO-LIST EVERY FABRIC ALREADY NAMED ON COMPONENTS / FABRIC LINES —
   * client, screenshots 2707/2708: "need to list those fabric in rail
   * automatically with fabric and roll form value." Before this, a fabric
   * fully declared on Components (Fabric, Type, every panel mapped) still
   * needed the planner to click "+ Add fabric" and pick it again by hand
   * before any of that showed up on Manual.
   *
   * ONE REAL ENTRY PER (STYLE, FABRIC), never a virtual/derived one — unlike
   * `manualSizeRows` below, a Manual entry is planned data with its own
   * weights and Save gate, and "materialise a virtual row on first keystroke"
   * would need every mutator on this tab (Roll form, Calculated mode, EndBit
   * Loss %, the Components sheet, every size cell) to learn to promote a row
   * first — a much larger and riskier change than seeding a real one now.
   * Built with `fabricDefaultsFor`, the SAME derivation `setEntryFabric` uses.
   *
   * GUARDED SO IT NEVER FIGHTS THE OPERATOR. `manualSeededFabrics` remembers
   * every (style, fabric) pair this effect has ever considered, so a fabric
   * the planner deliberately removes from Manual does not reappear on the
   * next render. `entriesForStyle(...).some(...)` is the second guard,
   * checked at the moment of seeding rather than trusted from the ref alone,
   * so a BOM opened with an entry already saved for every fabric seeds
   * nothing.
   *
   * AN EFFECT, DELIBERATELY — the same narrow exception `seededFor` above
   * documents at length: this is a one-shot fill this file's usual "derive,
   * never stamp" rule does not reach, because nothing before Save can turn "a
   * fabric now exists on Fabric Lines" into new rows during render. Depends
   * on `lines` ONLY — not `entries`, which it writes, or `fabricDefaultsFor`
   * and `entriesForStyle`, which are re-created every render and would
   * re-run this on every keystroke; the ref and the per-pair
   * `entriesForStyle` check are what make that safe rather than merely quiet.
   *
   * ROLL FORM ALSO CATCHES UP, on every pass, for entries this effect already
   * created (client: "even that roll form also need to fill automatically …
   * fabric and roll form from the Components tab"). Creation only ever reads
   * `fabric_form` ONCE, at the moment a fabric is first seen — a planner who
   * names the cloth on Components before stating its Type there would
   * otherwise get a permanently-blank Roll form on Manual, because the entry
   * already exists by the time `fabric_form` is set and nothing revisits it.
   * So separately from creation, ANY entry with a fabric but no Roll form of
   * its own gets one the moment Components agrees on a Type for that fabric —
   * scoped to `!e.width_form`, the same "only where the planner has not
   * already answered" rule `setEntryFabric` applies on a manual pick, so a
   * Roll form the planner typed or changed by hand is never overwritten.
   */
  const manualSeededFabrics = useRef<Set<string>>(new Set());
  useEffect(() => {
    const seen = new Set<string>();
    const toAdd: ManualEntryRow[] = [];
    for (const l of lines) {
      if (!l.item_id) continue;
      const styleRef = l.style_ref_no.trim();
      /* PER (STYLE, FABRIC, YD PART) since 0596 — a yarn-dyed cloth allocated
         as TOP and BOTTOM is two piece weights, so each part gets its own
         entry. The part is "" on every other fabric, so their key is as before.
         AND PER ROLL FORM since 2026-09-22 (screenshot 3008): a cloth the
         Components tab cuts both Open Width and Tubular is two entries, each
         listing the panels of its own form (`fabricDefaultsFor`). A cloth
         whose lines state no form yet is one entry, form blank, listing
         everything mapped to it. */
      const part = ydPartKey(l.yd_part);
      const forms = mappedFormsOf(lines, styleRef || null, l.item_id);
      for (const form of forms.length ? forms : [""]) {
        const seedKey = `${styleRef}${SEP}${l.item_id}${SEP}${part}${SEP}${form}`;
        if (seen.has(seedKey) || manualSeededFabrics.current.has(seedKey)) continue;
        seen.add(seedKey);
        manualSeededFabrics.current.add(seedKey);
        /* An entry of this fabric with the SAME form — or with none yet, which
           the catch-up below and `setEntryForm` will settle — already stands
           for it; never a second row beside it. */
        if (
          entriesForStyle(styleRef).some(
            (e) => e.item_id === l.item_id && ydPartKey(e.yd_part) === part && (!e.width_form || e.width_form === form),
          )
        )
          continue;
        const d = fabricDefaultsFor(styleRef, l.item_id, undefined, form);
        const entry = blankManualEntry(newKey(), styleRef);
        entry.item_id = l.item_id;
        entry.yd_part = l.yd_part;
        entry.structure_id = d.structureId;
        /* The sibling seeded a moment ago in this same pass is not in
           `entries` yet, so its panels are not "taken" by the read above —
           a per-form list keeps the two apart on its own, and a fabric with
           no stated form seeds one entry only. */
        entry.panels = d.panels;
        entry.width_form = d.widthForm;
        toAdd.push(entry);
      }
    }
    const widthFormCatchUp = new Map<string, string>();
    for (const e of entries) {
      if (!e.item_id || e.width_form) continue;
      const widthForm = fabricDefaultsFor(e.style_ref_no, e.item_id).widthForm;
      if (widthForm) widthFormCatchUp.set(e.key, widthForm);
    }
    if (toAdd.length === 0 && widthFormCatchUp.size === 0) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setEntries((xs) => {
      const caughtUp = widthFormCatchUp.size
        ? xs.map((e) => (widthFormCatchUp.has(e.key) ? { ...e, width_form: widthFormCatchUp.get(e.key)! } : e))
        : xs;
      /* DROP THE SCAFFOLD, DON'T STACK BESIDE IT — `openNew`/`openExisting`'s
         own single untouched blank entry (a real fabric named nothing beats
         "New fabric" sitting empty next to three real ones). Only when it is
         the ONLY entry and genuinely untouched; a scaffold beside real,
         planner-entered rows is left exactly alone. */
      const isUntouchedScaffold = (e: ManualEntryRow) =>
        !e.item_id && !e.structure_id && e.panels.length === 0 && !e.style_ref_no.trim();
      const base = caughtUp.length === 1 && isUntouchedScaffold(caughtUp[0]) ? [] : caughtUp;
      return [...base, ...toAdd];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines]);

  /**
   * AUTO-SPLIT ON UNCHECK — the spec's literal §3.2, reinstated for THIS one
   * behaviour after the client saw the advisory line alone and asked for the
   * row itself (screenshots 2712/2713): "I unticked one component, so we
   * need to list the fabric with this unticked component as [a] 4th fabric."
   * Reverses the earlier "advisory + prefill on explicit Add" compromise —
   * the advisory line stays (it is what a legacy save with a real gap still
   * needs to say), this ADDS the row on top of it.
   *
   * ONE NEW ENTRY PER NEWLY-UNCOVERED COMPONENT, for the SAME fabric (same
   * item_id/structure_id) as the sibling it fell off — a genuine SPLIT, not
   * the "one entry per distinct fabric" auto-seed above. Reads
   * `unallocatedComponentsFor`, the SAME set the advisory line prints, so the
   * row that appears and the sentence that used to be the only sign of it can
   * never disagree.
   *
   * GUARDED AGAINST FIGHTING A DELIBERATE REMOVAL, the same shape as
   * `manualSeededFabrics` above: `autoSplitOffered` remembers every
   * (style, fabric, component) this effect has ever split off, so deleting
   * the spawned row — or un-ticking the same component a second time,
   * anywhere — does not bring it back. A component landing in the gap for
   * the FIRST time still spawns a row; one already offered once does not,
   * whether or not a row still exists for it. This is deliberately an
   * effect that depends on `entries` (unlike the seed effect above, which
   * avoids that on purpose): the whole feature IS "react to `entries`
   * changing", so there is no dependency to omit. It settles in one extra
   * pass — the entry it creates covers the gap it was created for, so the
   * next run finds nothing left to split off that fabric.
   */
  const autoSplitOffered = useRef<Set<string>>(new Set());
  useEffect(() => {
    const byFabric = new Map<string, ManualEntryRow[]>();
    for (const e of entries) {
      if (!e.item_id) continue;
      const key = `${e.style_ref_no.trim()}${SEP}${e.item_id}`;
      const group = byFabric.get(key) ?? [];
      group.push(e);
      byFabric.set(key, group);
    }
    const toAdd: ManualEntryRow[] = [];
    for (const [key, group] of byFabric) {
      const [styleRef, itemId] = key.split(SEP);
      const remainder = unallocatedComponentsFor(styleRef, group[0].structure_id).filter(
        /* KEYED BY THE PAIR (0569), like everything else about a panel: on a
           Set item offering TOP's ALL BODY must not mark BOTTOM's as offered. */
        (p) => !autoSplitOffered.current.has(`${key}${SEP}${panelKeyOf(p)}`),
      );
      if (remainder.length === 0) continue;
      for (const p of remainder) autoSplitOffered.current.add(`${key}${SEP}${panelKeyOf(p)}`);
      /* ONE ROW PER ROLL FORM OF THE REMAINDER (2026-09-22): a panel the
         Components tab cuts Tubular lands on a Tubular row, and the rest on
         the fabric's default — the same split the seed makes. */
      const byForm = new Map<string, ManualPanel[]>();
      for (const p of remainder) {
        const form =
          mappedFormsOf(lines, styleRef || null, itemId).find((f) =>
            mappedPanelsFor(lines, styleRef || null, itemId, f).some((m) => panelKeyOf(m) === panelKeyOf(p)),
          ) ?? fabricDefaultsFor(styleRef, itemId).widthForm;
        byForm.set(form, [...(byForm.get(form) ?? []), p]);
      }
      for (const [form, panels] of byForm) {
        const entry = blankManualEntry(newKey(), styleRef);
        entry.item_id = itemId;
        entry.structure_id = group[0].structure_id;
        entry.width_form = form;
        entry.panels = panels;
        toAdd.push(entry);
      }
    }
    if (toAdd.length === 0) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setEntries((xs) => [...xs, ...toAdd]);
    // `fabricDefaultsFor`, `unallocatedComponentsFor` and `newKey` are all
    // re-created every render (plain functions in this component body, not
    // memoised) — listing them would make the dependency array differ on
    // every render regardless of whether `entries` itself changed, which
    // defeats the point of depending on `entries` at all. `entries` is the
    // one dependency this effect is actually about.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries]);

  /*
   * THE PATTERN SHEET, CARRIED INTO MANUAL (user 2026-09-26; spec "Pattern
   * Sheet -> Fabric BOM Manual Tab"). The matching is `planPatternFill`
   * (pattern-fill.ts); this is the screen's half — fetch, turn a pattern line
   * into an entry patch, and the two ways it lands:
   *
   *   ON OPEN   entries Manual already lists, while no gram weight is typed on
   *             them. Idempotent: a filled entry is remembered by key and never
   *             re-filled, so the merchandiser's edits after it stand.
   *   (2026-10-15: the Re-sync button is gone — the fill above now takes
   *             the sheet's latest automatically, weights included, once per
   *             entry per opening. See the effect.)
   *
   * Keyed on `forOrder` like `seedState`, for its reason.
   */
  const [patternState, setPatternState] = useState<{
    forOrder: string;
    lines: PatternFillLine[];
    styles: { style_ref_no: string; pattern_status: string }[];
  } | null>(null);
  useEffect(() => {
    const id = form.garment_order_id;
    if (!id) return;
    let cancelled = false;
    orderContext(id).then(({ pattern: res }) => {
      if (cancelled || !res.ok) return;
      /* UNLOCKED ON ORDER ENTRY ▸ CAD (0733, user 2026-10-16): the sheet's lines
         are dropped here, so nothing below locks, fills or adds from them. */
      setPatternState({ forOrder: id, lines: res.locked ? res.lines : [], styles: res.styles });
    });
    return () => {
      cancelled = true;
    };
  }, [form.garment_order_id]);
  const patternLines =
    patternState && patternState.forOrder === form.garment_order_id ? patternState.lines : null;

  /** `entriesForStyle`'s rule: a blank style on a single-style order is that style. */
  const patternSameStyle = (entryStyle: string, lineStyle: string) => {
    const own = entryStyle.trim().toUpperCase();
    const k = lineStyle.trim().toUpperCase();
    return own === k || (!own && k !== "" && k === soleStyleRef);
  };
  const patternEntryShape = (e: ManualEntryRow): PatternFillEntry => ({
    key: e.key,
    style_ref_no: e.style_ref_no,
    structure_id: e.structure_id,
    width_form: e.width_form,
    panels: e.panels,
    hasWeights: e.sizes.some((z) => z.grams.trim() !== ""),
  });

  /** What one pattern line writes onto an entry — the user's fields, nothing else. */
  const patternPatch = (e: ManualEntryRow, line: PatternFillLine): Partial<ManualEntryRow> => {
    const txt = (n: number | null) => (n == null ? "" : String(n));
    const held = new Map(e.sizes.map((z) => [z.size_id ?? "", z]));
    const sizeRow = (size_id: string, dia: number | null, grams: number | null): ManualSizeRow => ({
      ...(held.get(size_id) ?? blankManualSize(newKey(), size_id)),
      dia: txt(dia),
      grams: txt(grams),
    });
    const sizes = line.size_wise
      ? line.sizes.map((z) => sizeRow(z.size_id, z.table_dia, z.avg_pcs_weight_g))
      : // ONE ANSWER, EVERY SIZE — what Manual itself writes with Size Wise off.
        orderSizesFor(line.style_ref_no || e.style_ref_no).map((z) =>
          sizeRow(z.size_id, line.table_dia, line.avg_pcs_weight_g),
        );
    return {
      ...(line.parts.length > 0 ? { panels: line.parts } : {}),
      ...(line.width_form ? { width_form: line.width_form } : {}),
      assort_color_wise: line.colours.length > 0,
      combos: line.colours,
      size_wise: line.size_wise,
      calc_mode: "direct",
      ...(sizes.length > 0 ? { sizes } : {}),
    };
  };

  const patternFilled = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!patternLines || patternLines.length === 0) return;
    const shapes = entries.filter((e) => !patternFilled.current.has(e.key)).map(patternEntryShape);
    /* AUTOMATIC, NO BUTTON (user 2026-10-15: "without re-sync button
       automatically do"). Every matched entry takes the sheet's latest — weights
       already typed included, since the sheet is the source — ONCE per entry
       per opening (`patternFilled`), so an edit made after it stands until the
       BOM is opened again. ADDITIONS ARE DROPPED HERE ON PURPOSE: Manual lists
       an entry per allocated fabric by itself (above), so an entry added from
       the sheet would stand beside that one as a duplicate. The chain is still
       hands-free — the sheet adds the parts on Components, the merchandiser
       allocates the fabric, Manual lists it, and this fills it. */
    const plan = planPatternFill(patternLines, shapes, "resync", patternSameStyle);
    if (plan.fills.length === 0) return;
    const byKey = new Map(plan.fills.map((f) => [f.entryKey, f.line]));
    for (const k of byKey.keys()) patternFilled.current.add(k);
    /* NOT `mutEntries`: like the auto-listing above, this is the screen
       arriving at its opening state, not the merchandiser typing — it does not
       mark the BOM dirty, and it is re-derived on the next open. */
    setEntries((xs) => xs.map((e) => (byKey.has(e.key) ? { ...e, ...patternPatch(e, byKey.get(e.key)!) } : e)));
    // Reads `lines`, `soleStyleRef` and the size helpers at call time; the
    // entries and the fetched sheet are what this effect is about.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patternLines, entries]);

  /** Does the Pattern Sheet have lines for this style? */
  const patternHasStyle = (styleRef: string) =>
    (patternLines ?? []).some(
      (l) => patternSameStyle(styleRef, l.style_ref_no) || patternSameStyle(l.style_ref_no, styleRef),
    );

  /**
   * The Pattern Sheet's status for this style, SAID beside Re-sync and never
   * used to refuse it (user 2026-09-29, option 1). A sheet still being worked
   * on fills Manual all the same; the gate that waited for Ready was dropped
   * on 09-26 (0646), so this is the warning without the block.
   */
  const patternStatusOf = (styleRef: string) => {
    const s = (patternState && patternState.forOrder === form.garment_order_id ? patternState.styles : []).find(
      (x) => patternSameStyle(styleRef, x.style_ref_no) || patternSameStyle(x.style_ref_no, styleRef),
    );
    return s ? PATTERN_STATUSES.find((p) => p.value === s.pattern_status) : undefined;
  };

  /*
   * FILL FROM APPROVED SAMPLE (user 2026-11-16: "fabric costing details to the
   * fabric plan, fetch all possible data"). The order's style lines name the
   * approved sample costing they were quoted from (0850); its Fabric tab fills
   * the Manual entries Manual already lists (panels, size-wise grams, length,
   * table width) and an EMPTY fabric route. `sampleFabricBomFill` is the rule —
   * blank cells only — and says what it could not fill and why. Nothing is
   * saved here: `mutEntries` / `mutProcs` mark the BOM dirty and Save stores it
   * through the BOM's own guard.
   */
  const sampleFillSeq = useRef(0);
  const fillFromSample = (auto = false) => {
    const orderId = form.garment_order_id;
    if (!orderId) return;
    const seq = ++sampleFillSeq.current;
    start(async () => {
      const res = await loadOrderSampleFabrics(orderId);
      // A late answer for a BOM the operator has since left is dropped.
      if (seq !== sampleFillSeq.current) return;
      if (!res.ok) {
        // On open this is a convenience: a failure (0850 not applied, no
        // permission) is logged, never a toast on every BOM opened.
        if (auto) console.warn(res.error);
        else toastError(res.error);
        return;
      }
      if (res.samples.length === 0) {
        if (!auto) toastError("No style on this order is linked to an approved sample costing — link one on Order Entry ▸ Style");
        return;
      }
      const stageById = new Map(data.processLookups.stages.map((st) => [st.id, st] as const));
      const knitting = data.processes.filter((p) => p.is_knitting && p.for_fabric && !p.inactive);
      const plan = sampleFabricBomFill(
        entries.map((e) => ({
          key: e.key,
          style_ref_no: e.style_ref_no,
          structure_id: e.structure_id,
          item_id: e.item_id,
          panels: e.panels,
          size_wise: e.size_wise,
          sizes: e.sizes.map((z) => ({ size_id: z.size_id, grams: z.grams, length: z.length, table_width: z.table_width })),
        })),
        res.samples,
        {
          sameStyle: patternSameStyle,
          orderSizes: (ref) => orderSizesFor(ref).map((z) => ({ size_id: z.size_id, label: z.label })),
          panelTakenElsewhere: (key, ref, p) =>
            panelTaken(
              takenPanels(
                entries.map((x) => ({ key: x.key, style_ref_no: x.style_ref_no.trim() || null, panels: x.panels })),
                { key, style_ref_no: ref.trim() || null },
              ),
              p,
            ),
          routeBlocked: (itemId) => {
            if (procs.some((x) => x.item_id === itemId)) return "has_steps";
            const sc = scopeFor(itemId);
            if (sc.assort_color_wise || sc.component_wise) return "its route is split colour- or component-wise";
            if (mappedFormsOf(lines, null, itemId).length > 1) return "it is cut both Open Width and Tubular (one route per layout)";
            return null;
          },
          stagesOf: (pid) =>
            (data.processes.find((x) => x.id === pid)?.stage_roles ?? []).map((r) => {
              const st = stageById.get(r.stage_id);
              return { id: r.stage_id, rank: st ? stageRank(st) : null };
            }),
          knittingProcessId: knitting.length === 1 ? knitting[0].id : null,
          isKnitting: (pid) => !!data.processes.find((x) => x.id === pid)?.is_knitting,
        },
      );

      const byKey = new Map(plan.entries.map((p) => [p.key, p] as const));
      if (byKey.size) {
        const free = (v: string) => !v.trim();
        mutEntries((xs) =>
          xs.map((e) => {
            const p = byKey.get(e.key);
            if (!p) return e;
            let sizes = e.sizes;
            for (const c of p.sizes) {
              const i = sizes.findIndex((z) => z.size_id === c.size_id);
              /* THE DERIVED ROW'S OWN KEY (`manualSizeRows`), so a size the grid
                 was already drawing keeps its identity when it becomes real. */
              const base =
                i >= 0 ? sizes[i] : blankManualSize(`size:${c.size_id}`, c.size_id, defaultDiaFor(entryKnitCode(e)));
              const next = {
                ...base,
                ...(c.grams && free(base.grams) ? { grams: c.grams } : {}),
                ...(c.length && free(base.length) ? { length: c.length } : {}),
                ...(c.table_width && free(base.table_width) ? { table_width: c.table_width } : {}),
              };
              sizes = i >= 0 ? sizes.map((z, j) => (j === i ? next : z)) : [...sizes, next];
            }
            return {
              ...e,
              ...(p.panels && e.panels.length === 0 ? { panels: p.panels } : {}),
              ...(p.size_wise !== undefined ? { size_wise: p.size_wise } : {}),
              from_sample: true,
              sizes,
            };
          }),
        );
      }
      if (plan.routes.length) {
        mutProcs((xs) => [
          ...xs,
          ...plan.routes
            // Re-checked at apply time: a route typed meanwhile stands.
            .filter((r) => !xs.some((x) => x.item_id === r.item_id))
            .flatMap((r) =>
              r.steps.map((st) => ({
                ...blankFabricProcess(newKey(), r.item_id),
                process_id: st.process_id,
                stage_id: st.stage_id,
              })),
            ),
        ]);
      }

      const parts: string[] = [];
      if (byKey.size) parts.push(`${byKey.size} Manual entr${byKey.size === 1 ? "y" : "ies"} filled in`);
      if (plan.routes.length) parts.push(`${plan.routes.length} fabric route${plan.routes.length === 1 ? "" : "s"} added`);
      if (plan.unstaged) {
        parts.push(`${plan.unstaged} route step${plan.unstaged === 1 ? " needs" : "s need"} a Stage`);
      }
      if (parts.length) {
        // Headline, then the detail on its own line — the toast folds it under More (2026-12-01).
        success(`Filled from the approved sample — ${parts.join(" · ")}.\nLeft for you: Dia and each step's Loss %. Check and Save.`);
      } else if (!auto && plan.notes.length === 0) {
        success("Everything the approved sample can fill is already on this BOM");
      }
      /* WHAT IS LEFT FOR THE OPERATOR — an ORANGE warning, never the red error
         (user 2026-11-16: "if that message shows, show it in ORANGE"). Only
         lines with something to do; the sample named once. A real failure (the
         read above) stays an error. */
      if (plan.notes.length && (!auto || parts.length)) {
        const shown = plan.notes.slice(0, 5);
        const more = plan.notes.length - shown.length;
        warning(
          [
            `Check these${plan.sampleLabels.length ? ` (from ${plan.sampleLabels.join(", ")})` : ""}:`,
            ...shown.map((n) => `• ${n}`),
            ...(more > 0 ? [`• and ${more} more`] : []),
          ].join("\n"),
        );
      }
    });
  };

  /*
   * AUTO-FILL ON OPEN (user 2026-11-16, as Material BOM does): once per order
   * opening, as soon as Manual lists its fabrics and while NO entry holds a
   * gram weight yet, on an order the operator may write. It marks the BOM dirty
   * and says so, because it did fill something. A BOM with weights is never
   * touched; the button stays for that.
   */
  const sampleAutoFor = useRef<string | null>(null);
  const bomWritable = (!lockMessage || !!bomOverride) && (perms.canEdit || perms.canCreate);
  const sampleAutoReady =
    !!form.garment_order_id &&
    bomWritable &&
    entries.some((e) => !!e.item_id) &&
    !entries.some((e) => e.sizes.some((z) => z.grams.trim() !== ""));
  useEffect(() => {
    if (!sampleAutoReady || sampleAutoFor.current === form.garment_order_id) return;
    sampleAutoFor.current = form.garment_order_id;
    fillFromSample(true);
    // Fires on readiness only; `fillFromSample` reads the render it was called from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sampleAutoReady, form.garment_order_id]);

  /*
   * COMPONENTS FROM THE PATTERN SHEET (client 2026-10-15, Option A — pre-fill
   * and lock; `pattern-components.ts` holds the rule). The sheet names the
   * parts, their roll form and Finish Dia; on the Components tab those are
   * read-only wherever a sheet line covers the row, and the merchandiser
   * allocates the Fabric. No gate on opening or creating the BOM.
   */
  const componentCombosOf = (styleRef: string) => {
    const own = [...new Set(linesOfStyle(styleRef).map((l) => l.combo).filter((c) => c.trim()))];
    if (own.length > 0) return own;
    return comboOptions.filter((c) => {
      const s = styleForCombo(c);
      return !s || patternSameStyle(s, styleRef) || patternSameStyle(styleRef, s);
    });
  };
  const componentShape = (l: LineRow) => ({
    key: l.key,
    style_ref_no: l.style_ref_no,
    combo: l.combo,
    structure_id: l.structure_id,
    coordinate_id: l.coordinate_id,
    component_id: l.component_id,
    fabric_form: l.fabric_form,
  });
  /** The sheet line covering a Components row — what locks it, and what its locked cells show. */
  const cadLockFor = (l: { key: string }): { form: string; dia: string } | null => {
    if (!patternLines || patternLines.length === 0) return null;
    const line = lines.find((x) => x.key === l.key);
    const p = line ? patternLineFor(patternLines, componentShape(line), patternSameStyle) : null;
    return p ? { form: fabricFormOf(p.width_form), dia: diaText(p) } : null;
  };

  /** Rows for (part, colourway) pairs the sheet names and the BOM lacks. */
  const componentAdditionRows = (additions: ComponentAddition[]): LineRow[] => {
    // One panel uid per (style, coordinate, component), shared by its colourways.
    const uids = new Map<string, string>();
    return additions.map((a) => {
      const pk = `${a.style_ref_no}|${a.coordinate_id ?? ""}|${a.component_id}`;
      if (!uids.has(pk)) uids.set(pk, newKey());
      // The cloth is named only when the style cuts exactly one from this structure.
      const own = linesOfStyle(a.style_ref_no);
      const cloths = [
        ...new Set(own.filter((l) => l.item_id && l.structure_id === a.structure_id).map((l) => l.item_id as string)),
      ];
      const like = cloths.length === 1 ? own.find((l) => l.item_id === cloths[0]) : undefined;
      return {
        ...blankLine(newKey()),
        panel_uid: uids.get(pk)!,
        style_ref_no: like?.style_ref_no ?? a.style_ref_no,
        combo: a.combo,
        structure_id: a.structure_id,
        item_id: like?.item_id ?? null,
        fabric_type: like?.fabric_type ?? "",
        consumption_uom_id: like?.consumption_uom_id ?? null,
        coordinate_id: a.coordinate_id,
        component_id: a.component_id,
        fabric_form: a.fabric_form,
      };
    });
  };

  /*
   * AUTOMATIC, NO BUTTON (user 2026-10-15: "without re-sync button
   * automatically do"). Covered rows take the sheet's roll form, and every
   * (part, colourway) the sheet names that the BOM lacks is added.
   *
   * ADDING WAITS FOR THE ORDER'S OWN SEED. A new BOM seeds its panels from
   * Order Entry ▸ Combos ▸ Structure Details only while it is still the one
   * untouched blank row (`seededFor` above) — a row added from the sheet first
   * would make it look touched and the order's seed would never run. So a new
   * BOM adds only once `seededFor` has fired for this order; an existing BOM
   * adds as soon as its lines are here. Converges: the next pass finds nothing
   * missing and no form to change.
   *
   * `setLines`, not `mut`: like Manual's fill this is the screen arriving at
   * its opening state and is re-derived on every open; the rows are written
   * with the BOM's next Save.
   */
  useEffect(() => {
    if (!patternLines || patternLines.length === 0 || lines.length === 0) return;
    const canAdd = editId !== null || seededFor.current === form.garment_order_id;
    const plan = planComponentFill(
      patternLines,
      lines.map(componentShape),
      canAdd ? "resync" : "fill",
      patternSameStyle,
      componentCombosOf,
    );
    if (plan.forms.size === 0 && plan.additions.length === 0) return;
    const added = componentAdditionRows(plan.additions);
    // The sheet arrives a round trip after the lines; this aligns the two and
    // converges, the same opening fill Manual's effect performs on its entries.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLines((xs) => {
      const filled = xs.map((x) => (plan.forms.has(x.key) ? { ...x, fabric_form: plan.forms.get(x.key)! } : x));
      /* An untouched blank scaffold is replaced, not stacked beside. */
      const kept =
        added.length > 0
          ? filled.filter((x) => x.item_id || x.structure_id || x.component_id || x.style_ref_no.trim())
          : filled;
      return [...kept, ...added];
    });
    // Reads the combo helpers at call time; the lines and the fetched sheet
    // are what this effect is about.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patternLines, lines]);

  /** Legacy's first "Type" column — the knit family, off the order's declared
   *  dias. Prefers what the entry's own sizes say (`diaTypeOf`) and falls back
   *  to the order's declaration; abstains where either disagrees, because
   *  naming one of two knit types is a guess about the other. */
  const entryKnitType = (e: ManualEntryRow): string => {
    const fromSizes = diaTypeOf(e);
    if (fromSizes) return fromSizes;
    const kinds = new Set((dias ?? []).map((d) => d.knit_type).filter(Boolean));
    return kinds.size === 1
      ? (KNIT_TYPE_OPTIONS.find((o) => o.value === [...kinds][0])?.label ?? "")
      : "";
  };

  /**
   * LEGACY'S MANUAL FABRIC ROW, COLUMN FOR COLUMN (client 2026-09-03,
   * screenshots 2666 · 2667, on being shown the card version: "did you get my
   * point? no, it's totally wrong, update it"):
   *
   *     S No | Fabric | Type | Gsm | Type | Calculated | MeasurementUnit
   *          | Assort Color wise | EndBit Loss % | Component Proc. Loss %
   *          | Components | Assort Color | Widths
   *
   * WHAT THIS REPLACED was a card of seven fields led by *Fabric structure*, and
   * only one of the two things wrong with it was layout. Legacy's row has no
   * Structure column at all: it names the CLOTH, and the knit type, the GSM and
   * the measurement unit beside it are all read off that cloth. That is the
   * grain 0522 moved the entry onto, and this array is what it was moved for.
   *
   * TWO COLUMNS ARE BOTH HEADED "Type", WHICH IS LEGACY'S DOING AND IS KEPT.
   * The first is the knit family (Circular), the second the roll form
   * (OpenWidth); legacy separates them with Gsm and so does this. Renaming one
   * would be `check:nav-paths`' complaint one layer down — the operator reads
   * the word they have read for years, and a "clearer" word is one more thing
   * that does not match the screen they are migrating from. `cardLabel` is what
   * disambiguates them in the stacked layout, where two identical labels would
   * be meaningless.
   *
   * A THIRD "Type" TRAILS AFTER `Widths`, outside this verified band — Solid /
   * Melange / Yarn Dyed, added 2026-09-03 on operator instruction. It is not
   * legacy's own (the screenshots above name only the two), so it is kept out
   * of the sequence those screenshots verified rather than inserted between
   * them; see the comment on that column for the full reasoning.
   *
   * THE WIDTH BUDGET IS WHY THE TABLE RENDERS AT ALL: 65.5rem of columns plus
   * ~72px of chrome is about 1120px, under the 1152 this grid switches at. A
   * single-style order's pane is ~1293 CSS px — and that is every live order,
   * all seven of which declare one style. The trailing Type column adds to
   * that budget; `check:grid-budget` is what proves it still fits.
   */
  /** Legacy's row needs a CENTRED column (the checkbox and the three [Click]
   *  cells) and `FoldListColumn` offers only left/right — that list's cells are
   *  read-only text, where centring never comes up. A local shape rather than
   *  widening a type two other screens read. */
  type ManualEntryColumn = {
    header: string;
    /** What the stacked layout calls this cell where `header` is not enough —
     *  legacy heads two columns "Type". */
    cardLabel?: string;
    width?: string;
    align?: "left" | "right" | "center";
    cell: (row: ManualEntryRow, index: number) => ReactNode;
  };

  const manualEntryColumns: ManualEntryColumn[] = [
    {
      header: "Fabric",
      // pick-once: exempt -- the same material repeats across colour / size / component lines
      width: "9rem",
      cell: (e) => (
        <div className="min-w-0">
        <RecordPicker
          label="Fabric"
          compact
          required
          /* THIS BOM'S OWN FABRIC LINES — see `manualFabricOptions`. Still not
             scoped by a structure the row no longer names. */
          items={manualFabricOptions(e.item_id)}
          value={e.item_id}
          onChange={(id) => setEntryFabric(e, id)}
          /* EMPTY-AND-EXPLAIN, and this list is legitimately empty on a BOM
             whose lines name no cloth yet — which is every freshly seeded one
             (screenshot 2670 shows exactly that state). A bare "— Select —"
             over nothing reads as a broken dropdown and teaches the planner
             nothing; naming the tab that fills it is the whole difference.
             Same call the Yarn Process picker makes for an unflagged process
             master (AGENTS.md, nominated vendors). */
          emptyHint="No fabric on this BOM yet — name one on Fabric Allocation first, and it appears here"
        />
        {/* WHICH YD PART THIS PIECE WEIGHT IS FOR (0596) — only on a yarn-dyed
            cloth Fabric Allocation lists more than once (TOP, BOTTOM). Each part
            is knitted to its own stripe ratio, so its weight is grossed by that
            part's Yarn Dyed Details and no other. Blank here is refused on Save
            (`ydPartProblems`) rather than guessed: a weight filed under no part
            would be dyed by nobody's stripes. A native Select — the list is the
            parts Fabric Allocation already named, a handful at most; a part
            that no longer exists survives, tagged, so the cell never reads
            empty while holding a value. */}
        {(() => {
          const parts = partsOfFabric(e.item_id, e.style_ref_no);
          const held = ydPartKey(e.yd_part);
          if (parts.length < 2 && !held) return null;
          return (
            <div className="mt-1 flex items-center gap-1.5">
              <span className="shrink-0 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                YD Part
              </span>
              <Select
                compact
                required={parts.length > 1}
                aria-label="YD Part"
                value={held}
                onChange={(ev) => setEntryCell(e.key, { yd_part: ev.target.value })}
              >
                <option value="" />
                {parts.filter(Boolean).map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
                {held && !parts.includes(held) && <option value={held}>{held} (not on Fabric Allocation)</option>}
              </Select>
            </div>
          );
        })()}
        </div>
      ),
    },
    /* KNIT TYPE / FAMILY AND GSM ARE OFF THIS GRID (client redesign,
       business-rationale point 1: knit type is "already defined in the
       earlier fabric master setups" and GSM is "already locked in the
       Composition tab" — re-showing either here was redundant clutter on a
       screen used for 99.9%-of-the-time Direct entry. Neither derivation
       was deleted — `gsmForStructure` still feeds the calculated-mode
       formula and `entryKnitType` still labels the rail's own subtitle
       below; only these two grid COLUMNS are gone. */
    {
      header: "Type",
      cardLabel: "Roll form",
      /* THIS `width` IS DEAD HERE, AND DELIBERATELY LEFT AT ITS OLD VALUE —
         the ChildGrid it was written for (`manualEntryColumns` as a
         `<table>`) is gone; the entry row is now the hand-rolled flex line
         below (`MANUAL_FIELD_W` (now `MANUAL_TRACK`), client 2026-09-04), which reads `cardLabel`
         and `cell` off this column but never `width`. See `MANUAL_FIELD_W` (now `MANUAL_TRACK`)
         for the box that actually sizes "Roll form" on screen. */
      width: "6rem",
      cell: (e) => (
        <Select
          compact
          aria-label="Roll form"
          value={e.width_form}
          onChange={(ev) => setEntryForm(e, ev.target.value)}
        >
          {/* BLANK IS A REAL STATE here, unlike the mode beside it: the column is
              nullable because an entry may not have been told yet whether the
              cloth is slit. */}
          <option value="" />
          {WIDTH_FORM_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      ),
    },
    {
      header: "Calculated",
      width: "6rem",
      cell: (e) => (
        <Select
          compact
          aria-label="Weight mode"
          value={calcModeOf(e.calc_mode)}
          onChange={(ev) => setEntryCell(e.key, { calc_mode: ev.target.value })}
        >
          {/* NO BLANK. The column is NOT NULL with a default and the planner is
              always doing one or the other; an empty entry would offer a state
              the database cannot hold. */}
          {CALC_MODE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      ),
    },
    /* UNIT/MeasurementUnit IS OFF THIS GRID (client redesign, point 1: "the
       unit selector is hidden from the UI" — the system silently assigns
       Kgs to a knit fabric row and Yards/Metres to a woven one). Nothing
       about the assignment changed: `entryFabric` on the server still reads
       the cloth's own base unit off `item_id`; `entryUnitName` just has no
       column left to render into. */
    {
      /* "ASSORT COLOUR-WISE", NOT "COMPO COLOR WISE" (2026-09-16). The field,
         the engine, the spec and every refusal sentence say `assort_color_wise`
         / "Assort Colour-Wise"; only this header said anything else. Two names
         for one control is how an operator comes to believe there are two
         settings — the same reason "Fabric Lines" became "Fabric Allocation"
         earlier today. */
      header: "Assort Colour-Wise",
      width: "4.5rem",
      align: "center",
      cell: (e) => (
        /* THE BOX IS CENTRED IN AN INPUT'S OWN HEIGHT (client 2026-09-04:
           the checkboxes must line up with the fields beside them).

           `FIELD_TRACK_32` carries `items-end`, so every cell on this row is
           bottom-aligned — which lines up eight 36px `<Input>`s perfectly and
           left a 16px checkbox sitting on their bottom edge, reading as
           dropped rather than aligned. Giving the box the SAME height the
           primitive gives an input (`h-9 @2xl/editor:h-8`, input.tsx) and
           centring it inside makes the two cells the same size, so `items-end`
           has equal things to align.

           THE HEIGHT IS COPIED FROM THE PRIMITIVE, NOT CHOSEN. If `Input`'s
           compact density ever changes, this has to follow it — which is why
           the classes are written the same way round rather than as a bare
           `h-8`. It is the one place a call site restates them, and it is
           restating them to MATCH, not to override.

           THE LABEL STAYS LEFT-ALIGNED, deliberately. `Field` owns the label
           (and with it `RequiredScope`), so centring it would mean
           hand-rolling one — and two centred labels among six left-aligned
           ones reads as a mistake, not as a column. What the operator is
           looking at is the BOX not lining up, and that is what this fixes.

           THE APP'S OWN `Toggle`, NOT A RAW CHECKBOX (client 2026-09-04,
           "update the button ui" on this tick box and `Size Wise` beside it —
           the same ask, and the same fix, `Fabric Process`'s Group-by strip
           already had). `ariaLabel`, not `label`: the visible word is
           `Field`'s own header above it, and `Toggle`'s doc is explicit that
           a second one here would be the redundant "Pack — Yes" shape it was
           built to replace. */
        /* LIVE AGAIN, AND ONLY BECAUSE ITS PICKER SHIPPED IN THE SAME CHANGE.
           It was disabled earlier today: 0567 gave the flag meaning server-side
           while the control that ticks the colourways did not exist, so
           switching it on scoped the weight to an EMPTY set — the preview
           showed a figure, the save succeeded, and the server stored a refusal
           with a NULL `required_qty`. Re-enabling it alone would only have
           moved the operator from "cannot click" to "clicks, then cannot save".
           The pairing is the point: the toggle and the Assort Colour cell two
           columns along are one feature and must never ship apart. */
        <span className="flex h-9 items-center justify-center @2xl/editor:h-8">
        <Toggle
          ariaLabel="Assort Colour-Wise"
          checked={e.assort_color_wise}
          onChange={(next) => setEntryCell(e.key, { assort_color_wise: next })}
        />
        </span>
      ),
    },
    {
      /**
       * LEGACY'S "SIZE WISE" TOGGLE (client 2026-09-03: *"if the Size Wise
       * toggle is unchecked, the system applies a single, flat consumption
       * quantity across all sizes; if checked, the grid expands to display
       * size-specific rows"*).
       *
       * ON BY DEFAULT, which is what this tab has always done. Off is the
       * convenience — one figure typed once — and never the default: a planner
       * holding per-size CAD figures must not have to switch something on to
       * enter them.
       *
       * IT CHANGES WHAT IS ASKED, NEVER WHAT IS STORED. Unchecked, the grid
       * shows one row and every keystroke is written to EVERY size (see `set` in
       * `sizeColumns`), so the stored rows are identical to what the planner
       * would have typed five times. That is why this is a boolean on the entry
       * rather than a nullable `size_id` on the size table: a second storage
       * shape would need every downstream reader to learn about it.
       */
      header: "Size Wise",
      width: "4rem",
      align: "center",
      cell: (e) => (
        /* THE BOX IS CENTRED IN AN INPUT'S OWN HEIGHT (client 2026-09-04:
           the checkboxes must line up with the fields beside them).

           `FIELD_TRACK_32` carries `items-end`, so every cell on this row is
           bottom-aligned — which lines up eight 36px `<Input>`s perfectly and
           left a 16px checkbox sitting on their bottom edge, reading as
           dropped rather than aligned. Giving the box the SAME height the
           primitive gives an input (`h-9 @2xl/editor:h-8`, input.tsx) and
           centring it inside makes the two cells the same size, so `items-end`
           has equal things to align.

           THE HEIGHT IS COPIED FROM THE PRIMITIVE, NOT CHOSEN. If `Input`'s
           compact density ever changes, this has to follow it — which is why
           the classes are written the same way round rather than as a bare
           `h-8`. It is the one place a call site restates them, and it is
           restating them to MATCH, not to override.

           THE LABEL STAYS LEFT-ALIGNED, deliberately. `Field` owns the label
           (and with it `RequiredScope`), so centring it would mean
           hand-rolling one — and two centred labels among six left-aligned
           ones reads as a mistake, not as a column. What the operator is
           looking at is the BOX not lining up, and that is what this fixes.

           THE APP'S OWN `Toggle`, NOT A RAW CHECKBOX — same fix, same request,
           as `Compo Color wise` beside it; see that cell's own note. */
        <span className="flex h-9 items-center justify-center @2xl/editor:h-8">
        <Toggle
          ariaLabel="Size Wise"
          checked={e.size_wise}
          onChange={(next) => setEntryCell(e.key, { size_wise: next })}
        />
        </span>
      ),
    },
    {
      header: "EndBit Loss %",
      width: "5rem",
      align: "right",
      cell: (e) => (
        <Input
          className="text-right"
          inputMode="decimal"
          aria-label="EndBit Loss %"
          value={e.endbit_loss_pct}
          onChange={(ev) => setEntryCell(e.key, { endbit_loss_pct: ev.target.value })}
        />
      ),
    },
    /* GAUGE AND LOOP LENGTH ARE OFF THIS GRID (user 2026-10-30: "only for PO"). 0762 put
       them here for the knitter's PO to read; they are now typed on Raise PO's fabric
       row instead. The entry still round-trips `gauge_id` / `loop_length` untouched, so
       a value typed before today is kept and still seeds that PO row. */
    /* COMPONENT PROC. LOSS % IS OFF THIS GRID (client redesign, point 1: it
       "prevented confusion with the sequential fabric process losses
       configured in the next tab"). `wastage_pct` is UNCHANGED in the schema
       and still one of `requiredKg`'s two compounding factors alongside
       EndBit Loss % — this hides the column, it does not zero the value.
       Existing rows keep whatever they were saved with; there is currently
       no other screen this session's work wires up to set it going forward,
       so a NEW entry's wastage_pct simply stays at its stored default until
       the Fabric Process tab (or a client decision) gives it a home. */
    {
      header: "Components",
      width: "4.5rem",
      align: "center",
      /* LEGACY'S [Click], opening the panel list this weight covers. The COUNT
         rides on it because a cell reading only "Click" says nothing about
         whether it has been answered — the one fact the old `[Fabrics 2/3]`
         button carried, kept where it still earns its place. */
      cell: (e) => (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full"
          /**
           * `data-row-open` — THE LAST CELL OF THE TOP ROW IS A CELL, NOT
           * CHROME (client 2026-09-08: Tab must reach "Components / Click" and
           * then go straight on into the consumption table).
           *
           * IT WAS MOUSE-ONLY, and this file has paid for that exact shape
           * before: the Fabric Lines [Detail] button ~1,300 lines down carries
           * the same marker for the same reason, and Combos ▸ Structure Details
           * was mouse-only until it got one (client 2026-08-19, screenshot 2358:
           * "that tab navigation is not moving to the details button, why").
           * Tab lands on FIELDS — `isFieldLike` / `ROW_FIELDS` — and a `<Button>`
           * is not one, so the only door to "which panels are cut from this
           * cloth" could not be opened from the keyboard at all. That is the one
           * thing the marker is for: a button that OPENS something the keyboard
           * cannot otherwise reach, never a button that is merely convenient.
           *
           * A MARKER, NEVER A HANDLER. `ROW_FIELDS` counts `[data-row-open]`, so
           * this joins ALL THREE movement keys at once — Tab, Enter and ← → —
           * which is what AGENTS.md means by one definition: a cell Tab stopped
           * on that the arrows stepped over is literally the 2026-08-01 bug. A
           * local keydown here would instead REPLACE the contract on this
           * surface, because the provider bails on `defaultPrevented`.
           *
           * ## AND IT IS WHAT JOINS THE TOP ROW TO THE SIZES GRID
           *
           * With the button on the row's axis the rest of the sequence needs no
           * code, and that is the point rather than a happy accident: this whole
           * pane is ONE `data-grid-row` (`renderMobileRow` below is the entry's
           * row body), and `tabAlongRow` walks a row through `tabFieldsIn` —
           * every field in the row in DOM order, the row's own cells first and
           * then the panel beneath. So Fabric ▸ Type ▸ Calculated ▸ the two
           * toggles ▸ EndBit Loss % ▸ here ▸ the first size row's Finish Dia is
           * one flat walk, and Shift+Tab comes back the same way.
           *
           * NOT ON `Assort Color` BESIDE IT, deliberately. That button is
           * permanently `disabled` (its sub-detail is not built), `ROW_FIELDS`
           * excludes `[disabled]`, and a marker there would be this file's own
           * "an ellipsis is a promise that the rest is reachable" failure one
           * shape along — a Tab stop that opens nothing. It joins the axis on
           * the day it opens something.
           */
          data-row-open
          /* THE COUNT IS THE VISIBLE LABEL AND SAYS NOTHING ON ITS OWN — "2", or
             "Click". Now that a keyboard lands here, the cell has to announce
             what it opens; the header band above it is hand-rolled text (see
             `renderMobileRow`), so nothing associates it programmatically. Same
             reason `Toggle` takes `ariaLabel` in a grid cell. */
          aria-label={
            e.panels.length
              ? `Components — ${e.panels.length} chosen`
              : "Components — none chosen"
          }
          /* Captures the button's own rect so the sheet scales out of THIS
             button — `currentTarget`, not `target`: the click can land on the
             text node inside it. Same call `garment-order-screen.tsx` makes
             for Style ▸ Process. */
          onClick={(ev) => {
            setComponentsOrigin(ev.currentTarget.getBoundingClientRect());
            setComponentsFor(e.key);
          }}
        >
          {e.panels.length ? String(e.panels.length) : "Click"}
        </Button>
      ),
    },
    {
      header: "Assort Color",
      width: "4.5rem",
      align: "center",
      /* BUILT 2026-09-16, replacing the "not built yet" placeholder that stood
         here since 0491. What unblocked it was not a legacy screenshot but
         0567 deciding the GRAIN: an entry's weight is scoped to a SET of the
         order's own colourways. That is the thing a screenshot could not have
         told us, and inventing it was the failure the placeholder existed to
         avoid.

         DISABLED WHILE THE TOGGLE IS OFF, because off means "every colourway"
         and a ticked set would then be stored and never read — a control that
         silently does nothing is what 0494 left us on the toggle itself. The
         reason hangs on the WRAPPING SPAN, never on the button: a browser
         dispatches no pointer events to a disabled control, so a title there is
         unreachable in exactly the state it was written for. */
      cell: (e) => (
        <span
          className="block"
          title={
            e.assort_color_wise
              ? undefined
              : "Switch Assort Colour-Wise on to choose the colourways this weight is for. Off already means every colourway."
          }
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full"
            disabled={!e.assort_color_wise}
            aria-label={
              e.combos.length
                ? `Assort Colour — ${e.combos.length} chosen`
                : "Assort Colour — none chosen"
            }
            onClick={(ev) => {
              setAssortOrigin(ev.currentTarget.getBoundingClientRect());
              setAssortFor(e.key);
            }}
          >
            {e.combos.length ? String(e.combos.length) : "Click"}
          </Button>
        </span>
      ),
    },
    /* THE "Widths" BUTTON IS GONE (client redesign, point 1: "completely
       removed"), and with it the sub-sheet it opened — `widthsFor`,
       `widthsOrigin`, `widthsForEntry` and the Sheet render all removed.
       This DOES throw away a real, just-shipped entry point for two fields
       (`purchase_width`, `finished_width` on `ManualSizeRow`) — the client's
       spec is explicit that this is intended, so the schema and the fields
       are left as-is (harmless, just unreachable from this screen) rather
       than migrated away, in case a future screen needs to read them.

       FABRIC TYPE IS ALSO GONE (point 1: "coloration rules … do not affect
       manual piece-weight entries"). `fabricTypeOf` stays imported — it is
       still read by the Fabric Lines grid, the Save gate, `problems` and the
       yarn-dyed mandatory check, none of which lived on this array. */
  ];

  /** The entry whose Components sheet is open, resolved from the key. Null when
   *  the key names a row a later edit removed — the sheet then closes itself
   *  rather than rendering against nothing. */
  const assortForEntry = assortFor
    ? (entries.find((e) => e.key === assortFor) ?? null)
    : null;

  const componentsForEntry = componentsFor
    ? (entries.find((e) => e.key === componentsFor) ?? null)
    : null;

  /**
   * MANUAL ENTRY FIELD SIZES, THE SAME SHAPE `FIELD_SIZES` GIVES THE
   * COMPONENTS TAB'S RAIL (client 2026-09-03, approved from an artifact:
   * "same like material bom tab layout, size, color everything ...
   * customized it first plan with artifact then can implement it").
   *
   * FABRIC ALONE TOOK `md` AT FIRST: it is the row's one `RecordPicker`, and
   * a fabric's own name is the longest value on the row. Two more joined it
   * 2026-09-04, both for the same reason and both single, unbreakable words
   * with no space to wrap on — `xs` (2/32, ~60px in the rail-reduced detail
   * pane) is enough room for "Gsm" or "Widths" and not enough for these:
   * **`Calculated`** (10 letters, the Select's own label) and
   * **`Components`** (10 letters, the [Click] button's). Screenshot 2694
   * showed exactly this — "Components" running into "Assort Color" beside
   * it with no gap. `MeasurementUnit` had the same defect and is fixed the
   * other way, with a `cardLabel` (see that column) rather than a wider
   * span, because its FULL word is legacy's own and has to survive
   * somewhere on screen; `Calculated` and `Components` are this screen's
   * own wording, free to just take more room instead.
   *
   * 4 (Fabric) + 3 + 3 (Calculated, Components) + 11x2 (everything else) =
   * 32 exactly — still the one compact row the artifact confirmed, now
   * sized by what each label actually needs rather than a flat guess.
   */
  /**
   * THE TOP ROW'S WIDTH PER FIELD, IN STATIC CLASSES (client 2026-09-04: one
   * neat horizontal row, labels on one line).
   *
   * IT REPLACES `MANUAL_FIELD_SIZES`, which held `FieldSize` spans for this
   * same row. A span is a `col-span-*` class and says what a field is worth on
   * the 32-column track; this row is a flex line now, where a `col-span-*` is
   * inert, so the old lookup could not have worked and was deleted rather than
   * left standing as a table nothing reads.
   *
   * `SIZE_FIELD_SIZES` BELOW IS NOT THE SAME THING AND STAYS. The size grid's
   * `renderMobileRow` is still a `FieldGrid cols={32}`, so spans are still the
   * right vocabulary there. Two layouts on one screen, two vocabularies —
   * which is why this is a new constant rather than an edit to that one.
   *
   * STATIC STRINGS, NEVER `w-[${c.width}]`. The columns already declare a
   * `width` for the table, and interpolating it here would compile to no CSS
   * at all — Tailwind v4 scans source TEXT (the trap `FIELD_TRACK` and
   * `railWidthPx` both record). These are the same figures rounded to the
   * scale: 9rem → `w-36`, 6rem → `w-24`, 4rem → `w-20`.
   *
   * `Compo Color wise` IS THE ONE THAT IS NOT ITS COLUMN'S WIDTH. Its column
   * is 4.5rem, sized for a centred checkbox under a wrapped two-line heading;
   * with the label held to ONE line it is the longest string on the row, so
   * it gets a width of its own rather than inheriting the column's, and the
   * row stays honest. A nowrap label in a box narrower than itself does not
   * wrap — it overflows, which is the failure this number exists to avoid.
   *
   * IT WAS `Assort Color wise` UNTIL 2026-09-16 (client rename, alongside
   * Components ▸ `Assort Color` → `Compo Color`). `MANUAL_FIELD_W` (now `MANUAL_TRACK`) IS KEYED BY
   * THE HEADER STRING, so the key had to move with the word or the column
   * silently loses its width and overflows again — the failure the paragraph
   * below is an account of. The mentions further down keep the OLD word where
   * they are recounting that defect; they are this same column.
   *
   * `Type` IS THE SAME FAILURE ON THE CONTROL SIDE, NOT THE LABEL (client
   * 2026-09-04: "Roll form ... value need to display, no wits hided"). The
   * label "Roll form" fits `w-32` easily; the SELECT beside it holds the
   * value, and "Open Width" (`WIDTH_FORM_OPTIONS`) plus the control's own
   * padding and chevron does not fit in 96px — it was the control's text
   * getting clipped, not the label wrapping. `w-32` gives the longer option
   * room without reaching for the row's own budget.
   *
   * ## FIVE OF THESE WERE MEASURED AGAINST THE WRONG FONT (found 2026-09-09,
   * ## operator: "the title look messed to the table lables")
   *
   * The note above sized `Assort Color wise` at "~105px at `text-xs`" — but
   * the header band never renders `text-xs`. It renders `GRID_HEADER_TEXT`
   * (`child-grid.tsx`): `font-bold uppercase tracking-[0.06em]`, the SAME
   * constant `ChildGrid`'s own `<th>` uses, deliberately, so this bar's header
   * reads as the same kind of heading (see the note on the two-band bar
   * above). Bold, uppercase and letter-spaced text is measurably wider per
   * character than the plain lowercase `text-xs` the estimate assumed, and
   * `shrink-0` on a fixed-`w-*` flex child does not stop that difference from
   * mattering — the box stays at its declared width regardless of its
   * content, so text wider than the box does not grow the box or wrap it, it
   * overflows and visually bleeds into the next column's border and text.
   * That is what "Assort Color wise" overlapping "Size Wise" was: not a
   * z-index or positioning bug, a plain width shortfall on five of the eight
   * columns (`Calculated`, `Compo Color wise`, `Size Wise`, `EndBit Loss %`,
   * `Components`, `Assort Color` — everything sized off the old estimate
   * rather than off `Type`'s, which measured its own control instead and
   * happened to be wide enough by coincidence). Re-measured against the real
   * font below; the LABELS THEMSELVES ARE UNCHANGED — this is a width fix,
   * not a wording one.
   *
   * ## AND THE KEY FELL BEHIND THE RENAME A SECOND TIME (2026-09-17)
   *
   * The column's header became `Assort Colour-Wise` on 2026-09-16 (see the
   * column), but this table still said `Compo Color wise` — so the lookup
   * missed, the box fell back to `w-24`, and "ASSORT COLOUR-WISE" ran into
   * "SIZE WISE" again: the exact failure the rename paragraph above warns
   * of. Re-measured at `GRID_HEADER_TEXT` (12.5px bold uppercase, ~9.5px a
   * character, plus `px-2`): `ASSORT COLOUR-WISE` ~187px → `w-48`;
   * `SIZE WISE` ~102px, over `w-24`'s 96 → `w-28`; `ASSORT COLOR` ~130px,
   * over `w-32`'s 128 → `w-36`.
   *
   * EACH WIDTH IS ALSO A `min-w-*` OF THE SAME SIZE (client 2026-09-17).
   * `shrink-0` already stops the flex row squeezing a cell. The `min-w-*`
   * spells that floor out in the class itself, so a cell keeps its width even
   * if the `shrink-0` beside it is ever removed. Keep the two numbers equal:
   * a `min-w` wider than its `w` quietly becomes the real width.
   */
  /*
   * ## FIT THE PANE, NO SIDEWAYS SCROLL (operator, 2026-09-17, later the same
   * ## day: "eliminate the horizontal scrollbar … fit all columns from the
   * ## FABRIC dropdown to the ✕ within the visible screen width")
   *
   * THIS REVERSES THE MORNING'S "ONE LINE, SCROLLED" and replaces the fixed
   * flex widths above with ONE CSS grid template both bands read. The fixed
   * widths summed to ~1124px with the ✕, wider than the detail pane on an
   * ordinary laptop, so the bar always scrolled.
   *
   * EACH TRACK IS `minmax(floor, share)`. The floor is the least the cell can
   * hold without clipping its CONTROL — "Open Width" and "Calculated" in a
   * compact Select with its chevron (~104px → 6.5rem), a fabric name in the
   * picker with its ✕ slot (8rem), "COMPONENTS" as one unbreakable header word
   * (~107px at `GRID_HEADER_TEXT` with `px-1.5` → 6.75rem). The share splits
   * whatever is left, so on a wide pane the columns grow in proportion and the
   * bar still ends at the card's right edge.
   *
   * THE FLOORS SUM TO 49.25rem (788px) with the ✕ track, and that is the width
   * below which the safety scroller in the render can still appear — a floor
   * is the point where shrinking further would clip a value, which is worse.
   *
   * THE TOGGLE AND SHORT-NUMBER HEADINGS MAY NOW WRAP, and that is the price
   * of the fit. "ASSORT COLOUR-WISE" alone is ~187px on one line against a
   * 36px switch; held nowrap it was the widest column on the row. Its floor is
   * sized for two lines ("ASSORT / COLOUR-WISE"), as are Size Wise, EndBit
   * Loss % and Assort Color. On a pane wide enough, the share gives them room
   * and they stay on one line as before; the header band aligns to the bottom,
   * so a wrapped heading never moves the control under it.
   *
   * KEYED BY HEADER, like the map it replaces — so the rename trap recorded
   * above still applies: rename a column, move its key. An unknown header
   * falls back to `minmax(6rem,1fr)`, which fits rather than overflows.
   */
  const MANUAL_TRACK: Record<string, string> = {
    Fabric: "minmax(8rem,2fr)",
    /* 2026-10-05 (client, screenshot 145735: "Assort Colour, EndBit Loss %,
       Assort Color … table oda maranchirukku"): the three headings were wider
       than their floors and were cut to "…". Each floor now holds its label
       on one line at the band's 12px bold sentence case plus the cell's 16px
       of inset — Assort Colour ~88px, EndBit Loss % ~90px, Assort Color
       ~80px. Type and Calculated give 0.5rem each back: their values ("Open
       Width", "Direct") fit 6rem. Floors now sum to 53.75rem, with
       Calculated fixed at 5.5rem (below). */
    /* FIXED, NOT `fr` (client 2026-10-05: "roll form and calculate field
       compact tight"). Both hold a short fixed vocabulary — Roll form "Open
       Width" / "Tubular", Calculated "Direct" / "Calculated" — so a share of
       the spare width only padded them; it now goes to Fabric and the rest.
       6rem holds "Open Width" + the cell inset; 5.5rem holds the
       "Calculated" heading at 12px bold. */
    Type: "6rem",
    Calculated: "5.5rem",
    "Assort Colour-Wise": "minmax(6.5rem,1fr)",
    "Size Wise": "minmax(4.5rem,0.8fr)",
    "EndBit Loss %": "minmax(6.5rem,0.9fr)",
    Components: "minmax(6.75rem,1.1fr)",
    "Assort Color": "minmax(6rem,0.9fr)",
  };
  /** The ✕ track — UNHEADED, the 20px hover chip plus the cell's insets
   *  (user 2026-10-12, `erp-row-hover-remove`: "ella table la irukka action
   *  field ayum eduthuttu"). It was a 4rem "Actions" column from 2026-10-03.
   *  The floors above sum to 53.75rem (2026-10-05; see the note on the three
   *  heading floors). */
  const MANUAL_REMOVE_TRACK = "1.75rem";
  const manualGridCols = (withRemove: boolean) =>
    [
      ...manualEntryColumns.map((c) => MANUAL_TRACK[c.header] ?? "minmax(6rem,1fr)"),
      ...(withRemove ? [MANUAL_REMOVE_TRACK] : []),
    ].join(" ");

  /**
   * THE SIZE GRID'S OWN FIELD SIZES — spans on the 32-column track, for the
   * defect screenshot 2694 showed: "TableWidth" ran into "Width" beside it
   * with no gap.
   *
   * THIS IS THE LAST OF THE PAIR. `MANUAL_FIELD_SIZES` stood beside it and
   * did the same job for the ENTRY row above; that row became a flex line on
   * 2026-09-04 (see `MANUAL_FIELD_W` (now `MANUAL_TRACK`)), where a `col-span-*` is inert, so its
   * lookup was deleted rather than left as a table nothing reads. The size
   * grid's own `renderMobileRow` is still a `FieldGrid cols={32}`, so this one
   * is live and the vocabulary is still the right one HERE.
   *
   * NO `cardLabel` HERE, UNLIKE `MeasurementUnit` ABOVE: every header in
   * `sizeColumns` is legacy's own band, verbatim, by explicit operator
   * instruction (2026-09-03, "same labels, same order … verbatim") — the
   * printed word cannot change, so the fix can only be the SPAN. `xs` (2/32)
   * is enough for a short single word ("Width", "Length", "Size") or two
   * short ones that wrap ("Cons Qty", "Cons Wt"); `sm` (3/32) goes to the
   * three unbreakable-or-long ones — `TableWidth` (one word, 10 letters),
   * `Length Tolerance` (its second word alone is 9), `Calculated Wt` (same
   * shape). 3x3 + 7x2 = 23 of 32, so the row still fits with room spare.
   */
  const SIZE_FIELD_SIZES: Record<string, FieldSize> = {
    TableWidth: "sm",
    "Length Tolerance": "sm",
    "Calculated Wt": "sm",
  };

  const manualStylePane = (styleRow: ManualStyleRow) => {
    const manualEntries = entriesForStyle(styleRow.style_ref_no);
    /**
     * THE "FAB RAIL" ADVISORY — named components this style declares for a
     * structure it ALREADY HAS AN ENTRY FOR, that no entry has claimed yet.
     *
     * ONLY STRUCTURES WITH AT LEAST ONE ENTRY, on purpose: a structure with no
     * entry at all is "no fabric named for this cloth yet", a bigger and
     * different gap than "this split isn't finished" — out of scope here, the
     * same way the per-entry problem below only speaks about entries that
     * exist.
     */
    const unallocatedNote = (() => {
      const structureIds = [
        ...new Set(manualEntries.map((e) => e.structure_id).filter((s): s is string => !!s)),
      ];
      const groups = structureIds
        .map((sid) => ({ structureId: sid, remainder: unallocatedComponentsFor(styleRow.style_ref_no, sid) }))
        .filter((g) => g.remainder.length > 0);
      if (groups.length === 0) return null;
      const multi = groups.length > 1;
      const parts = groups.map((g) => {
        /* NAMED WITH THEIR COORDINATE (0569) — "ALL BODY (TOP)". On a Set item
           the same component is remaining under one coordinate and covered
           under the other, and a bare "ALL BODY" there reads as a contradiction
           of the sheet the planner has just filled in. */
        const names = g.remainder.slice(0, 3).map((p) => panelLabelOf(p));
        const more = g.remainder.length > 3 ? ` and ${g.remainder.length - 3} more` : "";
        const label = `${names.join(", ")}${more}`;
        return multi ? `${label} (${structureById.get(g.structureId) ?? ""})` : label;
      });
      return `Not yet covered by any entry: ${parts.join("; ")}`;
    })();

    /**
     * COLOURWAYS THIS STYLE PLANS NOTHING FOR (client's "⚠ Unassigned Combos").
     *
     * THE RULE IS `unassignedCombos`', NOT THIS SCREEN'S, and that matters more
     * than it looks. It answers PER COMPONENT: a colourway planned for the body
     * and not the rib is a garment with no rib, and a document-level "is
     * CRANBERRY mentioned anywhere?" answers yes to exactly that garment. It
     * also treats one entry with the toggle OFF as covering every colourway of
     * its component, because that is what off means. Re-deriving either here
     * would be a second reading of the same toggle.
     *
     * SCOPED TO THIS STYLE'S ENTRIES AND THE SAME `comboOptions` THE PICKER
     * OFFERS. Warning about a colourway the operator cannot tick would be a
     * complaint with no control behind it.
     *
     * A WARNING, NEVER A SAVE GATE — the client asked for "a subtle warning
     * indicator", and a half-entered BOM is the ordinary state of one being
     * typed. The engine's refusals are for what cannot be COMPUTED; this is for
     * what has not been DECIDED, and blocking Save between a planner's first
     * row and their last is not the same service.
     */
    const unassignedNote = (() => {
      const missing = unassignedCombos(manualEntries.map(entryLike), comboOptions);
      return missing.length > 0 ? missing : null;
    })();

    /** The footer figure — see its own note where it renders. */
    const totalAvgGrams = (() => {
      const parts = manualEntries
        .map((e) => averageWeightKg(e.calc_mode, sizeInputsOf(e), gsmForStructure(e.structure_id)))
        .filter((v): v is number => v != null);
      return parts.length ? parts.reduce((a, b) => a + b, 0) * 1000 : null;
    })();
    return (
      <div className="space-y-4">
        {/* LEVEL 1 — THE STYLE (client 2026-09-03: "first row like same
            components tab, style reference no, style no, article no").

            THE SAME COMPONENT THE COMPONENTS TAB DRAWS, not a copy of its
            markup — `StyleIdentityBand`. "Like the Components tab" is a
            statement two screens have to keep true, and a second copy of it is
            a thing a reader would have to verify by eye every time either one
            changed.

            THIS REINSTATES WHAT 09-03 REMOVED, deliberately and narrowly. The
            meta line that stood here was PROSE restating the order ("Style No …
            · Article … · Pcs · Colours: BLUE") and the client had it cut from
            every tab top. This is legacy's labelled band, asked for by name a
            few hours later. A sentence describing the screen and a record
            header naming three stored values are not the same thing. */}
        {/* THE STYLE BAND AND THE PATTERN SHEET ACTIONS SHARE ONE ROW (client
            2026-10-05, screenshot 150450: "itha rendayum eduthu antha line kku
            mela vai"). "Pattern: Ready" and "Re-sync from Pattern Sheet" sat on
            a row of their own UNDER the band's hairline; they now stand at the
            right end of it, and the hairline (the band's `flex-1` filler) runs
            up to them. Without a Pattern Sheet for this style the band is
            alone and its line runs the full width, as before.

            THE RE-SYNC BUTTON THAT STOOD HERE IS GONE (user 2026-10-15:
            "without re-sync button automatically do") — the fill is automatic.
            The sheet's status stays, said and never used to refuse. */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <StyleIdentityBand
            className="min-w-0 flex-1"
            styleRefNo={styleRow.style_ref_no}
            identity={styleIdentityFor(styleRow.style_ref_no)}
            /* ARTICLE NO, THEN STYLE REF NO, DROPPED (client 2026-09-04, two
               messages on this exact band: first "Article No ... no need in
               header style listing, remove it", then "Style Ref No — this
               field also sno need remove it"). Now `omit={["ref", "article"]}`
               — the SAME omit the Components tab passes one caller up, so the
               two bands that were deliberately allowed to diverge have
               converged back to matching by coincidence of two separate asks,
               not because they were re-unified on purpose. Style No is the
               only field left on either band. */
            omit={["ref", "article"]}
          />
          {patternHasStyle(styleRow.style_ref_no) && (
            <div className="flex shrink-0 items-center gap-3">
              {(() => {
                const st = patternStatusOf(styleRow.style_ref_no);
                if (!st) return null;
                return st.value === "ready" ? (
                  <span className="text-xs text-muted-foreground">Pattern: Ready</span>
                ) : (
                  <span className="text-xs text-warning">
                    Pattern: {st.label} — not Ready yet
                  </span>
                );
              })()}
            </div>
          )}
        </div>

        {/* LEVEL 2 + LEVEL 3 — A MASTER-DETAIL PANE, THE COMPONENTS TAB'S OWN
            SHAPE (client 2026-09-03: "now we need to apply this rail ui
            layout for the manual tab customized it first plan with artifact
            then can implement it" — planned in an artifact, corrected twice
            ("the first two row show same single you updated its as two
            rows" -> a labelled divider; "row 1, row 2 as single row
            compacted" -> one row) and confirmed).

            ## WHY THE HAND-WRITTEN `<table>` COULD GO

            It used to say `ChildGrid` "has no row-detail slot in table
            mode", and that was true only of TABLE mode. `masterDetail`
            switches the grid to CARDS, where the open row's body is
            `renderMobileRow` — so the sizes hang under their fabric by being
            PART of that body, the same way Components' Colourways grid
            hangs under its panel. That is what lets the whole hand-rolled
            keyboard contract (`data-grid-body` + `gridKeyNav`,
            `data-grid-row`, `data-row-remove`, `data-row-add`, `Fragment`,
            the `onFocus`/`onClick` fold) go with it: `ChildGrid`'s own
            `mdListKeyNav` and its roving-tabindex rail already carry all of
            that, for free, the same as it does for every other
            `masterDetail` grid in this file.

            ## THE RAIL SHOWS ONLY AT TWO ENTRIES, NOT ONE

            EVERY OTHER `masterDetail` GRID HIDES ITS RAIL AT ONE ROW
            (`mdActive`, `child-grid.tsx`: "a list of one is not a list",
            client 2026-08-20) — Components and Material BOM both open on a
            single plain card, no rail, exactly one blank line. Manual asked
            for the opposite the same day this rail shipped (client
            2026-09-04, "not yet updated ui" on a single-fabric BOM — they
            wanted the rail's SHAPE visible from the first fabric, not only
            once a second one exists): `railAlways` is the opt-out, and it
            is this call site's alone — nothing else in the app passes it,
            so Components and Material BOM are exactly as they were. */}
        <ChildGrid<ManualEntryRow>
          /* grid-caption: exempt -- the style band above names this grid,
             and it is the only grid at this level. */
          columns={manualEntryColumns}
          rows={manualEntries}
          forceCards
          flatRows
          /* `railCompact` AND `railBg` STAY UNSET — Material BOM's own
             `px-3 py-2` / tinted pane, and deliberately (client 2026-09-04,
             later than every note this block used to carry: "the size of the
             rail menu and color etc I need same" — i.e. as Material BOM's).
             This call site used to set all three to match Components'
             narrower rail; that match broke on 2026-09-04 when Components'
             own rail reverted to the same defaults — see its call site.

             `railWidthPx` IS THE ONE EXCEPTION, AND IT IS NEW (client
             2026-09-09: "the assort color went second row .. reduce that
             new fabric rail width, move the field again to the first row").
             The header-width fix above (`MANUAL_FIELD_W` (now `MANUAL_TRACK`), "the title look
             messed to the table lables") made the entry bar itself ~180px
             wider — it had to be, the old widths were undersized for
             `GRID_HEADER_TEXT` — and the bar plus the default 268px rail no
             longer both fit inside this section's (non-`wide`) 1440px pane
             at the operator's own screen width, so the last column wrapped
             to a second line. Narrowing the rail is what the operator asked
             for to buy that room back, over the alternatives: `wide` (1720px)
             would fix it too but widens the WHOLE tab including the rail and
             the style list for a problem that is really eight columns too
             wide for 268px of rail beside them; re-narrowing the header
             columns would undo the fix two turns ago and bring the overlap
             back. 180px still fits a truncated fabric name (`Truncated`
             already handles that) — it is the rail giving up room it was not
             using, not new clipping. This is a deliberate, narrow deviation
             from the 2026-09-04 "same as Material BOM" parity above, for
             this call site only; Components and Material BOM are untouched. */
          railWidthPx={180}
          /* THIN LIST + PANES THAT FIT — same as Accessories Plan (user 2026-12-02, plans v2). */
          railThin
          fitHeight="calc(100dvh - 15rem)"
          /* LOAD-BEARING, THE SAME WAY IT IS ON COMPONENTS. Every column in
             `manualEntryColumns` declares a `width` — it was written for the
             `<table>` this replaces — so without `fill` the card would hug
             that declared width and the detail pane would collapse to it. */
          fill
          foldRows
          masterDetail
          railAlways
          /* OPENS ON THE FIRST FABRIC RATHER THAN NOTHING — the LAST prop that
             still differed from Components' rail (client 2026-09-04: make the
             New fabric cards reference the Components module).

             It is the same fix, one tab along: Components took `defaultOpenKey`
             on 2026-09-04 because a rail with nothing selected reads as a list
             floating over an empty pane ("why the bottom looks so flying …
             default open first component with that table panel"), and this rail
             — now that `railAlways` makes it render from the first fabric —
             was in exactly that state on arrival.

             NOT A REVERSAL OF "A GRID OPENS WITH EVERYTHING FOLDED"
             (2026-08-19). That rule is about a data-entry grid's SECTIONS
             pre-expanding as noise on a document being edited; this is a
             navigation rail beside a detail pane, where list-then-detail
             opening on its first item is the ordinary case. `child-grid.tsx`'s
             own note on the prop carries the full argument. */
          defaultOpenKey={manualEntries[0]?.key ?? null}
          /* ALL / TO FILL / DONE (user 2026-12-02, v2 mock-up, "do") — Done is the green
             dot below, read by the same test; everything else is To fill. */
          railFilters={(() => {
            const done = (e: (typeof manualEntries)[number]) =>
              !!e.item_id &&
              manualProblem(entryLike(e), orderSizesFor(e.style_ref_no), gsmForStructure(e.structure_id)) === null &&
              !notOnAllocation(e);
            return [
              { key: "todo", label: "To fill", match: (e: (typeof manualEntries)[number]) => !done(e) },
              { key: "done", label: "Done", match: done },
            ];
          })()}
          /* THREE STATES, THE SAME READING `manualProblem` already gives the
             Save gate and the entry's own inline problem message: idle before
             a fabric is named, warn once one is named and `manualProblem`
             still finds something to ask for, ok once it returns null. One
             rule, read here instead of re-derived for the dot. */
          renderListItem={(e) => {
            const gsm = gsmForStructure(e.structure_id);
            const problem = e.item_id
              ? manualProblem(entryLike(e), orderSizesFor(e.style_ref_no), gsm)
              : null;
            // A fabric Fabric Allocation no longer names is never "ok" (`notOnAllocation`).
            const state = !e.item_id ? "idle" : problem === null && !notOnAllocation(e) ? "ok" : "warn";
            const subtitle = [entryKnitType(e), gsm != null ? `${fmtNumber(gsm)} GSM` : ""]
              .filter(Boolean)
              .join(" · ");
            return (
              /* `gap-2.5` AND `text-[12.5px] font-medium` — MATERIAL BOM'S OWN
                 SCALE, restored (client 2026-09-04, later the same day: "the
                 size of the rail menu and color etc I need same" — as Material
                 BOM's). This rail briefly matched Components' tighter
                 `gap-1.5`/`text-xs font-semibold`, tuned FOR the 180px width
                 both rails carried at the time; now that width, the padding
                 and the tint are all back to the primitive's defaults (see the
                 note above `railAlways`), the compensation those two classes
                 were buying no longer applies. */
              /* `min-h-7` INSTEAD OF A BLANK RESERVED LINE (client 2026-09-04:
                 the dot and text "look shifted toward the top/left edge ...
                 make sure the vertical alignment and internal padding are
                 balanced").

                 THE HEIGHT FIX AND THE CENTRING FIX ARE ONE PROBLEM, and the
                 first attempt bought one with the other. Cards had to stop
                 differing in height when a subtitle was absent, so the subtitle
                 rendered a non-breaking space when empty — right height, wrong
                 content: the visible line became the TOP of a two-line block
                 with blank space beneath it, and `items-center` then centred the
                 dot against the whole block, i.e. BELOW the title it belongs to.
                 Reserving space is not the same as filling it.

                 A MINIMUM HEIGHT ON THE ROW ANSWERS BOTH. 28px is close to the
                 two-line stack this rail draws when a subtitle exists —
                 `text-[12.5px]` over `text-[10px]`, both `leading-tight`
                 (1.25). A card WITH a subtitle fills it; a card without holds
                 the same box and `items-center` centres the one line it has.
                 Same height either way, content centred in both — which the
                 reserved blank line could not do.

                 STATIC, NOT COMPUTED: `min-h-7` is a class Tailwind can see. A
                 `min-h-[…]` built from the two font sizes would compile to no
                 CSS at all, the trap `FIELD_TRACK` and `railWidthPx` record. */
              <div className="flex min-h-7 items-center gap-2.5">
                <span
                  className={cn(
                    "h-1.5 w-1.5 shrink-0 rounded-full",
                    state === "ok" && "bg-success",
                    state === "warn" && "bg-warning",
                    state === "idle" && "bg-border-strong opacity-50",
                  )}
                />
                <span className="min-w-0 flex-1">
                  <Truncated className="block text-[12.5px] font-medium leading-tight text-foreground">
                    {entryFabricRow(e)?.name || "New fabric"}
                  </Truncated>
                  {(e.item_id || subtitle) && (
                    <span className="flex min-w-0 items-center gap-1.5">
                      {/* SAMPLE / TYPED (0955, user 2026-12-02 v2) — only once a fabric is named. */}
                      {e.item_id && <SourceTag sample={e.from_sample} />}
                      {subtitle && (
                        <Truncated className="block min-w-0 text-[10px] leading-tight text-muted-foreground">
                          {subtitle}
                        </Truncated>
                      )}
                    </span>
                  )}
                </span>
              </div>
            );
          }}
          /* SAME CONTENT, THE FOLDED SHAPE — what a single-fabric style
             shows, required by `foldRows`. */
          renderFoldedRow={(e) => (
            <span className="text-sm font-medium">{entryFabricRow(e)?.name || "New fabric"}</span>
          )}
          /* THE GRID DRAWS NO ✕ OF ITS OWN (client 2026-09-17). Its corner
             chip hung `absolute` at the pane's top-right, so it lined up with
             nothing in the entry bar. The ✕ is now the bar's own last cell
             (see "THE ✕ COLUMN" below), where the body band's `items-center`
             centres it on the inputs. `hideRemove` also drops the `pr-10`
             gutter that was reserved for the floating chip. */
          hideRemove
          /* THE DETAIL PANE, AND `renderMobileRow` IS THE ROW BODY BELOW
             `masterDetail`'s breakpoint TOO — one definition. */
          renderMobileRow={(e) => (
            /* NO LEADING SPACER (operator report, 2026-09-04: "rail start and
               the fab table start is uneven … make it equal").

               THE SPACER USED TO SIT HERE — an empty `h-1` div, first child
               of this `space-y-3`, whose only job was to push the real
               content down clear of the ✕. It bought clearance the CARD no
               longer needs: the ✕ is `child-grid.tsx`'s own `cornerRemove`
               button, absolutely positioned `right-1` against the FULL
               pane-width row wrapper, and the fabric card below is `w-fit`
               and sits on the LEFT of that wrapper — the two no longer share
               any horizontal space to collide over, however far down the
               spacer pushed the card. (Since 2026-09-17 the grid draws no
               corner ✕ here at all — see `hideRemove` above — so there is
               nothing left for a spacer to clear.)

               THE REMAINING 8px WAS A PRIMITIVE BUG, FIXED THERE, NOT HERE
               (operator: "which is global issue need to fix it global").
               Removing the spacer alone still left the card 8px below the
               rail: that row wrapper's own `space-y-2` was giving the card a
               spurious `margin-top` because the ✕ button — `absolute`, out of
               flow — still counted as a DOM sibling for `:not(:first-child)`.
               Every `cornerRemove` row in the app carried the same 8px, not
               only this one; a local `-mt-2` here would have papered over one
               symptom of it. `child-grid.tsx` now renders that button AFTER
               its row's content instead of before, which removes the margin
               at its source — see the comment there. This file needed no
               compensation once that landed. */
            <div className="space-y-3">
              {/* ONE COMPACT ROW — the artifact's confirmed shape ("row 1, row
                 2 as single row compacted"), and since 2026-09-04 a real flex
                 line rather than the 32-column track, sized per field by
                 `MANUAL_FIELD_W` (now `MANUAL_TRACK`).

                 THE TRACK COULD NOT KEEP THE LABELS ON ONE LINE, which is what
                 the client asked for. `FIELD_TRACK_32` gives each field a
                 fixed share of 32 columns and lets a long heading wrap inside
                 it — `items-end` then keeps the CONTROLS level, but the row
                 grows to the tallest label and "Assort Color wise" sits over
                 two lines. A flex line sizes each field to what it holds, so
                 one nowrap line is representable at all.

                 IN A FRAME OF ITS OWN (client 2026-09-04: enclose the top row
                 of fields in a card). The pane held three things — this row,
                 the Sizes grid and a refusal line — and only the MIDDLE one
                 was boxed, so eight controls floated above a framed table and
                 read as loose chrome rather than as this fabric's own answers.

                 IT IS `DetailSection`'s CARD WITHOUT `DetailSection`'s LABEL,
                 and both halves are deliberate. The border, radius and padding
                 are copied from that component (`rounded-lg border
                 border-border`, `p-2.5 @2xl/editor:p-2`) so this frame and
                 every boxed section in the app are the same object. The label
                 band is what is left out: `DetailSection` always renders one
                 (`min-h-5`), and a heading here is the redundancy the note
                 above already refuses — the rail names the fabric.

                 WHITE, NOT A TINT — AND THIS IS THE SECOND TIME (client
                 2026-09-04: "remove the blue background color behind the top
                 control bar ... clean and white to match the rest of the
                 form").

                 IT SHIPPED FILLED FOR ONE ROUND. The card was drawn with a
                 border and no ground, which is this file's own convention two
                 screens down ("NO FILL — the client's 2026-09-03 'just same
                 white color'"); a request for `bg-gray-50` put a fill on it,
                 and `bg-surface-muted` (#f1f3f5) is the app's nearest declared
                 token to that. It is a NEUTRAL grey, but it carries a faint
                 blue cast against pure white, which is what got reported as a
                 "blue background" — the same word used a turn earlier for the
                 focused-cell fill, and a different thing entirely.

                 SO THE RULE HOLDS AFTER ALL: the row tint went app-wide on
                 2026-08-18 ("no more that grey state in anywhere"), the rails
                 lost theirs on 2026-09-04, and this card is now the third
                 surface to be told the same thing. `bg-surface` is stated
                 explicitly rather than left to inherit, so the card cannot
                 pick up a ground from whatever it is nested in later.

                 IT IS A FLEX ROW AND NOT `FieldGrid cols={32}`, AND THIS
                 PARAGRAPH USED TO SAY THE OPPOSITE. It argued that a
                 hand-written `flex flex-wrap items-end` "would align this row
                 and nothing else, which is the drift the one-track rule exists
                 to prevent" — sound, and overtaken the same day: the 32-column
                 track gives every cell an equal share of the row, and these
                 eight are a Select, three checkboxes and a number, whose
                 LABELS are long where their controls are tiny. On that track
                 the labels wrapped to two lines. The flex row sizes each cell
                 to its own content instead (`MANUAL_FIELD_W` (now `MANUAL_TRACK`)), which is what
                 `whitespace-nowrap` below is holding to one line.

                 THE BASELINE RULE SURVIVES THE MOVE, which is the half that
                 mattered: `items-end` is stated here explicitly, doing exactly
                 what `FIELD_TRACK_32` carries it for — a label that does wrap
                 cannot drop its control below the row. So this is a row that
                 opted out of the track, not one that forgot it. */}
              {/* `w-fit` — THE BOX ENDS WHERE THE CONTROLS END (client
                  2026-09-04: "remove the extra empty space on the right").

                  IT WAS A BLOCK-LEVEL `flex`, so it took the pane's full width
                  and drew its border out to the right edge with nothing under
                  it — eight controls occupying maybe half the row and a framed
                  band of white after them, which reads as a field that failed
                  to render rather than as the end of the bar. Same complaint,
                  and the same shape, as the empty ✕ column on Fabric Lines the
                  same day.

                  `width: fit-content` IS SAFE WITH `flex-wrap`, and that pairing
                  is the whole reason this is `w-fit` rather than `inline-flex`.
                  `fit-content` resolves to max-content only while max-content
                  FITS — past that it falls back to the available width, so the
                  row still breaks to a second line on a narrow pane instead of
                  growing the sideways scroll the operator's rule 4 bans. It
                  needs no `max-w-full` for the same reason. `inline-flex` would
                  have done the shrink-wrap too and dragged inline-level
                  baseline alignment in with it, for nothing gained.

                  `p-2.5` MATCHES THE PARAGRAPH ABOVE, which has claimed
                  `DetailSection`'s padding since this card was built while the
                  class actually read `p-3` — the drift that note warns about,
                  sitting inside the note itself. The `@2xl/editor:p-2` half is
                  deliberately NOT copied: this bar renders inside the editor
                  container at almost every width it is seen, so taking that
                  step would make the padding p-2 nearly always and 2.5 the
                  exception — the opposite of what was asked for.

                  `gap-2 p-2` IS THE COMPONENTS TAB'S DENSITY, MEASURED FROM IT
                  (client 2026-09-04: *"in manual table same as components tab
                  … top table compact size, refer the components tab"*).

                  THE REFERENCE MOVED, WHICH IS WHY THIS IS THE SECOND PASS.
                  Components used to put its panel fields in a `FieldGrid` above
                  its table, and on 2026-09-04 it merged them INTO the table as
                  its first columns (`panelInRowColumns`) — so its top row is now
                  `ChildGrid`'s own table density: `<td className="px-1.5 py-1">`,
                  ~6px between one control and the next. `gap-3` (12px) and
                  `p-2.5` (10px) were asked for one instruction earlier, against
                  the looser thing Components was at the time.

                  THE FIELD WIDTHS ARE ALREADY IN RANGE and are deliberately not
                  touched: `MANUAL_FIELD_W` (now `MANUAL_TRACK`) runs w-20…w-36 (80—144px) against
                  Components' own 5rem—10rem columns (80—160px). The looseness was
                  never in the fields.

                  ## TWO BANDS, NOT A `Field` PER COLUMN (operator report,
                  2026-09-04: "the size row actually look as perfect but here
                  above fabric row see no more table look because label and
                  field merge in same box")

                  A `<Field label>` stacks its label ABOVE its control inside
                  ONE wrapper — correct for a form, and exactly what made this
                  bar read as eight little forms in a row rather than as a
                  table with the size grid below it: the size grid's header
                  band ("Size", "Finish Dia", …) and its body band are two
                  separate `<tr>`s, and this bar had no second band for the
                  border between them to fall on. Splitting the label out into
                  its own row is the only way to draw that line — `Field`'s API
                  has no way to put a label in one DOM row and its control in
                  another, so this bar stopped using `Field` and hand-rolls the
                  two bands with the same pieces `Field` uses internally
                  (`RequiredScope`), styled with `GRID_HEADER_TEXT` — the exact
                  constant `ChildGrid`'s own `<th>` uses — so the header band
                  reads as the SAME kind of heading as the size grid's, not a
                  second, differently-drawn one.

                  `overflow-hidden` ON THE OUTER BOX is what keeps the header
                  band's `bg-surface-muted` fill from squaring off the
                  `rounded-lg` corners the border draws — a filled band ignores
                  its ancestor's radius unless something clips it.

                  ## ONE LINE, SCROLLED — NOT WRAPPED (client 2026-09-17)

                  Both bands used to carry `flex-wrap`, in sync, so a narrow
                  pane broke the row onto a second line. The client asked for
                  the row from Fabric to the ✕ to stay on ONE line always, and
                  to scroll sideways when the pane is too narrow. This goes
                  against `raagam-screen-layout`'s "wrap, don't scroll" on
                  purpose, and only for this bar. So both bands are
                  `flex-nowrap` and the card is `w-max` inside an
                  `overflow-x-auto` scroller capped at `max-w-full`. The
                  detail pane's column is `minmax(0,1fr)` (`child-grid.tsx`),
                  so that cap really is the pane's width, and the ✕ is safe
                  in the row's own `pr-10` strip, outside the scroller.

                  The two bands still share `MANUAL_FIELD_W` (now `MANUAL_TRACK`) widths, so they
                  scroll as one block and a heading can never slide off the
                  control under it. `overflow-hidden` stays on the card, where
                  it still clips the header fill to the rounded corners. */}
              {/* FIT, NOT SCROLL (2026-09-17, second pass — see `MANUAL_TRACK`).
                  The card is `w-full` and the bands are one grid template, so
                  the bar ends at the pane's edge. `min-w-fit` + the scroller
                  are a SAFETY NET only: they engage below the tracks' summed
                  floors (788px), where shrinking further would clip values.
                  At any ordinary pane width no scrollbar is drawn. */}
              {/* ON A PHONE THE BAR STACKS (2026-09-24, 390px): the 788px of
                  track floors left a sideways scroller whose first heading was
                  clipped ("SSORT COLOUR-ISE"). Below `sm` the header band hides,
                  the body band is one column, and each cell prints its own
                  heading from `data-label` above its control. CSS only — the
                  controls are rendered ONCE, so focus order, ids and Ctrl+Del
                  are exactly the desktop ones. Nothing at 640px+ moves. */}
              {/* THE SPREADSHEET LOOK (user 2026-10-03, `erp-sheet-grid` on
                  Fabric BOM ▸ Manual). The bar is a two-band CSS grid, not a
                  `<table>`, so it takes the FLEX-LADDER marker `sheet-rows`
                  rather than `sheet`: `data-sheet-row="head"` / `data-sheet-row`
                  on the two bands draw the grey header, the vertical rule
                  between cells and the borderless fields with the blue / red
                  insets. So the bands' own `border-l` / `px-1.5` / `py-2` came
                  off, the card went square on the plain gridline colour, and the
                  ✕ column is headed "Actions" (`MANUAL_REMOVE_TRACK`, 4rem).
                  `data-sheet-stack` is the phone half — below `sm` the cells
                  stack, and globals.css drops the rule and the field bleed
                  there so each cell's own `data-label` heading stays clear. */}
              <div className="max-w-full overflow-x-auto">
              <div data-grid-style="sheet-rows" className="w-full min-w-fit overflow-hidden border border-border bg-surface max-sm:min-w-0">
                {/* THE HEADER BAND. Plain text, not a second `<Field>` — a
                    label has nothing to hold a cursor or a value, so it needs
                    none of what `Field` provides beyond the words themselves. */}
                <div
                  data-sheet-row="head"
                  className="grid bg-surface-muted max-sm:hidden"
                  style={{ gridTemplateColumns: manualGridCols(manualEntries.length > 1) }}
                >
                  {manualEntryColumns.map((c, ci) => (
                    <div
                      key={c.header + ci}
                      /* `flex items-end` so a heading that wraps grows UPWARD
                         and its last line stays on the band's baseline.
                         READS LIKE FABRIC ALLOCATION'S (client 2026-10-05,
                         screenshots 144235 · 145050): the same
                         `GRID_HEADER_TEXT` size, weight and colour, left-
                         aligned, with the case and tracking reset to sentence
                         case in globals.css (`[data-sheet-row="head"] > *`).
                         `text-xs` (12px), one step under the constant's
                         12.5px (client 2026-10-05: "heading text size konjam
                         kammi pannu") — `cn` is twMerge, so it replaces the
                         constant's size and keeps its weight and colour. The
                         size grid below takes the same via `headerClassName`. */
                      className={cn(
                        /* `!whitespace-normal !overflow-visible`: a heading
                           WRAPS to a second line rather than being cut to
                           "…" (client 2026-10-05, screenshot 145735). The
                           sheet-rows CSS sets one line + ellipsis on every
                           head cell, unlayered, so only an `!important`
                           utility outranks it. `items-end` keeps the last
                           line on the band's baseline. */
                        "flex min-w-0 items-end break-words leading-tight !whitespace-normal !overflow-visible",
                        GRID_HEADER_TEXT,
                        "text-xs",
                      )}
                    >
                      {c.cardLabel ?? c.header}
                    </div>
                  ))}
                  {manualEntries.length > 1 && (
                    /* The ✕ track's header cell — EMPTY since the Actions
                       heading went (2026-10-12). Kept so the band's tracks
                       still line up with the body's. */
                    <div aria-hidden />
                  )}
                </div>
                {/* THE BODY BAND — one control per column, `RequiredScope`
                    reset to `false` for every one exactly as the `Field` this
                    replaces did: it never passed `required` either, so this
                    is a like-for-like carry of that (already inert) default,
                    not a new declaration. `border-t` is the line the header
                    band's own `<tr>` would have drawn against the table's
                    body.

                    `py-2`, NOT `p-2` — HORIZONTAL PADDING LIVES ON THE CELLS,
                    NOT THE ROW. The header band's own container carries none
                    (its cells' `px-2` is the only horizontal space there), so
                    a `p-2` here would shift every body column 8px right of
                    the header it sits under — exactly the misalignment this
                    whole restructure exists to remove. Vertical breathing
                    room survives as `py-2`, which cannot desync anything
                    horizontal. */}
                <div
                  data-sheet-row
                  data-sheet-stack
                  className="grid items-center border-t border-border max-sm:grid-cols-1! max-sm:gap-y-2.5 max-sm:border-t-0"
                  style={{ gridTemplateColumns: manualGridCols(manualEntries.length > 1) }}
                >
                  {manualEntryColumns.map((c, ci) => (
                    <div
                      key={c.header + ci}
                      data-label={c.cardLabel ?? c.header}
                      /* `min-w-0` lets the control shrink to its track instead
                         of pushing the track wider than its floor. */
                      className={cn(
                        "min-w-0",
                        "max-sm:before:mb-1 max-sm:before:block max-sm:before:text-xs max-sm:before:font-semibold max-sm:before:uppercase max-sm:before:tracking-wide max-sm:before:text-muted-foreground max-sm:before:content-[attr(data-label)]",
                      )}
                    >
                      <RequiredScope required={false} label={c.cardLabel ?? c.header}>
                        {c.cell(e, ci)}
                      </RequiredScope>
                    </div>
                  ))}
                  {/* THE ✕ COLUMN (client 2026-09-17: "neatly positioned
                      inline with the rest of the row data"). It is this band's
                      last cell, so this band's `items-center` centres it on the
                      inputs. The shell is 52px (`w-13`): `pl-2` of breathing
                      room from the last field, a fixed 32px `h-8 w-8` box
                      holding the 28px chip, and `pr-3` so it never touches the
                      card's right border or the scroller's edge. No `border-l`:
                      this is an action gutter, not a data column.

                      `RowRemoveChip` is the grid's own chip, so `data-row-remove`
                      comes with it and Ctrl+Del still finds it inside the row.
                      `length > 1` is the grid's `keepOne` rule, which it can no
                      longer apply for us since it draws no ✕ here: the last
                      fabric cannot be removed. */}
                  {manualEntries.length > 1 && (
                    /* The hover ✕ (2026-10-12) — shown while the pointer is on
                       this band (`[data-sheet-row]`), as on every grid. */
                    <div className="flex items-center justify-center">
                      <RowHoverRemove label="Remove fabric" onClick={() => removeManualEntry(e)} />
                    </div>
                  )}
                </div>
              </div>
              </div>
              {/* THE ENTRY'S OWN PROBLEM, RIGHT UNDER ITS OWN FIELDS — moved
                 here from a single line at the foot of the whole style pane
                 (client 2026-09-04: "the warning message is floating in some
                 common place instead of rendering in that respective field
                 below ... this look orphaned").
                 THAT PANE-WIDE VERSION ONLY EVER SHOWED THE FIRST unanswered
                 entry across the whole style, once, below every entry's
                 fabrics and sizes tables — so on a style with several
                 fabrics it could read as complaining about the wrong one, or
                 sit a full scroll away from the field it actually named
                 ("Choose the fabric this weight is for", printed nowhere
                 near the empty Fabric picker). `manualProblem` is already
                 computed per entry — the rail's own dot, one call site up,
                 reads this same function — so this renders that computation's
                 sentence beside the fields it is about instead of pooling
                 every entry's answer into one line site-wide. */}
              {(() => {
                const problem = manualProblem(
                  entryLike(e),
                  orderSizesFor(e.style_ref_no),
                  gsmForStructure(e.structure_id),
                );
                return (
                  problem && (
                    <p className="mt-2 text-xs text-warning">{problem.refused}</p>
                  )
                );
              })()}
              {/* Not on Fabric Allocation — see `notOnAllocation`. Removing is
                  the planner's call, so it is offered, never done for them; it
                  also shows on the last fabric, where the row's own ✕ does not. */}
              {notOnAllocation(e) && (
                <p className="mt-2 text-xs text-warning">
                  ⚠ This fabric is not on Fabric Allocation — most likely it was picked there
                  and then changed. Remove it unless you still mean to allocate it.{" "}
                  <button
                    type="button"
                    className="font-medium text-primary underline-offset-2 hover:underline"
                    onClick={() => removeManualEntry(e)}
                  >
                    Remove this fabric
                  </button>
                </p>
              )}
              {/* LEVEL 3 — THE SIZES, still this fabric's own nested grid,
                 unchanged in content: only its container moved, from a
                 `<td colSpan>` spanning the whole pane to this card. */}
              {/* A SPREADSHEET GRID (user 2026-10-03, `erp-sheet-grid` on
                  Fabric BOM ▸ Manual). `sheet` draws the gridlines, grey header
                  and borderless in-cell inputs; the computed figures (Length,
                  Calculated Wt, Cons Wt) keep the sheet's text inset. `fill`
                  because this sits two rails deep — style, then fabric — so the
                  pane can be narrower than the columns' 47.5rem, and `sheet`
                  alone would let the table run past it instead of shrinking. No
                  "Actions": the rows are the order's sizes (`hideRemove`). */}
              {/* NO `data-grid-fit="fill"` ANY MORE (client 2026-10-05,
                  screenshot 144344: "text field ku set aagaramari compact").
                  `fill` made the table 100% of the pane with `auto` layout, so
                  every column was stretched — Cons Wt "266" in a ~300px cell —
                  and the declared widths in `sizeColumns` meant nothing. Every
                  column declares a width, so without `fill` the table hugs
                  (`table-fixed`, the erp-sheet-grid form) and each column is
                  as wide as its value. THE TRADE `fill` was bought for: a pane
                  narrower than the visible columns now runs the table past
                  it instead of squeezing — the four-column default is ~24rem,
                  far inside even the rail-reduced detail pane. */}
              <div data-grid-style="sheet" data-grid-cells="flat" className="[&_table]:table-fixed">
              <ChildGrid<ManualDisplayRow>
                /* grid-caption: exempt -- the fabric card above is the
                   caption; a second heading here would name the same thing
                   twice. */
                columns={sizeColumns(e)}
                /* ONE ROW WHEN "SIZE WISE" IS OFF — the planner answers once
                   for the whole run and `set` fans the figure out to every
                   size. The FIRST row is the one shown rather than a
                   synthetic "all sizes" row, so the cells it renders are
                   real stored cells and `setSizeCell` needs no second
                   addressing mode. */
                rows={e.size_wise ? manualSizeRows(e) : manualSizeRows(e).slice(0, 1)}
                /* The rows are the ORDER's sizes — no "+ Add", no ✕, and
                   `hideRemove` rather than `lockExisting` because they are
                   re-derived on every render. */
                hideAdd
                hideRemove
                onAdd={() => false}
                onRemove={() => {}}
                /* NO `tableFrom` OVERRIDE ANY MORE — dropped 2026-09-04, the
                   same call Components' Colourways grid already made for the
                   same reason (see its own note). This grid's old `"5xl"`
                   (1024px) was set when it had the WHOLE pane to itself; now
                   it renders inside the rail-reduced detail column, which
                   never reaches 1024 on the client's own screen, so the
                   table never switched back on and every size stacked as a
                   card repeating "Size", "TableWidth" … on every row
                   (client: "it should came inside the table, the column
                   header only have the label, like size etc"). Falling
                   through to the primitive's default `@lg` (512px) is well
                   inside what the detail pane has even after 268px goes to
                   the rail — this grid's own declared widths sum to 47.5rem
                   (760px), so the table fits with room spare rather than
                   scrolling sideways.

                   NO `centerHeaders` (client 2026-10-05, screenshot 145050):
                   the headings read like Fabric Allocation's — sentence case,
                   bold, LEFT-aligned over their values. `text-xs` matches the
                   entry band's headings above (one step under 12.5px). */
                headerClassName="text-xs"
                /* THE FALLBACK, NOT THE NORMAL PATH ANY MORE — for whatever
                   narrower surface still lands below `@lg`. ONE COMPACT ROW,
                   sized by `SIZE_FIELD_SIZES` after a flat `xs` overlapped
                   three of its own labels — see that constant's note. */
                renderMobileRow={(row) => (
                  <FieldGrid cols={32}>
                    {sizeColumns(e).map((c, ci) => (
                      <Field
                        key={ci}
                        label={c.header}
                        required={c.required}
                        size={SIZE_FIELD_SIZES[c.header] ?? "xs"}
                      >
                        {c.cell(row, ci)}
                      </Field>
                    ))}
                  </FieldGrid>
                )}
              />
              </div>
              {manualSizeRows(e).length === 0 && (
                <p className="mt-2 text-xs text-muted-foreground">
                  {orderSizesRefusal(e.style_ref_no)
                    ? `No sizes can be shown: ${orderSizesRefusal(e.style_ref_no)}. Fix it on Orders ▸ Order Management ▸ Order Entry.`
                    : "This style states no sizes yet — size quantities are entered on Orders ▸ Order Management ▸ Order Entry, under Approval Qty."}
                </p>
              )}
            </div>
          )}
          onAdd={() =>
            mutEntries((xs) => [...xs, blankManualEntry(newKey(), styleRow.style_ref_no)])
          }
          onRemove={removeManualEntry}
          /* "+ Add fabric" GOES IN THE RAIL, under the fabrics it adds to
             (client 2026-09-04: the button below the list items, matching
             Components').

             THE LAST PROP THIS RAIL WAS MISSING at the time: it already took
             `railAlways` — while its Add still rendered at the foot of the
             whole grid, a pane's width away from the list it grows. Components
             took `railAdd` when the prop was written; this call site did not,
             and that difference is the entire reason the two rails read
             differently. `railCompact`/`railBg` were also both rails' at that
             point and are gone from both now — see the note above
             `railAlways`. `railWidthPx` was too, until 2026-09-09, when this
             call site alone took it back for a header-width fix — see the
             note above it.

             `w-full px-3` MATCHES COMPONENTS' OWN `addClassName`, verbatim now
             that neither rail runs `railCompact`: full width so the button is
             the foot of the pane rather than a pill floating in a column it
             does not fill, and `px-3` to sit on the same left edge as the
             entries above it (the primitive's default padding). Nothing here
             sets a colour, a height or a radius — the button is `ChildGrid`'s
             own `variant="outline" size="sm"`, which is what the raagam skin
             paints green, so "matching" is achieved by passing the same props
             rather than by restating the result. */
          railAdd
          addClassName="w-full justify-start px-3"
          addLabel="+ Add fabric"
        />
        {/* THE "FAB RAIL" ADVISORY — a STYLE-level note, deliberately still
            here rather than beside one entry: it names components no entry
            has claimed AT ALL, so there is no single field it could sit
            under. Compare the entry's OWN problem, now rendered inside its
            own card below (`renderMobileRow`) instead of once here — see
            that card's note for why the two were split. */}
        {unallocatedNote && <p className="text-xs text-warning">{unallocatedNote}</p>}
        {/* The colourway half of the same "not yet decided" band — `⚠` is this
            module's own warning glyph (the reports sheet marks refusals with
            it). Named in the ORDER'S order, which is the one the operator reads
            them in everywhere else; never alphabetical and never the order the
            entries happen to be in. */}
        {unassignedNote && (
          <p className="text-xs text-warning">
            ⚠ Unassigned Combos: {unassignedNote.join(", ")}
          </p>
        )}
        {/* TOTAL AVG WT — WHAT ONE GARMENT OF THIS STYLE WEIGHS (client
            2026-09-16). Each entry contributes its OWN average over the sizes
            it has weights for, and those are summed: "Total" is across
            components, "Avg" is over sizes. Not a mean of means over one
            component — a cuff and a body are different parts of one garment,
            not two samples of the same thing.

            PER STYLE, not per document. A garment is of one style, so summing
            every entry on a multi-style BOM would report a garment carrying
            another style's sleeves. `manualEntries` is already scoped by
            `entriesForStyle`.

            GRAMS, because the grid above it is in grams (`Cons Wt`) and a
            footer in different units from the column it totals is read wrong
            before it is read carefully. `averageWeightKg` answers in kg
            because the requirement engine does (0562); the x1000 is display.

            HIDDEN UNTIL THERE IS AN ANSWER — see `averageWeightKg`'s null. */}
        {totalAvgGrams != null && (
          <div className="flex items-baseline justify-end gap-3 border-t border-border pt-2">
            <span className="text-xs uppercase tracking-wide text-muted-foreground">
              Total Avg Wt
            </span>
            <span className="text-sm font-medium tabular-nums">
              {fmtNumber(totalAvgGrams)} g
            </span>
          </div>
        )}
      </div>
    );
  };


  /* MIXING FOLLOWS THE FABRIC'S TYPE (client 2026-12-02: "Solid hides the Mixing Details;
     Yarn Dyed and Melange show it" — then, the same day, "Mixing Uom · No Of Colors ·
     Detail … hide it in the UI dynamically, based on the type").
     - A row: a Solid fabric leaves all three cells EMPTY (Detail says "Solid"). Any other
       type — Yarn Dyed, Melange, Printed, a blank type — keeps them.
     - The table: while NO named fabric needs them, the three columns go altogether, the
       way the Process columns go while no fabric is combo-wise (`shownRouteColumns`).
     - NEVER STRANDS DATA: a Solid row that already holds a Mixing Uom, a colour count or
       mixing on any repeat keeps its controls, so what was typed stays reachable. */
  const isSolidFabric = (itemId: string | null) =>
    !!itemId && fabricTypeOf(itemId).trim().toLowerCase() === "solid";
  const holdsMixing = (r: LineRow) => {
    if (r.mixing_uom_id || r.no_of_colors != null) return true;
    const addr = ydAddress(ydAddressOf(r));
    return ydRepeats.some((x) => ydAddress(x) === addr && (!!x.yarn_item_id || x.value != null));
  };
  const mixingLive = (r: LineRow) => !isSolidFabric(r.item_id) || holdsMixing(r);
  const anyMixing = lines.some((l) => !!l.item_id && mixingLive(l));
  const MIXING_HEADERS = new Set(["Mixing Uom", "No Of Colors", "Detail"]);

  const lineColumns: ChildGridColumn<LineRow>[] = [

  /* THE ROW IS LEGACY'S FabricAllocation ROW, COLUMN FOR COLUMN (client
     2026-09-02, screenshots 2610 vs 2612 and the follow-up "Combo Component
     Colour Unit remove this field follow the legacy again also / add the mixing
     UOM").

     Legacy reads, verbatim:

         S No | Structure | GSM Range | Fabric | Type | Mixing Uom |
         No Of Colors | Style Ref No | Style No / Article No | Detail

     ALL OF THEM ARE NOW BUILT (client 2026-09-02, in three instructions across
     one afternoon: reorder, then "remove Combo/Component/Colour/Unit, follow the
     legacy again", then "add the mixing UOM", then "you missed the remaining
     field no of colors, style ref no, style no, style color, article no, the
     details button"). So this array is legacy's row, column for column:

         #  Structure  GSM Range  Fabric*  Type  Mixing Uom*  No Of Colors
         Style Ref No  Style No  Style Color  Article No  Detail

     `GSM Range` LEFT AGAIN ON 2026-09-04, and this is not a reversal of the
     paragraph above — legacy's own column, restored here in full on 09-02,
     is what a later, separate cleanup instruction then withdrew app-wide
     (Fabric Allocation, Components, Manual Direct Entry). "Column for
     column with legacy" was never absolute; the client's later word on a
     specific field still wins, the same way it already did for `Type` on
     the Style master (AGENTS.md). See the note on `Fabric` below for where
     the value went — not deleted, moved under the Fabric cell as a
     read-only reference.

     THAT REVERSES THE 09-01 WRITTEN SPEC IN FULL, deliberately. That spec said
     "EXCLUDE (do not develop): Mixing · UOM · Number of Colors · Style Ref
     Number", and this file acted on it. All four are back on the client's own
     later instruction; a reader who finds the exclusion quoted in a comment or a
     memory is holding something this supersedes.

     FOUR OF THE FIVE RESTORED CELLS ARE DERIVED AND READ-ONLY — `No Of Colors`
     counts the fabric group's colourways, `Style No` / `Article No` come off the
     order through `styleIdentityFor`, and `Style Ref No` is written by the
     colourway rather than typed. Only `Style Color` accepts input, and it is the
     `Combo` cell restored under legacy's own header.

     THE FOUR THAT LEFT WERE MOVED, NOT DELETED — and that distinction is the
     whole change. `Combo`, `Component` and `Colour` are not FabricAllocation's
     fields at all; they are the sibling **Components** tab's (screenshot 2585),
     and our [Detail] button IS that tab. All three are edited there, so the
     client's "only legacy screen field" now holds in both directions: every
     field is on a legacy screen, and it is on the legacy screen it belongs to.
     `Unit` did not leave — it is `Mixing Uom`, same stored column.

     NOTHING WAS DROPPED FROM THE TABLE. `LineRow` still carries `combo`,
     `component_id`, `color_name` and every other column, and `mut` writes them
     through unread — a Save from this grid replaces the BOM's lines wholesale,
     so a value the grid stops carrying is a value the next Save destroys
     (AGENTS.md's Material Attribute orphans, and this file's own note on
     `sizes`).

     Reordering or trimming this array is a REAL change on both surfaces: the
     `renderMobileRow` below maps over `lineColumns` itself, so the table and the
     stacked cards read one list.

     THE WIDTH BUDGET WAS THE BINDING CONSTRAINT WHEN THIS WAS ELEVEN COLUMNS —
     superseded 2026-09-04, when `GSM Range` left the row entirely (client
     cleanup spec — see the note on `Fabric` below). TEN columns then summed to
     63.5rem = 1016px + 72px of `#`/`✕` chrome = 1088px.

     `Article No` LEFT TOO, LATER THE SAME DAY (operator request), leaving
     NINE columns and reopening the "FOUR OF THE FIVE RESTORED CELLS" and
     "Style No / Article No" lines above — both still describe the 09-02
     restoration correctly, they just no longer describe this row's current
     column set. `styleIdentityFor` and `styleRefFor` stayed then: `Style No`
     still read them, and that was only the `.article` half of that same call.

     `Style Ref No`, `Style No` AND `Style Color` LEFT TOO (operator request,
     2026-09-04), leaving SIX columns: `# Structure Fabric Type Mixing Uom
     No Of Colors Detail`. This is a full reversal of the "FOUR OF THE FIVE
     RESTORED CELLS" paragraph above for three of those four cells — a reader
     who finds them quoted as present is holding something this supersedes;
     only `No Of Colors` from that group is still on the row. `styleRefFor`
     went with them: `Style No`'s cell was its only caller left, and a new
     fabric line is still seeded with the order's style directly off
     `orderIdentity` (see `+ Add fabric`'s own handler), never through this
     function — so nothing on the row or off it still needed it. `combo` and
     `color_name` stay on `LineRow` and keep being written through unread,
     the same "nothing dropped from the table" rule the paragraph above
     already states: `Style Color` was the one visible EDITOR for
     `color_name` on this grid, and losing the editor is not the same as
     losing the column. */

    {
      header: "Structure",
      // pick-once: exempt -- the same material repeats across colour / size / component lines
      /* 10rem — 160px (client 2026-09-03), up from 6.5rem/104px.
         "SINGLE JERSEY" is thirteen characters and did not fit 104px, so
         the cell the brief calls expanding was in fact the one clipping
         its own value. The 56px is paid for below — see THE WIDTH
         BUDGET on `tableFrom`. */
      width: "10rem",
            cell: (r) => (
        <RecordPicker
          label="Structure"
          compact
          /* ONLY WHAT THE ORDER DECLARES (client spec, 2026-09-01). Empty until
             an order is picked, which is the honest state: with no RE number
             there is no list to restrict to. Never falls back to the whole
             master — that silent fallback is what makes a restriction advisory,
             the failure the nominated-vendor rule records. */
          items={structureItemsFor(r.structure_id)}
          value={r.structure_id}
          onChange={(id) => {
            const rowNo = collidesWith(r, { structure_id: id });
            if (rowNo) {
              toastError(
                `This Structure + Fabric combination is already row ${rowNo}. Pick a different Fabric here, or edit row ${rowNo} instead.`,
              );
              return;
            }
            setAlloc(r, { structure_id: id });
          }}
        />
      ),
    },
    {
      header: "Fabric",
      required: true,
      /* THE STANDALONE `GSM Range` COLUMN IS GONE (client cleanup spec,
         2026-09-04): "the GSM field is NOT needed in the Fabric Allocation,
         Component, or Manual Direct Entry grids and must be completely
         removed … redundant … already declared and locked during the
         initial fabric master setup under the Composition/Color Combo tab
         … re-displaying or re-entering it in the allocation tabs is
         unnecessary double-entry." Manual's own GSM column left the same
         way on 2026-09-04 (see the comment on `manualEntryColumns`, same
         spec) — this is the same instruction reaching its second grid.

         KEPT ONLY AS A READ-ONLY REFERENCE BESIDE THE FABRIC NAME, per the
         spec's explicit exception: "GSM is kept only as a basic read-only
         text reference label alongside the Fabric Name … to help operators
         easily identify which rolls they are allocating." `descriptorFor(r)
         .gsm` — the SAME derivation the removed column read, never deleted
         — now renders under the picker instead of beside it. Nothing about
         the derivation changed; only where it is drawn. */
      /* THE ONE WIDE COLUMN AGAIN, and this reverses the 2026-08-18 equal-width
         instruction for this cell alone (client, 2026-09-01).

         THE REASON IS WHAT THE CELL NOW HAS TO SHOW. The spec asks the fabric
         dropdown to carry "the detailed technical names… including yarn counts
         and compositions", and the Material master ALREADY composes exactly
         that: `SOLID 1X1 LYCRA RIB (30'S COTTON COMBED 95%, 20'S ELASTANE 5%)
         100%`. Nothing had to be built for it — at 5rem it was simply clipped to
         about ten characters, so the yarn count and the blend, which are the
         whole point of this tab, were reachable only through the tooltip.

         THE WIDE ONE, AND IT STAYS DECLARED. The tempting fix for screenshot
         2595 was to declare NO width here: `hugsContent` is
         `columns.every((c) => c.width)`, so leaving one column out flips the
         table to `w-full` and this cell would absorb the pane at any size.

         THAT ALSO TURNS OFF `table-fixed`, WHICH IS THE WHOLE MECHANISM.
         `child-grid.tsx` says it in its own comment: under the default
         `table-layout: auto` a declared width is a SUGGESTION, and ten columns
         of pickers in a narrow container "were all squeezed together and every
         picker read `— S…`" (client 2026-08-11). Every cell on this row is an
         input or a picker, each with an intrinsic width of its own, so auto
         layout would be resolving the row from the controls rather than from
         these numbers. Filling the pane is not worth re-opening a bug that is
         already written down.

         SO THE ROW IS TUNED, AND THE BUDGET IS THE REASON FOR EACH FIGURE.
         66.5rem + 72px of `#`/`✕` chrome = 1136px, which must stay under
         `tableFrom`'s 1152 — over it, the table renders and immediately
         scrolls sideways, and a grid that scrolls sideways is what
         `doc/ui/LAYOUT.md` rules out. The operator's pane is ~1260 CSS px, so
         ~124px goes unused at the right; that is the price of the guarantee
         above and it is a better trade than a squeezed row.

         19rem HERE because this holds by far the longest value — the master
         composes `SOLID FLEECE (30'S COMBED COTTON 55%, 16'S COMPACT COTTON
         35%, 50 DINER POLYESTER 10%) 100%`, ~85 characters, and the yarn count
         and blend inside it are the whole point of this tab. It was 5rem when
         the row was fourteen columns wide, which is what made every fabric read
         as ten clipped characters. The other seven are sized to their real
         content (a colourway name, a structure name, `175 - 185`, `Yarn Dyed`,
         `KGS`) rather than to a uniform figure — the 2026-08-18 equal-width
         instruction was written for a row where nothing fitted, and every cell
         being equally unreadable was never the point of it. */
      /* 13rem — 208px, UP from 11rem/176px now that `GSM Range`'s 4.5rem
         column is gone (2026-09-04): the row has 4.5rem of freed width and
         this cell spends 2rem of it (the rest is genuine headroom, not
         reinvested — see the row total below). It is still the widest
         column (Structure is 160px), and it now also carries the GSM
         reference line under the picker, which is the other reason it
         needed the room back. See THE WIDTH BUDGET on `tableFrom`. */
      width: "13rem",
      cell: (r) => (
        <div className="flex min-w-0 flex-col gap-0.5">
        <RecordPicker
          label="Fabric"
          compact
          /* Not on the blank end row (`isBlankAllocation`) — a hold there would
             cage Enter in a row the operator never started. */
          required={!isBlankAllocation(r)}
          /* ONLY THIS ROW'S STRUCTURE (client 2026-09-02) — see `fabricItemsFor`
             for the narrowing, the held-value survival and why a row with no
             structure still sees everything. */
          items={fabricItemsFor(r)}
          /* AND WHERE THE STRUCTURE HAS NO CLOTH YET, SAY SO IN THE PANEL. A
             mandatory field narrowed to an empty list is otherwise a dead end
             that reads as a broken dropdown; the sentence names both the cause
             and the way out, which is the "+ Add" directly beneath it. */
          /* AND THE HINT MUST NAME EVERY NARROWING THAT EMPTIED THE LIST. With
             a Type stated, "no fabric under this structure" is a false
             explanation — there may be nine, none of them yarn dyed — and a
             wrong reason for an empty list is worse than none: it sends the
             operator to create a cloth that already exists. Same failure as the
             mis-scoped report AGENTS.md describes under Cascading filters,
             where an empty result reads as a real answer. */
          emptyHint={
            !r.structure_id
              ? null
              : rowType(r)
                ? `No ${rowType(r)} fabric is filed under this structure yet — clear the Type, or use + Add to create one.`
                : "No fabric is filed under this structure yet — use + Add to create one."
          }
          /* "+ Add" — THE CRUD HALF OF THE SAME INSTRUCTION. It opens the real
             mini-form (`FabricQuickCreateSheet`), never a name box: an `items`
             row with only a name is refused outright by `createMaterial`, which
             demands the type, the category, a base unit and then a yarn
             composition. That is exactly the case `onAddOverride` exists for —
             see the prop's own note on why RecordPicker otherwise offers no Add.

             OFFERED ONLY WHERE IT CAN SUCCEED: a structure to file the cloth
             under, the FABRIC class row to create it in, and the permission to
             create. Missing any of them, there is no Add affordance at all
             rather than one whose Save the server will refuse. */
          onAddOverride={
            perms.canCreate && r.structure_id && data.fabricCreate.fabricClassId
              ? (commit) => {
                  fabricAddCommit.current = commit;
                  setFabricAddFor(r.structure_id);
                }
              : undefined
          }
          value={r.item_id}
          /* PICKING THE CLOTH ANSWERS TWO OTHER CELLS (0513).

             `consumption_uom_id` — the unit the consumption figure is in — lost
             its own cell when Mixing Uom became the client's percent/cm ratio
             unit. It comes off the fabric master's `base_uom_id`, which is set on
             all 14 live fabrics (2026-09-02); the Save gate still refuses a line
             whose fabric has none, so a master gap is reported rather than
             guessed. Only filled when EMPTY: a unit the planner has already
             corrected by hand is not overwritten by changing the cloth.

             AND THE YARN CELLS ARE NO LONGER CLEARED — the whole reason to
             clear them is gone. That rule existed because the two cells used to
             WITHDRAW for a non-yarn-dyed cloth, which stranded a typed value
             where nobody could see or correct it. They are always live now
             (client 2026-09-03), so a mixing ratio that survives a change of
             cloth is on screen, next to the new fabric, and wrong in a way the
             planner can act on. Deleting a value the operator typed, in a cell
             they can still see, is the worse of the two.

             WRITTEN ON THE CHANGE, NEVER IN AN EFFECT — an effect also fires when
             a saved BOM is opened and would rewrite stored lines on load, which
             is the rule `styleForCombo` and `pickStyle` both state. */
          onChange={(id) => {
            const rowNo = collidesWith(r, { item_id: id });
            /* A YARN-DYED CLOTH IS ACCEPTED A SECOND TIME (0596), as a new YD
               Part — see `acceptSecondYdPick`. Every other fabric is refused
               exactly as before: two rows with one key would merge and the
               second would vanish. */
            const part = id && id !== r.item_id ? acceptSecondYdPick(r, id) : null;
            if (rowNo && !part) {
              toastError(
                `This Fabric is already listed under the same Structure and Type as row ${rowNo}. No need to add it twice — edit row ${rowNo} instead.`,
              );
              return;
            }
            const f = id ? fabrics.find((x) => x.id === id) : null;
            setAlloc(r, {
              item_id: id,
              /* A part belongs to ONE allocation of ONE yarn-dyed cloth, so
                 changing the cloth drops it unless this pick just earned one. */
              yd_part: part ?? (id && isYdFabric(id) && id === r.item_id ? r.yd_part : ""),
              ...(r.consumption_uom_id || !f?.base_uom_id
                ? {}
                : { consumption_uom_id: f.base_uom_id }),
            });
          }}
        />
        {/* THE READ-ONLY GSM REFERENCE — see the note at the top of this
            column. `descriptorFor` still abstains exactly as it always did
            (blank on a colourway mismatch, an unpicked structure, or no
            order); a blank line here draws nothing rather than a dash with
            nothing to point at. */}
        {descriptorFor(r).gsm && (
          /* `px-2.5 pb-1`: a sheet cell has no padding of its own (the picker
             above IS the cell), so a line of text under it needs its own inset
             to stay off the gridline — the sheet's `td p` rule, by hand. */
          <Truncated className="block px-2.5 pb-1 text-[10px] leading-tight text-muted-foreground">
            {descriptorFor(r).gsm} GSM
          </Truncated>
        )}
        {/* THE YD PART (0596) — which allocation of this yarn-dyed cloth the row
            is: TOP, BOTTOM. Under the Fabric rather than in a column of its own,
            because it exists only on the rows of a cloth allocated more than
            once and a column would be blank on every other row of every order
            (the grid's width budget, `check:grid-budget`). Shown once the row
            HAS a part, which `acceptSecondYdPick` gives it on the second pick.
            Renaming cascades to the part's Yarn Dyed Details and Manual entries
            (`renameAllocPart`); a name another allocation of the same cloth
            already has is refused, since the two would merge into one row. */}
        {isYdFabric(r.item_id) && (r.yd_part || partsOfFabric(r.item_id, r.style_ref_no).length > 1) && (
          <div className="flex items-center gap-1.5 border-t border-border pl-2.5">
            <span className="shrink-0 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              YD Part
            </span>
            <Input
              className="h-7 text-xs"
              aria-label="YD Part"
              value={r.yd_part}
              onChange={(ev) => {
                const next = ev.target.value;
                const clash = allocationRows.find(
                  (x) =>
                    x.key !== r.key &&
                    x.item_id === r.item_id &&
                    (x.structure_id ?? "") === (r.structure_id ?? "") &&
                    x.style_ref_no.trim().toUpperCase() === r.style_ref_no.trim().toUpperCase() &&
                    !!ydPartKey(next) &&
                    ydPartKey(x.yd_part) === ydPartKey(next),
                );
                if (clash) {
                  toastError(
                    `Another allocation of this fabric is already called ${ydPartKey(next)} — give this one a different YD Part.`,
                  );
                  return;
                }
                renameAllocPart(r, next);
              }}
            />
          </div>
        )}
        </div>
      ),
    },
    {
      /**
       * SOLID / MELANGE, READ OFF THE FABRIC THE PLANNER PICKED — and this is
       * the THIRD source this one cell has had.
       *
       * 1. `fabric_type` on the LINE (Main vs Trims). Wrong question entirely;
       *    0408 warns the two words live on one table and mean different things.
       * 2. `item_sub_type` on the ORDER's combo structure. Right about the cloth
       *    and wrong about the LINE, which is what screenshot 2595 shows: a row
       *    naming `MELANGE SINGLE JERSEY` printed `—`.
       * 3. `items.fabric_type_id` — this one.
       *
       * THE CLIENT'S RULE IS WHAT DECIDES IT. "Structure stays, fabric changes":
       * a solid body and a melange sleeve are two lines of the SAME structure,
       * so any answer keyed on the structure gives both the same word and the
       * column stops distinguishing the thing it exists to distinguish. Keyed on
       * the fabric, the two lines differ because their fabrics do.
       *
       * READ-ONLY WHILE A FABRIC IS NAMED, AND A FILTER BEFORE THAT (client
       * 2026-09-03, "the type and uom and no of color field allow manual entry
       * too … why is only in read only mode").
       *
       * The read-only half is unchanged and keeps its reason: the fabric NAME
       * already says it (`MELANGE SINGLE JERSEY`), so an editable cell over a
       * named cloth could contradict the row's own Fabric cell with nothing to
       * arbitrate — and four other things read this word. Plain text, not a
       * disabled input — the same choice the GSM reference line under
       * `Fabric` makes, and for the same reason (AGENTS.md, "Tab lands on
       * fields").
       *
       * WHAT WAS ACTUALLY WRONG IS THAT IT WAS DEAD WITH NOTHING TO DERIVE FROM.
       * A line starts with no fabric, so the first thing an operator meets is a
       * dash they cannot type into — the same "unknown drawn as a refusal" the
       * two mixing cells were reported for on the same screenshot. With no cloth
       * named there is no answer to contradict, so the cell takes the planner's
       * word and spends it on the one thing it can honestly do: NARROWING the
       * row's Fabric picker (`fabricItemsFor`). Naming a fabric ends the
       * question and the cloth answers.
       *
       * IT STORES NOTHING — see `typeFilter`. A per-line override column was the
       * alternative and was declined: it would let the line and the master
       * disagree, and the Yarn Dyed Details panels and the Yarn Process rows are
       * both built from the FABRIC's own `material_mixings`, so a typed word
       * over a melange cloth plans a repeat that does not exist.
       */
      header: "Type",
      /* 6rem, NOT THE 4.5 A READ-ONLY WORD NEEDED. "Yarn Dyed" plus a chevron
         does not fit 72px. The row is now 66.5rem = 1064 + 72px chrome = 1136,
         still under `tableFrom`'s 1152 — the same margin the 11-column layout
         was signed off at. Keep that inequality true when resizing anything on
         this row; past it the table silently becomes stacked cards. */
      width: "6rem",
      /* THROUGH `fabricTypeOf`, NOT A SECOND LOOKUP. It was an inline `find` here
         while the Components tree read the ORDER's `item_sub_type` — one word,
         two surfaces, two sources. It also now GATES the two cells after it
         (0513), so a second derivation would be a second answer to "does this row
         owe a mixing ratio". */
      cell: (r) =>
        r.item_id ? (
          <ClothText value={fabricTypeOf(r.item_id)} />
        ) : (
          <Select
            compact
            className="h-8"
            aria-label="Type"
            value={typeFilter[allocationKeyOf(r)] ?? ""}
            /* IT NARROWS AND DOES NOTHING ELSE. It used to clear the two mixing
               cells when a whole-roll type was stated, because stating one used
               to hide them; they no longer hide, so clearing would now delete a
               typed answer out of a cell the operator is still looking at. */
            onChange={(e) =>
              setTypeFilter((prev) => ({ ...prev, [allocationKeyOf(r)]: e.target.value }))
            }
          >
            <option value="" />
            {fabricTypeNames.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
        ),
    },
    {
      /**
       * LEGACY'S `Mixing Uom` — A UOM MASTER PICKER (client 2026-09-02: "the uom
       * master need to connect in that mixing uom").
       *
       * ## FOUR READINGS IN ONE DAY, AND TWO OF THEM LOOK IDENTICAL
       *
       *   1. `consumption_uom_id` — a UOM master pick, but the CONSUMPTION unit
       *   2. removed entirely, while "remove Unit" was in force
       *   3. `mixing_uom` text, percent | cm hardcoded (0513)
       *   4. `mixing_uom_id` — a UOM master pick that is its OWN column (0514)
       *
       * 1 and 4 render the same control and are different columns answering
       * different questions: what unit the CONSUMPTION FIGURE is in, versus what
       * unit the stripe REPEAT RATIO is in. Both live on this row now —
       * `consumption_uom_id` auto-filled off the fabric master and cell-less,
       * this one picked here. Do not fold them: a fabric consumed in KGS can have
       * its repeat stated in %.
       *
       * ## THE MASTER HAD TO GAIN `%` AND `CM`
       *
       * It held CONE · DZN · GROSS · KGS · LTR · MTR · NOS · PCS and nothing that
       * can say "60% blue / 40% white" (checked 2026-09-02). 0514 seeds the two,
       * which is what makes "connect the UOM master" and the client's earlier
       * "Percentage vs Centimeters" the same instruction rather than opposite
       * ones. THE FULL MASTER IS OFFERED, not a filtered pair: the rows carry
       * `is_fabric`/`is_yarn` but no picker in this app honours those flags yet,
       * so filtering here would be a rule invented in one call site — the thing
       * the cascading-picker note warns against.
       *
       * ## YARN-DYED ONLY, AND THE CELL IS EMPTY OTHERWISE
       *
       * Not a dash (client: "that — look not good at in view, just make it as
       * free cell"). A deliberate exception to the table-dash rule: that rule
       * guards "blank versus failed to load", and here the Type cell two columns
       * left already says the question does not apply.
       *
       * MANDATORY WHEN LIVE. The star, the cursor hold and the Save gate all come
       * from `missingFabricLineFields`; `useRequiredHold` ORs the control's own
       * `required` with the field context, so the per-row hold and the per-column
       * star stay in agreement.
       */
      header: "Mixing Uom",
      // pick-once: exempt -- a unit — many lines share one unit
      /* 4.5rem — 72px. A UOM code is "KG", "MTR", "PCS". */
      width: "4.5rem",
      required: lines.some((l) => l.item_id && isYarnDyed(fabricTypeOf(l.item_id))),
      /* ALWAYS LIVE (client 2026-09-03, screenshot 2651). The cell shipped
         unconditional, was gated on `isYarnDyed` for an hour — which killed it on
         the blank row the grid opens with — then made three-state, which killed
         it the instant a Solid or Melange cloth was named. Three reports in one
         day, and the third is the one that settles it: the operator picked a
         fabric and watched the row go dead. **The type decides MANDATORY and
         nothing else now**; see `fabric-line-rules.ts`' header for the withdrawal
         and why an empty optional cell is the honest way to say "meaningless
         here".

         AND THE HOLD IS PER ROW WHILE THE STAR IS PER COLUMN. `required` above
         is `ChildGridColumn.required` — one flag for the whole column, true iff
         SOME line is yarn dyed — and `ChildGrid` wraps every cell of the column
         in that scope. `useRequiredHold` ORs the scope with the control's own
         flag, so a column-level `true` can only ever ADD: on a BOM whose first
         line is yarn dyed, the SECOND line's empty Mixing Uom would be held
         before its fabric is even chosen. Re-declaring the scope inside the cell
         replaces it for this row (`RequiredScope` provides, it does not merge),
         which is what lets the header star and the per-row hold disagree in the
         one direction they must. */
      cell: (r) => {
        /* THE FABRIC'S OWN TYPE, NOT `rowType` — a stated Type is a question
           ("show me yarn-dyed jerseys"), and a question must never make a field
           mandatory: the operator would be held on a cell whose premise nothing
           has established. `missingFabricLineFields` refuses to make that demand
           for the same reason, and these two must agree or the hold and the Save
           gate part company. */
        const mandatory = isYarnDyed(fabricTypeOf(r.item_id));
        // A Solid fabric: an empty cell, and no hold (see `mixingLive`).
        if (!mixingLive(r)) return <RequiredScope required={false} label="Mixing Uom">{null}</RequiredScope>;
        return (
          <RequiredScope required={mandatory} label="Mixing Uom">
            <RecordPicker
              label="Mixing Uom"
              compact
              required={mandatory}
              items={data.uoms}
              value={r.mixing_uom_id}
              onChange={(id) => setAlloc(r, { mixing_uom_id: id })}
            />
          </RequiredScope>
        );
      },
    },
    {
      /**
       * LEGACY'S `No Of Colors` — TYPED, NOT COUNTED (client field spec,
       * 2026-09-02): "the user inputs the exact number of distinct yarn colours
       * used to knit the pattern (e.g. 2 for a blue/white stripe, or 3 for a
       * tri-colour plaid)".
       *
       * IT WAS DERIVED FOR ABOUT AN HOUR — a count of the fabric group's distinct
       * colourways — on the reading that "our grain is one row per colour, so the
       * count is the row count". The spec makes it a DECLARATION instead, and the
       * difference is not cosmetic: a declared 3 against 2 mapped repeats is the
       * planner telling us something is still missing, which a self-counting cell
       * can never say because it always agrees with itself.
       *
       * THE COMPARISON IS NO LONGER SHOWN (2026-09-16). `colourCountNote` used
       * to put the mismatch on the Repeats and Mixing Details panels —
       * "3 colours declared on the fabric line, 4 mapped here" — advisory,
       * never a hold. The operator asked for that sentence off both panels, so
       * the declaration above is now recorded and saved but nothing reads it
       * back on screen. It never gated Save, so nothing about what this column
       * accepts has changed; only the reminder is gone.
       *
       * NOT MANDATORY, though the spec calls it "active". Only Mixing UOM is
       * "mandatory only if Fabric Type is Yarn Dyed"; this one is offered, so a
       * planner who knows the ratio unit before they have counted can still save.
       */
      header: "No Of Colors",
      align: "right",
      /* 4.5rem, NOT THE 3.5 IT WAS DERIVED AT. A derived count only had to render
         a numeral; a typed one is a real `<input type="number">` with a caret and
         spinners, and 56px made it look unusable. The row now sums to 65rem =
         1040px + 72px of chrome = 1112, still under `tableFrom`'s 1152 — keep
         that inequality true when resizing anything here. */
      width: "4.5rem",
      /* ALWAYS LIVE, for Mixing Uom's reason above and on the same instruction.
         Nothing to reconcile with a hold here — this one is offered and never
         demanded, on any type of cloth, so it carries no `RequiredScope` of its
         own. A colour count typed against a Solid is unused by the requirement
         engine and visible enough to correct; a cell that vanishes as the fabric
         lands is not. */
      cell: (r) => !mixingLive(r) ? null : (
        <Input
            className="h-8 text-right"
            type="number"
            min={1}
            max={99}
            value={r.no_of_colors ?? ""}
            onChange={(e) =>
              setAlloc(r, {
                no_of_colors: e.target.value === "" ? null : Number(e.target.value),
              })
            }
        />
      ),
    },
    {
      /**
       * LEGACY'S [Detail] BUTTON (screenshot 2581's FabricAllocation column,
       * screenshot 2585's Components tab behind it) — it opens the panel
       * mapping for THIS fabric (0495).
       *
       * ## THE ✕ RETURNED THE SAME DAY IT LEFT (operator request, 2026-09-04)
       *
       * Both paragraphs below are kept for the history, but "the last column,
       * nothing follows it" and "can no longer be deleted" are what they were
       * true OF, not what is true now — a reader who finds either quoted
       * elsewhere is holding something this supersedes. `hideRemove` came off
       * the grid (see the prop below); `onRemove={removeAlloc}` was the whole
       * reinstatement, exactly as its own note here always said it would be —
       * the whole ALLOCATION goes, never the drawn row alone.
       *
       * ## IT WAS THE LAST COLUMN, AND NOTHING FOLLOWED IT
       *
       * The row USED TO END ON TWO BLANK HEADINGS — this column's own
       * `header: ""` and, after it, the `<th className="w-8">` `ChildGrid`
       * emits for its remove button. Two adjacent empty header cells with a
       * gridline between them read as a column that failed to render rather
       * than as the end of the row (client 2026-09-04).
       *
       * IT WAS FIRST ANSWERED BY MERGING THE TWO — [Detail] and the ✕ in one
       * `flex gap-2` Actions cell at 8rem. The client then asked for the ✕
       * *"deleted completely"*, with **no extra columns or borders after
       * Detail**, so the merge is gone and the width is back to 4.5rem.
       * Recording it because the merged version is the obvious answer to the
       * complaint and is NOT what was wanted.
       *
       * `hideRemove` ON THE GRID WAS WHAT DELETED THE TRACK, for the few hours
       * it was gone. That prop was the primitive's only gate on the trailing
       * cell — its own note says so at length ("SO THE GATE IS `hideRemove`
       * AND NOTHING ELSE") — and it took the `<th>`, the `<td>` and the
       * `border-l` between them together, which is what "no extra columns or
       * borders" needed. Styling the border away would have left the empty
       * column standing.
       *
       * ## THE COST, WHILE IT STOOD
       *
       * **A FABRIC LINE COULD NOT BE DELETED FROM THIS TAB — BY MOUSE OR
       * BY KEYBOARD.** Ctrl+Del was not a separate implementation: `gridKeyNav`
       * finds the row's own `[data-row-remove]` and calls `.click()` on it, so
       * a row with no ✕ had no Ctrl+Del either. The card layout below the
       * breakpoint lost its corner ✕ to the same prop (`cornerRemove` reads
       * `locked`, which `hideRemove` set for every row). `+ Add fabric` kept
       * adding regardless, so the tab could grow but not shrink.
       *
       * ## THE TWO THINGS THAT ARE NOT NEW
       *
       * A CELL OF THE ROW, so Tab, Enter and the arrows all reach it.
       * `data-row-open` is what puts it on the Tab path; the Combos ▸ Structure
       * Details button was mouse-only until the same marker was added to it
       * (client 2026-08-19, screenshot 2358).
       *
       * GATED ON A FABRIC BEING NAMED, for the reason that button is gated on a
       * combo having a name: the sheet's whole subject is "which panels are cut
       * from this cloth", so opening it on a row that names no cloth asks the
       * operator to describe something that does not exist yet. The `title` says
       * so rather than leaving a dead control.
       *
       * NARROWER THAN `CELL`: 4.5rem fits "Detail" at `text-xs` with room, and
       * widening it would only spend slack the row does not need.
       */
      /* "Detail", NOT "" SINCE 2026-10-03 (`erp-sheet-grid`: a named header
         for EVERY column). The blank heading the 09-04 note above describes
         read as a column that failed to render; with the ✕ now headed
         "Actions" beside it, an empty one would be the only unnamed cell in
         the header band. */
      header: "Detail",
      width: "4.5rem",
      cell: (r) => {
        /* YARN-DYED ONLY (client field spec, 2026-09-02). The popup behind this
           is Yarn Dyed Details — repeats, their mixing and their combinations.
           The 09-02 spec hid it for Solid and Melange, dyed as a whole roll and
           with no repeat to split; that half is withdrawn (see below).

           DISABLED AND EXPLAINED, NOT HIDDEN. A control that vanishes teaches
           the operator nothing about why, so the one refusal that remains says
           what it wants. Same call `Tabs`' `disabled` makes ("the tab is still
           SHOWN").

           ONE CONDITION LEFT, AND IT IS THE ONE THE BUTTON ALREADY NAMED. The
           yarn-dyed arm is gone (client 2026-09-03, screenshot 2651): the button
           said *"Choose the fabric first"*, the operator chose one, and it
           stayed grey — a refusal that contradicts its own instruction, which is
           indistinguishable from a broken control. A fabric is all it ever
           genuinely needed; the overlay's content is read off that cloth
           (`mixingDetailRows` reads its composition), which is why THIS gate
           survives where the two cells' did not. On a whole-roll cloth the
           panels are simply empty, and an empty panel the operator opened is an
           answer — a grey button is not. */
        const reason = r.item_id ? null : "Choose the fabric first";
        /* SOLID SAYS "SOLID", YARN DYED AND MELANGE OPEN THE DETAIL (client 2026-12-02:
           "Solid fabric hides the Mixing Details; Yarn Dyed and Melange show it"). This
           RE-INTRODUCES part of the 2026-09-02 gate the client withdrew on 09-03, and it
           is built to avoid the three faults that withdrawal records:
           - NOT A GREY BUTTON. A Solid row shows the word "Solid" with the reason in its
             tooltip, so the cell answers what it is rather than looking broken.
           - ONLY ONCE THE TYPE IS KNOWN. A blank row, or a fabric whose type is not
             exactly Solid, keeps the button (Melange, Yarn Dyed, Printed, unknown).
           - NEVER STRANDS DATA. A Solid row that already holds mixing (a yarn or a
             value on any repeat) keeps the button, so what was typed stays reachable.
             The "Color n" names `openDetail` plants are not data and do not count. */
        if (!mixingLive(r)) {
            return (
              /* A TAG, NOT GREY TEXT (user 2026-12-02: "not reflected in the UI clearly") —
                 the faint word read as an empty cell. Neutral, not a status colour: Solid is
                 a kind of fabric, not a state. */
              <span
                className="inline-flex h-6 items-center rounded-md border border-border-strong bg-muted px-2 text-[11px] font-semibold text-foreground"
                title="A solid fabric is dyed as a whole roll, so it has no Mixing Details to enter."
              >
                Solid
              </span>
            );
        }
        return (
          /**
           * THE REASON HANGS ON THE WRAPPER, NOT ON THE BUTTON — and that is the
           * whole fix (client 2026-09-02, "why the details tab is not enabling").
           *
           * It WAS on the button, as `title`, and it never appeared once. A
           * browser dispatches no pointer events to a disabled form control, so
           * its `title` tooltip never fires: the sentence explaining the refusal
           * was unreachable in exactly the state it was written for, and the
           * operator got a dead grey button with no explanation at all. The
           * comment above claimed "disabled and EXPLAINED" and only half of that
           * was true — the same stated-versus-enforced gap AGENTS.md records
           * where an ellipsis promises the rest is reachable and nothing
           * reaches it.
           *
           * A plain `<span>` is not disabled, so it takes the hover. Wrapping is
           * also why the reason keeps working on TOUCH, where a hover tooltip
           * would not: the sentence is also the button's `aria-describedby`
           * text, read out where the button itself announces only "dimmed".
           */
          /* `block`, not `inline-block`: the sheet draws a `data-row-open`
             button as the whole cell (width 100%), which needs a wrapper as
             wide as the cell to fill. */
          <span title={reason ?? undefined} className="block">

            <Button
              type="button"
              variant="outline"
              size="sm"
              data-row-open
              disabled={!!reason}
              aria-label={reason ? `Detail — ${reason}` : "Detail"}
              /* Captures the button's own rect so the sheet scales out of
                 THIS button — `currentTarget`, not `target`: the click can
                 land on the text node inside it. See `detailOrigin`. */
              /* `openDetail`, not the two setters it used to call inline — it
                 seeds the popup's blank rows on the way in
                 (`erp-table-default-row`), including the colour count seed —
                 see that function's own comment. */
              onClick={(ev) => openDetail(r, ev.currentTarget.getBoundingClientRect())}
            >
              Detail
            </Button>
          </span>
        );
      },
    },
  ];

  const shownLineColumns = anyMixing ? lineColumns : lineColumns.filter((c) => !MIXING_HEADERS.has(c.header));

  // ---- the requirement, recomputed as the operator types -------------------

  type PreviewRow = {
    key: string;
    fabric: string;
    slice: string;
    qty: number | null;
    refusal: string | null;
    unit: string;
    /* WHAT THE ROW RESOLVED TO, not just what it prints (0493). `fabric` and
       `unit` are display strings; the Yarn Process tab has to divide this
       requirement between the yarns of a specific ITEM, so it needs the id the
       loop already worked out. Carried here rather than re-derived there,
       because a second resolution of "which fabric does this entry cover" is a
       second answer to a question `entryFabric` owns on the server.

       `combo` JOINS THEM for the same reason (0495). Yarn is dyed per colourway,
       so `FabricGross` buckets by it — and `slice` is a LABEL ("WHITE · S"),
       which a consumer would have to split on a separator to recover. Parsing a
       display string back into data is how a colourway containing the separator
       silently lands in the wrong bucket. */
    item_id: string | null;
    uom_id: string | null;
    /** The colourway this row is for; NULL on a refusal, which names no slice. */
    combo: string | null;
    /**
     * WHICH MANUAL ENTRY PRODUCED THIS ROW — carried, never recovered from `key`.
     *
     * `fabricGross` groups by the entry (see it), and it used to do so by
     * cutting `key` at its LAST dash. That reads as safe while a slice key is
     * "combo" and is not: a sized slice is keyed `${SEP}${size_id}` and a
     * `size_id` is a UUID, so the cut landed INSIDE the uuid and every size of
     * one entry became its own bucket. The sums survive it — `yarnNetByCombo`
     * re-adds by colourway either way, which is why nothing showed — but the
     * poisoning rule does not: "a refused entry poisons its fabric" is a
     * statement about the entry, and the server (`fabricGrossOf`) groups by the
     * real `entry_id`. Two spellings of one grouping is what this module keeps
     * being bitten by.
     */
    entry_key: string;
  };

  /**
   * WHAT THE SERVER WILL STORE, computed from the SAME functions the action
   * calls.
   *
   * ## IT EXPLODES THE MANUAL ENTRIES, NOT THE LINES (0494)
   *
   * Until the client's spec arrived this walked `lines`. It walks `entries`
   * because the entry is the counting unit: one entry states a combined weight
   * for a SET of components, so exploding the lines it covers would multiply a
   * grouped 180 g once per panel. `requirementRows` in actions.ts is the same
   * walk, and this is deliberately its mirror rather than an approximation of
   * it — `requirement.ts` is client-safe precisely so the figure the planner
   * approves and the figure a purchase order is checked against cannot be
   * derived twice.
   *
   * THE FABRIC IS RESOLVED THE SAME WAY THE SERVER RESOLVES IT — off the lines
   * sharing the entry's structure, abstaining where they name two. What the
   * screen cannot do is resolve it from `data.fabrics` by hand: that would be a
   * second rule, and the two would disagree on exactly the multi-style orders
   * where it matters.
   */
  const preview: PreviewRow[] = useMemo(() => {
    if (!order) return [];
    const out: PreviewRow[] = [];
    for (const e of entries) {
      /* AN ENTRY WITH NOTHING ON IT IS SCAFFOLDING, not a refusal. A new BOM
         opens on one blank entry (the `seedRow` rule), and greeting the planner
         with "choose the fabric structure" before they have touched anything is
         the premature complaint `structTouched` exists to prevent one screen
         over. */
      if (!e.structure_id && e.panels.length === 0) continue;

      const structureName =
        data.structures.find((x) => x.id === e.structure_id)?.name ?? "(no structure)";
      const covered = lines.filter((l) => l.structure_id === e.structure_id && l.item_id);
      const itemIds = [...new Set(covered.map((l) => l.item_id))];
      const uom = data.uoms.find((u) => u.id === covered[0]?.consumption_uom_id);
      const unit = uom?.code ?? uom?.name ?? "";
      const fabric =
        itemIds.length === 1
          ? (fabrics.find((f) => f.id === itemIds[0])?.name ?? structureName)
          : structureName;

      const refuse = (reason: string) =>
        out.push({
          key: `${e.key}-r`,
          entry_key: e.key,
          fabric,
          slice: "—",
          qty: null,
          refusal: reason,
          /* A REFUSAL NAMES NO SLICE, so it names no colourway. `FabricGross`
             buckets on this, and a refusal carried into one colourway's bucket
             would leave the others reading as answered. */
          combo: null,
          unit,
          /* NULL WHEN THE FABRIC IS AMBIGUOUS OR ABSENT, which is most of the
             reasons this refuses. A refusal that named a fabric it could not
             identify would let the yarn split attribute it to the wrong one. */
          item_id: itemIds.length === 1 ? (itemIds[0] as string) : null,
          uom_id: covered[0]?.consumption_uom_id ?? null,
        });

      if (itemIds.length === 0) {
        refuse("No fabric on the Fabric Allocation tab uses this structure — name the fabric there first");
        continue;
      }
      if (itemIds.length > 1) {
        refuse(
          "This structure names more than one fabric on the Fabric Allocation tab, so this weight cannot say which — scope the entry's components, or use one fabric per structure",
        );
        continue;
      }

      const rows = fabricRequirementRows(
        "colour_size",
        // UNSCOPED — an entry names a structure, never a style or a colourway.
        { style_ref_no: null, combo: null },
        {
          consumption: null,
          wastage_pct: numOrNull(e.wastage_pct),
          decimals: uom?.decimal_places_allowed ?? null,
          /* PRESENT, ALWAYS. `bySize` being a map at all is what tells the
             engine to plan per size; an entry has no scalar to fall back to, so
             an empty map is refused slice by slice with the size named. */
          bySize: consumptionMap(e.calc_mode, sizeInputsOf(e), gsmForStructure(e.structure_id)),
        },
        order,
      );
      if (isRefusal(rows)) {
        refuse(rows.refused);
        continue;
      }
      for (const r of rows) {
        out.push({
          key: `${e.key}-${r.key}`,
          entry_key: e.key,
          fabric,
          slice: r.label,
          qty: r.required,
          refusal: null,
          combo: r.combo,
          unit,
          item_id: itemIds[0] as string,
          uom_id: covered[0]?.consumption_uom_id ?? null,
        });
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order, entries, lines, fabrics, data.structures, data.uoms, seedRows]);

  // ---- Yarn Process: the rows the fabrics imply (0493) ---------------------
  //
  // BELOW `preview`, NOT BESIDE THE OTHER GRIDS, and the position is load-bearing
  // rather than tidy: `fabricGross` reads `preview`, and a `const` referenced
  // before its declaration is a TDZ throw at render — the whole editor blank,
  // for a block that looks like it belongs 600 lines further up.

  /**
   * THE FABRIC IDS THIS TAB DERIVES FROM, as a stable string.
   *
   * A STRING AND NOT AN ARRAY, because it is an effect dependency: a fresh array
   * with the same contents is a new reference on every render, and the effect
   * below would re-fetch on every keystroke anywhere on the screen. Sorted and
   * joined, so re-ordering the fabric lines — which changes nothing about which
   * yarns are involved — does not refetch either.
   */
  /* LOOSE FABRIC CONVERSION (0633) — a CONVERSION step is the master's
     `is_unravelling` flag, the same list the yarn grid's ▾ is drawn from. */
  const isUnravelling = (processId: string) =>
    !!data.yarnProcesses.find((p) => p.id === processId)?.is_unravelling;
  /* THE LOOSE FABRICS THE ANSWERS NAME, as a string for the same reason as
     below. Read off the ANSWERS rather than the derived rows because the rows
     are derived FROM the compositions this key fetches — a loose fabric is on
     no line, and its blend must be read or its greige yarn has no row. */
  const answerLooseKey = linkedLooseFabricIds(
    conversionLinksOf(
      Object.entries(yarnAnswers).map(([item_id, a]) => ({ item_id, stages: a.stages })),
      isUnravelling,
    ),
    conversionDetailsOf(
      Object.entries(yarnAnswers).map(([item_id, a]) => ({ item_id, stages: a.stages })),
      isUnravelling,
    ),
  )
    .sort()
    .join(",");
  const fabricIdKey = useMemo(
    () =>
      [
        ...new Set([
          ...lines.map((l) => l.item_id).filter((id): id is string => !!id),
          ...(answerLooseKey ? answerLooseKey.split(",") : []),
        ]),
      ]
        .sort()
        .join(","),
    [lines, answerLooseKey],
  );

  /**
   * The compositions behind those fabrics — the "bracket rule", read from
   * `material_mixings` rather than parsed out of a name (0493's header).
   *
   * KEYED WITH THE QUESTION IT ANSWERS, the shape `loaded` and `paletteState`
   * both take one section up and for the same reason: a reply that lands after
   * the operator has changed the fabrics must not be shown against them. Here it
   * would be worse than a stale palette — the rows would be one document's yarns
   * with another document's answers attached.
   */
  const [compState, setCompState] = useState<{
    forFabrics: string;
    compositions: FabricComposition[];
    yarns: { id: string; name: string; inactive: boolean }[];
  } | null>(null);
  /* A FAILED READ IS SAID, NOT SWALLOWED (spec 2026-09-26, "the loading
     message never clears"): it used to `return` on `!res.ok`, and a thrown
     read was an unhandled rejection — either way `comp` stayed null and the tab
     read "Reading the compositions…" for good. Keyed like `compState`. */
  const [compError, setCompError] = useState<{ forFabrics: string; error: string } | null>(null);

  useEffect(() => {
    // NO ROUND TRIP FOR NO FABRICS. The empty case is answered below without
    // state — see `comp`.
    if (!fabricIdKey) return;
    let cancelled = false;
    loadBomYarnComposition(fabricIdKey.split(","))
      .then((res) => {
        if (cancelled) return;
        if (!res.ok) {
          setCompError({ forFabrics: fabricIdKey, error: res.error });
          return;
        }
        setCompState({ forFabrics: fabricIdKey, ...res.data });
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setCompError({ forFabrics: fabricIdKey, error: e instanceof Error ? e.message : "Could not read the compositions" });
      });
    return () => {
      cancelled = true;
    };
  }, [fabricIdKey]);

  /**
   * THE EFFECT SETS STATE ONLY IN ITS CALLBACK, which is the rule `loaded`
   * states one section up: "clearing cells synchronously in the effect body is
   * what `react-hooks/set-state-in-effect` is about, and the rule is right here
   * — the clear was a second render that existed only to undo the first."
   *
   * So "no fabrics" is answered by DERIVING it rather than by storing it. The
   * first cut wrote `{ forFabrics: "", … }` from the effect body and the linter
   * was right to refuse: an empty composition is a fact about the current
   * fabrics, not a thing to remember. `EMPTY_COMPOSITION` is a module constant
   * so its identity is stable and the memos reading it do not re-run each
   * render.
   */
  /* KEEP THE LAST ANSWER WHILE FABRICS ARE ONLY BEING ADDED (2026-09-26).
     Picking a loose fabric in Yarn Process ▸ Conversion adds it to the key, and
     the exact-match rule below blanked the whole tab — the open Details popup
     with it — for a round trip. When every fabric of the loaded answer is still
     in the key, it is the same document growing, so the answer stands until
     the fuller one lands. A key that DROPS a fabric (another order, a line
     removed) still waits: that is the "another document's yarns" case the note
     above exists to refuse. */
  const compCovers = (loaded: string, wanted: string) => {
    const want = new Set(wanted.split(","));
    return loaded.split(",").every((id) => want.has(id));
  };
  const comp = !fabricIdKey
    ? EMPTY_COMPOSITION
    : compState && (compState.forFabrics === fabricIdKey || compCovers(compState.forFabrics, fabricIdKey))
      ? compState
      : null;
  const compFailed = compError && compError.forFabrics === fabricIdKey ? compError.error : null;

  /**
   * EACH FABRIC'S SOURCE, READ OFF ITS ROUTE (client 2026-09-19) — a branch that
   * opens with FABRIC PURCHASE / DYED FABRIC PURCHASE is bought, not knitted.
   * `sourceFromRoute` is the one derivation; the server's save runs it again on
   * the payload and stores the answer, so this preview and the stored figure
   * are one reading of one route. A fabric with no route yet keeps whatever
   * source it had stored.
   */
  const routeSources = useMemo(
    () => sourceFromRoute(procs, data.processes, data.processLookups.stages),
    [procs, data.processes, data.processLookups.stages],
  );
  /** The coloured (DYED) `yarn_stage` ids — a yarn step there is the hand-typed
   *  dyeing step (see `weightFor` and "ONE DYEING LOSS" in `yarnPurchase`). */
  const dyedYarnStageIds = useMemo(() => colouredStageIds(data.yarnStages), [data.yarnStages]);
  const sourceOf = (itemId: string): FabricSource =>
    effectiveFabricSource(asFabricSource(scopeFor(itemId).source), routeSources.get(itemId));

  /** THE ROWS. Derived, never stored — see `deriveYarnRows`. */
  const yarnRows: YarnRow[] = useMemo(() => {
    if (!comp) return [];
    return deriveYarnRows(
      /* ONLY CLOTHS WHOSE YARN IS BOUGHT (2026-09-19) — a fabric bought as
         greige or dyed rolls buys no yarn, so its yarns are not listed here and
         the save stores no empty row for them. `writeYarns` filters the same. */
      compositionsBuyingYarn(comp.compositions, sourceOf),
      new Map(comp.yarns.map((y) => [y.id, { name: y.name, inactive: y.inactive }])),
      new Map(Object.entries(yarnAnswers)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `sourceOf` reads `routeSources` + `procScopes`, listed
  }, [comp, yarnAnswers, routeSources, procScopes]);

  /**
   * The gross requirement behind each MANUAL ENTRY, for the yarn split.
   *
   * ## IT WAS KEYED ON THE LINE AND 0494 MOVED THE GROUND (2026-09-01)
   *
   * The first cut grouped `preview` by fabric LINE, because that is where the
   * requirement came from. 0494 made the Manual ENTRY the counting unit — a
   * structure plus a SET of components sharing one gram weight — and
   * `requirementRows` now emits `entry_id` with `line_id` null. Grouping by line
   * matched nothing after that, and the failure mode was the dangerous one: not
   * an error, but every yarn refusing "no calculated requirement yet" while the
   * Fabric Lines tab plainly showed one.
   *
   * SO IT GROUPS BY ENTRY AND READS THE ROW'S OWN `item_id`, which is what the
   * preview resolved rather than something re-derived here. One entry may cover
   * several lines of one fabric; several entries may cover one fabric; both
   * sum, and `yarnPurchaseWeight` does the summing.
   *
   * A REFUSED ENTRY POISONS ITS FABRIC rather than being skipped — `gross: null`
   * — for the same reason the line version did: a yarn covering a good entry and
   * a refused one has no total worth printing, and two thirds of an answer looks
   * like a whole one.
   *
   * `preview` CARRIES THE ENTRY, and since 2026-09-03 it carries it as a field.
   * The grouping used to cut `key` at its last dash, which put every SIZE of an
   * entry in its own bucket the moment a slice key ended in a `size_id` uuid —
   * see `PreviewRow.entry_key` for why that was invisible and why it still had
   * to go.
   */
  const fabricGross: FabricGross[] = useMemo(() => {
    /* BUCKETED BY (entry, COLOURWAY) SINCE 0504 — the same key `fabricGrossOf`
       uses server-side, and for the same reason: a treatment may apply to PURPLE
       and not GREEN, so the yarn has to be weighed per colourway BEFORE any loss
       lands. Summing an entry's slices into one figure first would make the
       combo split unrepresentable. */
    const byBucket = new Map<string, FabricGross>();
    /* WHICH PANELS EACH ENTRY COVERS — carried on the bucket (2026-09-15) so a
       "Component Wise" route (0528) resolves to ONE panel's sequence per
       weight instead of stacking every panel's; `fabricGrossOf` (actions.ts)
       reads the same set off the saved entries. See `stagesForGroup`. */
    /* COMPONENT IDS, not panels: a route step names a component and knows
       nothing of coordinates, so a Set item's TOP and BOTTOM All Body run one
       sequence. `componentIdsOf` is the single place that flattening lives —
       `fabricGrossOf` (actions.ts) calls the same function on the saved
       entries, so the preview and the stored figure cannot disagree. */
    const componentsByEntry = new Map(entries.map((e) => [e.key, componentIdsOf(e.panels)]));
    /* THE PART EACH ENTRY WEIGHS (0596) — `fabricGrossOf` stamps the same. */
    const partByEntry = new Map(entries.map((e) => [e.key, e.yd_part || null]));
    /* THE CLOTH LAYOUT EACH ENTRY IS CUT IN (0697) — `fabricGrossOf` stamps the
       same off the saved entries, so a fabric cut both ways previews each
       layout against its own route. */
    const layoutByEntry = new Map(entries.map((e) => [e.key, e.width_form || null]));
    for (const p of preview) {
      /* A ROW THAT COULD NOT NAME ITS FABRIC IS SKIPPED. It is a refusal about
         the Fabric Lines tab ("no fabric uses this structure"), so there is no
         yarn it could be attributed to — and attributing it to a guess is worse
         than leaving the yarn's own figure standing. */
      if (!p.item_id) continue;
      const bucket = `${p.entry_key}::${comboKey(p.combo)}`;
      const held = byBucket.get(bucket);
      /* A REFUSAL POISONS ITS BUCKET and cannot be un-poisoned by a later
         slice: once null, it stays null. */
      if (held && held.gross === null) continue;
      byBucket.set(bucket, {
        fabric_id: p.item_id,
        yd_part: partByEntry.get(p.entry_key) ?? null,
        combo: p.combo,
        gross: p.qty == null ? null : (held?.gross ?? 0) + p.qty,
        uom_id: p.uom_id,
        component_ids: componentsByEntry.get(p.entry_key) ?? [],
        layout: layoutByEntry.get(p.entry_key) ?? null,
        /* IS THIS SLICE PRINTED? (2026-09-19) — off the BOM's own lines, the
           same `printedGroup` `fabricGrossOf` (actions.ts) asks of the saved
           lines, so an unprinted colourway's yarn is not grossed by the print
           stage in the preview any more than in the stored figure. */
        printed: printedGroup(lines, p.item_id, p.combo, componentsByEntry.get(p.entry_key) ?? []),
        /* THE REASON TRAVELS WITH THE NULL (2026-09-03). `preview` already holds
           the sentence that names the fix — "Enter the consumption for WHITE ·
           S" — and dropping it here is what left the Yarn Process tab printing
           one generic line ending "see Calculated Quantities", a section removed
           from this screen on 2026-09-01 (client screenshot 2660). Carried on
           the row rather than looked up again, so the words the planner reads on
           Manual and the words they read on Yarn Process cannot drift. */
        refusal: p.refusal,
      });
    }
    return [...byBucket.values()];
  }, [preview, entries, lines]);

  /* A yarn-dyed cloth with no Mixing % on the master takes its blend from this
     BOM's own Yarn Dyed Details (RE 22, 2026-11-12) — `withYdRepeatBlend`, the
     same call the Save makes on the same repeats. */
  const compositionById = useMemo(
    () => withYdRepeatBlend(new Map((comp?.compositions ?? []).map((c) => [c.fabric_id, c])), ydRepeats),
    [comp, ydRepeats],
  );

  /**
   * Each declared fabric's OWN process route, straight off the SCREEN's own
   * `procs` state — the same rows `weightFor` (below) needs and the same rows
   * `normalizeProcesses`/`routesByFabricOf` (actions.ts) group on Save, so the
   * preview an operator sees while typing a Fabric Process loss % and the
   * figure the yarn purchase is stored against read the identical stage list
   * (2026-09-11 — see `yarnPurchase`'s own header on why this replaced the
   * per-yarn stage grid as the primary source).
   */
  const routesByFabric = useMemo(() => {
    const out = new Map<string, RouteStage[]>();
    for (const p of procs) {
      if (!p.process_id) continue;
      const loss = numOrNull(p.loss_pct);
      const list = out.get(p.item_id) ?? [];
      /* THE PROCESS MASTER'S OWN KIND FLAGS (0564) — the screen's half of what
         `processKindsOf` reads server-side. `data.processes` is the same master
         list the Process ▾ is drawn from, so this costs no extra read. */
      const kind = data.processes.find((o) => o.id === p.process_id);
      list.push({
        combo: p.combo ?? null,
        /* CARRIED SINCE 2026-09-15 — without it a "Component Wise" route
           read as one route and stacked every panel's steps (`stagesForGroup`). */
        component_id: p.component_id ?? null,
        /* 0697 — the engine's layout axis; `routesByFabricOf` carries the same. */
        layout: p.layout ?? null,
        loss_pct: loss,
        /* 0606 — per-colourway losses, gated exactly as `normalizeProcesses`
           stores them (only an "All colours" step), so the preview and the
           stored purchase read the same figure. */
        color_losses: colorLossesFromDraft(p.color_wise_loss && !p.combo, p.color_losses),
        stage_id: p.stage_id,
        process_id: p.process_id,
        /* CARRIED SINCE 2026-09-16 (0564), and the reason is the same one
           `component_id` records one line up: the engine needs to know what
           KIND of step this is, and a route built without it suppresses
           nothing under Rule 2.

           WITHOUT THESE TWO THE PREVIEW AND THE STORED FIGURE DIVERGE, which
           is the one thing `yarnPurchase`'s own header says must never happen
           here. `routesByFabricOf` (actions.ts) carries them, so a fabric set
           to Greige Purchase would SAVE Rule 2's yarn — knitting suppressed —
           while this screen went on previewing Rule 1's. Both numbers look
           perfectly ordinary; only the planner acting on the preview finds
           out. */
        is_knitting: kind?.is_knitting ?? false,
        is_dyeing: kind?.is_dyeing ?? false,
        /* 2026-09-19 — which step is the print, so an unprinted colourway's
           ladder can leave the print stage out (`routeForPrint`). Carried by
           `routesByFabricOf` server-side in step. */
        is_print: kind?.is_print ?? false,
      });
      out.set(p.item_id, list);
    }
    return out;
  }, [procs, data.processes]);


  /**
   * EVERYTHING ONE FABRIC GROUP'S YARN DYED TABS NEED (0512), from an ANCHOR
   * LINE — the rows, the option lists, the composition and the handlers.
   *
   * A FACTORY TAKING AN ANCHOR, THOUGH IT HAS ONE CALLER TODAY. It was written
   * for two — the [Detail] popup and the Components rail section — until the
   * client scoped these tabs to the popup alone (2026-09-02, screenshots 2619 +
   * 2620: "from fabric line details tab only"). The rail section no longer asks,
   * so `detailYd` is the only call.
   *
   * IT STAYS A FACTORY RATHER THAN COLLAPSING TO A `useMemo` OFF `detailLine`,
   * because the thing that made it one is still true: this scope is a property of
   * an ANCHOR LINE, not of which overlay happens to be open, and a hook keyed on
   * `detailLine` would silently answer for the popup's cloth if a second caller
   * ever appears. It mirrors `panelHandlers(anchor)` beside it for that reason.
   *
   * The panels show ONE fabric's rows while the form holds every fabric's, which
   * is what lets the payload send them all without any overlay being open.
   */
  const ydFor = (anchor: LineRow | null) => {
    const key = anchor ? fabricGroupKey(anchor) : null;
    const address = {
      style_ref_no: anchor?.style_ref_no ?? "",
      structure_id: anchor?.structure_id ?? null,
      item_id: anchor?.item_id ?? null,
      /* THE ANCHOR'S YD PART (0596) — so a Top's popup adds rows to the Top's
         stripes, never the Bottom's. `fabricGroupKey(anchor)` above reads it. */
      yd_part: anchor?.yd_part ?? "",
    };
    return {
      repeats: key ? ydRepeats.filter((r) => ydAddress(r) === key) : [],
      combinations: key ? ydCombinations.filter((r) => ydAddress(r) === key) : [],
      /* THE ADDRESS IS STAMPED ON ADD, off the anchor — the one moment it is
         known without ambiguity.

         ## WITH NO ANCHOR THEY DECLINE, AND THAT IS NOT DEFENSIVE CODING
         (2026-09-11)

         `ChildGrid`'s `onAdd` is documented `() => boolean | void`, "return
         `false` to decline", and this is a real caller of that contract rather
         than a guard against an impossible state: the Repeats panel is MOUNTED
         WITH NO ANCHOR for as long as this screen is on screen. `Sheet` keeps
         its children in the DOM while closed — the closed state is `opacity-0`
         + `inert`, so the opening transition has something to animate — and
         `Tabs` mounts the ACTIVE panel, which is Repeats. So from the moment the
         list page renders, a `ChildGrid` with `seedRow` and zero rows exists and
         asks for one.

         Answering that ask wrote a repeat addressed to ("", null, null), which
         no line's filter ever matches, so it was invisible; and `mutYdRepeats`
         pairs `setDirty(true)`, so the screen armed `useUnsavedGuard` over work
         nobody had done, on a LIST page with nothing to lose. Declining writes
         nothing and flags nothing. */
      addRepeat: () => {
        if (!anchor) return false;
        mutYdRepeats((xs) => [...xs, blankYdRepeat(newKey(), address)]);
      },
      addCombination: () => {
        if (!anchor) return false;
        mutYdCombinations((xs) => [...xs, blankYdCombination(newKey(), address)]);
      },
      /* THE CLOTH'S OWN COMPOSITION, or null where the master states none —
         `mixingDetailRows` then refuses every Mixing % by name rather than
         assuming the yarn is the whole cloth. */
      composition: anchor?.item_id ? (compositionById.get(anchor.item_id) ?? null) : null,
    };
  };

  const patchYdRepeat = (key: string, patch: Partial<YdRepeat>) =>
    mutYdRepeats((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const removeYdRepeat = (row: { key: string }) =>
    mutYdRepeats((xs) => xs.filter((x) => x.key !== row.key));
  const patchYdCombination = (key: string, patch: Partial<YdCombination>) =>
    mutYdCombinations((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const removeYdCombination = (row: { key: string }) =>
    mutYdCombinations((xs) => xs.filter((x) => x.key !== row.key));

  /**
   * THE COLOR BREAKDOWN, BY POSITION (0560, redesigned 2026-09-15) — writes
   * one combo's colour at one INDEX against `CombinationsPanel`'s own
   * `positions` (one per dyed Mixing Details row of the open fabric group).
   * No add/remove: the column count already is the position count, so this
   * is the only mutation the Color breakdown needs.
   *
   * GROWS THE ARRAY LAZILY. A combo's `colors` need not be pre-padded to the
   * fabric's current position count — typing into position 2 before
   * position 1 has been touched extends the array with blank entries up to
   * that index, same "fill left to right, refuse nothing" shape every other
   * grid in this screen opens with.
   */
  const patchYdCombinationColorAt = (comboKey: string, index: number, yarn_color: string) =>
    mutYdCombinations((xs) =>
      xs.map((x) => {
        if (x.key !== comboKey) return x;
        const colors = [...x.colors];
        while (colors.length <= index)
          colors.push({ key: newKey(), yarn_color: "", dyeing_loss_pct: null });
        colors[index] = { ...colors[index], yarn_color };
        return { ...x, colors };
      }),
    );

  /* THE YARN OPTIONS ARE EVERY YARN THE BOM'S FABRICS NAME, shaped for a
     picker. `RepeatsPanel` narrows them to the open cloth's own composition; the
     wider list is passed so a HELD yarn that has since left that composition can
     still be named and tagged rather than vanishing. */
  const ydYarnOptions = useMemo(
    () =>
      (comp?.yarns ?? []).map((y) => ({
        id: y.id,
        code: null,
        name: y.name,
        inactive: y.inactive,
      })),
    [comp],
  );

  const ydYarnName = (id: string | null) =>
    (id ? (comp?.yarns ?? []).find((y) => y.id === id)?.name : "") ?? "";

  /** The [Detail] popup's own scope — the line it was opened from. */
  const detailYd = ydFor(detailLine);

  /**
   * The purchase weight for one yarn, its per-colourway breakdown, or the
   * refusal that stands in place of both.
   *
   * THE SAME FUNCTION THE ACTION STORES FROM — never a second formula, so the
   * figure the planner approves is the figure a yarn purchase is raised against.
   * It re-runs as the stages are typed, which is the whole point of the Loss %
   * cell: without it the planner types 3% and watches nothing happen.
   */
  /**
   * THE PER-SHADE DYEING LOSSES (0568), JOINED ONCE PER RENDER.
   *
   * PASSED NOW RATHER THAN WHEN THE LOSS COLUMN LANDS, and that is the whole
   * point. `yarnPurchase`'s `shades` parameter defaults to `[]`, so omitting it
   * is green today — every stored `dyeing_loss_pct` is 0 and a 0 grosses by
   * nothing. It would go wrong silently on the day a non-zero loss can first be
   * typed: the save path passes shades (`yarnShadesOf` in actions.ts) and this
   * preview would not, so the screen would show one purchase weight and the
   * database store another. `yarn-process.ts`'s header calls that the one thing
   * that must never happen here.
   *
   * Pairing the fix with the Loss column would work and asks the person adding
   * that column to remember this. Passing it now means they cannot get it
   * wrong — the trap is closed by the code rather than by a note.
   *
   * A PLAIN `const`, NOT A `useMemo`: it is a cheap pass over rows this
   * document already holds, and AGENTS.md's hooks rule has cost this module
   * three memos already for exactly that reason. Hoisted out of `weightFor`
   * though — that runs per yarn ROW, and `yarnShadesFrom` calls
   * `mixingDetailRows` internally, which is the loop the server's own comment
   * says it hoisted this join out of.
   *
   * The SHAPE is deliberately `yarnShadesOf`'s in actions.ts, not a second
   * implementation that happens to agree.
   */
  const yarnShades = (() => {
    /* ONE SET PER (FABRIC, YD PART) since 0596 — `yarnShadesOf` in actions.ts
       groups the same way, so a Top's stripes never gross a Bottom's weight. */
    const groups = new Map<string, { fabricId: string; part: string }>();
    for (const r of ydRepeats) {
      if (!r.item_id) continue;
      const part = ydPartKey(r.yd_part);
      groups.set(`${r.item_id}|${part}`, { fabricId: r.item_id, part });
    }
    return [...groups.values()].flatMap(({ fabricId, part }) =>
      yarnShadesFrom(
        fabricId,
        ydRepeats.filter((r) => r.item_id === fabricId && ydPartKey(r.yd_part) === part),
        compositionById.get(fabricId) ?? null,
        /* `sno` FROM ROW ORDER, which is precisely how the payload above
           numbers these colours (`sno: i + 1`). Deriving it the same way is
           what keeps the preview's stripe pairing identical to the stored
           one — `yarnShadesFrom` pairs share to colour BY POSITION. */
        ydCombinations
          .filter((c) => c.item_id === fabricId && ydPartKey(c.yd_part) === part)
          .map((c) => ({
            ...c,
            colors: c.colors.map((x, i) => ({
              sno: i + 1,
              dyeing_loss_pct: x.dyeing_loss_pct,
              yarn_color: x.yarn_color,
            })),
          })),
        undefined,
        part || null,
      ),
    );
  })();

  /* WHERE EACH FABRIC COMES FROM, hoisted out of `weightFor` so the
     conversion plan below reads the identical map. */
  const sourceMap = new Map(
    [...new Set([...procScopes.map((s) => s.item_id), ...routeSources.keys()])].map((id) => [
      id,
      sourceOf(id),
    ]),
  );
  const fabricUom = data.uoms.find((u) => u.id === fabricGross.find((f) => f.uom_id)?.uom_id);

  /**
   * LOOSE FABRIC CONVERSION (0633) — which yarns are unravelled from which
   * loose fabric, off the DERIVED rows (what the payload sends), planned once
   * per render. `normalizeYarns` (actions.ts) calls the same `planConversions`
   * on the same inputs, so the converted weight previewed is the one stored.
   * Plain consts, not memos: a pass over this document's own rows.
   */
  const conversionLinks = conversionLinksOf(yarnRows, isUnravelling);
  /* 0645 — each colour's own loose fabric and loss (the [Click] Details). */
  const conversionDetails = conversionDetailsOf(yarnRows, isUnravelling);
  const looseFabricIds = new Set(linkedLooseFabricIds(conversionLinks, conversionDetails));
  const conversionPlan = planConversions({
    links: conversionLinks,
    details: conversionDetails,
    // The yarn CONVERSION step's own loss (2026-09-26) — `normalizeYarns` passes the same.
    stepLosses: conversionStepLossesOf(yarnRows, isUnravelling),
    // Colours the yarn's other steps take (2026-09-29) — the Save passes the same.
    claimed: claimedColoursOf(yarnRows, isUnravelling),
    isUnravelling,
    fabrics: fabricGross,
    compositions: compositionById,
    routesByFabric,
    decimals: fabricUom?.decimal_places_allowed ?? null,
    sourceByFabric: sourceMap,
    nameOf: (id) => fabricById.get(id),
    // The stripes split each colourway across Color 1, Color 2… (2026-09-26).
    shades: yarnShades,
  });
  /**
   * A YARN'S STRIPE COLOURS for the conversion Details' Description (user
   * 2026-09-26: "need to list that Color 1, Color 2 etc colour"). One option
   * per stripe POSITION this yarn feeds on Yarn Dyed Details.
   *
   * THE COLOUR NAME ONLY — "BLUE", not "Color 1 — BLUE (20%)" (user 2026-09-26,
   * screenshot 3104: "just show the color name, no need that color1 and
   * percentage mixing, remove it").
   */
  const stripeColoursOf = (yarnId: string) => {
    /* ONE OPTION PER COLOUR (user 2026-09-26: "one by one one color") — when
       Color 1 is WHITE on one colourway and RED on another, WHITE and RED are
       two rows, not "WHITE / RED". The VALUE is the colour, which is what
       `planConversions` matches a row by first; a stripe with no colour typed
       yet stands in as its position ("Color 1"). Stripe order, then the order
       the colourways name them. */
    const byPos = new Map<string, string[]>();
    for (const sh of yarnShades) {
      if (sh.yarn_id !== yarnId || !sh.position) continue;
      const held = byPos.get(sh.position) ?? [];
      byPos.set(sh.position, held);
      const name = sh.colour?.trim() || sh.position;
      if (!held.includes(name)) held.push(name);
    }
    const out: { value: string; label: string; positions: string[] }[] = [];
    for (const [position, names] of [...byPos.entries()].sort(([x], [y]) =>
      x.localeCompare(y, undefined, { numeric: true }),
    )) {
      for (const n of names) {
        const held = out.find((o) => o.value.toUpperCase() === n.toUpperCase());
        if (held) {
          if (!held.positions.includes(position)) held.positions.push(position);
        } else {
          out.push({ value: n, label: n, positions: [position] });
        }
      }
    }
    return out;
  };
  /** The yarns a loose fabric is unravelled into — for its Fabric Process row. */
  const yarnsConvertedFrom = (fabricId: string) =>
    yarnRows
      .filter(
        (y) =>
          conversionLinks.get(y.item_id) === fabricId ||
          (conversionDetails.get(y.item_id) ?? []).some((d) => d.source_loose_fabric_id === fabricId),
      )
      .map((y) => y.name);
  /** A loose fabric must be GREIGE cloth — a yarn-dyed one cannot be dyed
   *  with the body. Held value kept, the "Disabled rows" rule. */
  const looseFabricOptions = fabrics.filter((f) => !isYarnDyed(f.fabric_type));

  /**
   * THE ROUTE THE SPEC INJECTS (0633 §3C) — picking a Source Loose Fabric gives
   * it [GREIGE] KNITTING → [DYED] DYEING (CONVERSION left it 2026-09-26 — a yarn step only) on Fabric Process,
   * once: a loose fabric that already has a route keeps it untouched. Each
   * process is found by the master's KIND FLAG and each stage by the process's
   * own base classification (`stage_roles`), never by a name or a code string.
   * Losses are left for the planner, except the unravelling step's 2.00 %
   * (the spec's default).
   */
  const injectLooseRoute = (fabricId: string) => {
    if (procs.some((p) => p.item_id === fabricId)) return;
    /* KNITTING and DYEING only — CONVERSION is a yarn step (2026-09-26), so it
       is never placed on the loose fabric's route; see `processesForFabric`. */
    const live = data.processes.filter((p) => p.for_fabric && !p.is_unravelling && !p.inactive);
    const steps = [
      { p: live.find((x) => x.is_knitting), loss: "" },
      { p: live.find((x) => x.is_dyeing), loss: "" },
      /* NO CONVERSION STEP (2026-09-26): CONVERSION is a yarn step only — its
         loss is the yarn CONVERSION step's Loss % (2.00 by default there). */
    ].filter((x): x is { p: (typeof live)[number]; loss: string } => !!x.p);
    if (!steps.length) return;
    mutProcs((xs) => [
      ...xs,
      ...steps.map(({ p, loss }) => ({
        ...blankFabricProcess(newKey(), fabricId),
        stage_id: p.stage_roles.find((r) => r.is_base)?.stage_id ?? null,
        process_id: p.id,
        loss_pct: loss,
      })),
    ]);
  };

  const weightFor = (r: YarnRow) => {
    const uom = fabricUom;
    return yarnPurchaseWithConversion(r.item_id, conversionPlan, {
      fabrics: fabricGross,
      compositions: compositionById,
      routesByFabric,
      /* `combo` SCOPES THE LOSS AGAIN (0504, restored 0529) — the same call the
         action's `normalizeYarns` makes, so the preview and the stored figure
         stay one computation. This is now the YARN'S OWN stages on top of
         whatever its fabric(s) already contribute via `routesByFabric`. */
      /* `dyed` (2026-09-19) — a step in a coloured yarn stage is the hand-typed
         dyeing step; `yarnPurchase` leaves it out of the purchase weight when the
         shades already carry a dye loss. `writeYarns` marks it the same way.
         Less any CONVERSION step (0633) — its loss is the loose fabric's. */
      ownStages: withoutConversionSteps(r.stages, isUnravelling).map((st) => ({
        combo: st.combo || null,
        loss_pct: numOrNull(st.loss_pct),
        dyed: !!st.stage_id && dyedYarnStageIds.has(st.stage_id),
        /* 0606 — same gate as `writeYarns`. */
        color_losses: colorLossesFromDraft(st.color_wise_loss && !st.combo, st.color_losses),
      })),
      decimals: uom?.decimal_places_allowed ?? null,
      /* WHERE EACH FABRIC COMES FROM (0564) — BYTE-FOR-BYTE the expression the
         server's `sourceByFabricOf` uses, on purpose. This is one computation
         with two call sites, not two implementations that happen to agree: the
         preview and the stored figure must read the same sources, or a fabric
         set to Greige Purchase previews Rule 1's yarn (knitting still charged)
         and saves Rule 2's. `asFabricSource` is what makes a legacy row with no
         source, or an unrecognised string, read as Rule 1 rather than as
         "suppress everything" — the safe direction, since it buys slightly too
         much cloth rather than too little. */
      /* 2026-09-19: READ OFF THE ROUTE (`sourceOf`) for every fabric the
         route or a stored scope names — the server's `sourceByFabricOf` now
         reads the same derivation, so preview and stored figure still match. */
      sourceByFabric: sourceMap,
      /* PER-SHADE DYEING LOSS (0568) — see `yarnShades` above for why this is
         passed before the column that can set it exists. */
      shades: yarnShades,
    });
  };

  // ---- validity ------------------------------------------------------------

  const filledLines = lines.filter((l) => l.item_id);
  /** The same fact at the grain the Fabric Lines tab draws — see the header. */
  const filledAllocations = allocationRows.filter((l) => l.item_id).length;

  /**
   * `canSave` is DERIVED. The hand-assembled form is a list a screen can forget
   * to extend, and two shipped screens gate Save on an error two sections away
   * with nothing on screen to say so.
   *
   * The line problems are `extra` rather than `fields` because they are per-ROW:
   * `fields` addresses one control by id, and there is no single id for "the
   * consumption cell of whichever line is blank". The GRID's own `required`
   * holds the cursor there; this is what makes Save explain itself.
   */
  /**
   * WHAT AN UNANSWERED MANUAL ENTRY OWES, one message per offending entry (0494).
   *
   * ONE ENTRY PER ROW AND NOT ONE FOR THE SET, unlike every other `extra` here.
   * Those say "some line is missing a fabric" because the grid's own `required`
   * star is on screen pointing at which one. A size sheet is behind a BUTTON —
   * the planner cannot see which entry is short of which size — so the message
   * has to name the structure or Save refuses without saying what to open.
   *
   * `manualProblem` IS THE RULE, and it is the same function the overlay's Done
   * button reads and the same sentences `fabricRequirementFor` refuses with.
   * Restating "every size needs a weight" here in this screen's own words is
   * exactly the two-spellings failure this file keeps recording.
   *
   * A BLANK ENTRY IS NOT A PROBLEM. A new BOM opens on one (the `seedRow` rule),
   * and an entry naming nothing is scaffolding the save drops — the same test
   * `normalizeManualEntries` applies, kept in step deliberately.
   */
  const manualBlockers = entries.flatMap((e) => {
    if (!e.structure_id && e.panels.length === 0) return [];
    const problem = manualProblem(
      entryLike(e),
      orderSizesFor(e.style_ref_no),
      gsmForStructure(e.structure_id),
    );
    if (!problem) return [];
    const name = data.structures.find((x) => x.id === e.structure_id)?.name;
    return [
      {
        section: "manual",
        label: "Manual entry",
        message: name ? `${name}: ${problem.refused}` : problem.refused,
        kind: "custom" as const,
      },
    ];
  }).concat(
    /* A FINISH DIA OF THE WRONG KNIT FAMILY (client 2026-09-19) — the same
       function `updateFabricBom` runs on the payload, so the screen and the
       server refuse the same row with the same sentence. */
    manualDiaKnitProblems(
      entries,
      dias,
      (itemId) => knitCodeOfFabric(itemId),
      (itemId) => fabricById.get(itemId) ?? "This fabric",
    ).map((message) => ({
      section: "manual",
      label: "Manual entry",
      message,
      kind: "custom" as const,
    })),
    /* YD PARTS (0596) — a yarn-dyed cloth allocated more than once must name
       every allocation, and every Manual entry of it must say which one it
       weighs. `ydPartProblems` is the function the server runs on the payload. */
    ydPartProblems(
      lines,
      entries,
      (itemId) => isYdFabric(itemId),
      (itemId) => fabricById.get(itemId) ?? "This fabric",
    ).map((message) => ({
      section: message.includes("Fabric Allocation.") ? "lines" : "manual",
      label: message.includes("Fabric Allocation.") ? "Fabric Allocation" : "Manual entry",
      message,
      kind: "custom" as const,
    })),
  );

  /**
   * THE FABRIC PROCESS SECTION'S FIRST SAVE-BLOCKING RULE (0570).
   *
   * The `process` entry in `sections` above has carried a comment since 0492
   * saying it "declares none today … if it ever grows a rule" — this is that
   * rule, and the client asked for the strict reading on 2026-09-18 (block the
   * save, both faults). A stage/process pair that cannot happen physically is
   * not a half-answered document like an unmeasured loss: it books a roll's
   * weight to the wrong one of the four stock ledgers, and warehouse stock,
   * material availability and valuation are all wrong from there on.
   *
   * ONE MESSAGE PER OFFENDING ROW, NAMING THE FABRIC — the exception the
   * Manual-entry blockers above already earn, and for the same reason: the
   * route grids are one card per fabric down a long tab, so "some route goes
   * backwards" would send the planner hunting. Each sentence is the one the
   * grid renders inline under the very cell at fault.
   *
   * GATES PER FABRIC, NOT GLOBALLY. `printDeclared` is the order's, but
   * `fabricIsYarnDyed` is a property of the fabric, and handing the shared
   * rule the wrong gate is how a narrowing and its twin come to disagree —
   * the divergence that has already happened three times in this module.
   */
  const routeBlockers = [
    ...stageRouteProblems(procs, data.processes, data.processLookups.stages, {
      /* PRINT IS PER BRANCH SINCE 2026-09-19 — the same `printedGroup` the
         grid's `printDeclaredFor` reads, so the twin and the Save gate cannot
         disagree about which branch may print. */
      gatesFor: (itemId, combo, componentId) => ({
        printDeclared: printedGroup(lines, itemId, combo, [componentId]),
        fabricIsYarnDyed: isYarnDyed(fabricTypeOf(itemId)),
        fabricIsPieceDyed: isPieceDyed(fabricTypeOf(itemId)),
        /* 0633 — CONVERSION runs on a linked loose fabric's route only. */
        looseFabricRoute: looseFabricIds.has(itemId),
      }),
      fabricName: (itemId) => fabricById.get(itemId) ?? "This fabric",
    }),
    /* LOOSE FABRIC CONVERSION (0633) — a CONVERSION step names its source, a
       linked loose fabric keeps its CONVERSION step (the spec's "prevent
       deleting a loose fabric line while linked"), and nothing else runs one.
       `conversionProblem` (actions.ts) refuses the same sentences. */
    ...conversionStepProblems({
      yarns: yarnRows.map((y) => ({ name: y.name, stages: y.stages })),
      links: conversionLinks,
      details: conversionDetails,
      routeSteps: procs,
      isUnravelling,
      fabricName: (itemId) => fabricById.get(itemId) ?? "This fabric",
    }).map((message) => ({ item_id: "", row_key: "", message })),
    /* CHECKPOINTS A + B (client 2026-09-19): a printed line whose route never
       prints, and a Printing step serving no printed line. The server's
       `printRouteProblem` runs the identical function on the payload. */
    ...printRouteProblems(
      procs,
      lines,
      (processId) => !!data.processes.find((o) => o.id === processId)?.is_print,
      {
        fabricName: (itemId) => fabricById.get(itemId) ?? "This fabric",
        componentName: (id) => data.components.find((c) => c.id === id)?.name ?? "",
      },
    ),
    /* A FABRIC BOUGHT IN ONE BRANCH AND KNITTED IN ANOTHER — `sourceFromRoute`
       refuses it, because yarn is bought per fabric, not per colourway. */
    ...[...routeSources].flatMap(([itemId, s]) =>
      typeof s === "string"
        ? []
        : [{ item_id: itemId, row_key: "", message: `${fabricById.get(itemId) ?? "This fabric"}: ${s.refused}` }],
    ),
  ];

  const validity = sectionValidity({
    /* `colors` WAS LISTED HERE THOUGH IT DECLARED NO PROBLEMS, until the
       "Fabric BOM" and "Color/Print Details" rail tabs were merged into one
       2026-09-09 — see the note on the palette panels themselves, inside
       `bom`'s own `content`. One rail row now, so one entry; the palette
       panels' own (lack of) Save-blocking behaviour is unchanged, just no
       longer a separate stop for `revealFirstProblem` to name.
       `components` IS LISTED THOUGH IT DECLARES NO PROBLEMS, for the reason
       `colors` used to demonstrate. The array is the rail's ORDER, which is
       what `revealFirstProblem` steps through — a section missing from it is
       a section the reveal cannot land on if it ever grows a rule. It
       declares none today: a panel nobody has mapped is an ordinary
       half-answered document, and `fabricBomLineInput` already refuses a
       line that names a fabric with no Open/Tubular. */
    sections: [
      { key: "bom" },
      { key: "lines" },
      { key: "components" },
      /* `manual` DOES declare problems — see `manualBlockers` in `extra`. Its
         position here is the RAIL's order and must stay in step with the
         `sections` array below, because `revealFirstProblem` walks this list:
         a Save blocked on a missing size has to land on the sheet that fills it.
         It sits between the lines and the route for the reason legacy puts the
         Manual tab between FabricAllocation and YarnProcess — the consumption is
         settled before the cloth is routed. */
      { key: "manual" },
      /* `process` IS LISTED FOR `components`' REASON EXACTLY — the array is the
         rail's order, which `revealFirstProblem` steps through, so a section
         left out of it is one the reveal cannot land on if it ever grows a rule.
         It declares none today: a fabric bought finished runs no route, and a
         route with unmeasured losses is an ordinary half-answered document. */
      /* `yarns` IS LISTED FOR THE SAME REASON as `components` and `process`, and
         declares no problems for `process`' reason one material earlier: a yarn
         bought ready-dyed runs no route, and a route with unmeasured losses is
         an ordinary half-answered document. Its POSITION is the rail's, and the
         rail's is legacy's — YarnProcess before FabricProcess, because yarn is
         dyed and wound before it is knitted. This array must stay in step with
         the `sections` array below or `revealFirstProblem` walks a different
         order from the one the operator sees. */
      { key: "yarns" },
      { key: "process" },
    ],
    values: form,
    fields: [
      {
        section: "bom",
        id: "fb-order",
        label: "Garment order",
        required: true,
        empty: (f) => !f.garment_order_id,
      },
      { section: "bom", id: "fb-date", label: "Date", required: true, empty: (f) => !f.bom_date },
    ],
    extra: [
      /* THE STAGE RULES (0570) — one per offending route row, already worded
         and already carrying their section. `kind: "custom"` like every other
         cross-field answer here: there is no single control id for "the Stage
         cell of whichever step goes backwards", so the reveal lands on the
         Fabric Process tab and the grid's own inline twin points at the row. */
      ...routeBlockers.map((b) => ({
        section: "process" as const,
        label: "Fabric Process",
        message: b.message,
        kind: "custom" as const,
      })),
      /* THE YARN SIDE OF THE STAGE RULE (client 2026-09-21): a yarn step its
         Stage does not run, or a stage opened by a non-base step. The grid's
         inline twins name the row; `writeYarns` refuses the same sentences. */
      ...yarnStageProblems(
        yarnRows.map((y) => ({ name: y.name, stages: y.stages })),
        data.yarnProcesses.filter((p) => p.for_yarn).map((p) => ({ ...p, stage_roles: p.stage_roles ?? [] })),
        data.yarnStages,
      ).map((message) => ({ section: "yarns" as const, label: "Yarn Process", message, kind: "custom" as const })),
      /**
       * THE YARN ROWS MUST BE DERIVED BEFORE THIS DOCUMENT CAN BE SAVED.
       *
       * `yarnRows` comes from `comp`, which an effect fills from
       * `loadBomYarnComposition`. Until that resolves, `comp` is null and
       * `yarnRows` is `[]` — and `[]` is what the payload sends, which the save
       * path could not tell apart from "this BOM buys no yarn". It deleted
       * every stored yarn row and put nothing back (HO/RE/26-27/0007,
       * 2026-09-16: the report went from naming a unit problem to "no stored
       * yarn purchase yet", and the figures a PO is raised against were gone).
       *
       * `writeYarns` REFUSES THAT SAVE NOW, which stops the data loss but
       * leaves the operator with an error and nothing on screen explaining
       * when it is safe to try again. This is the half that belongs here:
       * AGENTS.md's "stated vs enforced" — a rule the server enforces and the
       * screen does not express is a rule the operator meets as a mystery.
       *
       * SCOPED TO A DOCUMENT THAT NAMES CLOTH. `fabricIdKey` empty means no
       * fabric has been chosen, and `comp` is then `EMPTY_COMPOSITION` rather
       * than null — a genuinely yarn-less BOM saves exactly as before.
       */
      ...(fabricIdKey && !comp
        ? [
            {
              section: "yarns",
              label: "Yarn Process",
              message:
                "Yarn compositions are still loading — wait for Yarn Process to fill in before saving, or the yarn purchase cannot be worked out.",
              kind: "custom" as const,
            },
          ]
        : []),
      /**
       * NO FUTURE DATE (client 2026-09-01: "the system strictly
       * blocks/disallows selecting future/next dates").
       *
       * THE SECOND HALF OF THE RULE, and the half that actually refuses. `max`
       * on the input stops the PICKER offering a later day; it does not stop a
       * typed or pasted one, and AGENTS.md's date-year note records this very
       * input type accepting a six-digit year and reporting itself VALID. So the
       * ceiling is stated twice on purpose — the attribute guides, this refuses.
       *
       * COMPARED AS TEXT, deliberately, exactly as Order Entry's twin does: both
       * sides are `YYYY-MM-DD`, which sorts lexicographically as it sorts
       * chronologically, so this needs no Date parsing and cannot pick up a
       * timezone on the way. A blank date says nothing here — it is already
       * `required` above, and a blank field is not also a malformed one.
       *
       * AND NO ZOD TWIN, for Order Entry's reason: the server has no idea what
       * day it is for the operator, so a server-side ceiling would refuse a
       * legitimately-today document for the first hours of every morning. The
       * screen is the only door — fabric BOMs have no data-io import path.
       */
      ...(form.bom_date && form.bom_date > today()
        ? [
            {
              section: "bom",
              fieldId: "fb-date",
              label: "Date",
              message: "Date cannot be in the future.",
              kind: "custom" as const,
            },
          ]
        : []),
      ...(filledLines.length === 0
        ? [
            {
              section: "lines",
              label: "Fabric lines",
              message: "Add at least one fabric line.",
              kind: "custom" as const,
            },
          ]
        : []),
      ...(filledLines.some((l) => !l.item_id)
        ? [
            {
              section: "lines",
              label: "Fabric",
              message: "Every line needs a fabric.",
              kind: "custom" as const,
            },
          ]
        : []),
      /* NO CONSUMPTION GATE, AND NO SPLIT GATE (0494). Both blocked Save on
         values nothing computes from once the entries became the counting unit —
         the inverse of the stated-but-not-enforced trap, and the more expensive
         direction: a rule that is enforced without being real cages the operator
         on a cell they cannot learn the purpose of. `manualBlockers` is what
         refuses an unanswered document now, and it names the entry.

         `Unit` KEEPS ITS GATE, just below. `entryFabric` resolves the
         requirement's `consumption_uom_id` off the lines sharing the entry's
         structure, so it is written into every stored requirement row — it is
         the one of the four line cells 0494 did not void. */
      ...manualBlockers,
      /* THE YARN-DYED CELLS (0513) — from `missingFabricLineFields`, the same
         function that draws the `*` on the control and holds the cursor in it.
         One declaration, four enforcers (AGENTS.md); a gate written separately
         here is how a star and a refusal come to disagree.

         DEDUPED TO ONE ENTRY PER FIELD. Every line of a yarn-dyed fabric owes the
         same answer, so a ten-line BOM would otherwise print the same sentence
         ten times and bury everything else in the list. */
      ...[
        ...new Map(
          filledLines
            .flatMap((l) => missingFabricLineFields(l, fabricTypeOf(l.item_id)))
            .map((pr) => [pr.field, pr]),
        ).values(),
      ].map((pr) => ({
        section: "lines",
        label: pr.label,
        message: pr.message,
        kind: "custom" as const,
      })),
      ...(filledLines.some((l) => l.item_id && !l.consumption_uom_id)
        ? [
            {
              section: "lines",
              /* THIS REFUSAL NAMES NO CELL, BECAUSE THERE ISN'T ONE (0513).
                 `consumption_uom_id` is auto-filled from the fabric's
                 `base_uom_id`, so the only way to reach this state is a fabric
                 whose MASTER has no base unit — and the fix is on the master, not
                 on this screen. It says so rather than pointing at a Mixing Uom
                 cell that now means something else entirely. */
              label: "Fabric",
              message:
                "This fabric has no base unit on the material master, so its consumption has no unit",
              kind: "custom" as const,
            },
          ]
        : []),

    ],
  });

  const revealFirstProblem = () => {
    const p = validity.first;
    if (!p) return;
    toastError(p.message);
    shellRef.current?.goToSection(p.section, p.fieldId ? { fieldId: p.fieldId } : "problem");
  };

  // ---- Copy from another fabric BOM ----------------------------------------

  /**
   * THE OTHER FABRIC BOMs THIS ONE CAN COPY FROM (client 2026-09-01: "a Copy
   * option must be integrated into this screen so that users can easily
   * replicate or modify existing selections").
   *
   * NO SERVER CALL, BECAUSE THE LIST IS ALREADY HERE. `listFabricBoms` loads
   * every BOM with its lines and its dias for the work queue, and the editor is
   * rendered by the same component — so a "load that BOM" action would be a
   * second read of rows the browser is already holding. It also means Copy
   * works with no round trip, which is what makes it feel like a paste rather
   * than a fetch.
   *
   * ITSELF EXCLUDED, and a BOM with nothing to give excluded too: a source whose
   * dias and lines are both empty is a menu entry that can only disappoint.
   */
  /* 2026-12-01: the menu comes from a LIGHT list (`listFabricBomCopySources` — code,
     customer, order, and the two counts done in the database), not from every plan held
     in full; the chosen source is read when it is copied (`copyFromBom`). The note above
     about "no server call" no longer holds for the copy itself: one plan is read then. */
  const copySources = useMemo(
    () => copySourceList.filter((b) => b.id !== editId),
    [copySourceList, editId],
  );
  /** The Copy-from chooser (2026-10-16) — it replaced a native dropdown that
   *  could not be searched. */
  const [copyOpen, setCopyOpen] = useState(false);

  /**
   * COPY ANOTHER BOM'S SIZE DETAILS AND FABRIC LINES INTO THIS ONE.
   *
   * ## ADDITIVE, NEVER DESTRUCTIVE
   *
   * Copy names a document the operator did not write, so a version that replaced
   * would let one mis-click destroy an afternoon with no undo. Dias are matched
   * on (type, size) and lines on (structure, component, fabric), so copying the
   * same source twice adds nothing the second time.
   *
   * ## THE STYLE AND COMBO ARE DELIBERATELY NOT COPIED
   *
   * `style_ref_no` and `combo` are TEXT held BY VALUE (0407 · 0397) — they are
   * THIS order's addresses, and the source BOM belongs to a different order. A
   * copied "WHITE" this order has never heard of would explode into requirement
   * rows matching no approval quantity and refuse, which reads as an arithmetic
   * failure rather than as a line pointing at the wrong order.
   *
   * They arrive NULL instead, and null already means something exact and useful
   * here: "every style" and "every combo on the order" (see `FabricBomLine`). So
   * a copied line is a fabric, a component, a consumption and a wastage — the
   * engineering, which is what actually repeats between orders — addressed to
   * the whole order until the operator narrows it. What is copied is what
   * transfers.
   */
  function copyFromBom(sourceId: string) {
    fetchPlan(sourceId, copyFromLoaded);
  }

  /** Copy from a source plan already read (`copyFromBom`). */
  function copyFromLoaded(src: FabricBom) {

    /* TEXT SINCE 0566, and `String(Number(d))` had to go with it — that was
       what made "64.00" and "64" one key, and it turns "23 CM" into NaN. Trim
       and upper-case instead, which is the same identity `declaredDiaOptions`
       de-duplicates on, so Copy-from and the option list agree on what counts
       as the same dia. */
    const diaKey = (k: string | null, d: string | number | null) =>
      `${(k ?? "").trim()}${SEP}${d == null ? "" : String(d).trim().toUpperCase()}`;
    const heldDias = new Set(
      dias.map((d) => diaKey(d.knit_type || null, d.dia)),
    );
    const freshDias = (src.dias ?? []).filter(
      (d) => !heldDias.has(diaKey(d.knit_type, d.dia)),
    );

    /* The coordinate rides with the component — without it a Set item's
       BOTTOM ALL BODY was "already here" whenever TOP's was. */
    const lineKey = (l: {
      structure_id: string | null;
      coordinate_id: string | null;
      component_id: string | null;
      item_id: string | null;
    }) => [l.structure_id ?? "", l.coordinate_id ?? "", l.component_id ?? "", l.item_id ?? ""].join(SEP);
    const heldLines = new Set(lines.map(lineKey));
    const freshLines = (src.lines ?? []).filter((l) => !heldLines.has(lineKey(l)));

    if (!freshDias.length && !freshLines.length) {
      // EMPTY-AND-EXPLAIN. A control that does nothing and says nothing reads
      // as broken.
      success("Everything on that BOM is already here");
      return;
    }

    if (freshDias.length) {
      mutDias((xs) => [
        // DROP A BLANK OPENING ROW rather than leaving it above the copied ones:
        // a grid opens on one empty row, and copying into it would leave a gap
        // at the top of a list the operator did not type.
        ...xs.filter((d) => d.knit_type || d.dia.trim()),
        ...freshDias.map((d) => ({
          key: newKey(),
          knit_type: d.knit_type ?? "",
          dia: d.dia == null ? "" : String(d.dia),
        })),
      ]);
    }

    if (freshLines.length) {
      mut((xs) => [
        ...xs.filter((l) => l.item_id),
        ...freshLines.map((l) => ({
          ...blankLine(newKey()),
          // See the doc above: the ADDRESS is not copied, the engineering is.
          style_ref_no: "",
          combo: "",
          structure_id: l.structure_id,
          coordinate_id: l.coordinate_id,
          component_id: l.component_id,
          item_id: l.item_id,
          yd_part: l.yd_part ?? "",
          fabric_type: l.fabric_type ?? "",
          color_name: l.color_name ?? "",
          fabric_form: l.fabric_form ?? "",
          /* THE PANEL'S OWN ENGINEERING, same as component_id and structure_id
             beside it — layout_type is chosen once per panel and copying a
             panel's engineering is exactly what this recall does. */
          layout_type: l.layout_type ?? null,
          required_print: l.required_print ?? "",
          specification: l.specification ?? "",
          consumption_uom_id: l.consumption_uom_id,
          notes: l.notes ?? "",
        })),
      ]);
    }

    const said = [
      freshDias.length
        ? `${freshDias.length} size row${freshDias.length > 1 ? "s" : ""}`
        : null,
      freshLines.length
        ? `${freshLines.length} fabric line${freshLines.length > 1 ? "s" : ""}`
        : null,
    ].filter(Boolean);
    success(`Copied ${said.join(" and ")} — style and combo left blank`);
  }

  // ---- Color/Print Details columns (0490) ----------------------------------

  /**
   * THE THREE READ-ONLY PANELS SHARE ONE ROW SHAPE, so they share one column
   * pair — the same economy `dyeColumns` makes on the Garment Order tab, where
   * Yarn Dyeing and Fabric Dyeing are one definition branching on the row.
   *
   * PLAIN TEXT, NEVER A DISABLED `<Input>`. A greyed-out box says "you may edit
   * this once something else is true"; these are not editable here at all, and
   * a box the operator can click into and not change is the affordance that
   * makes them try. It also keeps them off the Tab path with no `tabIndex` to
   * set — a read-only value is not a field (AGENTS.md, "Tab lands on fields").
   */

  /**
   * THE EDITABLE COUNTERPART (client 2026-09-02).
   *
   * A REAL `<Input>`, WHICH REVERSES THE NOTE ABOVE. `colourColumns` renders
   * plain text and argues for it: "a box the operator can click into and not
   * change is the affordance that makes them try". That was right while the
   * panel was read-only and is exactly backwards now — the operator MAY change
   * it, so the box is the affordance that says so, and the value rejoins the Tab
   * path as a field (AGENTS.md, "Tab lands on fields") without a `tabIndex`.
   *
   * NO `required`. A blank row is a row the operator has not finished, not a
   * record that cannot be saved: `paletteDiff` drops blanks, so an unfilled
   * "+ Add colour" costs nothing and stores nothing. Marking it required would
   * hold the cursor in a cell whose only correct exit is to leave it empty.
   *
   * CAPS COME FROM THE PRIMITIVE. `Input` capitalises unless a call site opts
   * out (AGENTS.md, "CAPITALS"), and the payload's own schema upper-cases again
   * — the write-side half of that rule, which is what protects the value when it
   * arrives from anywhere other than this box.
   *
   * The width stays 18rem so all four panels still declare the same total and
   * their boxes still line up in the 2x2 (screenshot 2582).
   */
  const editableColourColumns = (
    header: string,
    panel: "fabric" | "yarn" | "prints",
  ): ChildGridColumn<PaletteRow>[] => [
    {
      header,
      /* 15rem — 240px. All three colour panels share it, and the Dia
         panel's two columns total the same (130 + 110), so the four cards hug
         to one width: 32px of ordinal + 240 + 32px of ✕ = 304px.
         CHANGE ONE OF THE THREE AND CHANGE ALL THREE. */
      width: "15rem",
      cell: (r) => (
        <Input
          /* NO `max-w-[200px]` SINCE 2026-10-03 (`erp-sheet-grid`): the
             panel is a sheet grid now, where the cell IS the box, so the
             input fills it rather than sitting as a box inside it. */
          value={r.value}
          onChange={(e) => setPaletteCell(panel, r.key, e.target.value)}
          aria-label={header}
        />
      ),
    },
  ];

  /**
   * `mobileRowFor` IS GONE WITH THE GRIDS THAT USED IT (2026-09-03).
   *
   * It supplied `renderMobileRow` to the four Colour/Print panels — the
   * labelled stacked fallback `ChildGrid` renders below its table threshold,
   * whose own default is a bare div with no visible label. Those panels are
   * `PaletteTable`s now (see the note there for why they had to leave
   * `ChildGrid` at this width), and a hand-rolled table has no card mode to
   * fall back to, so there was nothing left for it to feed.
   *
   * THE LESSON IT CARRIED IS STILL TRUE, and belongs to whoever adds the next
   * `ChildGrid` here: dropping `renderMobileRow` as redundant is a mistake this
   * file has made once already — see the note on the Fabric Lines grid, which
   * still passes one.
   */

  const diaColumns: ChildGridColumn<DiaRow>[] = [
    {
      header: "Type",
      /* 8.125rem — 130px, enough for "Circular Knit", the longest option,
         which the original 7rem/112px clipped. 130 + 110 = 240, matching the
         single colour column beside it. */
      width: "8.125rem",
      cell: (r) => (
        <Select
          compact
          aria-label="Knit type"
          value={r.knit_type}
          onChange={(e) => setDiaCell(r.key, { knit_type: e.target.value })}
        >
          <option value="" />
          {KNIT_TYPE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      ),
    },
    {
      /* THE LEGACY HEADER, WORD FOR WORD. One column for three words because it
         is one answer: a circular knit states a diameter, a flat knit or a woven
         states a width, and which of the three it is has just been said in the
         cell to its left. Naming them separately would be three columns, two of
         them empty on every row. */
      header: "Dia / Size / Width",
      /* NO `align: "right"` ANY MORE (client 2026-09-03: "align inputs to the
         left within their table cells"). It was what pushed the box to the far
         side of the cell, which only became visible once the box stopped
         filling the cell — while it was 100% wide, left and right looked the
         same. The DIGITS stay right-aligned inside the box (`text-right` on
         the control): that is the numeric convention and it is about the value,
         not about where the control sits. */
      /* 11rem, THE SAME AS THE COLOUR COLUMN BESIDE IT — this panel sits under
         Fabric Dyeing in the 2×2, so a matching width is what puts their two
         column edges on one line. Undeclared, this cell was the worst offender
         in screenshot 2582: a number box the width of the whole pane. */
      /* 6.875rem — 110px. A diameter or a width is a two- or three-digit
         number; the long part is the header above it, and a `<th>` may wrap. */
      width: "6.875rem",
      cell: (r) => (
        /* NO `inputMode="decimal"` AND NO `text-right` SINCE 0566 — this is a
           text field now. The attribute is what `Input`'s numeric guard keys
           off, so leaving it would refuse the very "23 CM" this change exists
           to allow; dropping it IS the documented opt-out. Left-aligned for the
           same reason the digits were right-aligned before: that convention is
           about a VALUE being a number, and this one is a label. */
        <Input
          aria-label="Dia / size / width"
          value={r.dia}
          onChange={(e) => setDiaCell(r.key, { dia: e.target.value })}
        />
      ),
    },
  ];

  // ---- the Yarn Process grid (0493) ----------------------------------------

  /**
   * TWO COLUMNS AND A FOLD — legacy's "Yarn Detail" grid (screenshot 2652).
   *
   * ## THE TREATMENTS MOVED OUT OF THE ROW AND UNDER IT (client 2026-09-03)
   *
   * "List the yarn — if the yarn is clicked show the S No / Stage / Process /
   * For / Descriptions / Loss %". This was three `ChildGrid` columns whose third
   * held the nested grid, so EVERY yarn drew its five-column route at once:
   * eight yarns is eight grids stacked, and the tab opened on a wall rather than
   * on the list of yarns legacy shows. `ProcessFoldList` draws the list and
   * unfolds one route at a time; see its header for why the panel could not be a
   * `ChildGrid` prop.
   *
   * THE WEIGHT STAYS, AND IT STAYS IN FRONT OF THE FOLD. Legacy has no such
   * column, but the client's 09-01 spec asks for it by name ("the final adjusted
   * purchase weights must automatically transfer … to the Budget"), and it is
   * the ANSWER the stages exist to move — a planner types a loss to watch this
   * figure change, so it has to be readable while the panel beneath is open.
   *
   * SEEDING IS NOW PAID FOR ON OPEN, which is a second gain rather than a side
   * effect. `YarnProcessGrid` passes `seedRow`, so with every panel mounted the
   * screen wrote a blank treatment into all eight yarns the moment the tab was
   * reached — marking a freshly-opened BOM unsaved before anything was typed.
   */
  const yarnColumns: FoldListColumn<YarnRow>[] = [
    {
      header: "Yarn",
      /* SIZED, WHICH IS WHAT MAKES THE WHOLE ROW HUG — see `hugsColumns` in
         `process-fold-list.tsx`. Unsized it took every spare pixel, and the two
         facts on this row sat at opposite edges of a 1,600px band (client
         2026-09-03, screenshot 142030). 22rem holds the muted line beneath the
         name, which is the longer of the two: a fabric's name carries its whole
         composition bracket, "SOLID SINGLE JERSEY (40'S COTTON COMBED) 100%".
         Past that `Truncated` reveals the rest, as everywhere else. */
      width: "22rem",
      /* PLAIN TEXT, NEVER A DISABLED PICKER — the palette panels' rule, stated
         there: "a greyed-out box says you may edit this once something else is
         true"; this is not editable at all, and a box the planner can click into
         and not change is the affordance that makes them try. It also keeps the
         cell off the Tab path with no `tabIndex` to set. */
      cell: (r) => (
        <div className="min-w-0">
          <div className="text-sm text-foreground">
            <Truncated>{r.name}</Truncated>
            {r.inactive && (
              /* THE "Disabled rows" TAG. A deactivated yarn is still what the
                 cloth is made of, so it is shown and bought; the tag says why it
                 cannot be found in the master any more. */
              <span className="ml-1 text-xs text-muted-foreground">(inactive)</span>
            )}
          </div>
          {/* WHICH FABRICS DECLARE IT. One yarn is legitimately in several, and
              a list of bare counts is unreadable without it. */}
          <div className="text-xs text-muted-foreground">
            <Truncated>{r.fabrics.join(" · ") || "—"}</Truncated>
          </div>
        </div>
      ),
    },
  ];

  /*
   * `Yarn Purchase Wt` AND `Treatments` WERE THE OTHER TWO COLUMNS, AND THE
   * CLIENT REMOVED BOTH (2026-09-03: "Yarn Purchase Wt, Treatments — no more
   * need this, the field just list by click, no need icon for listing, so
   * remove it"). With them went `yarnFoldSummary` and this list's `foldHeader`.
   *
   * THE FIGURE IS NOT LOST, ONLY UNSHOWN. `writeYarns` still computes it in the
   * same pass as the requirement it divides and stores it on
   * `order_fabric_bom_yarns.purchase_qty`, which is where the Budget reads it —
   * the tab was previewing a server figure, never producing one. What the
   * planner gives up is watching it move as they type a Loss %.
   *
   * THE REFUSAL SURVIVES, ONE LAYER IN. It was the red text in that column, and
   * deleting the column would have deleted the only sentence saying why a yarn
   * has no weight — "empty and explain, never a silent fallback" is not a
   * column, so it moved into the panel rather than going with it. See
   * `yarnPanel`.
   */

  const yarnPanel = (r: YarnRow) => {
    const w = weightFor(r);
    /* THE COLOURWAYS THIS YARN IS ACTUALLY NEEDED IN (0504, restored 0529) —
       read off the same breakdown the weight came out of, never the order's
       whole combo list (the cascading-filter rule, AGENTS.md). `""` is
       filtered out: it means "no colour axis on this fabric's requirement",
       not a colourway the `For` field could scope to. */
    const combos = isRefusal(w) ? [] : w.byCombo.map((c) => c.combo).filter(Boolean);
    return (
      <>
        {/* WHY THIS YARN HAS NO WEIGHT, and the only place left that says so
            since the Yarn Purchase Wt column went. It is the requirement
            engine's own sentence — "Enter the consumption for BLUE · M" — so it
            names the size to go and fill rather than announcing that something,
            somewhere, is missing.

            ONLY WHEN REFUSED. A yarn that computes says nothing here: a banner
            that is always present is chrome, and the planner stops reading it
            before the one day it matters. */}
        {isRefusal(w) && (
          <p className="mb-1.5 text-xs text-danger">{w.refused}</p>
        )}
        {/* WHAT THE CONVERSION COMES TO (0633) — the dyed yarn the unravelling
            must deliver, and the greige loose fabric to knit for it. Only on a
            converting yarn that computed; a refusal says why above. */}
        {(() => {
          const conv = conversionPlan.converted.get(r.item_id);
          if (!conv || isRefusal(conv)) return null;
          const unit = data.uoms.find((u) => u.id === conv.uom_id)?.code ?? "";
          const feeds = conv.fabricIds.map((id) => fabricById.get(id) ?? "").filter(Boolean);
          return (
            <p className="mb-1.5 text-xs text-muted-foreground">
              Unravelled from{" "}
              <span className="font-medium text-foreground">
                {fabricById.get(conv.loose_fabric_id) ?? "the loose fabric"}
              </span>
              : {fmtNumber(conv.qty)} {unit} dyed yarn
              {feeds.length ? ` for ${feeds.join(", ")}` : ""}
              {conv.looseKnitQty != null
                ? ` · knit ${fmtNumber(conv.looseKnitQty)} ${unit} of loose fabric`
                : ""}
              . Its greige yarn is bought on that yarn&apos;s own row.
            </p>
          );
        })()}
        <YarnProcessGrid
          rows={r.stages}
          onChange={(next) => setYarnStages(r.item_id, next)}
          processes={data.yarnProcesses}
          stages={data.yarnStages}
          /* THE FABRIC ROUTE'S OWN `Loss for` LIST (0519 · 0520) — PROCESS WISE
             / COLOR WISE, already loaded for `FabricProcessGrid` below. One list
             behind both `For` columns; see the prop. */
          lossFor={data.processLookups.lossFor}
          combos={combos}
          /* THE CONVERSION DETAILS LIST THIS YARN'S STRIPE COLOURS (user
             2026-09-26) — Color 1, Color 2… off Yarn Dyed Details, with the
             yarn colour each colourway puts there. */
          stripeColours={stripeColoursOf(r.item_id)}
          yarnName={r.name}
          /* 0606 — ASSORT COLOR-WISE LOSS; this BOM's yarn-stage table holds it. */
          colourLoss
          /* 0633 — LOOSE FABRIC CONVERSION: greige cloths a CONVERSION step
             may name, and the route injected when one is picked. */
          looseFabrics={looseFabricOptions}
          onLooseFabricPicked={injectLooseRoute}
          /* 0645 — the Details' rows when this yarn feeds no yarn-dyed colour. */
          orderCombos={comboOptions}
          /* THE SCREEN'S OWN GENERATOR, so a process added to a reopened BOM
             cannot collide with the keys `openExisting` has already issued. */
          newKey={newKey}
          /* The HOST screen's permissions standing in for "may I maintain this
             shared code list" — the model every `LookupDialogPicker` call site
             in this app uses. */
          canCreate={perms.canCreate}
          canEdit={perms.canEdit}
          readOnly={!perms.canEdit && !perms.canCreate}
        />
      </>
    );
  };

  // ---- the Fabric Process list (0492) --------------------------------------

  /**
   * LEGACY'S "Fabric Detail" ROW, COLUMN FOR COLUMN (client 2026-09-03,
   * screenshot 2653): `S No · Fabric Description · Type · Type · Assort Color ·
   * Components`, each fabric unfolding onto its own route.
   *
   * ## IT WAS A SENTENCE AND IS NOW A ROW, WHICH IS THE WHOLE REQUEST
   *
   * The same four facts were already on screen — as a muted subtitle reading
   * "SINGLE JERSEY · YELLOW, WHITE · FRONT BODY, SLEEVE" under the fabric's
   * name. Everything was there and nothing lined up: the operator could not read
   * DOWN a column to compare two fabrics' forms, because there was no column.
   * That is the difference between "the field is shown" and "the field is
   * mapped", and it is the second time this module has been told so.
   *
   * ## THE TWO COLUMNS BOTH HEADED "Type" ARE TWO DIFFERENT FACTS
   *
   * Legacy prints "Circular" then "Tubular" and heads both "Type", and they are
   * not variants of one answer:
   *
   *  - the first is the STRUCTURE's knit family (`categories.fabric_structure_id`
   *    → a `config_lookups` name, carried on the picker row as `knit`). It says
   *    how the cloth is MADE.
   *  - the second is the LINE's `fabric_form` (0495, open | tubular). It says how
   *    the roll reaches cutting. `component-map.ts` already records why both
   *    exist: "a circular knit is the one that can be either, which is exactly
   *    why both columns exist."
   *
   * The headers stay legacy's own words — the same call `Dia / Size / Width`
   * makes one section up — and `cardLabel` is what tells them apart in the
   * stacked layout, where two cells labelled "Type" would be a coin toss.
   *
   * ## ASSORT COLOR AND COMPONENTS ARE LISTED, NOT `[Click]`ed
   *
   * Legacy draws both as a button into a sub-list. Ours are DERIVED from the
   * fabric's own lines and are short — a fabric serves three colourways and two
   * panels — so the values themselves fit in the cell, and a click that reveals
   * text the cell could already have shown is a worse answer than showing it.
   * `Truncated` is what makes that safe on the fabric that serves eight: the
   * ellipsis is a promise the rest is reachable (AGENTS.md), and hovering keeps
   * it.
   *
   * ## EVERY CELL IS READ, AND THE ROUTE UNDERNEATH IS NOT
   *
   * Nothing here is typed: the description, both types, the colourways and the
   * panels are all stated on Fabric Lines or on the order, and a second editable
   * copy is the argument 0490 made for the palette panels and 0491 for the
   * Manual tab's first two levels. What the operator answers is the route in the
   * panel below.
   *
   * ## THE WIDTHS ARE A BUDGET, AND FABRIC DESCRIPTION IS WHAT THEY BUY
   *
   * Client 2026-09-03: "check the field size — I need compacted size and [the]
   * right mapping." Five fixed tracks summing to 29.5rem plus the S No and fold
   * tracks is ~672px of chrome, and everything left over goes to the ONE
   * flexible column — the fabric name, which carries its whole composition
   * bracket and is the only cell here that can genuinely run long. Widening any
   * of the five takes it out of that name, which is where the ellipsis appears.
   * The four short ones were cut on this pass (8/7/11/11 → 6/5.5/9/9): a knit
   * family is "Circular Knit" and a roll form is "Open" or "Tubular", so the
   * declared widths were sized for text that does not exist.
   */
  /* ONE CARD PER FABRIC — OR PER (FABRIC, LAYOUT) WHEN IT IS CUT BOTH WAYS (0697,
     client: "list Open Width and Tubular separately, like Manual"). A jersey with
     an Open Width body and Tubular sleeves is two cloths to the dye house, each
     with its own steps and losses, exactly as Manual already counts them as two
     entries. Its lines are split by their `fabric_form`, so each card lists its
     own colours and panels. A fabric cut one way, or with no form chosen yet,
     keeps its single card and `layout` stays null — every route saved before
     this, whose steps apply to every layout. */
  const routeRowFor = (g: (typeof fabricGroups)[number], layout: string | null) => ({
    key: layout ? `${g.item_id}|${layout}` : g.item_id,
    item_id: g.item_id,
    /** The cloth layout this card is for; null on a single-card fabric. */
    layout,
    name: g.name,
    lines: g.lines,
    /* PLAIN `map` + `rollUp`, NOT `useMemo` — a pass over one order's own lines,
       which AGENTS.md names as the shape a memo should be dropped from. */
    structureType: rollUp(
      g.lines.map((l) =>
        l.structure_id
          ? (data.structures.find((x) => x.id === l.structure_id)?.knit ?? "")
          : "",
      ),
    ),
    form: rollUp(g.lines.map((l) => fabricFormLabel(l.fabric_form))),
    /* THE CLOTH LAYOUTS THIS FABRIC IS CUT IN (0696) — 'open_width' /
       'tubular', translated from the lines' `fabric_form` ('open'/'tubular').
       Two readers: the "/ Open Width" tag in the card's heading, and the
       Process ▾, which withholds a step tagged with the other layout. A fabric
       cut both ways lists both, so nothing is withheld from it; one whose lines
       have not stated a form yet lists none, which withholds nothing either. */
    layouts: [
      ...new Set(
        g.lines.map((l) => widthFormOfFabricForm(l.fabric_form)).filter(Boolean),
      ),
    ].sort(),
    /* WHAT THIS FABRIC IS USED FOR, gathered from its lines rather than named
       again. A fabric on several lines is several colourways and several panels
       — which is exactly the fact that makes ONE route right for all of them, so
       the row says so instead of leaving the operator to wonder whether the
       route they are typing covers the collar as well as the body. */
    combos: [...new Set(g.lines.map((l) => l.combo.trim()).filter(Boolean))],
    panels: [...new Set(g.lines.map((l) => componentName(l)).filter(Boolean))],
    /* SAME FACT AS `panels` ABOVE, BY ID RATHER THAN BY NAME — what
       `processGroupsFor` (0528) needs to split a route "Component Wise".
       `panels` stays name-only: it is read-only prose on the outer row and
       has never needed an id to click through to anything. Deduped by
       `component_id`, the same panel identity `takenComponentIds` reads. */
    panelIds: [
      ...new Map(
        g.lines
          .filter((l): l is LineRow & { component_id: string } => !!l.component_id)
          .map((l) => [l.component_id, { id: l.component_id, name: componentName(l) }] as const),
      ).values(),
    ],
  });

  const fabricRouteRows = fabricGroups.flatMap((g) => {
    const forms = [
      ...new Set(g.lines.map((l) => widthFormOfFabricForm(l.fabric_form)).filter(Boolean)),
    ].sort();
    if (forms.length < 2) return [routeRowFor(g, null)];
    return forms.map((f) =>
      routeRowFor(
        { ...g, lines: g.lines.filter((l) => widthFormOfFabricForm(l.fabric_form) === f) },
        f,
      ),
    );
  });

  type FabricRouteRow = ReturnType<typeof routeRowFor>;

  /** Does a stored step show on this card? An untagged step applies to every
   *  layout, so it shows on all of them until an edit gives it a home. */
  const inCard = (p: FabricProcessRow, r: { layout: string | null }) =>
    !r.layout || !p.layout || p.layout === r.layout;

  /**
   * THE FABRIC'S WHOLE ROUTE AFTER ONE CARD IS EDITED (0697).
   *
   * `all` is every stored step of the fabric, `next` the edited card's rows. On
   * a single-card fabric this is the old behaviour, and it clears any stale
   * layout tag. On a split fabric the card's rows are stamped with its layout,
   * the OTHER layout's rows are left exactly as they were, and any step that
   * was still untagged (a route typed before the fabric was split) is first
   * COPIED to every layout — otherwise the first edit of one card would claim a
   * shared step and the other layout would silently lose it, a route the engine
   * then grosses without that step and nothing on screen says so.
   */
  const routeAfterCardEdit = (
    r: FabricRouteRow,
    all: FabricProcessRow[],
    inScope: (p: FabricProcessRow) => boolean,
    next: FabricProcessRow[],
  ): FabricProcessRow[] => {
    const stamped = next.map((x) => ({ ...x, layout: r.layout }));
    if (!r.layout) return [...all.filter((p) => !inScope(p)), ...stamped];
    const layouts = fabricRouteRows.filter((x) => x.item_id === r.item_id).map((x) => x.layout as string);
    const exploded = all.flatMap((p) =>
      p.layout
        ? [p]
        : layouts.map((l) => ({ ...p, layout: l, key: l === r.layout ? p.key : newKey() })),
    );
    return [
      ...exploded.filter((p) => p.layout !== r.layout),
      ...exploded.filter((p) => p.layout === r.layout && !inScope(p)),
      ...stamped,
    ];
  };

  const fabricRouteColumns: FoldListColumn<FabricRouteRow>[] = [
    {
      /* `Truncated` because a fabric name carries its whole composition bracket
         and an ellipsis with nothing behind it is a dead end (AGENTS.md). */
      header: "Fabric Description",
      /* SIZED FOR THE SAME REASON THE YARN COLUMN IS, and in the same change:
         one unsized column is all it takes to turn a fold row into a band with
         its ends pushed apart. This list already sized its other four, so it was
         one declaration away from hugging. */
      width: "22rem",
      cell: (r) => (
        <div className="min-w-0">
          <div className="flex min-w-0 items-baseline gap-1.5 text-sm text-foreground">
            <Truncated>{r.name || "(fabric not in the master)"}</Truncated>
            {/* "FABRIC / Open Width" (0696) — the layout rides on the heading so
                a route is read as one cloth in one form. A fabric cut both ways
                says both; one with no form chosen yet says nothing. */}
            {r.layouts.length > 0 && (
              <span className="shrink-0 text-xs font-medium text-muted-foreground">
                / {r.layouts.map((l) => layoutTypeLabel(l)).join(" + ")}
              </span>
            )}
          </div>
          {/* NO LINE NAMES IT ANY MORE — see `fabricGroups`. Said in words,
              because a row that has simply lost its colourways looks like a row
              whose lines said nothing. The next save drops these route rows, and
              this is the operator's chance to see that coming. */}
          {r.lines.length === 0 &&
            (looseFabricIds.has(r.item_id) ? (
              /* A LOOSE FABRIC (0633) is on no line by design — knitted, dyed
                 with the body and unravelled, never cut. Said so, instead of
                 the "will be dropped" warning, which is not true of it. */
              <div className="text-xs text-muted-foreground">
                Loose fabric — unravelled into {yarnsConvertedFrom(r.item_id).join(", ") || "yarn"}
              </div>
            ) : (
              <div className="text-xs text-warning">
                no fabric line uses this any more — this route will be dropped on Save
              </div>
            ))}
        </div>
      ),
    },
    {
      header: "Type",
      cardLabel: "Knit type",
      width: "6rem",
      cell: (r) => (comboWise(r) ? <ClothText value={r.structureType} /> : null),
    },
    {
      header: "Type",
      cardLabel: "Roll form",
      width: "5.5rem",
      cell: (r) => (comboWise(r) ? <ClothText value={r.form} /> : null),
    },
    {
      header: "Assort Color",
      width: "9rem",
      cell: (r) => (comboWise(r) ? <ClothText value={r.combos.join(", ")} /> : null),
    },
    {
      header: "Components",
      width: "9rem",
      cell: (r) => (comboWise(r) ? <ClothText value={r.panels.join(", ")} /> : null),
    },
  ];

  /*
   * TYPE · TYPE · ASSORT COLOR · COMPONENTS · PROCESS SHOW ONLY UNDER COMBO
   * COLOR (user 2026-10-16, screenshot 3579: "these tabs only show while
   * enabling the combo color … if the combo color is disabled hide it").
   *
   * Per fabric: a row whose Route per ▸ Combo Color is off leaves those cells
   * empty. Per list: while NO fabric has it on, the columns and their headings
   * go altogether and the list keeps Fabric Description and Route per only.
   * The route is never lost with the Process column — with no fold button,
   * `ProcessFoldList` makes the whole line the opener (the Yarn Process shape,
   * still on the Tab path through `data-row-open`).
   */
  const comboWise = (r: { item_id: string }) => scopeFor(r.item_id).assort_color_wise;
  const anyComboWise = fabricRouteRows.some(comboWise);
  const shownRouteColumns = anyComboWise ? fabricRouteColumns : fabricRouteColumns.slice(0, 1);

  /**
   * HAS THE ORDER DECLARED A PRINT? (0528) — "if the user has not configured
   * an All-Over Print (AOP) or Roll form print under the Color/Composition
   * tab, block the dyer/planner from selecting Print as a process sequence
   * stage." `declaredPrints` IS that tab's Roll form prints panel (Color/
   * Print Details, 0490), already computed above from the DRAFT with a
   * fall-back to the loaded palette while the draft is still null — reused
   * rather than re-derived, so this gate and that panel can never read the
   * order's prints differently.
   */
  const printDeclared = declaredPrints.length > 0;

  // ---- sections ------------------------------------------------------------

  const sections: FullScreenSection[] = [
    {
      key: "bom",
      label: "Fabric Plan",
      icon: Layers,
      // NO `problems`. Pass `done` — the operator asked for the quiet dot rather
      // than a red count, and `footer.onBlockedSave` is what replaces it.
      done: !!form.garment_order_id,
      content: (
        <SectionBody title="Fabric Plan">
          {/* COPY FROM ANOTHER BOM (client 2026-09-01, point 4). It sits on THIS
              tab because that is where the client put it — "a Copy option must
              be integrated into this screen" — and because Size Details is the
              only thing on the tab an operator types, so it is the only thing a
              copy can save them.

              AT THE TOP OF THE TAB, NOT BETWEEN THE HEADER FIELDS AND THE
              PALETTE PANELS (operator, 2026-09-09: "move that copy from to
              the top ... now it's in between the screen"). It used to sit
              directly above the palette-panel row because that row was the
              only thing on the standalone "Color/Print Details" tab it could
              read as belonging to; merging that tab into this one (see the
              note on the palette panels below) left it stranded mid-page,
              under the Garment order / Date / Customer / Delivery fields and
              above everything else. It copies MORE than the palette now that
              the two tabs are one screen in the operator's eyes, so the top
              of the tab — before any of what it can fill in — is where it
              reads as an action ON the document rather than a control
              belonging to one panel under it.

              A `<Select>` USED AS A COMMAND, not as a value: choosing a source
              copies immediately and the box returns to blank. That is unusual
              enough to say out loud, and it is the honest shape — "copied from"
              is not a property of this BOM, so a control left showing a name
              would be claiming a link that nothing stores. The toast is what
              reports the result, and it names the counts because an additive
              copy that found nothing new is otherwise indistinguishable from a
              broken one.

              HIDDEN WITH NOTHING TO OFFER. On the first BOM in the system every
              source is excluded, and a permanently empty dropdown is the
              "permanently closed gate" this module has already been told off
              for once. */}
          {/* THE BUTTONS MOVED TO THE HEADER (user 2026-12-02, screenshot 4472): "Fill from
              Approved Sample" is gone — the sample fills itself when the editor opens
              (`fillFromSample(true)`), so the button repeated it — and Copy from… took the
              header slot the Reports button left, so no row of its own sits above the fields. */}
          {/* A SEARCHABLE CHOOSER, NOT A DROPDOWN (user 2026-10-16). It used to
              be a `<Select>` used as a command, unsearchable however many BOMs
              there were. Still additive: Copy adds only what is not here. */}
          <CopySourceChooser<(typeof copySources)[number]>
            open={copyOpen}
            onClose={() => setCopyOpen(false)}
            title="Copy from"
            intro="Adds the size details and fabric lines this plan does not have yet. Style and combo are not copied — they belong to the other order."
            items={copySources}
            getId={(o) => o.id}
            searchText={(o) => [o.code, o.customer, o.orderNo, o.re_no, o.smp_no, o.style_ref_no]}
            searchPlaceholder="Search SMP No, style, customer or RE No…"
            filters={
              pickedOrder?.customer_name
                ? [{ key: "customer", label: "This customer", test: (o) => o.customer === pickedOrder.customer_name }]
                : undefined
            }
            groups={
              pickedOrder?.customer_name
                ? [{ label: `This customer · ${pickedOrder.customer_name}`, test: (o) => o.customer === pickedOrder.customer_name }]
                : undefined
            }
            renderRow={(o) => {
              /* THE SHARED CARD (user 2026-12-02: "the finalized costing Copy from UI,
                 globally") — Sample Costing's and Accessories Plan's row, one list, no
                 right-hand preview. The plan's code moved into the muted line. */
              const approved = !!o.garment_order_id && !!raiseFor[o.garment_order_id];
              return (
                <CopySourceCard
                  picture={o.cover_path}
                  pictureBucket={o.cover_bucket}
                  lead={o.smp_no}
                  title={o.style_ref_no}
                  meta={[o.re_no ?? o.orderNo ?? o.code, o.customer, `${o.lines} ${o.lines === 1 ? "line" : "lines"}`].filter(Boolean).join(" · ")}
                  status={approved ? { state: "updated", label: "Approved" } : { state: "pending", label: "Under Progress" }}
                />
              );
            }}
            onCopy={(id) => {
              setCopyOpen(false);
              copyFromBom(id);
            }}
            copyLabel={(o) => `Copy ${o.re_no ?? o.code}`}
            emptyHint="No other fabric BOM to copy from yet."
          />
          {/**
           * WIDTHS, NOT TWELFTHS (client 2026-09-03: Customer and Delivery
           * "stretched excessively wide compared to their text content").
           *
           * THE PREVIOUS ANSWER WAS THE RIGHT MOVE INSIDE THE WRONG TRACK, and
           * its own comment said so. 2026-09-01 compacted this row by
           * re-dividing the twelfths — 4 + 2 + 4 + 2 in place of four `sm` —
           * because a ten-character date had been given the same width as an RE
           * number truncated to fit (screenshot 2591: "!6-27/0010 · 121212 ·
           * AARSAN AMERICAS LLC" with its own start scrolled off). That
           * un-truncated the order and it could not stop the stretching, because
           * a span is a SHARE of the section rather than a width: `xs` is still
           * ~195px for a ten-character date in an 1180px sheet and `md` ~390px
           * for a customer name, and it grows again in a 1440px pane. The old
           * comment named the reason it could go no further — "`w` cannot do
           * this: inside a FieldGrid the CELL still takes its column" — which is
           * exactly why the row now leaves the fractional track rather than
           * trying `w` inside it.
           *
           * So this is `FieldRow`, the primitive written for this case: each
           * field takes the width its data needs and the row ends where its
           * content ends. Its own rule applies here — "the sums-to-12 rule does
           * not apply and is not being broken", because a content-width row has
           * no twelfths to leave over.
           *
           * BOTH DATES TAKE THE SAME WIDTH, and that is a deliberate departure
           * from the brief, which asked for ~180px and ~160px. They hold the
           * same DD/MM/YYYY value; 20px between two boxes showing one kind of
           * value reads as a mistake rather than as proportion, and requirement
           * 2 of that same brief is that the row be consistent. `term` (176px)
           * is the vocabulary's width for it and is what the brief asked for on
           * the Date box exactly.
           *
           * THE FOUR WIDTHS ARE THE CLIENT'S OWN NUMBERS (2026-09-03: 340 · 145
           * · 150 · 130), AND THEY ARE NOT FROM `FieldWidth`.
           *
           * SAY SO RATHER THAN HIDE IT. `lib/ui/sizes.ts` holds FIVE widths for
           * the whole application and its stated failure mode is "a screen
           * measured against its own longest value" — which is exactly what
           * four hand-typed pixel values are. This row was asked for twice: once
           * as "proportional" (09-03, answered with `name`/`term` from the
           * vocabulary) and then again with the measurements written out, after
           * seeing that answer. The later instruction wins.
           *
           * WHAT THAT COSTS, so the next reader can weigh it: these four no
           * longer move when the sizes are re-tuned, and a fifth screen copying
           * them starts a sixth constant. If a third request lands here, the fix
           * is a NEW NAMED WIDTH in `lib/ui/sizes.ts` used by all of them — not
           * a fifth set of literals.
           *
           * `max-w` ON THE FIRST, `w` ON THE OTHER THREE, which is what was
           * asked and is also the right shape: the Garment order value is the RE
           * number, the style and the customer joined, so it takes what it can
           * up to 340px and the three fixed boxes never stretch.
           */}
          {/* UNIFORM 36px, AND IT HAS TO BE STATED HERE.
              `Input` is `h-9 @2xl/editor:h-8` — 36px, dropping to 32px inside an
              editor pane, which is the app's density rule (doc/ui/LAYOUT.md) and
              is what this row would otherwise take. The client asked for 36.
              `[&_input]:h-9` is a DESCENDANT selector, so it out-specifies the
              control's own class without `!important` and reaches the picker's
              trigger too — `RecordPicker` takes no `className`, and editing it
              would change every picker in the app.
              NOTE THE INCONSISTENCY THIS BUYS: every other control in this
              editor — the Markers grid, Panel Weights, the Components tree —
              stays 32px, so this row now stands 4px proud of them. That is the
              trade the measurements ask for; it is not an oversight. */}
          <FieldRow className="[&_input]:h-9">
            <Field
              label="Garment order"
              required
              className="w-full max-w-[340px]"
              htmlFor="fb-order"
            >
              <RecordPicker
                id="fb-order"
                label="Garment order"
                compact
                items={data.orders}
                value={form.garment_order_id}
                /**
                 * LOCKED THE MOMENT AN ORDER IS NAMED — not merely once saved
                 * (client 2026-09-01: "once an entry is made, the RE (Arry)
                 * Number must be completely locked and must not be allowed to be
                 * changed under any circumstances").
                 *
                 * It was `!!editId`, which left a saved-but-unsaved window: on a
                 * new BOM the operator could pick an order, enter half the
                 * fabric lines against it, then re-point the document at a
                 * different order — and every line they had typed would stay,
                 * silently describing quantities from an order that no longer
                 * owns them. `disabled` also takes the ✕ with it, which is the
                 * "remove option" the client asked to lose.
                 *
                 * THE PICKER IS STILL REACHABLE, because `openNew(null)` exists:
                 * the "+ Add" button opens the editor with no order, and that is
                 * the one state where this field must be answerable. Locking on
                 * `form.garment_order_id` rather than on the entry point is what
                 * keeps that path working while still closing the window above —
                 * and a mis-pick is undone with Cancel, which is the escape the
                 * strict-lock rule leaves open.
                 */
                disabled={!!form.garment_order_id}
                onChange={(id) => set({ garment_order_id: id })}
              />
            </Field>
            <Field label="Date" required className="w-[145px]" htmlFor="fb-date">
              {/* ORDER ENTRY'S DATE RULE, APPLIED HERE (client 2026-09-01: "use
                  our order entry order info tab date field logic here also").
                  Two halves, and it needs both:

                  · `max` STOPS THE PICKER offering a future day — "the system
                    strictly blocks/disallows selecting future/next dates". It is
                    the same attribute `hd-date` carries on Order Entry.
                  · The SAVE GATE (`futureDateProblems` below) is what actually
                    refuses one, because `max` is advisory: a native date input
                    still accepts a typed or pasted value past its ceiling, and
                    AGENTS.md's date-year note records this input type reporting
                    itself VALID on a six-digit year.

                  LOCKED ONCE SAVED — "once an order entry is saved, the user
                  must not be allowed to change or alter the date". Past dates
                  stay selectable while entering, which is the client's other
                  half ("the system allows selection of previous/past dates"). */}
              <Input
                id="fb-date"
                type="date"
                max={today()}
                disabled={!!editId}
                value={form.bom_date}
                onChange={(e) => set({ bom_date: e.target.value })}
              />
            </Field>
            <Field label="Customer" className="w-[150px]" htmlFor="fb-cust">
              {/* READ-ONLY, from the order. A readOnly field never holds the
                  cursor (AGENTS.md, Mandatory fields), which is right: its
                  source is the order picker above. */}
              <Input id="fb-cust" readOnly value={pickedOrder?.customer_name ?? ""} />
            </Field>
            <Field label="Delivery" className="w-[130px]" htmlFor="fb-del">
              <Input
                id="fb-del"
                readOnly
                value={pickedOrder?.delivery_date ? fmtDate(pickedOrder.delivery_date) : ""}
              />
            </Field>

          {/* ONE ROW: the four fields · Planning against (user 2026-12-02: "into single row
              ui alignment", screenshot 4472) — the same move Material BOM got the same day.
              The strip is a CHILD of the FieldRow, not a sibling: the row's box is a
              container and has no width of its own beside a flex sibling. The fields stay
              first in the DOM, so Tab starts on Garment order and the strip (no fields) is
              passed over. A narrow pane wraps the strip under the fields. */}
          <ProductionStrip
            className="min-w-0 flex-[1_1_34rem]"
            picked={!!form.garment_order_id}
            loading={orderLoading}
            error={orderErr}
            order={order}
            /* The Manual rail's three states, by the rail's own test (renderListItem),
               over every style's entries. */
            progress={entries.reduce(
              (a, e) => {
                const problem = e.item_id
                  ? manualProblem(entryLike(e), orderSizesFor(e.style_ref_no), gsmForStructure(e.structure_id))
                  : null;
                const st = !e.item_id ? "idle" : problem === null && !notOnAllocation(e) ? "ok" : "warn";
                a[st] += 1;
                return a;
              },
              { ok: 0, warn: 0, idle: 0 },
            )}
          />
          </FieldRow>

          {/**
           * ---------------- Palette panels (0490) — MERGED IN 2026-09-09
           * ----------------
           *
           * "Fabric BOM" and "Color/Print Details" were two rail tabs;
           * operator instruction 2026-09-09 ("merge it into a single tab")
           * folded the second into the first. Nothing below moved for any
           * reason but that — the panels, their data and every rule in the
           * comments that follow are exactly what the standalone
           * "Color/Print Details" tab carried, now rendered as the rest of
           * this section's content instead of behind its own rail row.
           *
           * `key: "colors"` IS GONE, not renamed — a second `FullScreenSection`
           * would still be a second rail row, which is the thing being
           * removed. `validity.sections` drops the matching entry for the
           * same reason: one section, one entry.
           *
           * `done` STOPPED BEING THE DIA. The standalone tab's dot answered
           * "has the operator typed the one thing only this tab can supply"
           * (the dia — the palette itself just arrives from the order, so
           * lighting the dot on it would credit the operator with the
           * order's own answer). A merged tab has one dot, and it is
           * `!!form.garment_order_id` — the same one "Fabric BOM" always
           * used, and the actual precondition for everything below reading
           * as anything but empty. The dia-typed signal has no dot to be
           * left on now; it is not lost information, it still drives the
           * dia panel's own empty/filled rows, only the RAIL no longer
           * summarises it.
           *
           * THE LEGACY TAB HAD FOUR PANELS AND THIS HAS FOUR PANELS (client
           * screenshot 2577): Fabric Colour, Yarn Colour, Roll form prints,
           * Dia / Size Width Details. What it does NOT have is the legacy
           * Style Detail tree beside them — the client's own instruction
           * ("in this screen in our application no need the style details
           * section", screenshot 2578), and the right call independently:
           * that tree is the ORDER's styles, combos and size quantities,
           * which this screen already names in its header and repeats down
           * the Fabric Lines grid's Style Ref No and Combo columns.
           *
           * ## THREE ARE READ AND ONE IS TYPED, WHICH IS THE WHOLE DESIGN
           *
           * The order already declares its palette on Garment Order ▸
           * Color/Print Details, and a fabric BOM names exactly one order.
           * Copying those lists here would be a second copy free to drift,
           * and would ask the operator to retype what they have already told
           * the order — see `getOrderPalette` and 0490's header for the
           * argument in full. Dia is the one panel the order cannot answer,
           * so it is the one panel with a table behind it.
           *
           * SO THE READ-ONLY PANELS ARE NOT THE THING THAT WAS JUST REMOVED.
           * Style Detail was redundant reference — data this screen shows
           * twice already. The dyeing type (Y/D, Melange, Dyed) appears
           * NOWHERE else on this screen: the line grid carries a colour NAME
           * but never how that colour is achieved, and that is exactly what
           * decides whether step 4 plans a yarn dyeing or a fabric dyeing.
           */}
          {/* CONDITIONAL, WHICH IS THE ONLY SHAPE A LINE UNDER A HEADING MAY
              TAKE HERE. `SectionBody`'s `hint` prop was REMOVED with all 51 of
              its call sites on 2026-08-17 ("a heading gets no explanatory
              sentence"), and the single exception that survived is the one this
              copies: Style ▸ Components says "Add coordinates first" only WHILE
              the Coordinate picker has nothing to offer.

              So this appears only when the order has declared no palette at all.
              With rows on screen the three panels explain themselves — they
              carry no "+ Add" and no ✕, which is what read-only looks like here
              — and a standing sentence saying so would restate what the operator
              can already see, which is the whole of the rule. With NOTHING on
              screen the same three panels are indistinguishable from a screen
              that failed to load, and the operator has no way to learn that the
              place to fix it is another screen: that is the "empty and explain,
              never a silent fallback" half of the nominated-vendor rule.

              GATED ON THE ORDER BEING READ (`palette !== null`), or it would
              flash during the round trip and read as an answer. */}
          {!form.garment_order_id ? (
            /* THE STATE SCREENSHOT 2580 WAS ACTUALLY IN, and the first cut had no
               words for it. A new fabric BOM names no order yet, so there is no
               palette to mirror — and three dash rows with no explanation say
               "this order declared nothing", which is a different and wrong
               claim. The order picker is one section up, so the sentence points
               at it rather than describing the emptiness. */
            <p className="mb-3 text-xs text-muted-foreground">
              Pick a garment order under Fabric Plan — the dyeing colours and
              prints it declares are shown here.
            </p>
          ) : null}
          {/* AND NO "this order declares no dyeing colours or prints yet"
              (client 2026-09-03). It was already on its second wording — it used
              to send the operator to Order Entry, and was reworded when these
              panels became editable on 2026-09-02 — and both versions sat above
              grids the operator can type into, each with its own "+ Add" button.
              An empty grid with an Add button is not a state that needs
              explaining.

              THE SENTENCE ABOVE IT STAYS, and the difference is the whole rule:
              with no ORDER picked there is nothing to add TO, so that one stands
              in place of content and points at the section that fixes it.

              KEPT ACROSS THE MERGE WITH `origin/master` (2026-09-03), which
              still carried the reworded sentence. Two branches touched this
              block the same day: that one rewrote the words, this one was told
              to delete them. A deletion and a rewording are not two opinions
              about the wording — the later instruction removes the thing the
              earlier one was improving, so the removal wins and the rewrite has
              nothing left to apply to. */}
          {/* A 2×2 (client 2026-09-01: "need to align the ui section make it
              organized"), AND FOUR ACROSS IS NOT AVAILABLE — see below.

              ## WHY NOT ONE ROW OF FOUR (tried and reverted, 2026-09-03)

              A `ChildGrid` in `responsive` mode renders its TABLE only above a
              container-query threshold and its stacked CARDS below it: `@lg`
              (512px) by default, `@md` (448px) with `narrow`, and 1024 / 1152 /
              1280 through `tableFrom`. There is nothing lower. The query
              resolves against the grid's own `@container` root, which is sized
              by whatever slot the screen puts it in.

              So four panels across a ~1180px pane give each one ~286px, every
              grid falls under 448 and all four render as CARDS: no table frame,
              no `#` / header / ✕ columns, and the Dia panel's two columns
              stacked vertically instead of side by side. That was the reported
              breakage, and it is arithmetic rather than a bug to fix here —
              four tables need 4 × 448 + gaps = 1828px, which is past even the
              `wide` cap of 1720.

              A 2×2 gives each panel half the pane, ~585px, comfortably over
              the 512px default. THAT is why this section is two by two.

              ## `wrap` WAS ALSO REJECTED, AND ITS FAILURE IS THE ONE A READER
              ## WOULD REPEAT:

              `wrap` fits as many peers per line as the room allows and lets the
              rest wrap. The Garment Order's Color/Print tab has THREE panels and
              that is exactly what it wants. Four is the case it handles badly:
              at this pane's ~1276px, three 21rem panels fit and the FOURTH
              wrapped alone onto a line of its own — where `flex-grow: 1` then
              stretched it edge to edge. That is screenshot 2582: three panels in
              thirds and Dia / Size Width Details running the full width beneath
              them, its value box about 1400px wide for a three-digit number.

              The default two-column grid has no such failure: four children
              auto-place as 2 + 2 with no basis to guess and no line that can end
              up holding one item.

              ## THE ORDER OF THE FOUR IS THE POINT OF THE ARRANGEMENT

              Auto-placement fills left to right, so this reads:

                  Fabric Colour    | Yarn Colour
                  Roll form prints | Dia / Size Width Details

              Fabric Colour and Yarn Colour are a PAIR — one column each, same
              kind of value, split only by which section of the order declared
              them — and putting them side by side is the arrangement the
              client chose for this same pair on the order's own tab
              (2026-08-12, screenshots 2269 · 2270). After them, the last
              panel the order declares and the one panel this BOM owns.

              THE ORDER OF THE FOUR IS THE CLIENT'S OWN LIST, in their words:
              "all the color, yarn color, and roll-form print details … must
              automatically auto-fill", then the Size Details section to add. So
              Colour · Yarn Colour · Roll form prints · Dia. (The first panel's
              own label was renamed "Colour" → "Fabric Colour" on 2026-09-09,
              to read as unambiguously paired with "Yarn Colour" beside it —
              the client's WORDS above still say "color", unchanged, because
              that is a quotation.)

              ## ONE ROW OF FOUR (client 2026-09-03)

              ## THE ROW BUDGET — 896px

              A card is 32px of ordinal + its columns + 32px of ✕, and the four
              slots are `flex-1` with `gap-3` (12px):

                  COLOUR             32 + 136 + 32 = 200
                  YARN COLOUR        32 + 136 + 32 = 200
                  ROLL FORM PRINTS   32 + 136 + 32 = 200
                  DIA / SIZE WIDTH   32 + (120 + 76) + 32 = 260
                                                    + 3 gaps = 896px

              896 clears the editor pane with room over, so nothing scrolls
              sideways at any width this editor is used at.

              ## `fill` STAYS OFF, AND THAT IS NOT OPTIONAL HERE

              `fill` suppresses `ChildGrid`'s hug so a panel takes the width its
              container gives it, which is the obvious pairing with `flex-1` —
              and it would break this row outright. A grid that does not hug
              renders `w-full min-w-[420px]` (child-grid.tsx), so four of them
              would demand 1680px + gaps and put the whole section into the
              sideways scroll the operator's rule 4 bans. Hugged tables inside
              `flex-1` slots is the combination that fits.

              WHAT `fill` WAS ORIGINALLY FOR, so nobody restores it by reflex:
              without it the 2×2 came out with four different right edges —
              "Yarn Dyeing at ~520px above Roll Form Prints at ~350px" (client
              2026-08-12, screenshot 2273). That complaint is about two ROWS
              failing to line up. There is one row now, so it cannot recur; the
              slots are equal because `flex-1` makes them equal.

              ## `flex-nowrap`, AND WHAT IT COSTS

              The four are asked to hold one line, so they do. The trade is that
              below ~900px of pane they overflow rather than stacking — the
              `min-w-[200px]` floors stop them shrinking further. That is inside
              this editor's normal width and outside a phone's; the mobile
              fallback is `ChildGrid`'s own stacked cards, which each panel keeps
              through `renderMobileRow`. */}
          {/* DENSE CELLS, AND NO HEIGHT OVERRIDE AT ALL (client 2026-09-03:
              "uniform compact height 32px (h-8)", "py-1.5 px-2").

              THE HEIGHT OVERRIDE CAME OFF, AND THAT IS THE FIX RATHER THAN A
              RETREAT. `Input` and `Select` are `h-9 @2xl/editor:h-8` — 32px
              inside an editor pane — so 32px is what the app already gives
              here, and the `[&_input]:h-9` that stood on this line was forcing
              36 to answer an earlier brief. Letting the primitive speak puts
              these four panels back in step with every other grid in this
              editor, which is what "uniform" has to mean.

              `py-1.5 px-2` ON THE DATA CELLS. `ChildGrid` renders those at
              `px-1.5 py-1` while its own ordinal and ✕ cells are already
              `py-1.5`, so one row carried two vertical paddings. A descendant
              selector out-specifies the cell's own class without `!important`
              and settles the row at one figure. It is the only way to reach a
              primitive's `<td>` from a call site; if a third screen needs it,
              it belongs in `ChildGrid` instead of being copied. */}
          {/* THE COMPACT PASS, as three descendant rules — each reaches
              something a call site cannot otherwise touch:

                text-xs on every control — `Input`/`Select` are `text-sm`
                py-1 px-1.5 on every cell — ChildGrid's data cells already
                  are; this settles its ordinal and ✕ cells at the same figure
                w-8 on the first column — the ordinal `<th>` is `w-10`

              The ✕ column is already `w-8` in the primitive, so it needs
              nothing. If a third screen needs this set, it belongs in
              `ChildGrid` rather than being copied a third time. */}
          {/* ONE ROW OF FOUR (client 2026-09-03). `SectionGrid` is gone with
              the grids it laid out — see `PaletteTable` for why these four
              cannot be `ChildGrid`s at this width, and what that costs.

              A FLEX ROW, NOT `grid-cols-4`, so the screen still declares no
              `grid-cols-*` or `col-span-*` of its own (AGENTS.md). The two
              descendant rules are the compact pass: `text-xs` on every control
              (`Input`/`Select` are `text-sm`), and nothing else — the cells
              carry their own `px-1.5 py-1` and the controls their own 32px
              from the app's editor density.

              `flex-nowrap` HOLDS THE LINE; the panels are `flex-1` under their
              caps, so a narrower pane shrinks them. 240 + 240 + 240 + 320 + 3
              gaps = 1076px at full cap (widened 2026-10-03 from 210/280 for
              the sheet grid's 56px "Actions" column).

              ON A PHONE THE FOUR STACK (2026-09-24, 390px): held on one line
              they were ~85px each — a "#" column and a squashed box, nothing
              typeable. `max-sm:` only, so the desktop line above is untouched. */}
          <div className="flex w-full flex-row flex-nowrap items-start gap-3 max-sm:flex-col [&_input]:text-xs [&_select]:text-xs">
            <PaletteTable<PaletteRow>
              /* "Fabric Colour", NOT "Colour" (client 2026-09-09) — this panel
                 sits beside "Yarn Colour" and read as the unqualified default
                 of the pair. The column header and the panel title share this
                 string (both come from the one `editableColourColumns` arg
                 below), so renaming here renames both at once. */
              label="Fabric Colour"
              columns={editableColourColumns("Fabric Colour", "fabric")}
              rows={paletteEdit?.fabric ?? blankPalette()}
              width="max-w-[240px]"
              onAdd={() => mutPalette("fabric", (xs) => [...xs, { key: newKey(), value: "" }])}
              /* THE LAST ROW COMES BACK BLANK, which is what `ChildGrid`'s
                 `seedRow` did for these panels before. A panel with no row at
                 all is a header and a button, and the client asked for one
                 default row (2026-09-02). */
              onRemove={(r) =>
                mutPalette("fabric", (xs) => {
                  const left = xs.filter((x) => x.key !== r.key);
                  return left.length ? left : [{ key: newKey(), value: "" }];
                })
              }
              addLabel="+ Add fabric colour"
              tailRow={isBlankPaletteRow}
              onTail={() => tailPalette("fabric")}
            />
            <PaletteTable<PaletteRow>
              label="Yarn Colour"
              columns={editableColourColumns("Yarn colour", "yarn")}
              rows={paletteEdit?.yarn ?? blankPalette()}
              width="max-w-[240px]"
              onAdd={() => mutPalette("yarn", (xs) => [...xs, { key: newKey(), value: "" }])}
              onRemove={(r) =>
                mutPalette("yarn", (xs) => {
                  const left = xs.filter((x) => x.key !== r.key);
                  return left.length ? left : [{ key: newKey(), value: "" }];
                })
              }
              addLabel="+ Add yarn colour"
              tailRow={isBlankPaletteRow}
              onTail={() => tailPalette("yarn")}
            />
            <PaletteTable<PaletteRow>
              label="Roll form prints"
              /* `editablePrintRows` seeded these, not `editableRows`: a print
                 names ITSELF (`print_name`) where a dyeing carries a
                 `color_name`, so the two builders differ by the field they read
                 and by nothing else. */
              columns={editableColourColumns("Roll form print", "prints")}
              rows={paletteEdit?.prints ?? blankPalette()}
              width="max-w-[240px]"
              onAdd={() => mutPalette("prints", (xs) => [...xs, { key: newKey(), value: "" }])}
              onRemove={(r) =>
                mutPalette("prints", (xs) => {
                  const left = xs.filter((x) => x.key !== r.key);
                  return left.length ? left : [{ key: newKey(), value: "" }];
                })
              }
              addLabel="+ Add print"
              tailRow={isBlankPaletteRow}
              onTail={() => tailPalette("prints")}
            />
            {/* THE ONE PANEL THE ORDER CANNOT ANSWER, which is why this tab
                reads three-read-one-typed: the order declares its colours and
                prints, and the knitting diameter or woven width is a BOM-time
                fact about how the cloth is MADE.

                TWO COLUMNS IN ONE ROW — Type beside Dia / Size / Width, which
                is what the extra 70px of width is for. */}
            {SHOW_DIA_PANEL && (
            <PaletteTable<DiaRow>
              label="Dia / Size Width Details"
              columns={diaColumns}
              rows={dias}
              width="max-w-[320px]"
              onAdd={() => mutDias((xs) => [...xs, blankDia(newKey())])}
              onRemove={(r) =>
                mutDias((xs) => {
                  const left = xs.filter((x) => x.key !== r.key);
                  return left.length ? left : [blankDia(newKey())];
                })
              }
              addLabel="+ Add dia"
              tailRow={isBlankDiaRow}
              /* `setDias`, not `mutDias`: the blank row is not unsaved work. */
              onTail={() => setDias((xs) => [...xs, blankDia(newKey())])}
            />
            )}
          </div>
        </SectionBody>
      ),
    },
    {
      key: "lines",
      /**
       * "FABRIC ALLOCATION", NOT "FABRIC LINES" (client 2026-09-16). It is
       * the legacy RP name for this tab and the word the client already used
       * for it twice in this file's own comments (see the GSM note below and
       * the column-for-column note above). The rename is the LABEL and every
       * operator-facing sentence that points here — the section title, this
       * screen's four "name a fabric on …" hints, and the two refusals in
       * `yarn-process.ts`. `key`, `lines`, `lineColumns` and every comment
       * recording history keep saying "line", because the rows are still
       * fabric lines in the data model and rewriting the history is what the
       * nav-path rule in AGENTS.md explicitly forbids.
       */
      label: "Fabric Allocation",
      icon: ListChecks,
      done: filledLines.length > 0,
      /**
       * NO LONGER `wide` (client 2026-09-03: "ensure the table starts
       * directly aligned with the rest of the form").
       *
       * THAT MISALIGNMENT WAS `wide` AND NOTHING ELSE — not a margin, not a
       * padding, which is why the fix is a removed prop rather than a `pl-*`.
       * `MasterFullScreen` caps a wide section's pane at `max-w-[1720px]`
       * and every other section at `max-w-[1440px]`, both `mx-auto`
       * (master-full-screen.tsx). So on any screen past 1720 this one pane
       * started 140px outside the Fabric BOM form above it, and the table
       * inside it began at that outdented edge. Adding left padding here
       * would have pushed the table back towards the form while leaving the
       * PANE outdented — the frame and its contents disagreeing, which is
       * worse than either.
       *
       * IT FITS THE ORDINARY CAP NOW, which is the half that makes this
       * safe. `wide` was here because the row was 14 columns; it is 11, and
       * the declared widths total ~1150px against a 1440px pane. The table
       * still appears at the same breakpoint (see `tableFrom` below), so no
       * screen that showed a table before now falls back to cards.
       */
      content: (
        <SectionBody title="Fabric Allocation">
          {/* STYLE NO, BACK — NOT AS A COLUMN, AS THE SAME DIVIDER
              `StyleIdentityBand` DRAWS ON COMPONENTS AND MANUAL (operator
              request, 2026-09-04: "we need to maintain the style no… use the
              same UI, add the Style No field on top of the table, take
              reference from Components"). Style Ref No, Style No and Style
              Color left this ROW the same day (see `lineColumns`' own note);
              this reinstates only Style No, and only once for the whole
              table rather than once per line, because Fabric Lines is ONE
              flat grid across every fabric on the document — not a pane per
              style the way Components and Manual are — so there is exactly
              one place for a document-level label to stand.

              `orderIdentity` IS THE SAME ABSTAIN-ON-MULTI-STYLE FALLBACK this
              screen already uses for the row-level cells that used to read
              it (see the note left where `styleRefFor` was) — null on an
              order declaring more than one style, which prints as "—"
              rather than naming the first style as a guess. `omit={["ref",
              "article"]}`: the same two fields Components' and Manual's own
              bands already drop, so all three read as one convention rather
              than three independent decisions that happen to agree today. */}
          {/* THE BAND ITSELF IS DRAWN BELOW, beside the grid it names — once
              for a single-style order, once per style otherwise (see
              `allocationStyleGroups`). */}
          {/* NO "SEED FROM ORDER" BUTTON, AND THE BAND GOES WITH IT
              (client 2026-09-03).

              THE CLIENT HAS NOW MOVED THIS TWICE, so the history matters more
              than the deletion: the button was taken off on 2026-09-01, put
              back on 2026-09-02 (screenshots 2636 — 2637) because the
              Components tab was opening empty against an order that had
              already declared its panels, and is off again now. The `mb-3`
              wrapper leaves with it both times — it held nothing else, and
              an empty band was the larger half of the excess padding reported
              in screenshot 2595.

              SEEDING ITSELF IS NOT GONE, which is the part to check before
              reading this as a regression. A NEW BOM STILL FILLS ITSELF from
              the order's tree — see the `seededFor` effect, which calls
              `applySeed` once per order id while the grid is still untouched.
              What has gone is the MANUAL re-run, and with it the only way to
              seed a half-typed or saved BOM after the order is amended.
              That is the cost of this change, stated so the next report of
              "the amended order did not reach the BOM" is not a mystery.

              PUTTING IT BACK IS SMALL: this comment, a `<Button>` in a
              `mb-3` band, and the fetch-and-toast wrapper around `applySeed`
              that used to be `seedFromOrder` (removed with it rather than
              left dead — see the note above `applySeed`). */}
          {/* A SPREADSHEET GRID (user 2026-10-03, `erp-sheet-grid` on Fabric
              Allocation). `data-grid-style="sheet"` draws the gridlines, the
              grey header and the borderless in-cell controls, so the
              `[&_td]:px-2 [&_td]:py-1.5` cell padding that stood here
              (2026-09-03) came off — the sheet's cell IS the box and pads
              only a cell holding text. The ✕ column is headed "Actions" and
              the [Detail] column "Detail"; every column is named. All six
              columns declare a width, so `table-fixed` just keeps them from
              re-splitting as values are typed. */}
          {(() => {
          /* ONE GRID DEFINITION, DRAWN ONCE PER STYLE on a multi-style order
             (`allocationStyleGroups`) and once in all on a single-style one.
             `styleRef` is what "+ Add fabric" stamps on the new row. */
          // Plain cells too (2026-10-22, erp-sheet-grid on Fabric Plan).
          const allocationGrid = (rows: LineRow[], styleRef: string) => (
          <div data-grid-style="sheet" data-grid-cells="flat" className="[&_table]:table-fixed">
          <ChildGrid<LineRow>
            columns={shownLineColumns}
            /* ONE ROW PER ALLOCATION, not per panel — see `allocationRows`.
               `lines` is still what Save writes and what Components reads; this
               tab asks a different question of the same array. On a
               multi-style order, only THIS style's allocations. */
            rows={rows}
            /* ENTER-ONLY ENTRY (user 2026-10-24, "costing la irukka mari"): no
               "+ Add fabric" — one blank row always stands at the end, typing
               into it makes it a line and a fresh blank appears under it, and
               Enter on it untouched leaves the table. Replaces `seedRow`. */
            tailRow={isBlankAllocation}
            /* `setLines`, NOT `mut`: putting the blank row back is not the
               operator's work, so it must not arm "Unsaved changes" on a BOM
               nobody touched (AGENTS "Editable sub-tables open with a row"). */
            onTail={() =>
              setLines((xs) => [...xs, { ...blankLine(newKey()), style_ref_no: styleRef }])
            }
            /* ## THE WIDTH BUDGET — AGAINST A 1155px PANE

               The declared widths sum below the row chrome's total, against
               the 1155px smallest pane this app supports (a 1366x768 laptop
               at 100% zoom). Keep that inequality true when a column is
               added or resized: over 1155 the table renders and immediately
               scrolls sideways there. `npm run check:grid-budget` is what
               enforces it — this paragraph is the reasoning, not the guard,
               and the script exists precisely because a budget written in a
               comment holds only until the next column.

               THE CHROME IS 72px HERE — the ordinal `#` plus the ✕ track,
               back since 2026-09-04 (see the `onRemove` note below); it was
               40px for one afternoon while `hideRemove` deleted the track.

               `Article No` LEFT THE ROW LATER THE SAME DAY (operator
               request) — one fewer column, 64px more headroom than the
               figures just below describe. THE PARAGRAPH BELOW IS THE OLD
               ELEVEN-COLUMN STATE and is kept
               because its LESSON outlived its arithmetic: the five columns it
               names were trimmed to their contents' known maximum, so they are
               not slack to be borrowed a second time. Widen from the 99px, not
               from them.

               (Historic, 2026-09-03.) It widened Structure to
               160 and Style Color to 150 (+118px) because both were clipping
               their values, and paid for it by trimming five columns whose
               contents have a known short maximum — Fabric 208—176, Mixing
               Uom 88—72, Style Ref No 104—88, Style No 80—64, Article No
               80—64 — for 96px back. THE NEXT WIDENING CANNOT BE PAID FOR
               THE SAME WAY: what is left is Type, GSM Range and No Of
               Colors, and all three are already at the width their value
               needs (No Of Colors carries its own note saying it was put
               BACK up to 4.5rem). Move `tableFrom` to `7xl` and a 1536-CSS-px
               monitor drops to cards — the bug recorded two paragraphs
               below. So the next column that needs room needs a column
               REMOVED, not borrowed from.

               THESE ARE CSS PIXELS, NOT THE ONES IN A SCREENSHOT. This was first
               written for @7xl (1280) against a pane measured off an image, and
               it stayed stacked on the operator's own monitor: Windows display
               scaling makes a 1920 screen about 1536 CSS px wide, so the pane
               was ~1260 and the threshold missed by 20. The CSS rule was
               present and correct throughout — the only symptom was cards.
               Measure the CONTAINER, never the picture of it. */
            tableFrom="5xl"
            centerHeaders
            /* NO `forceCards`. Responsive mode: ONE TABLE ROW PER FABRIC at the
               widths declared above, falling back to stacked cards below the
               breakpoint — so a narrow screen stacks rather than growing the
               sideways scrollbar the operator's rule 4 bans.

               `renderMobileRow` STAYS, and dropping it as redundant is a mistake
               this file made once: the default stacked cell is a bare <div>
               around a RequiredScope with NO VISIBLE LABEL, so the fallback
               became fourteen unlabelled full-width boxes — worse than the
               four-per-row block the whole change set out to fix. The callback
               is what supplies the label and the `required` star below the
               breakpoint. */
            renderMobileRow={(row) => (
              <FieldGrid>
                {shownLineColumns.map((c, ci) => (
                  /* The blank end row holds nothing mandatory — `tailRow` releases
                     the table cells; a row rendered here releases its own. */
                  <Field key={ci} label={c.header} required={c.required && !isBlankAllocation(row)} size="sm">
                    {c.cell(row, ci)}
                  </Field>
                ))}
              </FieldGrid>
            )}
            /* A NEW LINE IS BORN KNOWING ITS STYLE (client 2026-09-02, "from
               order entry fetch Style Ref No, Style No"). Reads `orderIdentity`
               directly, the same fallback `styleRefFor` used to read for the
               Style Ref No / Style No / Style Color cells before they left the
               row (2026-09-04) — this seed survives them because a line's own
               `style_ref_no` still matters to `fabricSlices` even once nothing
               on screen prints it.

               ON A MULTI-STYLE ORDER THIS SEEDS NOTHING, because `orderIdentity`
               abstains there, and a blank `style_ref_no` legitimately means
               "every style" to `fabricSlices`. So the seed makes the common case
               explicit without inventing an answer for the ambiguous one. */
            /* AND ON A MULTI-STYLE ORDER IT SEEDS THE SECTION'S OWN STYLE
               (2026-09-18) — the grid it belongs to is scoped to one style, so
               the answer is no longer ambiguous. The "All styles" section
               passes "", which is exactly what it means. */
            onAdd={() =>
              mut((xs) => [
                ...xs,
                { ...blankLine(newKey()), style_ref_no: styleRef },
              ])
            }
            /* THE ✕ IS BACK (operator request, 2026-09-04), reversing the
               `hideRemove` the client asked for earlier the same day. A
               reader who finds "no ✕ on this tab at all" quoted elsewhere —
               the width-budget note above still does — is holding something
               this supersedes.

               DROPPING THE PROP IS THE WHOLE CHANGE. `onRemove={removeAlloc}`
               was left wired for exactly this: it deletes the WHOLE
               allocation, not the drawn row alone, so its sibling panels
               never survive it invisibly (see `removeAlloc`'s own note).
               Ctrl+Del and the card layout's corner ✕ both come back with it
               — neither is a second implementation, `hideRemove` was the one
               gate on all three. */
            onRemove={removeAlloc}
            addLabel="+ Add fabric"
          />
          </div>
          );

          if (!allocationStyleGroups) {
            /* ONE STYLE (or none): exactly the tab as it was — Style No above
               one grid of every allocation. */
            return (
              <>
                <StyleIdentityBand
                  styleRefNo={orderIdentity?.ref ?? ""}
                  identity={styleIdentityFor(orderIdentity?.ref ?? "")}
                  omit={["ref", "article"]}
                />
                {allocationGrid(allocationRows, orderIdentity?.ref ?? "")}
              </>
            );
          }
          /* SEVERAL STYLES: a band and a grid per style. The band keeps the
             Style REF here (`omit={["article"]}`, not the single-style
             `["ref", "article"]`): with more than one section on screen, the
             ref is the key that tells them apart, and Style No may be blank or
             shared. The "All styles" section has no style to describe, so its
             band says so in the ref slot. Style No is dropped too since the
             ref became labelled "Style" (user 2026-09-29, Style Ref removed):
             on typed lines the two are the same string, side by side. */
          return allocationStyleGroups.map((g) => (
            <Fragment key={g.key || "__all_styles"}>
              <StyleIdentityBand
                styleRefNo={g.ref || "ALL STYLES"}
                identity={g.ref ? styleIdentityFor(g.ref) : null}
                omit={["style", "article"]}
              />
              {allocationGrid(g.rows, g.ref)}
            </Fragment>
          ));
          })()}
        </SectionBody>
      ),
    },
    /**
     * ---------------- Manual · size-wise gram weights (0494) ----------------
     *
     * The legacy screen's **Manual** tab (client screenshot 2586), built to the
     * client's own written spec rather than to the screenshot — which is what
     * re-grained it: 0491 read the picture and keyed the size rows to a fabric
     * LINE, and the spec's entry is keyed to a structure plus a SET of
     * components.
     *
     * The client's framing sets the standard of care: fabric and yarn are 70-80%
     * of a garment order's value, so this tab is "the heart of the material
     * calculation system — any minor error in this screen will collapse the
     * downstream purchasing, knitting, dyeing, and budgeting calculations".
     *
     * ## THE ENTRY IS THE COUNTING UNIT
     *
     *     Single Jersey   Front Body + Back Body   180 g
     *     Single Jersey   Sleeve                    20 g
     *     Rib             Neck                      50 g
     *
     * Requirement rows come from these and no longer from the Fabric Lines. A
     * grouped 180 g covers three panels and must multiply ONCE — and what keeps
     * the total right is the client's own "no duplicate component allocation"
     * rule (`componentOptionsFor`), which makes the entries partition the
     * garment.
     *
     * ## THE SPLIT IS THE ORDER-ENTRY ONE, AND IT IS NOW A SPLIT
     *
     * Legacy's three levels are three levels here too (screenshot 2650): a
     * STYLE owns fabric ENTRIES, and an entry owns SIZE rows. What changed on
     * 2026-09-03 is how the first level opens.
     *
     * IT WAS A `[Fabrics 0/2]` BUTTON opening a full-bleed Sheet — the shape
     * Combos ▸ [Detail] and Quantities ▸ [Assort] take, down to `zIndexBase`,
     * `fullBleed` and `SubSheetFooter`. The client asked for the split instead
     * ("design it like the split I did in order entry, instead that fabric
     * button"), and the button's own case had quietly expired: it existed to
     * keep three entries × six sizes off one scrollable section, which is
     * exactly what `masterDetail` does — one style open, the rest standing in a
     * 268px list beside it — without putting a door in front of the only thing
     * the tab is for.
     *
     * Two of the button's three reasons survive the move and are now the SECOND
     * level's, where the fold still lives: the size table is nine columns wide
     * in calculated mode and is read one entry at a time, and the entry row is
     * where the grouping decision is made, so it wants to read as a list. The
     * third — "it is already on the keyboard", `data-row-open` putting the
     * button in `ROW_FIELDS` — went with the button; the split needs no marker,
     * because `ChildGrid` owns the panes and the open row keeps every key it
     * had.
     *
     * ## `done` IS AN ANSWERED SIZE, NEVER A MODE
     *
     * Lighting the quiet dot on the mode dropdown would report the planner as
     * having answered the section by opening a Select. What this section owns is
     * the weights, so that is what it counts — the same call Color/Print Details
     * makes when it lights on the dia and not on the palette it reads.
     */
    /**
     * ---------------- Components (0495, given a rail row 2026-09-02) ----------
     *
     * Legacy's third tab, and it sits exactly where legacy puts it — after
     * FabricAllocation (our Fabric Lines) and before Manual (client 2026-09-02:
     * "the component tab is missing from ui add it after the fabric lines tab").
     *
     * ## THIS IS NOW THE ONLY PLACE THE TREE IS DRAWN
     *
     * It had a second mount — the [Detail] popup — until 2026-09-02, when the
     * client scoped that popup to Yarn Dyed Details alone (screenshot 2623). So
     * `ComponentMapBody` has one caller, and that matches legacy: legacy's
     * [Detail] opens "Yarn Dyed Details" (2615) and Components is its own entry
     * in the tab strip, which is this row.
     *
     * The 09-01 instruction that put the mapping in a popup ("an optimized,
     * responsive popup modal window rather than a full-screen redirect") is not
     * contradicted by that — the popup still exists and is still a popup; what
     * changed is WHICH subject it carries.
     *
     * ## ONE TREE PER STYLE, WHICH IS WHAT MAKES LEVEL 1 A LEVEL
     *
     * This row has no clicked line, so it renders every style the BOM's lines
     * name — which is legacy's own outer band, and the reason its `S No |
     * StyleRefNo | StyleNo | ArticleNo` header exists at all. Why the scope is
     * the STYLE rather than the fabric is on `linesOfStyle`, which is the one
     * statement of it.
     *
     * ## `done` IS A MAPPED PANEL
     *
     * Not a line, and not a fabric: this section owns the panel mapping, so a
     * BOM with three fabric lines and no component named has not been answered
     * here. Same rule Color/Print Details follows when it lights on the dia
     * rather than on the palette it reads.
     */
    {
      key: "components",
      label: "Components",
      icon: Shapes,
      done: lines.some((l) => !!l.component_id),
      /* WIDE, for Fabric Lines' reason. A panel row is Coordinate · Component ·
         Fabric Type (read-only) · Open/Tubular — `Structure`, `Structure
         Type` and the panel-level `Fabric` picker were all dropped
         2026-09-04, client cleanup spec, see component-map-sheet.tsx — and
         the colour rows beneath it carry a few more cells, including their
         own per-colourway Fabric picker, now the only place a panel's cloth
         is set from this tab. */
      wide: true,
      content: (
        <SectionBody title="Components">
          {componentStyles.length === 0 ? (
            /* CONDITIONAL PROSE, the only shape a line under a heading may take
               here (`SectionBody.hint` was removed with all 51 call sites on
               2026-08-17). It names the tab that fills this one rather than
               describing the emptiness — a panel is mapped against a fabric, so
               with no fabric lines there is nothing to map. */
            <p className="text-xs text-muted-foreground">
              No fabric lines yet — add one on Fabric Allocation and its panels are
              mapped here.
            </p>
          ) : (
            <div className="space-y-6">
              {componentStyles.map((st) => {
                const h = panelHandlers(st.anchor);
                return (
                  <ComponentMapBody
                    key={st.ref || "(no style)"}
                    lines={st.lines}
                    allLines={lines}
                    decls={styleDecls}
                    components={data.components}
                    coordinates={data.coordinates ?? []}
                    colourOptions={declaredColours}
                    ydComboOptionsFor={ydComboOptionsFor}
                    printOptions={declaredPrints}
                    comboOptions={comboOptions}
                    structureId={st.anchor.structure_id}
                    styleRefNo={st.ref}
                    styleIdentity={styleIdentityFor(st.ref)}
                    factsFor={factsForLine}
                    /* THE MASTER, narrowed per row by `fabricStructureOfId`
                       below — see the note where `bomFabricOptions` used to be
                       for why this is no longer the BOM's own lines. */
                    fabricOptions={fabrics}
                    /* "+ Add" ON A COMPONENTS ROW OPENS THE SAME SHEET the
                       Fabric Lines cell opens, under that row's structure. The
                       same field on two tabs must behave the same way, and a
                       structure whose master holds no cloth is otherwise a dead
                       end here exactly as it would be there. */
                    onAddFabric={
                      perms.canCreate && data.fabricCreate.fabricClassId
                        ? (structureId, commit) => {
                            fabricAddCommit.current = commit;
                            setFabricAddFor(structureId);
                          }
                        : undefined
                    }
                    /* THE SAME `fabricTypeOf` the grid's Type cell, the Save gate
                       and `factsForLine` read — five readers, one function. */
                    fabricTypeOfId={fabricTypeOf}
                    /* AND THE SAME NARROWING THE FABRIC LINES CELL APPLIES
                       (client 2026-09-02) — a panel offers only cloth of its own
                       structure. One derivation for both tabs; see
                       `fabricStructureOf`. */
                    fabricStructureOfId={fabricStructureOf}
                    /* THE MASTER'S OWN FOUR (client 2026-09-02) — Solid, Yarn
                       Dyed, Printed, Melange. The same list the Fabric cell's
                       "+ Add" sheet picks from, so the vocabulary a planner can
                       narrow BY and the one they can create WITH are one list. */
                    fabricTypeOptions={fabricTypeNames}
                    onPatchPanel={h.patchPanel}
                    onPatchLine={patchLine}
                    onAddPanel={h.addPanel}
                    onRemovePanel={h.removePanel}
                    /* THE PARTS FABRIC ALLOCATION NAMED (0596) — only a
                       yarn-dyed cloth is ever split, so every other cloth
                       answers none and its row draws no part cell. */
                    ydPartsFor={(itemId, styleRefNo) =>
                      isYdFabric(itemId) ? partsOfFabric(itemId, styleRefNo) : []
                    }
                    /* THE PATTERN SHEET'S LOCK (client 2026-10-15, Option A);
                       filling is automatic (the Components effect above). */
                    cadLock={cadLockFor}
                    patternActions={
                      patternHasStyle(st.ref) ? (
                        <div className="flex shrink-0 items-center gap-3">
                          {(() => {
                            const ps = patternStatusOf(st.ref);
                            if (!ps) return null;
                            return ps.value === "ready" ? (
                              <span className="text-xs text-muted-foreground">Pattern: Ready</span>
                            ) : (
                              <span className="text-xs text-warning">
                                Pattern: {ps.label} — not Ready yet
                              </span>
                            );
                          })()}
                        </div>
                      ) : null
                    }
                  />
                );
              })}
            </div>
          )}
        </SectionBody>
      ),
    },
    {
      key: "manual",
      label: "Manual",
      icon: Ruler,
      done: entries.some((e) => manualAnswered(e) > 0),
      content: (
        <SectionBody title="Manual Consumptions">
          {/* CONDITIONAL PROSE, the only shape a line under a heading may take
              here — `SectionBody.hint` was removed with all 51 of its call sites
              on 2026-08-17, and the one surviving exception renders only while
              the state it describes is true.

              TWO STATES, TWO SENTENCES, because they send the planner to
              different places: no order, and no fabric to resolve a structure
              against. A single "nothing to show" would name neither. */}
          {!form.garment_order_id ? (
            <p className="text-sm text-muted-foreground">
              Pick a garment order under Fabric Plan first.
            </p>
          ) : (
            <>
              {/* NO "Name a fabric under Fabric Lines first" HINT (client
                  2026-09-03). It sat ABOVE a grid that renders regardless, so
                  it was a caption on working content rather than an empty
                  state — the distinction that decides which sentences on this
                  screen survived the pass. The Fabric cell inside each entry is
                  `required` and holds the cursor, and Save names the entry that
                  is short, so the fact is still enforced where it bites. */}
              {manualStyleRows.length === 0 ? (
                /* EMPTY-AND-EXPLAIN. An order with no styles is a real state and
                   an empty grid with no words is indistinguishable from one that
                   failed to load. */
                <p className="text-sm text-muted-foreground">
                  This order names no styles yet — they are entered on Orders ▸
                  Order Management ▸ Order Entry.
                </p>
              ) : (
                <ChildGrid<ManualStyleRow>
                  /* AN EMPTY `columns` ARRAY, DELIBERATELY — the shape Combos ▸
                     Structure Details and the fabric-weights grid below both
                     take, for the stated reason: this grid renders its own row
                     (`renderMobileRow`), so a declared `ChildGridColumn` could
                     never reach a cell and any `required` on one would draw a
                     star with nothing behind it (AGENTS.md). The four facts a
                     style states are read-only and are said in the pane's own
                     sentence. */
                  columns={[]}
                  rows={manualStyleRows}
                  /* READ-ONLY AS TO ROWS: a style exists because the ORDER names
                     it. `hideRemove` rather than `lockExisting`, because these
                     rows are derived and re-created on every render — the guard
                     that protects only the rows present at mount would give
                     every later one a ✕ that calls a no-op. */
                  hideAdd
                  hideRemove
                  onAdd={() => false}
                  onRemove={() => {}}
                  /* CARDS AT EVERY WIDTH. A style owns a grid of fabrics, each
                     owning a grid of sizes; there is no table row that could
                     collapse into. */
                  forceCards
                  /* ONE FRAME. The section already draws a card and the pane
                     draws its own grids — a third border per style would be the
                     client's own complaint on the sibling overlay, "one frame is
                     enough". */
                  flatRows
                  /**
                   * THE SPLIT (client 2026-09-03, screenshot 2650 — legacy's
                   * three nested levels): "design it like the split I did in
                   * order entry, instead of that fabric button".
                   *
                   * WHAT WENT: a `[Fabrics 0/2]` cell that opened a full-bleed
                   * Sheet over the whole editor. It was one door too many — the
                   * planner is already inside the Manual tab, and what was
                   * behind the door is the only thing this tab is for.
                   *
                   * `foldRows` decides that ONE style is open at a time;
                   * `masterDetail` decides where the others go — a 268px list
                   * beside the open one rather than stacked above and below it.
                   * That is the same pair, in the same order, that the client
                   * chose for Material BOM's lines on 2026-08-20.
                   *
                   * BOTH ARE `ChildGrid`'s, and that is the whole reason this is
                   * two props rather than a hand-rolled two-pane div: the open
                   * row keeps its `data-grid-row` inside the same
                   * `data-grid-body`, so `gridKeyNav`, `tabAlongRow`, the
                   * required-holds and Ctrl+Del all still find it. A screen that
                   * built its own split would lose every one of those — the
                   * exact failure AGENTS.md records for the ~22 hand-rolled
                   * grids.
                   *
                   * A SINGLE-STYLE ORDER SEES NO LIST AND NO FOLD. `mdActive`
                   * carries `rows.length > 1` and so does `folded`, so the
                   * ordinary order — one style, the Order Info default — opens
                   * straight into its fabrics with nothing to click first.
                   */
                  foldRows
                  masterDetail
                  /* `railBg` NO LONGER OVERRIDDEN — back to the primitive's
                     tinted default, matching Material BOM's rail (client
                     2026-09-04, later than the "remove that grey bg" ask this
                     comment used to record: "the size of the rail menu and
                     color etc I need same" — as Material BOM's). */
                  renderListItem={(row) => {
                    /* INERT BY CONTRACT — see `renderListItem` on the grid.
                       Text, a dot and a count; nothing focusable, because the
                       fields live in the pane next door. */
                    const mine = entriesForStyle(row.style_ref_no);
                    const answered = mine.filter((e) => manualAnswered(e) > 0).length;
                    /* THREE STATES AND THE DOT SAYS WHICH. Amber is the one
                       that matters: this style has fabrics and not all of them
                       carry a weight yet — which is invisible from out here,
                       because every style looks identical. */
                    const state =
                      mine.length === 0 ? "idle" : answered === mine.length ? "ok" : "warn";
                    return (
                      <div className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            "h-1.5 w-1.5 shrink-0 rounded-full",
                            state === "ok" && "bg-success",
                            state === "warn" && "bg-warning",
                            state === "idle" && "bg-border-strong opacity-50",
                          )}
                        />
                        <span className="min-w-0 flex-1">
                          <Truncated className="block text-[12.5px] font-medium leading-tight text-foreground">
                            {row.unscoped ? "Every style" : row.style_ref_no || "—"}
                          </Truncated>
                          <Truncated className="block text-[10px] leading-tight text-muted-foreground">
                            {[row.style_no, row.article_no].filter(Boolean).join(" · ") || "—"}
                          </Truncated>
                        </span>
                        {/* HOW MANY OF THIS STYLE'S FABRICS ARE ANSWERED — the
                            one fact the old [Fabrics 2/3] button carried, kept
                            where it still earns its place. */}
                        <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
                          {mine.length ? `${answered}/${mine.length}` : "0"}
                        </span>
                      </div>
                    );
                  }}
                  /* REQUIRED BY `foldRows` AND NEVER RENDERED WHILE THE SPLIT IS
                     ON. `child-grid.tsx` computes `folded` from this prop being
                     present and then returns null for a folded row, because the
                     list pane above IS the folded rows. It is written honestly
                     rather than as `() => null`: turn `masterDetail` off and
                     this is what a closed style has to say. A style row carries
                     no field of its own to keep here — every one of its four
                     facts is the order's — which is a second reason the split
                     is the right treatment for this level and stacking is not. */
                  renderFoldedRow={(row) => (
                    <div className="cursor-pointer text-sm font-medium">
                      {row.unscoped ? "Every style" : row.style_ref_no || "—"}
                    </div>
                  )}
                  renderMobileRow={manualStylePane}
                />
              )}
            </>
          )}
        </SectionBody>
      ),
    },
    /**
     * YARN PROCESS (0493) — "does this yarn need treating before it is knitted,
     * and how much of it must be bought?"
     *
     * ## WHY IT SITS BEFORE FABRIC PROCESS
     *
     * Legacy's own tab order, and the material's: YarnProcess then FabricProcess
     * (client screenshot 2587, where the two sit side by side in that order).
     * Yarn is spun, dyed and wound BEFORE it is knitted, so a rail putting the
     * cloth's route first would read backwards to anyone who works the floor.
     * Both sections come after Fabric Lines, because both derive their rows from
     * the fabrics named there — except that this one also READS Calculated
     * Quantities, which is the one thing about its position that is not obvious.
     * The rail's order is the operator's reading order, not a dependency graph.
     *
     * ## THE ROWS ARE NOT EDITABLE AS A LIST, AND THAT IS THE POINT
     *
     * `ProcessFoldList` offers no "+ Add" and no row ✕ at all — it is a list of
     * SUBJECTS, and every one of them is derived. That enforces a client rule
     * rather than a display choice: "the developer must ensure the planner
     * cannot manually add new yarns here; the rows are strictly populated based
     * on the mapped technical fabrics." It replaced `ChildGrid`'s `hideAdd` +
     * `lockExisting` pair, which said the same thing by withholding two
     * affordances the list never had a reason to grow.
     *
     * What is live is what is INSIDE a yarn — its treatments, one open at a
     * time. What is locked is the membership of the list.
     *
     * ## `done` IS "SOMETHING HAS BEEN ANSWERED", NOT "EVERY ROW IS FILLED"
     *
     * A solid order's correct answer is a blank process on every line, so
     * requiring a full grid would light the dot only for yarn-dyed work. Nothing
     * here blocks Save either — see the `sections` array above.
     */
    {
      key: "yarns",
      label: "Yarn Process",
      icon: Spool,
      done: yarnRows.some(yarnRowAnswered),
      content: (
        <SectionBody title="Yarn Process">
          {/* CONDITIONAL, THE ONLY SHAPE A LINE UNDER A HEADING MAY TAKE HERE
              (`SectionBody.hint` was removed with all 51 of its call sites on
              2026-08-17). Three different empty states reach this tab and they
              are fixed on three different screens, so a single "no yarns"
              sentence would send two thirds of the planners to the wrong one. */}
          {!lines.some((l) => l.item_id) ? (
            <p className="text-sm text-muted-foreground">
              Name a fabric on Fabric Allocation first — the yarns come from what each
              fabric is made of.
            </p>
          ) : !comp && compFailed ? (
            <p role="alert" className="text-sm text-danger">
              Could not read the fabrics&apos; compositions — {compFailed}
            </p>
          ) : !comp ? (
            <p className="text-sm text-muted-foreground">Reading the compositions…</p>
          ) : yarnRows.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              None of these fabrics declares a composition, so there are no yarns
              to plan. Add the Mixing rows on Master Data ▸ Materials.
            </p>
          ) : (
            <ProcessFoldList<YarnRow>
              columns={yarnColumns}
              rows={yarnRows}
              openKey={openYarnId}
              onToggle={setOpenYarnId}
              /* NO `foldHeader` / `foldSummary` — the client took the Treatments
                 column and its chevron off this list on 2026-09-03 ("the field
                 just list by click, no need icon for listing"). The whole line
                 opens the panel instead, and `ProcessFoldList` moves
                 `data-row-open` onto it so Tab and Enter still reach the grid;
                 a fold that only a mouse can open is the defect AGENTS.md
                 records for Material Attributes.

                 THE FABRIC ROUTE BELOW KEEPS ITS COLUMN, deliberately. Only this
                 list was named, its summary said "No treatment" in a tab whose
                 vocabulary is now "process", and its rows are two facts where
                 the fabric's are five. */
              renderPanel={yarnPanel}
            />
          )}

          {/* NO TRAILING SENTENCE. There was one — it said each weight is the
              fabric requirement for that yarn's share of the cloth plus its
              process loss, and that recording the BOM sends them to Budgeting as
              the Yarn Purchase lines — and the client removed it on 2026-09-03,
              in the same pass that took the Yarn Purchase Wt column off the
              list.

              THE TWO REMOVALS AGREE, which is why this is not a loss of an
              explanation the tab still needed: with no weight on screen, a
              paragraph describing how that weight is computed explains a figure
              the planner cannot see. It is also the de-clutter rule — a heading
              gets no sentence — which this section was the last holdout of.

              The fact itself is not lost: `writeYarns` still computes and stores
              the purchase weight, and the Budget's Yarn Purchase section is
              where it now speaks for itself. Do not restore this without the
              column. */}
        </SectionBody>
      ),
    },
    /**
     * ---------------- Fabric Process (0492) ----------------
     *
     * The legacy screen's **FabricProcess** tab (client screenshot 2588): each
     * fabric on this BOM and, beneath it, the steps it runs — GREY ▸ KNITTING,
     * DYED ▸ DYEING [WITH BIOWASH] — with a Loss % against each.
     *
     * ## THE FABRIC ROWS ARE READ, WHICH IS THE SAME CALL 0490 ALREADY MADE
     *
     * Legacy's outer "Fabric Detail" grid re-states the fabric's description,
     * both its types, its colourways and its panels — every one of which is
     * already on the Fabric Lines section above or on the order, and this screen
     * only mirrors. A second EDITABLE copy would be a second place for one BOM
     * to disagree with itself, which is the argument `getOrderPalette` makes for
     * the three read-only palette panels and 0491 repeats for the Manual tab's
     * first two levels. So a fabric is a row of VALUES here, never of inputs.
     *
     * ## IT IS NOW LEGACY'S ROW RATHER THAN A CARD (client 2026-09-03)
     *
     * This tab drew a per-fabric card — a bold name, a muted subtitle listing
     * the same four facts, and the route grid always open beneath it. Both
     * halves were reported: the facts were not COLUMNS, so two fabrics could not
     * be read against each other, and six routes drawn at once is a wall rather
     * than a list. `ProcessFoldList` is the answer to both, and it is one
     * component with the Yarn Process tab rather than two accordions — see
     * `fabricRouteColumns` for the field mapping and the component's own header
     * for why the panel could not be a `ChildGrid` prop.
     *
     * The earlier note here reasoned that a read-only outer row ruled out both
     * `[Click]`→Sheet and `ChildGrid`'s `foldRows`. That reasoning still holds
     * and is what the new component works around rather than waives: the fold
     * lives on a `data-row-open` chevron, which IS a field by `ROW_FIELDS`, so
     * the row has exactly the one Tab stop `foldRows` demanded and could not get
     * from a row of plain text.
     *
     * ## `done` IS "A ROUTE EXISTS", NOT "EVERY FABRIC HAS ONE"
     *
     * A fabric bought finished and cut runs no route at all, so requiring one
     * per line would light the dot only on documents that happen not to contain
     * such a fabric. Nothing here blocks Save for the same reason — see the
     * `sections` array above.
     */
    {
      key: "process",
      label: "Fabric Process",
      icon: Waypoints,
      done: procs.some((p) => !!p.process_id),
      content: (
        <SectionBody title="Fabric Process">
          {/* CONDITIONAL, THE ONLY SHAPE A LINE UNDER A HEADING MAY TAKE HERE —
              `SectionBody.hint` was removed with all 51 of its call sites on
              2026-08-17, and the surviving exception renders only while the
              state it describes is true. This section is DERIVED from the
              fabric lines, so with none named there is nothing to head a card
              with, and an empty pane would read as unbuilt (the failure
              screenshot 2580 recorded for the palette panels). The door is
              named rather than the emptiness described. */}
          {fabricRouteRows.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Name a fabric on Fabric Allocation first — each one gets its own route
              here.
            </p>
          ) : (
            <ProcessFoldList<FabricRouteRow>
              columns={shownRouteColumns}
              rows={fabricRouteRows}
              openKey={openFabricId}
              onToggle={setOpenFabricId}
              foldHeader={anyComboWise ? "Process" : undefined}
              afterFold={[
                {
                /* "ROUTE PER", NOT "GROUP BY" (2026-09-16) — AND THE OLD
                    LABEL DESCRIBED A DESIGN THAT NO LONGER EXISTS.

                    Until 2026-09-15 this toggle really did group: the
                    caller rendered one instance of `FabricProcessGrid` per
                    colourway. That went (client screenshot 2876, "the ui
                    for those filters needs a better fix") and the toggle
                    now ADDS A COLUMN to one grid. It groups nothing.

                    THE REPLACEMENT HAD TO AVOID A COLLISION, which is why
                    it is not the client's bare phrase. The Manual tab
                    carries its OWN `assort_color_wise` — on
                    `order_fabric_bom_manual_entries`, a different table and
                    a different fact: that one scopes a WEIGHT to some
                    colourways, this one splits a ROUTE per colourway.
                    Labelling both "Assort Color-Wise" would put one name on
                    two settings, which is worse than the mismatch it fixed:
                    a wrong label makes an operator hesitate, a matching one
                    makes them confident and wrong. 5f records that the
                    Manual flag went stored-and-read-by-nothing for months
                    precisely because nobody could tell the two apart in the
                    code. "Route per" says what THIS control does. */
                  header: "Route per",
                  width: "9.5rem",
                  control: true,
                  cell: (r) => {
                    const scope = scopeFor(r.item_id);
                    const readOnly = !perms.canEdit && !perms.canCreate;
                    return (
                  <div className="flex flex-col gap-0.5">
                    {/* DISABLED WHEN THE FABRIC HAS NOTHING TO VARY (2026-09-16).
                        A fabric serving ONE colourway cannot have a per-colour
                        route: the Assort Color ▾ this reveals would offer "All
                        colours" plus that single colour, and on a one-colourway
                        fabric those are the same set. So the toggle was fully
                        operable and could not change anything — switch it on,
                        every row still reads "All colours", which is the OFF
                        state. A control that is always offered but only
                        sometimes capable teaches operators it does nothing.

                        DISABLED WITH A REASON, NEVER SILENTLY ABSENT. A missing
                        control is a feature the operator cannot find; a greyed
                        one with a line under it is a feature that does not
                        apply yet, and the difference is whether they go looking.
                        Same treatment the Manual tab's own colour toggle takes
                        (raagam-6d, same day, same defect found by generalising
                        this one).

                        `r.combos` is THE FABRIC'S OWN colourways, the identical
                        list handed to the grid as `colours` below — never the
                        order's whole set, which is the cascading-filter rule. */}
                    <Toggle
                      /* "COMPO COLOR" (client, 2026-09-16) — their own word
                         for this value, already on the Components tab's
                         identical column. `Route per Compo Color` still says
                         what the control does and still cannot be read as the
                         Manual tab's weight scoping. */
                      /* "COMBO", NOT "COMPO" (client 2026-09-22, screenshot
                         2997) — one-letter transcription slip, fixed on all
                         three surfaces at once. */
                      label="Combo Color"
                      checked={scope.assort_color_wise}
                      disabled={readOnly || r.combos.length < 2}
                      onChange={(next) =>
                        setFabricScope(r.item_id, { assort_color_wise: next })
                      }
                    />
                    {/* THE `Component` TOGGLE STOOD HERE AND THE CLIENT
                        REMOVED IT (2026-09-16, `doc/order/fabriprocess.md`
                        §6: "the developer agreed to remove the
                        Component-Wise flag from the Fabric Process screen to
                        avoid unnecessary complexity").

                        **ONLY THE CONTROL WENT. EVERYTHING UNDER IT IS
                        DELIBERATELY INTACT** — `scope.component_wise` is
                        still read three lines down to draw the Component ▾,
                        still travels in the payload, still decides
                        `inScope`, and `component_id`, `stagesForGroup`'s
                        component axis, `comboUplift`, both reports and the
                        ten §8 vectors in
                        `scripts/check-fabric-bom-reports.mts` are all
                        untouched.

                        THAT SPLIT IS THE WHOLE POINT AND IT IS NOT TIDINESS
                        LEFT UNDONE. Component Wise was wired end to end on
                        2026-09-15, and the wiring is what fixed a SILENT
                        yarn over-purchase — the engine had been stacking
                        every panel's steps onto one route and returning an
                        uplift of 1.201 where 1.107 was right. Deleting the
                        machinery now would restore that bug on every route
                        already saved component-split, and it would do it
                        without an error, an empty list or anything else an
                        operator could report. So: no NEW route can be
                        component-split, and every saved one still renders
                        and still computes.

                        A reader who finds this and reaches for the delete
                        key is holding the reversal this comment exists to
                        stop. Restoring the toggle needs a client decision,
                        not a tidy-up. */}
                    {/* WHY THE TOGGLE IS GREYED, SAID RATHER THAN LEFT TO BE
                        INFERRED — only in the disabled case, and short, now
                        that it shares a 9.5rem cell with the switch. */}
                    {r.combos.length < 2 && (
                      <span className="text-[11px] leading-tight text-muted-foreground">
                        {r.combos.length === 1 ? "One colour, nothing to vary" : "No assort colour yet"}
                      </span>
                    )}
                  </div>
                    );
                  },
                },
              ]}
              /* WHAT A SHUT FOLD SAYS — `routeStepCount` rather than the row
                 count, because a half-typed step is not a step. "No route yet"
                 is a complete answer: a fabric bought finished and cut runs
                 none, which is why nothing here blocks Save. */
              foldSummary={anyComboWise ? (r) => {
                if (!comboWise(r)) return "";
                const steps = routeStepCount(
                  procs.filter((p) => p.item_id === r.item_id && inCard(p, r)),
                );
                return steps ? `${steps} step${steps === 1 ? "" : "s"}` : "No route yet";
              } : undefined}
              renderPanel={(r) => {
                const scope = scopeFor(r.item_id);
                /* THE SOURCE THE FIGURES USE — read off the route since
                   2026-09-19 (`sourceOf`), which is what makes a route opening
                   with DYED FABRIC PURCHASE stop buying yarn. `scope.source` is
                   only the stored fallback now. */
                const source = sourceOf(r.item_id);
                /* EVERY stored step of the fabric, and the ones THIS card shows
                   (0697): a fabric cut both ways has a card per layout. */
                const allFabricRows = procs.filter((p) => p.item_id === r.item_id);
                const fabricRows = allFabricRows.filter((p) => inCard(p, r));
                /* A STEP NAMING A BRANCH ON AN AXIS THAT IS NOW OFF is out of
                   the grid but not out of state — the same rows
                   `normalizeProcesses` will drop on Save (its own note), kept
                   here so switching the toggle back on brings them back
                   rather than making a flip-and-unflip cost the operator the
                   route they had typed. A blank value on an axis that is ON
                   stays in the grid: that is the row the required hold is
                   for. */
                /* THE SAME FUNCTION THE SAVE PATH RUNS (2026-09-16). It was a
                   second hand-written copy of the rule until then, and the two
                   copies disagreed: this one has always admitted a blank-combo
                   row on a colour-wise route (its first clause was
                   `scope.assort_color_wise ||`, true before the value is read)
                   while `normalizeProcesses` deleted it. The operator typed a
                   shared step, saw it, saved, and it was gone. One function, so
                   "shown" and "kept" cannot come apart again. */
                const inScope = (p: FabricProcessRow) => processRowInScope(p, scope);
                const shownRows = fabricRows.filter(inScope);
                const readOnly = !perms.canEdit && !perms.canCreate;
                return (
                  <div className="space-y-3">
                    {/* LEGACY'S `[Assort Color]` / `[Components]` ON THE OUTER
                        ROW, READ AS CONTROLS (0528) — see the tab's own header
                        comment for why that is a reversal of 0492's original
                        reading rather than a new feature. Disabled the same way
                        every other control on this screen is: the host
                        permission, not a second "may I split a route" rule.

                        A "GROUP BY" STRIP ON THE APP'S OWN `Toggle`, NOT TWO
                        RAW CHECKBOXES (planned in an artifact, "Fabric Process
                        Group-By", 2026-09-04). These two booleans don't filter
                        anything off screen — nothing here is hidden — they pick
                        which of four ways the route below is split. `Toggle` is
                        the same switch the Garment Order header already uses for
                        Pack / Mult. Ord ("an operator scans a yes/no term at a
                        glance").

                        `w-fit`, NOT A FULL-WIDTH BAND (client 2026-09-04: "look
                        too much broader bigger box … compact it"). The strip
                        used to stretch the row's full width for two switches,
                        which is the same orphaned-whitespace complaint
                        `style-identity-band.tsx` already recorded once; it now
                        sizes to its own content, same as that fix.

                        THE DROP-ON-SAVE WARNING IS GONE (client, same message:
                        "remove this messag too"), not just moved. A toggle flip
                        that leaves existing steps orphaned still drops them on
                        Save — `normalizeProcesses` is unchanged — the operator
                        is simply no longer told so on screen. */}
                    {/* TWO STRIPS ON ONE LINE, AND THEY ARE TWO DIFFERENT
                        QUESTIONS. "Group by" says how the route below is
                        SPLIT; "Source" says where the cloth COMES FROM. They
                        share a row because they share a grain — both are
                        properties of this one fabric's route, stored on the
                        same `order_fabric_bom_process_scope` row — and they
                        wrap rather than stretch, the same `w-fit` the strip
                        already took on 2026-09-04 ("look too much broader
                        bigger box … compact it"). */}
                    <div className="flex flex-wrap items-center gap-3 empty:hidden">
                    {/* ROUTE PER ▸ COMBO COLOR MOVED TO THE FABRIC'S OWN LINE,
                        after Process (user 2026-10-05) — see `afterFold` on
                        the ProcessFoldList above. The history of the label and
                        of the removed Component toggle travelled with it. */}
                    {/* WHERE THIS FABRIC COMES FROM (0564,
                        `doc/order/fabriprocess.md` §2) — the planner's
                        "Default Rule No. 1" vs "No. 2".

                        PER FABRIC, NOT PER ORDER, and that is the client's own
                        example rather than a generalisation: one order buys
                        ready-knitted greige rolls for the collar rib from the
                        market while knitting the body in-house. An order-level
                        control could not state that at all.

                        ON THE FABRIC'S OWN PANEL, BESIDE THE SPLIT TOGGLE,
                        because it is the same grain and the same stored row.
                        It is not a "Group by" — it changes what the demand
                        engine BUYS, not how the grid is divided — so it takes
                        its own strip rather than a third switch in that one.

                        A `<Select>` RATHER THAN A `Toggle`: three answers, and
                        two of them ("Greige Fabric Purchase" / "Dyed Fabric
                        Purchase") are not the negation of the third. The
                        vocabulary is `FABRIC_SOURCES`, an `as const` in
                        `fabric-source.ts` — a CLOSED list, so it is not a
                        `config_lookups` kind (the same test `KNIT_TYPE_OPTIONS`
                        passes and `fabric_stage` fails). */}
                    {SHOW_FABRIC_SOURCE && (
                    <div className="inline-flex w-fit items-center gap-2 rounded-md border border-border px-2.5 py-1.5">
                      <label
                        htmlFor={`fb-src-${r.item_id}`}
                        className="text-[10.5px] font-semibold uppercase tracking-[.08em] text-muted-foreground"
                      >
                        Source
                      </label>
                      <Select
                        id={`fb-src-${r.item_id}`}
                        compact
                        className="h-8 w-56"
                        value={scope.source}
                        disabled={readOnly}
                        onChange={(e) =>
                          setFabricScope(r.item_id, {
                            source: e.target.value as FabricSource,
                          })
                        }
                      >
                        {/* NO BLANK OPTION. Every fabric has a source — an
                            unanswered one is `yarn_knit`, the in-house route
                            this app assumed before the field existed — so an
                            empty choice would be a fourth answer meaning
                            nothing, and `blankFabricProcessScope` would have
                            to decide what it meant anyway. */}
                        {FABRIC_SOURCES.map((s) => (
                          <option key={s} value={s}>
                            {FABRIC_SOURCE_LABELS[s]}
                          </option>
                        ))}
                      </Select>
                    </div>
                    )}
                    </div>
                    {/* WHAT THE SOURCE HAS SUPPRESSED, SAID OUT LOUD.
                        `suppressedBySource` drops Yarn Purchase, Knitting
                        and/or Dyeing out of the demand engine — steps whose
                        absence is INVISIBLE on this screen, because a route
                        that never named them looks exactly like one whose
                        source removed them. A suppression an operator cannot
                        see is how this module's last silent-arithmetic bug
                        happened (the 1.201-vs-1.107 yarn uplift, 2026-09-15):
                        the number was wrong, nothing was empty, nothing
                        errored, and it went unreported for six days.

                        NOT A TOAST AND NOT A BLOCK — a standing line under the
                        control that caused it, present exactly while the state
                        it describes is true, which is the only shape a line
                        under a heading may take on this screen. */}
                    {source !== "yarn_knit" && (
                      <p className="text-xs text-warning">
                        {(() => {
                          const off = suppressedBySource(source);
                          const names = [
                            off.yarnPurchase && "Yarn Purchase",
                            off.knitting && "Knitting",
                            off.dyeing && "Dyeing",
                          ].filter(Boolean) as string[];
                          const list =
                            names.length > 1
                              ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`
                              : (names[0] ?? "");
                          return names.length
                            ? `${list} ${names.length > 1 ? "are" : "is"} not planned for this fabric — ${FABRIC_SOURCE_LABELS[source]}, so the demand is the purchased roll weight in kg.`
                            : `${FABRIC_SOURCE_LABELS[source]} — the demand is the purchased roll weight in kg.`;
                        })()}
                      </p>
                    )}
                    {/* THIS FABRIC'S ROUTE IS SPLIT COMPONENT WISE AND THERE IS
                        NO LONGER A SWITCH FOR IT (2026-09-16, §6). Said in
                        words for the same reason the Component ▾ column is
                        still drawn: a route saved before the control was
                        removed keeps working, and an operator who meets a
                        Component column with no toggle above it would otherwise
                        read the screen as broken. Only ever visible on a route
                        that IS split, so a new fabric never sees it. */}
                    {scope.component_wise && (
                      <p className="text-xs text-muted-foreground">
                        This fabric&apos;s route is split component wise — each step names
                        its own panel below. The Component Wise switch has been removed
                        from this screen; a route already split keeps computing per
                        panel.
                      </p>
                    )}
                    {/* ONE GRID, WHATEVER THE TOGGLES SAY (2026-09-15). This
                        used to be `processGroupsFor(...).map(g => <Grid/>)` —
                        one grid per (colour, component) group, each with its
                        own seeded blank row and "+ Add process", which on a
                        four-colourway fabric was four stacked grids (client
                        screenshot 2876). A toggle now adds a COLUMN instead:
                        `colours` / `components` make the grid draw a Colour /
                        Component ▾ on every row, and the row names its own
                        branch. Same rows, same `combo` / `component_id`, so
                        `normalizeProcesses`, the engine and the reports read
                        exactly what they read before. */}
                    <FabricProcessGrid
                      /* SPREADSHEET LOOK (user 2026-10-05, the
                         `erp-sheet-grid` skill) — see the prop. */
                      sheet
                      itemId={r.item_id}
                      colours={scope.assort_color_wise ? r.combos : null}
                      components={scope.component_wise ? r.panelIds : null}
                      rows={shownRows}
                      onChange={(next) =>
                        setFabricProcs(r.item_id, routeAfterCardEdit(r, allFabricRows, inScope, next))
                      }
                      processes={data.processes}
                      lookups={data.processLookups}
                      printDeclared={printDeclared}
                      /* CHECKPOINT B, PER BRANCH (client 2026-09-19) — Printing
                         is offered only on a (colourway, component) branch
                         whose lines carry a print, not on every branch because
                         some colourway somewhere is AOP. The Save gate below
                         asks `printedGroup` the identical question. */
                      printDeclaredFor={(row) =>
                        printedGroup(lines, r.item_id, row.combo, [row.component_id])
                      }
                      /* 0583 — "DYEING [WITH BIOWASH]"; this BOM's route table
                         has the column to hold it. */
                      subCategories
                      /* 0606 — ASSORT COLOR-WISE LOSS, over THIS fabric's own
                         colourways (the same `r.combos` the Compo Color ▾
                         lists), whether or not its route is split. */
                      lossColours={r.combos}
                      /* 0557, doc/order/update.md §7.3 — a Yarn-Dyed
                         fabric's dyeing loss is carried on the Yarn
                         Process tab, so Fabric Process withholds
                         `is_dyeing` steps for it (never blocked after the
                         fact — see `dyeingBlocked` for the row that
                         already holds one from before the fabric's Type
                         was set to Yarn Dyed). */
                      fabricIsYarnDyed={isYarnDyed(fabricTypeOf(r.item_id))}
                      fabricIsPieceDyed={isPieceDyed(fabricTypeOf(r.item_id))}
                      /* 0696 — a step tagged Open Width / Tubular on the Process
                         master is withheld from a fabric cut only the other way. */
                      fabricLayouts={r.layouts}
                      /* 0633 — only a linked loose fabric's route may run
                         CONVERSION (unravelling). */
                      looseFabricRoute={looseFabricIds.has(r.item_id)}
                      /* 0564 — NOT a narrowing. The grid greys a step this
                         source stops the engine charging for and says so;
                         nothing is withheld from the ▾, because a purchased
                         cloth's route is still allowed to record that it was
                         knitted by somebody else. See the prop's own note. */
                      source={source}
                      /* THE SCREEN'S OWN GENERATOR, so a route added to a
                         reopened BOM cannot collide with the keys
                         `openExisting` has already issued. */
                      newKey={newKey}
                      /* The HOST screen's permissions standing in for "may
                         I maintain this shared code list" — the model
                         every `LookupDialogPicker` call site in this app
                         uses. */
                      canCreate={perms.canCreate}
                      canEdit={perms.canEdit}
                      readOnly={readOnly}
                    />
                  </div>
                );
              }}
            />
          )}

          {/* NO TRAILING SENTENCE, matching Yarn Process above it (client
              2026-09-03, the same pass). It said where the loss goes — that
              step 4 plans these on Fabric Plan and that they do not move the
              quantities this BOM computes, because 0426 reserves process loss
              for step 4 and "applying it here as well charges the same loss
              twice".

              THAT RULE IS STILL TRUE AND IS STILL WRITTEN DOWN, in 0426 and in
              `requirement.ts`. What went is a paragraph on the operator's
              screen, not the reasoning. Both process tabs now end at their grid,
              which is what "remove this unnecessary wording from each tab top"
              asked for; restore neither without the other. */}
        </SectionBody>
      ),
    },
    /* NO T&A SECTION (user 2026-12-02: "remove T&A tab from inside both Accessories Plan
       and Fabric Plan") — the same call Accessories Plan got on 2026-12-01. It had been a
       pointer to the T&A Hub since 2026-11-26, where fabric T&A steps 6–11 are entered
       (`FabricTaTab`, the order's Fabric tab). Fabric Process is the last section again. */
  ];

  // ---- saving --------------------------------------------------------------

  function submit(asDraft: boolean) {
    if (!form.garment_order_id) return;
    /* THE POSITION LABEL IS GROUP-SCOPED, so it has to be computed per fabric
       group before this flat `ydRepeats.map` — `repeatPositionLabel` (same
       function `RepeatsPanel` renders from) numbers "Color 1"/"Color 2"
       within ONE cloth's own repeats, and this array holds every group's
       rows concatenated. Grouping first, in the SAME order `ydAddress`
       already scopes `RepeatsPanel`'s own `rows` prop to, is what keeps the
       saved label identical to what the operator was just looking at rather
       than a number drifting in from an unrelated fabric earlier in the
       array. */
    const repeatGroupsForSave = new Map<string, YdRepeat[]>();
    for (const r of ydRepeats) {
      const addr = ydAddress(r);
      const group = repeatGroupsForSave.get(addr);
      if (group) group.push(r);
      else repeatGroupsForSave.set(addr, [r]);
    }
    const payload = {
      garment_order_id: form.garment_order_id,
      bom_date: form.bom_date,
      is_draft: asDraft,
      // See the `Form` type: the field is gone from the screen, the column is
      // kept, and the payload stops carrying a value nothing collects.
      remark: null,
      lines: lines.map((l, i) => ({
        sno: i + 1,
        style_ref_no: l.style_ref_no || null,
        combo: l.combo || null,
        structure_id: l.structure_id,
        coordinate_id: l.coordinate_id,
        component_id: l.component_id,
        item_id: l.item_id,
        yd_part: l.yd_part.trim() || null,
        fabric_type: l.fabric_type || null,
        color_name: l.color_name || null,
        fabric_form: (l.fabric_form || null) as "open" | "tubular" | null,
        layout_type: (l.layout_type || null) as "open_width" | "tubular" | null,
        required_print: l.required_print || null,
        specification: l.specification || null,
        mixing_uom_id: l.mixing_uom_id,
        no_of_colors: l.no_of_colors,
        consumption_uom_id: l.consumption_uom_id,
        /* THE TWO THAT WERE MISSING. `normalizeLines` maps field by field and
           the write is delete-then-reinsert, so a key absent HERE is not left
           alone — it is overwritten with the column default on every save. */
        dia: numOrNull(l.dia),
        consumption: l.consumption,
        notes: l.notes || null,
      })),
      /* THE ORDER'S PALETTE, WHICH IS THE ONE KEY HERE THAT DOES NOT WRITE THIS
         DOCUMENT (client 2026-09-02). It writes
         `garment_order_amendment_dyeings` / `_prints` — see `writePalette` in
         the action and `lib/orders/fabric-bom/palette.ts`.

         `undefined` UNTIL THE PALETTE HAS LOADED, and that is load-bearing
         rather than defensive. The schema treats an absent key as "not my
         business" and an EMPTY ARRAY as "the operator emptied this panel", so
         sending `[]` while the fetch was still in flight would ask the server to
         delete the order's entire palette — on every save made in the first
         moments after an order is picked. `paletteEdit` is null in exactly that
         window, and null is what makes the key absent.

         SENT WHOLE, blanks included, like `dias` below: `paletteDiff` drops
         them. Two places deciding what counts as an empty row is how the form
         and the database come to disagree. */
      palette: paletteEdit
        ? {
            fabric: paletteEdit.fabric.map((r) => r.value),
            yarn: paletteEdit.yarn.map((r) => r.value),
            prints: paletteEdit.prints.map((r) => r.value),
          }
        : undefined,
      /* SENT WHOLE AND FILTERED ON THE SERVER (`normalizeDias`), never trimmed
         here. Two places deciding what counts as an empty row is how the form
         and the database come to disagree about how many rows were saved — the
         division `normalizeLines` already draws, and the reason the blank row a
         grid opens with is harmless. */
      /* THE YARN DYED PANELS (0512) — every row, not just the open group's:
         this payload replaces the document, and sending one group's rows would
         delete every other fabric's. `ydRepeatFilled` in actions.ts drops the
         blank rows the grid opened. */
      yd_repeats: ydRepeats.map((r, i) => {
        const group = repeatGroupsForSave.get(ydAddress(r)) ?? [r];
        return {
          style_ref_no: r.style_ref_no || null,
          structure_id: r.structure_id,
          item_id: r.item_id,
          yd_part: r.yd_part.trim() || null,
          sno: i + 1,
          yarn_item_id: r.yarn_item_id,
          dye_type: r.dye_type,
          // "Color 1" / "Color 2" / "Grey" — never the operator's own typed
          // text (see RepeatsPanel's Color cell). Computed fresh here, from
          // this row's position within its OWN fabric group, rather than
          // trusting whatever `color_name` happens to hold in local state.
          color_name: repeatPositionLabel(group, group.indexOf(r)) || null,
          uom_id: r.uom_id,
          value: r.value,
          twisted_yarn: r.twisted_yarn || null,
        };
      }),
      yd_combinations: ydCombinations.map((r) => ({
        style_ref_no: r.style_ref_no || null,
        structure_id: r.structure_id,
        item_id: r.item_id,
        yd_part: r.yd_part.trim() || null,
        combo: r.combo || null,
        yd_combo_name: r.yd_combo_name || null,
        // `sno` FROM ARRAY POSITION, same as `dias` below — the nested Color
        // breakdown (0560) has no picker of its own to derive an order from,
        // just the grid's own row order.
        colors: r.colors.map((c, i) => ({
          sno: i + 1,
          yarn_color: c.yarn_color || null,
          /* THE ONE THAT WAS MISSING (0568). Absent here it is not left alone —
             the write is delete-then-reinsert and the schema defaults it to 0. */
          dyeing_loss_pct: c.dyeing_loss_pct,
        })),
      })),
      dias: dias.map((d, i) => ({
        sno: i + 1,
        knit_type: (d.knit_type || null) as "circular" | "flat_knit" | "woven" | null,
        dia: textOrNull(d.dia),
      })),
      /* THE COUNTING UNIT (0494). Sent WHOLE — blank sizes included — and
         filtered by `normalizeManualEntries` on the server, the same division
         `dias` above records. Most size rows are legitimately empty on an entry
         the planner has not worked through, and trimming here would put a second
         opinion about "empty" in front of the server's.

         `calc_mode` IS NARROWED THROUGH THE OWNING MODULE'S OWN FUNCTION, not
         cast: `ManualEntryRow` holds a `string`, and a cast would let a third
         word through the form to fail in Zod. */
      manualEntries: entries.map((e, i) => ({
        sno: i + 1,
        style_ref_no: e.style_ref_no.trim() || null,
        width_form: (e.width_form || null) as "open_width" | "tubular" | null,
        item_id: e.item_id,
        yd_part: e.yd_part.trim() || null,
        /* SENT, THOUGH THE SERVER OVERWRITES IT from the fabric (0522). It is
           still the honest value to send: on an entry whose cloth the master
           cannot resolve, this is the structure the row was last known by. */
        structure_id: e.structure_id,
        calc_mode: calcModeOf(e.calc_mode),
        wastage_pct: numOrNull(e.wastage_pct) ?? 0,
        endbit_loss_pct: numOrNull(e.endbit_loss_pct) ?? 0,
        gauge_id: e.gauge_id || null,
        loop_length: numOrNull(e.loop_length),
        assort_color_wise: e.assort_color_wise,
        size_wise: e.size_wise,
        from_sample: e.from_sample,
        panels: e.panels,
        /* THE TICKED COLOURWAYS (0567). Sent whole; the server reads them only
           when `assort_color_wise` is on. */
        combos: e.combos,
        sizes: e.sizes.map((z, zi) => ({
          sno: zi + 1,
          size_id: z.size_id,
          dia: textOrNull(z.dia),
          purchase_width: numOrNull(z.purchase_width),
          /* THE STORED WEIGHT, whichever mode produced it. `gramsFor` is what
             makes a calculated entry indistinguishable to every downstream
             reader — see 0494's header. */
          grams: gramsFor(
            e.calc_mode,
            {
              size_id: z.size_id,
              dia: textOrNull(z.dia),
              purchase_width: numOrNull(z.purchase_width),
              grams: numOrNull(z.grams),
              table_width: numOrNull(z.table_width),
              length: numOrNull(z.length),
              length_tolerance: numOrNull(z.length_tolerance),
      cons_qty: numOrNull(z.cons_qty),
            },
            gsmForStructure(e.structure_id),
          ),
          table_width: numOrNull(z.table_width),
          length: numOrNull(z.length),
          length_tolerance: numOrNull(z.length_tolerance),
      cons_qty: numOrNull(z.cons_qty),
          finished_width: numOrNull(z.finished_width),
        })),
      })),
      /* THE ROUTES (0492), a plain sibling of `dias` — they name their fabric by
         `item_id`, so nothing has to resolve them against the lines. Sent WHOLE
         and renumbered on the server: `normalizeProcesses` decides which steps
         are worth storing and which fabrics still exist, on the same "never trim
         in the form" division the note above states. `sno` here is only the
         order within the array; the server renumbers per fabric, which is what
         `uq_ofbp_item_sno` needs. */
      processes: procs.map((p, i) => ({
        item_id: p.item_id,
        combo: p.combo,
        component_id: p.component_id,
        layout: (p.layout || null) as "open_width" | "tubular" | null,
        /* `sno` HERE IS A PLACEHOLDER, not the ordinal the server writes — it
           only has to satisfy the schema's `nonnegative`. `normalizeProcesses`
           renumbers per GROUP (fabric x combo x component), which this flat,
           unsorted `procs` array cannot do correctly across several fabrics'
           worth of groups; that is the server's job, same as it always was for
           `sno` here. */
        sno: i + 1,
        stage_id: p.stage_id,
        process_id: p.process_id,
        /* 0583 — never sent without its process. */
        sub_category_id: p.process_id ? (p.sub_category_id ?? null) : null,
        loss_for_id: p.loss_for_id,
        loss_pct: numOrNull(p.loss_pct),
        /* NO `rate` — the client removed the column on 2026-09-03 and it went
           from the row, the schema and the table with it (0521). NO
           `description` either — 2026-09-04, the same shape (0528). */
        type_id: p.type_id,
        /* 0606 — the server re-applies the "All colours only" gate. */
        color_wise_loss: !!p.color_wise_loss && !p.combo,
        color_losses: colorLossesFromDraft(p.color_wise_loss && !p.combo, p.color_losses) ?? {},
      })),
      /* THE TWO SPLIT TOGGLES (0528). Sent straight — `normalizeProcessScopes`
         is what decides which of these are worth a row (a fabric no longer
         named, or with neither toggle on, gets none). */
      processScopes: procScopes.map((s) => ({
        item_id: s.item_id,
        assort_color_wise: s.assort_color_wise,
        component_wise: s.component_wise,
        /* 0564 — WHERE THIS FABRIC COMES FROM travels on the same row as the
           split toggles because it is the same grain (one row per bom+fabric)
           and the same document. It is what `suppressedBySource` reads to drop
           Yarn Purchase / Knitting / Dyeing out of the demand engine, so a
           save that lost it would quietly re-order yarn the factory is not
           buying. */
        source: s.source,
      })),
      /* THE YARN ROWS AND THEIR TREATMENTS, DERIVED AND THEN SENT (0493 · 0504).
         `yarnRows` is not form state — it is the fabrics' compositions with the
         planner's treatments attached — so this sends what is ON SCREEN rather
         than a second derivation. Every yarn goes: there is nothing to filter at
         that level, because a row exists only because a fabric declares it. The
         STAGES are filtered server-side, on the same `yarnStageStarted` the grid
         uses to decide whether a row's cells hold the cursor.

         NEITHER WEIGHT IS IN THE PAYLOAD. The action recomputes the yarn's
         purchase and each treatment's processed quantity server-side, from the
         requirement it is storing in the same write (`writeYarns`) — so a figure
         the Budget prices is never one a client sent. */
      yarns: yarnRows.map((r, i) => ({
        sno: i + 1,
        item_id: r.item_id,
        stages: r.stages.map((st, j) => ({
          sno: j + 1,
          stage_id: st.stage_id,
          process_id: st.process_id,
          /* THE `For` COLUMN'S LABEL (0520). Already null when unset. */
          loss_for_id: st.loss_for_id,
          /* THE `For` COLUMN'S ARITHMETIC (0504, restored 0529). */
          combo: st.combo || null,
          /* NO DESCRIPTION (client 2026-09-21) — the column is off this tab,
             so nothing is sent for it: a note the operator cannot see must not
             keep being saved. */
          description: null,
          loss_pct: numOrNull(st.loss_pct),
          /* 0606 — same gate as the fabric route's. */
          color_wise_loss: !!st.color_wise_loss && !st.combo,
          color_losses: colorLossesFromDraft(st.color_wise_loss && !st.combo, st.color_losses) ?? {},
          /* 0633 — the conversion link; the server nulls it on any step the
             master does not flag as unravelling. */
          source_loose_fabric_id: st.source_loose_fabric_id ?? null,
          /* 0645 — its per-colour Details; the server empties them on any
             other step, as it does the source. */
          conversion_details: conversionDetailsFromDraft(st.conversion_details),
        })),
      })),
    };
    /* PERMISSION OVERRIDE (0653): on an approved order, Save asks for the
       reason first and the same save runs with it. A refusal keeps the form. */
    const doSave = (o?: OverrideSaveRequest) => start(async () => {
      const res = editId
        ? await updateFabricBom(editId, payload, o)
        : await createFabricBom(payload);
      if (res.ok) {
        success(
          (editId ? "Fabric Plan updated" : "Fabric Plan created") +
            (o ? " — recorded in the Override Edit Report" : ""),
        );
        setDirty(false);
        setMode("list");
        router.refresh();
      } else {
        toastError(res.error);
      }
    });
    if (bomOverride && editId) {
      overrideCommit.request(bomOverride, doSave);
      return;
    }
    doSave();
  }

  function remove(bomId: string) {
    start(async () => {
      const res = await deleteFabricBom(bomId);
      if (res.ok) {
        success("Fabric Plan deleted");
        router.refresh();
      } else {
        toastError(res.error);
      }
    });
  }

  // ---- the queue -----------------------------------------------------------

  /**
   * THE MIDDLE FIGURE ON THIS QUEUE'S CARDS — everything else about the queue is
   * `BomQueue`'s (`components/orders/bom-queue.tsx`), shared with Material BOM.
   *
   * LINES, WHERE MATERIAL BOM COUNTS STYLES, and it is the one figure that is
   * genuinely about WHICH BOM this is. A fabric BOM is a list of fabric lines;
   * "3 lines" on a Draft card is what tells an operator returning to a half-done
   * plan how far they got, and it is the column this list carried as a table.
   * The style count is on the row too and is the order's fact, not the plan's.
   */
  const lineStat = (t: BomTaskRow): CardStat => ({
    label: "Lines",
    value: t.bom_line_count,
  });

  return (
    <>
      {embed && mode === "list" && (
        <EmbeddedEditorWait found={tasks.some((x) => x.id === embed.id)} returnHref={embed.returnHref} what="Fabric Plan" />
      )}
      <div className="space-y-4" hidden={!!embed || landing}>

        {/* THE QUEUE IS MATERIAL BOM'S QUEUE (client screenshot 2590,
            2026-09-01: "this screen also like the material bom listing … not
            like this list").

            NOT A COPY OF IT — the component. This screen and Material BOM ask
            one question about two documents and already share the row, the
            status vocabulary and the sort; the drawing was the only half that
            was hand-rolled twice, and so it was the only half that drifted. The
            search box, the counted Status facet, the summary sentence, the
            six-across cards and the Created pair all live in `BomQueue` now, so
            the next instruction about a BOM queue reaches both screens without
            either being edited. */}
        <BomQueue
          /* THE SAMPLE ENTRY BAND (2026-11-30, Orders wave) — the queue draws it;
             "+ New" sits on the band. */
          band={{
            title: "Fabric Plan",
            /* NO "+ New Fabric Plan" (client 2026-12-02): a plan is started from its
               order's Pending card, which opens it with the order named and the lines
               seeded from the combos. The blank editor only reached an order that might
               already have a plan, refused at Save. */
          }}
          tasks={tasks}
          noun="fabric"
          stat={lineStat}
          /* THE SAME PENDING / UPDATED BOX AS MATERIAL BOM (2026-09-21: "the
             Update and Pending options displayed exactly like they are in
             Material"). One component, so the two queues cannot drift. */
          quickStatus
          quickDraft
          /* The Updated table fits its columns (erp-table-fit, 2026-09-28) —
             the same switch Material BOM's queue passes. */
          fitUpdated
          /* A TAP OPENS THE EDITOR, and nothing sits between (client
             2026-09-21, screenshots 162502 / 162621: "intha mari visible aaga
             vendam, direct aa intha page visible aana pothum"). A right-edge
             detail drawer stood here for one day — `FabricBomDrawer`, opened
             through `BomQueue`'s `onPreview` — and was the SECOND time a
             drawer was hung on this card and taken down again (the first,
             2026-09-18, is in `mobile-card-list.tsx`'s `queue` prop). Both
             were removed outright rather than left as dead code; the Reports
             action the drawer also carried is the card's own button below. */
          onOpen={openTask}
          canDelete={perms.canDelete}
          /* An approved order offers no bin, and its Updated row an eye (2026-09-24). */
          lockReason={(t) => orderLocks[t.id]}
          /* PENDING · UNDER PROGRESS · APPROVED · DRAFT (user 2026-10-15;
             this queue first, before the sweep). Approved = the order is
             APPROVED — `raiseFor` carries approved locks only, never the
             waiting-for-MD or out-of-scope ones `orderLocks` also holds. */
          isApproved={(t) => !!raiseFor[t.id]}
          /* `bom_id` is non-null here by `canDeleteRow` — a Pending row has no
             document, and the card hides the ✕ on exactly those. */
          onDelete={(t) => remove(t.bom_id as string)}
          /* SAME GUARD, ONE LEVEL UP (`BomQueue`'s own `canReportsRow`) — a
             Pending row has no `bom_id` and the button never renders on one.
             Opens straight off the queue, no editor round trip. */
          onReports={(t) => setReportsBomId(t.bom_id as string)}
          isPending={isPending}
        />
      </div>

      <MasterFullScreen
        ref={shellRef}
        mount="overlay"
        locked={
          bomOverride
            ? /* OVERRIDE EDIT MODE (0653): the Fabric BOM key opens the BOM
                 whole, so every section is lifted; calculated fields stay
                 what they are — server-written only (R-8). */
              {
                message: <OverrideBanner override={bomOverride} />,
                open: sections.map((sec) => sec.key),
              }
            : lockMessage
            ? {
                message: lockMessage,
                action:
                  form.garment_order_id && raiseFor[form.garment_order_id] ? (
                    <RaiseRevisionLink orderId={raiseFor[form.garment_order_id]} />
                  ) : undefined,
              }
            : false
        }
        /* A compact 200px Sections rail whose labels still fit — "Fabric
           Allocation" clipped at 192px, and 240px read as too wide (operator,
           2026-09-17). See the prop. */
        fitRail
        open={mode === "edit"}
        onClose={() => setMode("list")}
        modeLabel={
          <>
            {editId ? "Editing" : "New"}{" "}
            <span className="font-semibold text-foreground">fabric BOM</span>
          </>
        }
        header={{
          // The way out, said on the band (user 2026-10-22: "back button venum").
          back: "Fabric Plan",
          initials: "FB",
          title: pickedOrder?.code ?? (editId ? "Fabric Plan" : "New fabric BOM"),
          badges: dirty ? (
            <span className="text-[11px] font-medium text-warning">● Unsaved</span>
          ) : null,
          meta: (
            <>
              {pickedOrder?.customer_name && <span>{pickedOrder.customer_name}</span>}
              {/* THE ORDER'S STYLE IDENTITY, read-only and never typed. Each
                  piece renders only when the order states it — the de-clutter
                  rule's "an unfilled field shows NOTHING", which in a meta line
                  means no orphan separator either. */}
              {orderIdentity?.ref && <span>· {orderIdentity.ref}</span>}
              {/* Not when it repeats the ref — "THE REF IS THE NAME NOW" (2026-08-25) makes the
                  two the same string on most orders, and the band read "1000104493 ·
                  1000104493" (2026-12-02). */}
              {orderIdentity?.style && orderIdentity.style !== orderIdentity.ref && <span>· {orderIdentity.style}</span>}
              {/* Delivery on the band (2026-12-02, v2), off the queue's row for this order. */}
              {(() => {
                const d = tasks.find((t) => t.id === form.garment_order_id)?.delivery_date;
                return d ? <span>· Delivery {fmtDate(d)}</span> : null;
              })()}
              {orderIdentity?.article && <span>· {orderIdentity.article}</span>}
              {/* THE ORDER UNIT — Pcs, or Sets on a set-pack order (client spec
                  point 8, moved here from a line column on the client's call,
                  2026-09-01).

                  A DOCUMENT FACT BELONGS IN THE DOCUMENT HEADER. One BOM covers
                  one order (`uq_order_fabric_bom_order`), so as a column it
                  printed the same word on every row and told the planner
                  nothing they could not read once — the "redundant legacy
                  columns… if already in the header" rule, arriving from the
                  other direction. Lifting it also handed its 3.5rem back to
                  `Fabric`, which is the cell that actually needed the width.

                  NOT TO BE CONFUSED WITH the line's `Unit` cell: that is
                  `consumption_uom_id`, KGS or MTR, the unit the fabric
                  REQUIREMENT is expressed in. This one counts GARMENTS. */}
              {pickedOrder?.unit_kind && (
                <span>· {pickedOrder.unit_kind === "sets" ? "Sets" : "Pcs"}</span>
              )}
              {/* Named, now that Delivery sits on the same line (2026-12-02). */}
              {form.bom_date && <span>· Plan date {fmtDate(form.bom_date)}</span>}
              {/* COUNTS WHAT THE TAB DRAWS — allocations, not panels.
                  `filledLines` counts PANELS carrying a fabric and stays the
                  right input to the Save gate, which cares about every line it
                  writes. Printing it here made the header say "7 fabric lines"
                  above a grid showing 6 rows: one fact counted two ways, and the
                  one on the chrome is the one the operator checks their work
                  against. */}
              <span>
                · {filledAllocations} fabric {filledAllocations === 1 ? "line" : "lines"}
              </span>
            </>
          ),
          /* THE TWO PER-BOM REPORTS (Entry Register / Yarn & Fabric
             Requirement) — reachable once the document is saved, since both
             read stored rows keyed on `bom_id`. `editId` rather than `dirty`:
             a SAVED BOM being re-opened with unrelated edits pending still has
             a real, printable requirement on file. */
          /* NO REPORTS BUTTON IN THE EDITOR (user 2026-12-02: "no need that report button
             inside of that screen") — the queue card's Reports action still opens both
             reports. The slot holds Copy from… instead. */
          right: copySources.length > 0 ? (
            <Button type="button" variant="outline" size="md" onClick={() => setCopyOpen(true)}>
              <Copy className="h-4 w-4" aria-hidden />
              Copy from…
            </Button>
          ) : null,
        }}
        sections={sections}
        footer={{
          status: dirty ? "Unsaved changes" : editId ? "All changes saved" : "New fabric BOM",
          onCancel: () => setMode("list"),
          onSave: () => submit(false),
          saveLabel: bomOverride ? "Commit Changes (Override)" : "Save fabric BOM",
          // Next → the following tab, beside Save (user 2026-10-22).
          nextOn: ["yarns", "process"],
          canSave: validity.canSave,
          onBlockedSave: revealFirstProblem,
          /* NO "Save as Draft" (user 2026-10-22: "remove save as draft"), as
             on Material BOM the same day: every save is final. A BOM saved as a
             draft before this stays one until it is saved again. */
          isPending,
        }}
      />
      {/* PERMISSION OVERRIDE (0653) — "Commit Changes (Override)". */}
      {overrideCommit.dialog}

      {/* THE TWO PER-BOM REPORTS — read-only, no fields, no Save; see
          `FabricBomReportsSheet`'s own header for why it needs no unsaved
          guard. Mounted at the editor root for the same reason the Components
          [Detail] sheet below is: a portal boundary resets `RequiredScope`,
          which only helps a Sheet rendered from here rather than from inside
          a grid cell — moot for a read-only document, but the established
          mounting point for every sub-detail this screen opens. */}
      <FabricBomReportsSheet
        bomId={reportsBomId}
        open={!!reportsBomId}
        onClose={() => setReportsBomId(null)}
      />

      {/**
       * THE COMPONENTS [Detail] SHEET (0495) — legacy's third tab, minus the two
       * outer levels our line already carries.
       *
       * MOUNTED HERE, AT THE EDITOR ROOT, and NOT inside the grid cell that
       * opens it. `ChildGrid` wraps every cell in a `RequiredScope` and that
       * scope follows the RENDER tree, so a Sheet rendered from inside a cell
       * would have every optional field within it inherit "required", stamp
       * `data-required-empty` and hold the cursor — the New Yarn / Purity defect
       * (2026-08-06). `Sheet` resets the scope at its portal boundary, which
       * only helps if the Sheet is what is being portaled. The Manual sheet
       * above is mounted here for the same reason.
       *
       * NO SAVE OF ITS OWN. The mapping is part of the BOM's own lines and is
       * written by this screen's Save; a second Save here would imply the
       * panels commit on their own, which they do not — and on a new BOM there
       * is no id to commit against. Closing is Escape or ✕, one layer per press.
       */}
      <YarnDyedSheet
        open={!!detailLine}
        onClose={() => setDetailKey(null)}
        /* The [Detail] button that opened this — see `detailOrigin`. */
        origin={detailOrigin}
        /* THE CLOTH IS THE SUBJECT — and it changed back on 2026-09-02.
           It named the fabric, then the STYLE while this popup carried the
           components tree (which is per style), and now the fabric again,
           because that tree has moved to the Components rail section and
           everything left in here is about one cloth's yarn: `mixingDetailRows`
           reads THAT fabric's composition and the Repeats are scoped to it. On
           an order whose style uses several cloths a style-named title would
           name the wrong one. */
        title={`Yarn Dyed Details${
          detailLine
            ? ` — ${
                fabrics.find((f) => f.id === detailLine.item_id)?.name ??
                "(no fabric)"
              }${
                /* THE PART, when the cloth has one (0596): TOP and BOTTOM open
                   the same cloth's popup with different stripes, and a title
                   that named only the cloth would not say which. */
                ydPartKey(detailLine.yd_part) ? ` · ${ydPartKey(detailLine.yd_part)}` : ""
              }`
            : ""
        }`}
        ydRepeats={detailYd.repeats}
        ydCombinations={detailYd.combinations}
        yarnOptions={ydYarnOptions}
        comboOptions={comboOptions}
        yarnColourOptions={declaredYarnColours}
        composition={detailYd.composition}
        yarnName={ydYarnName}
        onPatchYdRepeat={patchYdRepeat}
        onAddYdRepeat={detailYd.addRepeat}
        onRemoveYdRepeat={removeYdRepeat}
        onPatchYdCombination={patchYdCombination}
        onAddYdCombination={detailYd.addCombination}
        onRemoveYdCombination={removeYdCombination}
        onPatchYdCombinationColorAt={patchYdCombinationColorAt}
      />

      {/**
       * "+ ADD" ON THE FABRIC CELL (client 2026-09-02, "with the crud action").
       *
       * MOUNTED AT THE EDITOR ROOT, not inside the grid cell that opens it —
       * `ChildGrid` wraps every cell in a `RequiredScope` and that scope follows
       * the RENDER tree, so a Sheet rendered from a cell would have every
       * OPTIONAL field inside it inherit "required", stamp `data-required-empty`
       * and hold the cursor. That is the New Yarn / Purity defect (2026-08-06),
       * and this sheet is opened from a cell of a MANDATORY column, which is
       * exactly the shape that triggered it. The Manual and [Detail] sheets are
       * mounted here for the same reason.
       */}
      {/* LEGACY'S [Click] ▸ Components (client 2026-09-03, screenshot 2667).
          The multi-select that used to sit ON the fabric row, behind the door
          legacy puts it behind — which is also what let the row hold legacy's
          other twelve columns.

          A SHEET, NOT A NESTED PANEL, and the required scope is why. `ChildGrid`
          wraps cells in a `RequiredScope` that follows the RENDER tree, and this
          control is rendered from inside a mandatory cell; `Sheet` resets the
          scope at its portal boundary, which is the fix AGENTS.md records for
          the New Yarn / Purity defect (2026-08-06). */}
      {assortForEntry &&
        (() => {
          const fabricName =
            fabrics.find((f) => f.id === assortForEntry.item_id)?.name ?? "(no fabric named)";
          const picked = new Set(assortForEntry.combos);
          /* THE ORDER'S OWN COLOURWAYS, PLUS ANY THIS ENTRY ALREADY HOLDS THAT
             THE ORDER NO LONGER DECLARES. Dropping a held value would show a
             ticked box as empty and un-tick it on the next save — the "one row
             that survives is the one the record already holds" rule (AGENTS.md,
             Disabled rows). The stray is tagged rather than hidden, because the
             engine REFUSES an entry naming a colourway the order lacks, and the
             operator cannot fix what they cannot see. */
          const stray = assortForEntry.combos.filter((c) => !comboOptions.includes(c));
          const toggle = (c: string) =>
            setEntryCell(assortForEntry.key, {
              combos: picked.has(c)
                ? assortForEntry.combos.filter((x) => x !== c)
                : [...assortForEntry.combos, c],
            });
          return (
            <Sheet
              open
              onClose={() => setAssortFor(null)}
              /* "Assort Color", MATCHING THE COLUMN HEADER THIS OPENS FROM — that one is
                 legacy's word for word, and this repo keeps legacy headers verbatim.
                 The TOGGLE is "Assort Colour-Wise" because that is the client's own
                 spelling for the setting; a sheet title disagreeing with the button
                 that opened it is the two-names-one-thing defect at arm's length. */
              title={`Assort Color — ${fabricName}`}
              /* `sm`, `alignToPane`, `origin` and a `SubSheetFooter` — the four
                 props every `[Click]` sub-detail in this screen carries, and
                 for the reasons the Components sheet below records at length.
                 A plain list of colourways has no `ChildGrid` breakpoint to
                 clear, so nothing here argues for `md`. */
              size="sm"
              alignToPane
              origin={assortOrigin}
              footer={<SubSheetFooter onDone={() => setAssortFor(null)} parent="fabric BOM" />}
            >
              <div className="space-y-3">
                {/* No guidance paragraph (client spec 2026-09-26, "Remove
                    Explanatory Guidance Headers Across Popups"). The empty-tick
                    refusal still says itself on Save. */}
                {comboOptions.length === 0 && stray.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    This order declares no colourways yet — add them on Color/Print Details
                    and they appear here.
                  </p>
                ) : (
                  <div className="flex flex-col">
                    {[...comboOptions, ...stray].map((c) => (
                      <label
                        key={c}
                        className="flex items-center gap-2 border-b border-border py-2 text-sm last:border-b-0"
                      >
                        <input
                          type="checkbox"
                          className="h-4 w-4"
                          checked={picked.has(c)}
                          onChange={() => toggle(c)}
                        />
                        <span className="min-w-0 flex-1 truncate">{c}</span>
                        {stray.includes(c) && (
                          <span className="text-xs text-warning">(not on this order)</span>
                        )}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </Sheet>
          );
        })()}

      {componentsForEntry &&
        (() => {
          const fabricName =
            fabrics.find((f) => f.id === componentsForEntry.item_id)?.name ??
            "(no fabric named)";
          const options = componentOptionsFor(componentsForEntry);
          const selected = new Set(componentsForEntry.panels.map(panelKeyOf));
          /* GROUPED UNDER THEIR COORDINATE (client 2026-09-17: "selecting a
             Coordinate dynamically groups and displays all its sub-components
             beneath it, followed clearly by the next Coordinate and its
             specific sub-components").

             A Map keyed by the coordinate's ID keeps the ORDER'S OWN ORDER —
             `declaredPanelsFor` returns the declaration's `sno`, so the groups
             come out in the sequence the order states them (TOP before BOTTOM
             because that is how the style was entered), not alphabetically and
             not in the components master's order. */
          const groups = new Map<string, { name: string; rows: PanelOptionRow[] }>();
          for (const o of options) {
            const k = o.panel.coordinate_id ?? "";
            const g = groups.get(k) ?? { name: o.coordinate, rows: [] };
            g.rows.push(o);
            groups.set(k, g);
          }
          const grouped = [...groups.values()];
          /* THE HEADING EARNS ITS ROW ONLY WHEN IT SAYS SOMETHING. One group
             with no name is a Piece item — every panel belongs to the one
             coordinate — and a lone "—" band above the list is chrome telling
             the planner what they already know. */
          const showHeadings = grouped.length > 1 || !!grouped[0]?.name;
          const toggle = (o: PanelOptionRow) => {
            const held = componentsForEntry.panels;
            if (selected.has(o.key)) {
              setEntryCell(componentsForEntry.key, {
                panels: held.filter((p) => panelKeyOf(p) !== o.key),
              });
              return;
            }
            /* TICKING A COORDINATE ANSWERS AN UNSTATED CLAIM ON THE SAME
               COMPONENT, rather than standing beside it (0569). A legacy entry
               holds (unstated, ALL BODY); the planner now says TOP. Keeping
               both would store one panel twice — the entries would stop
               partitioning the garment, which is the arithmetic this rule
               exists for — and `panelTaken` reads the unstated one as covering
               every coordinate anyway, so it is the same claim, now said
               precisely. Only ever in this direction: a stated coordinate is
               never replaced by an unstated one. */
            const replaced = o.panel.coordinate_id
              ? held.filter(
                  (p) => !(p.coordinate_id === null && p.component_id === o.panel.component_id),
                )
              : held;
            setEntryCell(componentsForEntry.key, { panels: [...replaced, o.panel] });
          };
          return (
            <Sheet
              open
              onClose={() => setComponentsFor(null)}
              title={`Components — ${fabricName}`}
              /* `sm`, NOT `md` — same correction as the Widths sheet below,
                 same reason (operator, screenshot 2690: "no need this much
                 field size"). `md`'s `max-w-6xl` left the unbounded
                 `Component` column free to stretch across ~700px of blank
                 row for text no longer than "BOTTOM RIB". This is a
                 hand-rolled `<table>`, not a `ChildGrid`, so it carries none
                 of the responsive-breakpoint risk that keeps Style ▸ Process
                 on `md` — see the note on the Widths sheet's `size` for the
                 full reasoning. */
              size="sm"
              /* CENTRED OVER THE CONTENT PANE, NOT THE VIEWPORT, and GROWS OUT
                 OF THE BUTTON THAT OPENED IT — the same two props Style ▸
                 Process sets for the same reason (its own comments record
                 both client asks in full); applied here on the operator's
                 instruction to use "that mechanism for all this kind of
                 inside button screen". */
              alignToPane
              origin={componentsOrigin}
              /* NO SAVE OF ITS OWN — `component_ids` is written straight onto
                 `entries` and the whole BOM saves together, the same shape
                 Style ▸ Process is in. A sheet with fields and no footer at
                 all is the exact thing the client already reported once as
                 "missing save button" (`SubSheetFooter`'s own history); this
                 says what actually happens instead of leaving it to be
                 guessed. */
              footer={<SubSheetFooter onDone={() => setComponentsFor(null)} parent="fabric BOM" />}
            >
              <div className="space-y-4">
                {/* Style Ref No / Style No / Article No REMOVED (client
                    2026-09-09: "that title bar is not needed") — this sheet's
                    own title already carries the fabric (`Components —
                    ${fabricName}`), and the Manual tab it opens from already
                    shows the style above the fabric-line grid, so the band
                    repeated context the operator was already looking at.
                    `styleIdentityFor` stays imported and used elsewhere (the
                    top-of-screen band, Components tab) — only this sheet's
                    own copy of it goes. */}
                {/* LEGACY'S "Colors Details" GRID — Coordinate | Component | a
                    checkbox, one row per component the style still has to give
                    (screenshot 2680: PIECES | FRONT BODY1 | ✓). A fixed list
                    with a check per row, not `ChildGrid`: nothing here is added
                    or removed as a ROW — the row set is `componentOptionsFor`,
                    and a click only flips membership in `component_ids`. */}
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full table-fixed border-collapse text-sm">
                    <thead>
                      {/* `bg-surface`, NOT `bg-muted/40`. This repo declares
                          `--surface` / `--surface-muted` and has no `--muted`,
                          so the shadcn-habitual name compiled to NOTHING —
                          the band has been rendering unpainted all along, and
                          `cn()` being twMerge means it would also have stripped
                          any real fill written beside it. Named `bg-surface`
                          rather than `bg-surface-muted` deliberately: white is
                          what this band already showed, it is what the client
                          asked the matrix bands to become (2026-09-05,
                          `MATRIX_HEAD` in `matrix-grid.ts`), and it is what the
                          sibling table in this same file uses. `bg-surface-muted`
                          is the declared token if a tint is ever wanted. */}
                      <tr className="border-b bg-surface text-left text-xs text-muted-foreground">
                        {/* `py-1.5`, TRIMMED FROM `py-2` (client 2026-09-04:
                            "excess padding between every line ... whole
                            fabric bom have this issue"). This checklist was
                            the one table in the file still carrying `py-2` /
                            `py-3` header-and-data padding where every other
                            table here — `lineColumns`, the Widths sheet's own
                            table two screens down, `ChildGrid`'s own table
                            mode in `child-grid.tsx` — had already settled on
                            `py-1.5` (header) / `py-1` (data). Matched to that
                            existing convention rather than inventing a new
                            number: this table drifted, the convention did
                            not. */}
                        {/* THE COORDINATE COLUMN IS NOW A HEADING (0569).
                            It printed one coordinate per component and could
                            not do otherwise: the row it labelled was a merged
                            pair. Grouping says the same fact once per run and
                            gives the component name back the width. */}
                        <th className="px-3 py-1.5 font-medium">Component</th>
                        <th className="w-10 px-3 py-1.5 text-center font-medium">✓</th>
                      </tr>
                    </thead>
                    <tbody>
                      {options.length === 0 ? (
                        <tr>
                          <td colSpan={2} className="px-3 py-3 text-center text-muted-foreground">
                            {/* A STATE OF THE RECORD, which is the one thing a
                                placeholder may still say. With every panel
                                taken by another entry ON THIS STYLE there is
                                genuinely nothing to choose, and an empty grid
                                with no words reads as broken rather than as
                                the rule working. */}
                            Every component is already used on this style
                          </td>
                        </tr>
                      ) : (
                        grouped.map((g, gi) => (
                          <Fragment key={g.rows[0]?.key ?? gi}>
                            {showHeadings && (
                              <tr className="border-b bg-surface-muted">
                                <th
                                  colSpan={2}
                                  scope="colgroup"
                                  className="px-3 py-1 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                                >
                                  {/* A style that declares no coordinate still
                                      has panels, and they are not nothing —
                                      "Coordinate not stated" says which
                                      question is unanswered, where a bare "—"
                                      reads as a missing value in a column. */}
                                  {g.name || "Coordinate not stated"}
                                </th>
                              </tr>
                            )}
                            {g.rows.map((o) => (
                              <tr key={o.key} className="border-b last:border-b-0">
                                <td
                                  className={cn(
                                    "px-3 py-1",
                                    o.inactive && "text-muted-foreground",
                                    // Indented under its heading, so a long list
                                    // still reads as runs rather than one block.
                                    showHeadings && "pl-6",
                                  )}
                                >
                                  <Truncated>
                                    {o.label}
                                    {o.inactive ? " (inactive)" : ""}
                                  </Truncated>
                                </td>
                                <td className="w-10 px-3 py-1 text-center">
                                  <input
                                    type="checkbox"
                                    className="h-4 w-4 accent-primary"
                                    /* THE COORDINATE IS IN THE LABEL, not only in
                                       the heading above it: a screen reader
                                       reaching this box hears "ALL BODY (TOP)"
                                       and can tell it from the other ALL BODY,
                                       which is the whole point of the pair. */
                                    aria-label={o.coordinate ? `${o.label} (${o.coordinate})` : o.label}
                                    checked={selected.has(o.key)}
                                    onChange={() => toggle(o)}
                                  />
                                </td>
                              </tr>
                            ))}
                          </Fragment>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                {/* WHY A PANEL CAN ONLY BE HERE ONCE — entries are the counting
                    unit, so the garment's fabric weight is their sum, and that
                    sum is only right while the entries partition the panels.
                    The sentence that said so on screen is gone (client spec
                    2026-09-26, "Remove Explanatory Guidance Headers Across
                    Popups"); the grid still refuses a panel twice. */}
              </div>
            </Sheet>
          );
        })()}

      {fabricAddFor && data.fabricCreate.fabricClassId && (
        <FabricQuickCreateSheet
          /* KEYED ON THE STRUCTURE, so opening Add from a different row is a
             new mount with a blank form. That is also how the sheet resets at
             all — it holds no reset effect, deliberately; see its own note. */
          key={fabricAddFor}
          open
          onClose={() => setFabricAddFor(null)}
          fabricClassId={data.fabricCreate.fabricClassId}
          structureId={fabricAddFor}
          structureName={structureById.get(fabricAddFor) ?? ""}
          fabricTypes={data.fabricCreate.fabricTypes}
          uoms={data.uoms}
          yarnItems={data.fabricCreate.yarns}
          perms={perms}
          onCreated={(row) => {
            /* OPTIMISTIC, THEN REFRESHED — the same two steps `ItemPicker` takes
               for the Yarn sheet. The stub carries every column a reader on this
               screen looks at (`category_id` scopes the list it must appear in,
               `fabric_type` decides the Type cell and whether [Detail] opens,
               `base_uom_id` fills the line's consumption unit), because a stub
               missing one of them is a fabric that is picked and then behaves
               like a fabric with no type. */
            setNewFabrics((xs) => [
              ...xs,
              {
                id: row.id,
                code: row.code,
                name: row.name,
                class_code: "FABRIC",
                category_id: row.categoryId,
                fabric_type: row.fabricType,
                base_uom_id: row.baseUomId,
                inactive: false,
              },
            ]);
            (fabricAddCommit.current ?? (() => {}))(row.id);
            setFabricAddFor(null);
            router.refresh();
          }}
        />
      )}
    </>
  );
}

/**
 * The order's production quantity, and where it came from.
 *
 * A REFUSAL IS SHOWN, NOT SWALLOWED. "This order has no Approval Qty rows" and
 * "the requirement is zero" produce the same empty table, and only the first is
 * something an operator can act on — the failure AGENTS.md names under Cascading
 * filters, where an empty report reads as a real result.
 */
function ProductionStrip({
  loading,
  error,
  order,
  picked,
  progress,
  className,
}: {
  className?: string;
  loading: boolean;
  error: string | null;
  order: OrderProductionInput | null;
  picked: boolean;
  /** Fabrics done / needing attention / not started — the Manual rail's own three states,
   *  counted by the screen (2026-12-02, v2). */
  progress?: { ok: number; warn: number; idle: number };
}) {
  if (!picked) return null;

  let body: React.ReactNode;
  if (loading) body = <span className="text-muted-foreground">Reading the order…</span>;
  else if (error) body = <span className="text-danger">{error}</span>;
  else if (!order) body = <span className="text-muted-foreground">—</span>;
  else {
    const total = order.approvals.reduce((a, r) => a + (Number(r.qty) || 0), 0);
    /* FIGURES, NOT A SENTENCE (2026-12-02, v2 mock-up) — the same treatment as Accessories
       Plan's strip: each term a figure with its word under it, PO pcs in the theme colour. */
    /* ONE LINE AT FIELD HEIGHT (user 2026-12-02, screenshot 4472) — the strip sits beside
       the header fields now, so each word goes BESIDE its figure, not under it. */
    const fig = (v: string, label: string, lead = false) => (
      <span className="flex items-baseline gap-1 whitespace-nowrap">
        <span className={cn("tabular-nums font-semibold", lead ? "text-[16px] text-primary" : "text-[14px] text-foreground")}>{v}</span>
        <span className="text-[10.5px] text-muted-foreground">{label}</span>
      </span>
    );
    body = (
      <span className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        {fig(fmtNumber(total), "PO pcs", true)}
        {fig(String(order.combos.length), order.combos.length === 1 ? "colourway" : "colourways")}
        {fig(`${order.excessPct}%`, "excess")}
        <span className="whitespace-nowrap text-[11px] text-muted-foreground">
          {order.rejectionRuleChosen ? "Rejection rule applied" : "No rejection rule"}
        </span>
      </span>
    );
  }

  const n = progress ? progress.ok + progress.warn + progress.idle : 0;
  const pct = (k: number) => `${n ? (k / n) * 100 : 0}%`;
  return (
    /* NO FILL — the client's 2026-09-03 "just same white color", the same rule
       `component-map-sheet.tsx`'s header row states in full. The border already
       makes this read as a note rather than as body text. */
    <div className={cn("flex min-h-9 flex-wrap items-center gap-x-5 gap-y-1 rounded-lg border border-border px-3 py-1 text-xs", className)}>
      <span className="whitespace-nowrap text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Planning against</span>
      {body}
      {progress && n > 0 ? (
        <span className="ml-auto flex items-center gap-2">
          <span
            className="flex h-2 w-28 overflow-hidden rounded-full bg-muted"
            role="img"
            aria-label={`${progress.ok} complete, ${progress.warn} need attention, ${progress.idle} not started`}
          >
            <span className="h-full bg-success" style={{ width: pct(progress.ok) }} />
            <span className="h-full bg-warning" style={{ width: pct(progress.warn) }} />
            <span className="h-full bg-border-strong" style={{ width: pct(progress.idle) }} />
          </span>
          <span className="tabular-nums font-semibold text-foreground">
            {progress.ok} of {n}
          </span>
          <span className="whitespace-nowrap text-muted-foreground">fabrics complete</span>
        </span>
      ) : null}
    </div>
  );
}
