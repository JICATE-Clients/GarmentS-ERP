"use client";

/**
 * THE ONE COSTING SCREEN (user 2026-10-26: "costing 6 is okay remove remaining pages").
 * This was the Costing 6 test copy; it replaced the original screen, Costing 2 (ledger)
 * and Costings 3–5, whose URLs now redirect here. The draft slot keeps the copy's name
 * (sample-costing-copy-7) so a draft saved on Costing 6 still restores.
 *
 * Sample ▸ Sample Costing — the list, and the cost sheet editor as a PAGE mode
 * of it. Data: doc/sample/sample-costing-specification.md (0688 · 0689 · 0690).
 * Layout: doc/sample/sample-costing-uiux-design-spec.md (2026-10-07).
 *
 * THE LAYOUT — THE STEP PAGE (user 2026-10-08, mockup "Sample Costing Modern")
 *
 *   (price bar + step chips removed 2026-10-08, user: the summary rail and step headers carry it)
 *   ┌────────────────────────────────────────────────────┬──────────────────────┤
 *   │ ONE STEP OPEN AT A TIME (useAccordion). A closed    │ QUOTATION SUMMARY    │
 *   │ step is one line: its name, what is inside, its     │ (sticky): breakdown, │
 *   │ ₹ per piece. Seven steps, in the order the sum runs. │ FOB, where the price │
 *   │                                                     │ goes, work back from │
 *   │                                                     │ a target             │
 *   └────────────────────────────────────────────────────┴──────────────────────┘
 *
 * - SEVEN STEPS: Trims and Overheads were one card until the client asked for
 *   them apart, and CMT, Embellishment and Testing sit together in one step, apart
 *   from the Garment weight table (user 2026-10-08).
 *   Trims is the trim lines; Overheads is bank charges, wastage % and overhead %;
 *   CMT & charges holds CMT as ONE ROW per piece (Direct rate, or one box per CMT
 *   operation), then Embellishment and Testing, then the piece's closing sum.
 * - A FABRIC IS ONE ROW (Fabric · Uses · Price · Cost · icons), and the rate
 *   is built INLINE under the row — no popup sheet. "Uses" is READ from the
 *   Component weights (the kilos of this fabric one piece takes, allowance
 *   included); it is not a second place to type a weight.
 * - THE CHIPS AND THE ICONS ARE OFF THE TAB PATH (Tab lands on fields). Each
 *   step's HEADER is a Tab stop (`data-row-open`), so tabbing off the last
 *   field of a step lands on the next header, which claims it open and folds
 *   the one behind.
 * - COLOURS ARE THE APP'S TOKENS, NOT THE MOCKUP'S HEX: primary for actions
 *   and the price, success / warning / danger for margin health.
 * - KEYBOARD IS THE APP CONTRACT (raagam-keyboard-contract): Tab / Enter /
 *   arrows / Ctrl+S / Ctrl+Del come from lib/focus.ts. The spec's "Esc
 *   restores the cell" is NOT built — Esc is the app-wide close-one-layer
 *   ladder, and a per-screen key handler would replace the contract here.
 * - NO "Recalculate" BUTTON and NO DEBOUNCE: every figure is a pure function
 *   of the inputs (lib/sales/sample-costing/calc.ts) and recomputes on the
 *   keystroke. NO SLIDERS: a number box is typed and tabbed.
 * - Pricing is calc.ts's and nothing here recomputes it: the price bar, the
 *   step amounts, the summary and the "where the price goes" bar all read the
 *   same `summary`.
 *
 * HOOKS ABOVE EVERY EARLY RETURN (AGENTS.md): the editor returns at
 * `if (mode === "edit")`, so every hook here is declared above it.
 */

import { ListBand } from "@/components/ui/list-band";
import { Fragment, useEffect, useEffectEvent, useMemo, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTabResume } from "@/lib/workspace-tabs";
import {
  BadgeCheck,
  Calculator,
  CalendarRange,
  CircleX,
  Check,
  Clock,
  Copy,
  GitCompare,
  Hourglass,
  ImageIcon,
  Sparkles,
  Loader2,
  Pencil,
  PenLine,
  RotateCcw,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackLink } from "@/components/ui/back-link";
import { CostingQueueCard, costingCardShared } from "./costing-card";
import { RowIconAction } from "@/components/ui/row-actions";
import { Select } from "@/components/ui/select";
import { Segmented, ToggleGroup } from "@/components/ui/segmented";
import { Field } from "@/components/ui/field";
import { Truncated } from "@/components/ui/truncated";
import {
  MasterFullScreen,
  type FullScreenSection,
  type MasterFullScreenHandle,
} from "@/components/masters/master-full-screen";
import { RecordPicker } from "@/components/masters/record-picker";
import { SubDetailSheet} from "@/components/orders/sub-detail-sheet";
import { CopySourceChooser } from "@/components/orders/copy-source-chooser";
import { CustomerDecisionSheet, type CustomerDecision } from "@/components/sales/customer-decision-sheet";
import { DataTable, type Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import { useToast } from "@/components/ui/toast";
import { SampleCards, SampleQueuePill, type SampleCardState } from "@/components/sales/sample-queue";
import { FilterBar } from "@/components/ui/filter-bar";
import { createdByFacet, createdDateFacet, useFacetFilter, type FacetGroup } from "@/components/ui/filter-drawer";
import { fmtDate } from "@/lib/format";
import { today } from "@/lib/calendar";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { useFormDraft } from "@/lib/use-form-draft";
import { useCreateIntent } from "@/lib/use-create-intent";
import { useOpenIntent } from "@/lib/use-open-intent";
import { costingRevisionOf } from "@/lib/sales/sample-revisions/actions";
import type { RevisionKind } from "@/lib/sales/sample-revisions/types";
import { sectionValidity, type Problem } from "@/lib/screens/validity";
import { isInactive, type Deactivatable } from "@/lib/masters/inactive";
import { statusTone } from "@/lib/ui/status-tone";
import type { DocLetterhead } from "@/lib/orders/gos/letterhead";
import type { SampleCostingFormData, CostingStyleOption } from "@/lib/sales/sample-costing/service";
import {
  fabricPricePerKg,
  pieceCmt,
  pieceEmbellishment,
  trimCostPerPiece,
  type CostingSummary,
} from "@/lib/sales/sample-costing/calc";
import {
  STATUS_LABEL,
  costingFieldId,
  costingProblems,
  isBlankExtra,
  isBlankFabric,
  isBlankPieceLine,
  isBlankTrim,
  isBlankYarn,
  CMT_LUMP_NAME,
  isEditableStatus,
  isDeletableStatus,
  isRevisableStatus,
  liveRows,
  rateMemoryKey,
  revisionLabel,
  revisionShort,
  summaryOf,
  type CostingDraft,
  type CostingHeaderDraft,
  directBreakupMissing,
  type CostingRecord,
  type CostingListRow,
  type CostingProblem,
  type CostingStatus,
  type ExtraChargeDraft,
  type FabricDraft,
  type FabricProcessDraft,
  type PieceDraft,
  type PieceLineDraft,
  type PieceLineKind,
  type RevisionRow,
  type TrimDraft,
  type WeightDraft,
  type YarnMixDraft,
} from "@/lib/sales/sample-costing/types";
import {
  deleteSampleCosting,
  fetchQuoteRate,
  loadSampleCosting,
  saveSampleCosting,
  saveStyleFiles,
} from "@/lib/sales/sample-costing/actions";
import { FileAttachments, type AttachmentRow } from "@/components/ui/file-attachments";
import { SAMPLE_FILE_KINDS } from "@/lib/sales/sample-entry/types";
import { applyTechPack } from "@/lib/sales/costing-read/apply";
import { createClient as createBrowserSupabase } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { useSignedUrl } from "@/components/ui/sketch-thumbnail";
import { SampleThumb } from "@/components/sales/sample-thumb";
import { isReadable, type TechPack, type TechPackReport } from "@/lib/sales/costing-read/types";
import { offeredSizes } from "@/lib/sales/sample-costing/style-sizes";
import { newWeightRows, releaseCalculatedQuotes, weightsForFabrics } from "@/lib/sales/sample-costing/revision-draft";
import { buildCostSheetModel } from "@/lib/sales/sample-costing/cost-sheet";
import { buildRevisionHistory } from "@/lib/sales/sample-costing/revision-history";
import { CostSheetDocument } from "@/components/sales/cost-sheet-document";
import { quoteCurrencyCodes } from "@/lib/sales/sample-costing/currency-codes";
import type { EditOptions } from "@/components/sales/cost-sheet-editors";

type Perms = { canCreate: boolean; canEdit: boolean; canDelete: boolean };




/** A blank CMT operation / Embellishment row — every key it stamps is blank
 *  except its kind, which `isBlankPieceLine` deliberately does not read. */
const blankPieceLine = (kind: PieceLineKind): PieceLineDraft => ({
  key: `l${crypto.randomUUID()}`,
  kind,
  process_id: null,
  process_name: "",
  rate: "",
});

/**
 * A PIECE OPENS READY, NOT WITH A BLANK LINE. CMT is one ROW of boxes, one per
 * CMT operation in the Process master (user 2026-10-08), so there is no list to
 * seed: a box with a number IS a line and an emptied box removes it, which keeps
 * a blank row from ever being saved. `[]` — a record saved with no operations, or
 * a draft restored from before 0692 that has no `lines` at all — is simply "no
 * rates yet". EMBELLISHMENT IS THE OPTIONAL LIST: most pieces have none, so it
 * opens with a calm "none" line and "+ Add embellishment" adds the first row.
 * Normalised in STATE by the open handlers, never by a grid's `seedRow`, which
 * would mark an untouched sheet "Unsaved".
 */
function seedPiece(p: PieceDraft): PieceDraft {
  const lines = (p.lines as PieceLineDraft[] | undefined) ?? [];
  return {
    ...p,
    cmt_direct: (p.cmt_direct as boolean | undefined) ?? true,
    // A blank CMT line (a draft from before CMT became a row) names no operation: drop it.
    // A NAMED, PRICED line with no master id stays — it is a Direct sheet's old flat
    // CMT rate carried over as one operation (`toPerOperation`), and still costs.
    lines: lines.filter((l) => l.kind !== "cmt" || l.process_id || (l.process_name.trim() && l.rate.trim())),
  };
}

const copyPieceLines = (lines: readonly PieceLineDraft[]): PieceLineDraft[] =>
  lines.map((l) => ({ ...l, key: `l${crypto.randomUUID()}` }));


/**
 * COSTING'S OWN FIVE TABS (user 2026-10-14, screenshot 3475: "Pending is the
 * SMP; right after creating the costing, a new tab Under Progress … Updated
 * renamed Approved … Approved is the last tab: Pending, Under Progress,
 * Rejected, Draft, Approved"). The app-wide Pending / Updated / Draft box has
 * three fixed words, so Costing draws its own box in the same `ToggleGroup`:
 *
 *   Pending        — a saved sample with NO costing yet (the "Not costed" rows)
 *   Under Progress — every created CST (0728: a saved costing IS Under
 *                    Progress — with the buyer, negotiating, Revise as needed)
 *   Rejected       — the buyer declined (Customer Rejected, with the reason)
 *   Draft          — a costing saved as a draft, or a Sample Revision's proposal
 *   Approved       — the buyer accepted (Customer Approved; was "Updated")
 */
type CostingTab = "pending" | "progress" | "rejected" | "draft" | "approved";
/** Raise Revise (user 2026-10-14): the costing's report, opened already
 *  revising on the Cost Sheet — whose inner QUOTATION tab opens first (the
 *  buyer's Quotation document itself is read-only) — update, Save, and the next
 *  Rev is written with every earlier Rev kept as history. */
/* FABRIC PLAN'S ICONS (user 2026-10-15, screenshot 3534: "costing status need
   to ui icon like fabric plan icons"). Same glyph per word as `StatusSegment`'s
   QUICK map (components/orders/bom-queue.tsx) — Clock · Hourglass · BadgeCheck
   · Pencil — and, like that box, untinted: only the lit tab carries colour.
   Rejected has no Fabric Plan twin, so it keeps CircleX. Supersedes the same
   morning's Design B (calculator / chat / pen-on-page, each status-tinted). */
const COSTING_TABS: { value: CostingTab; label: string; icon: typeof Clock }[] = [
  { value: "pending", label: "Pending", icon: Clock },
  { value: "progress", label: "Under Progress", icon: Hourglass },
  { value: "rejected", label: "Rejected", icon: CircleX },
  { value: "draft", label: "Draft", icon: Pencil },
  { value: "approved", label: "Approved", icon: BadgeCheck },
];
const TAB_LABEL = Object.fromEntries(COSTING_TABS.map((t) => [t.value, t.label])) as Record<CostingTab, string>;
const costingTabOf = (r: CostingListRow): CostingTab =>
  r.awaiting
    ? "pending"
    : r.is_draft || r.status === "draft"
      ? "draft"
      : r.status === "approved"
        ? "approved"
        : r.status === "rejected"
          ? "rejected"
          : "progress";
const isCostingTab = (v: string | null): v is CostingTab => !!v && COSTING_TABS.some((t) => t.value === v);
/** The pill a costing tab draws — the list's own mapping, reused by Copy from's rows. */
// status-tone: exempt -- maps a costing TAB to a queue CARD state, not to a tone
const COPY_STATE: Record<CostingTab, SampleCardState> = { pending: "pending", progress: "pending", rejected: "neutral", draft: "draft", approved: "updated" };

const COSTING_FACETS: FacetGroup<CostingListRow>[] = [
  {
    title: "Status & dates",
    icon: <CalendarRange />,
    facets: [
      {
        key: "approval",
        label: "Approval",
        all: "All",
        counted: true,
        options: (["draft", "submitted", "approved", "rejected"] as const).map((s) => ({ value: s, label: STATUS_LABEL[s] })),
        match: (r, v) => r.status === v,
      },
      { key: "date", label: "Costing Date", all: "Any date", date: (r) => r.costing_date },
    ],
  },
  { title: "Created", icon: <Users />, facets: [createdDateFacet(), createdByFacet()] },
];

const DEFAULT_CURRENCY = "USD";

/**
 * A FABRIC ON A DIRECT SHEET (0941) is priced by its typed Price / Kg alone. One that
 * arrives with a yarn + process build-up — copied from a Calculated costing, or there
 * before the sheet went Direct — keeps the price that build-up came to, written into
 * the typed box (user 2026-11-27, screenshot 4396: after Copy the Direct screen's
 * Fabric price boxes were EMPTY while Price build still charged ₹ 537.17 of fabric —
 * the two screens disagreeing about one figure). A price already typed stays as typed.
 */
function toDirectFabric(f: FabricDraft): FabricDraft {
  if (f.is_direct) return f;
  const built = fabricPricePerKg(f);
  return {
    ...f,
    is_direct: true,
    direct_rate: f.direct_rate.trim() || (built != null ? String(Math.round(built * 100) / 100) : ""),
  };
}

/**
 * CMT PER OPERATION, BOTH MODES (client 2026-11-30): no flat "CMT (direct rate)"
 * row — each CMT operation carries its own Direct Rate ₹ / pc. A piece still on the flat rate is
 * turned by-operation with the SAME money: its flat figure becomes one "CMT" line and
 * the operation lines the flat rate hid (never counted) are dropped, so the price the
 * sheet showed is the price it still shows.
 */
function toPerOperation(p: PieceDraft): PieceDraft {
  if (!p.cmt_direct) return p;
  const flat = p.cmt.trim();
  const others = p.lines.filter((l) => l.kind !== "cmt");
  return {
    ...p,
    cmt_direct: false,
    cmt: "",
    lines: Number(flat) > 0 ? [{ ...blankPieceLine("cmt"), process_name: CMT_LUMP_NAME, rate: flat }, ...others] : others,
  };
}

/**
 * EVERY TRIM IS ₹ / PC ON A DIRECT SHEET (client 2026-11-30): no per-row Direct Rate tick
 * there. A Calculated sheet keeps the tick and its pack prices (screenshot 4434). A
 * trim priced by its pack keeps what it cost — pack price ÷ pack size × consumption,
 * written into the rate box — so switching costs nothing. A typed rate stays as typed.
 */
function toDirectTrim(t: TrimDraft): TrimDraft {
  if (t.is_direct !== false) return t;
  const { cost } = trimCostPerPiece(t);
  return { ...t, is_direct: true, rate: t.rate.trim() || (cost > 0 ? String(Math.round(cost * 10000) / 10000) : "") };
}

const blankHeader = (): CostingHeaderDraft => ({
  // A NEW SHEET OPENS CALCULATED (client 2026-11-30: Calculated is the standard
  // workflow, Direct the quick estimate). This reverses 2026-11-27's "defaultly enable
  // the direct screen". Saved sheets keep the mode they were saved with (0941), and
  // Revise carries the sheet's own mode forward.
  costing_mode: "calculated",
  opportunity_id: null,
  style_id: null,
  costing_date: today(),
  /* USD AND SEA FREIGHT ARE THE DEFAULTS (user 2026-10-22, screenshot 3660). A new
     costing opens on them; the operator changes either like any other field. */
  currency_code: DEFAULT_CURRENCY,
  exchange_rate: "",
  margin_pct: "",
  garment_waste_pct: "",
  overhead_pct: "",
  discount_pct: "",
  ship_mode: "sea",
  freight_per_pc: "",
  insurance_per_pc: "",
  buyer_target_price: "",
  commission_pct: "",
  notes: "",
});

/** Money in Indian grouping at a fixed precision (spec §2.2: rates 2 dp,
 *  foreign quotes 2 or 4 dp). A missing figure is a dash, never a zero. */
const money = (v: number | null | undefined, dp = 2) =>
  v == null || !Number.isFinite(v) ? "—" : v.toLocaleString("en-IN", { minimumFractionDigits: dp, maximumFractionDigits: dp });
const pct = (v: number | null | undefined) => (v == null ? "—" : `${v.toFixed(2)}%`);






export function SampleCostingScreen({
  rows,
  awaiting = [],
  data,
  perms,
  nextCostingNo,
  letterhead,
}: {
  rows: CostingListRow[];
  /** Saved sample styles with no costing yet — listed as "Not costed". */
  awaiting?: CostingListRow[];
  data: SampleCostingFormData;
  perms: Perms;
  /** Fetched with the page so a new sheet's Costing No is filled on first paint. */
  nextCostingNo: string | null;
  letterhead: DocLetterhead;
}) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, start] = useTransition();
  /* OPENING THE REVISE REPORT IS ITS OWN TRANSITION (user 2026-10-14,
     screenshot 3479: the footer read "Saving…" after Raise Revise). The report
     route can take seconds to load (a dev compile, a cold fetch), and while it
     did, the shared `isPending` drove the footer's Save into "Saving…" with
     nothing being saved. `opening` belongs to that navigation alone. */
  const [opening, startOpening] = useTransition();

  const [mode, setMode] = useState<"list" | "edit">("list");
  const [editId, setEditId] = useState<string | null>(null);
  const [meta, setMeta] = useState<{
    code: string | null;
    version: number;
    status: CostingStatus;
    isDraft: boolean;
    decisionRemark: string | null;
  }>({ code: null, version: 1, status: "draft", isDraft: false, decisionRemark: null });
  const [revisions, setRevisions] = useState<RevisionRow[]>([]);
  /** Set while the editor holds the NEXT revision of this sheet (not yet saved). */
  const [revisingFrom, setRevisingFrom] = useState<string | null>(null);
  /** The open Sample Revision this sheet is the proposal of (0716), or null. */
  const [revOf, setRevOf] = useState<{ id: string; revision_code: string; status: "draft" | "pending"; kinds: RevisionKind[] } | null>(null);
  const [header, setHeader] = useState<CostingHeaderDraft>(blankHeader);
  /** The style's files as just edited here, until the refreshed page brings them
   *  back — so a tile appears the moment it is added, not a round trip later. */
  const [filesEdit, setFilesEdit] = useState<{ styleId: string; rows: AttachmentRow[] } | null>(null);
  /** The Files panel — opened from the row's Files button (see the Files field). */
  const [filesOpen, setFilesOpen] = useState(false);
  /** Read tech pack (plan Part A): the file picked to read, and the last read's outcome. */
  /** The Read tech pack panel — its own upload, apart from Files (2026-11-28). */
  const [readOpen, setReadOpen] = useState(false);
  const [readState, setReadState] = useState<{ busy: boolean; error?: string; report?: TechPackReport; file?: string }>({ busy: false });
  const [pieces, setPieces] = useState<PieceDraft[]>([]);
  const [fabrics, setFabrics] = useState<FabricDraft[]>([]);
  /** Garment weight — the stored rows themselves, one per line × size, edited in
   *  the Fabric tab's Component consumption table exactly as Revise edits them. */
  const [weights, setWeights] = useState<WeightDraft[]>([]);
  const [trims, setTrims] = useState<TrimDraft[]>([]);
  /** The Overheads and Price & quote "+ Add" rows (0695), both sections in one list. */
  const [extras, setExtras] = useState<ExtraChargeDraft[]>([]);
  const [quotes, setQuotes] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<string | null>(nextCostingNo);
  /** Customer Approved / Customer Rejected sheet (0725) — the buyer's answer to an Under Progress quote. */
  const [decision, setDecision] = useState<CustomerDecision | null>(null);
  /** The same sheet, opened from an Under Progress CARD's ✓ / ✕ (user 2026-10-16,
   *  screenshot 3570) — the list has no open record, so it carries its own. */
  const [listDecision, setListDecision] = useState<{ id: string; label: string; decision: CustomerDecision } | null>(null);
  /** "Copied from CST/…" until the first save (P2.2). */
  const [copiedFrom, setCopiedFrom] = useState<string | null>(null);
  /** The buyer's earlier costing a NEW sheet took its CMT and trims from (`prefillFromBuyer`). */
  const [buyerFill, setBuyerFill] = useState<string | null>(null);
  /** Size-Wise "Yes" picked while no size is added yet — once a size is on the sheet,
   *  the sizes themselves say Yes. Reset per record (the editor does not remount). */
  const [sizeWiseAsked, setSizeWiseAsked] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  /** Revision compare (P3.1): the other revision, loaded. */
  const [compare, setCompare] = useState<{ id: string; record: CostingRecord } | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);

  /**
   * Real edits, never "is the editor open" — what stands between Escape and a
   * silently discarded sheet, and what holds off the silent auto-reload.
   */
  const [dirty, setDirty] = useState(false);
  useUnsavedGuard(dirty || isPending);

  const shellRef = useRef<MasterFullScreenHandle>(null);
  const keySeq = useRef(0);
  const newKey = () => `n${keySeq.current++}`;

  // ---- the list's filters ----------------------------------------------------
  const [query, setQuery] = useState("");
  /** A superseded revision lives behind its successor's Revision picker. The
   *  samples with no costing yet stand in the same list, "Not costed" (user
   *  2026-10-12: "created sample entry, why not listing in sample costing?"). */
  const current = useMemo(() => [...rows.filter((r) => r.status !== "superseded"), ...awaiting], [rows, awaiting]);
  const facets = useFacetFilter(current, COSTING_FACETS);
  const facetMatches = facets.matches;
  const searched = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return current.filter((r) => {
      if (!facetMatches(r)) return false;
      if (!needle) return true;
      return [r.code, r.enquiry_no, r.sample_no, r.customer_name, r.style_name].some((v) =>
        (v ?? "").toLowerCase().includes(needle),
      );
    });
  }, [current, query, facetMatches]);
  // The tab, seeded from `?status=` (so a shared link opens its pile) and then
  // owned here; written back with replaceState so a click never refetches.
  const tabParams = useSearchParams();
  const [tab, setTab] = useState<CostingTab>(() => {
    const v = tabParams.get("status");
    return isCostingTab(v) ? v : "pending";
  });
  const pickTab = (v: CostingTab) => {
    setTab(v);
    const url = new URL(window.location.href);
    url.searchParams.set("status", v);
    window.history.replaceState(window.history.state, "", url);
  };
  const tabCounts = useMemo(() => {
    const c: Record<CostingTab, number> = { pending: 0, progress: 0, rejected: 0, draft: 0, approved: 0 };
    for (const r of searched) c[costingTabOf(r)]++;
    return c;
  }, [searched]);
  const filtered = searched.filter((r) => costingTabOf(r) === tab);
  const cardShared = costingCardShared(filtered);

  // ---- derived state (cheap passes over the sheet's own rows) ---------------
  const draft: CostingDraft = { header, pieces, fabrics, weights, trims, quotes, extras };

  /* THE SHEET AS IT STANDS NOW, for work that lands after a fetch (`prefillFromBuyer`): a
     closure made when the sheet opened still holds the rows from before it opened. */
  const piecesNow = useRef(pieces);
  const modeNow = useRef(header.costing_mode);
  /** The CMT lines and trims the buyer fill put in, so a switch to Direct can take them out. */
  const buyerFilled = useRef<{ lines: Set<string>; trims: Set<string> } | null>(null);
  const trimsNow = useRef(trims);
  const sheetSeq = useRef(0);
  /* THE TRIMS & CMT BREAKUP SHEET of a Direct costing (client 2026-12-01). `asking`: Save
     opened it and waits on Skip / Save with breakup. `breakupDone`: answered once for this
     sheet, so a later Save in the same visit does not ask again. Reset when an editor opens. */
  const [breakup, setBreakup] = useState<{ open: boolean; asking: boolean }>({ open: false, asking: false });
  const breakupDone = useRef(false);
  useEffect(() => {
    piecesNow.current = pieces;
    trimsNow.current = trims;
    modeNow.current = header.costing_mode;
  });
  /* NO RATE ALERTS (client 2026-11-30): the "35% below usual · ₹ 5 – ₹ 68 over 20
     costings" line under a rate is gone. Stitch counts, artwork and the style itself make a
     past rate a poor guide, so the comparison misled more than it helped. The benchmark
     data (0944, lib/sales/sample-costing/benchmarks.ts) is left in place, unread here. */
  const summary: CostingSummary = summaryOf(draft);
  const live = liveRows(draft);
  const editable = isEditableStatus(meta.status) || !!revisingFrom;
  const enquiry = data.enquiries.find((e) => e.id === header.opportunity_id) ?? null;
  const style: CostingStyleOption | null = data.styles.find((s) => s.id === header.style_id) ?? null;
  const enquiryStyles = data.styles.filter((s) => s.opportunity_id === header.opportunity_id);
  const ccy = header.currency_code;
  const fabricLabel = (f: FabricDraft, i: number) =>
    f.quality.trim() || data.fabrics.find((x) => x.id === f.fabric_id)?.name || `Fabric ${i + 1}`;


  // ---- mutation helpers -------------------------------------------------------
  const setH = (patch: Partial<CostingHeaderDraft>) => {
    setHeader((h) => ({ ...h, ...patch }));
    setDirty(true);
  };

  // ---- factories — every key a factory stamps is blank, except a row's piece
  // and the spec's 3 % allowance, neither of which `isBlank*` reads (AGENTS.md
  // "THE SEEDED ROW IS SAVED UNLESS THE SAVE SIDE DROPS IT"). ---------------
  const blankPiece = (name: string, coordinateId: string | null): PieceDraft =>
    seedPiece({
      key: newKey(),
      piece_name: name,
      coordinate_id: coordinateId,
      cmt: "",
      cmt_direct: true,
      lines: [],
      testing_cost: "",
      bank_cost: "",
    });
  // A random key, not `newKey()`: these two are called from the fabric Detail
  // sheet's "+ Add" buttons, which are built during render, and the React
  // Compiler refuses a ref read reachable from render (`react-hooks/refs`).
  const blankYarn = (): YarnMixDraft => ({ key: `y${crypto.randomUUID()}`, item_id: null, yarn_name: "", mix_pct: "", rate: "" });
  const blankProcess = (): FabricProcessDraft => ({ key: `p${crypto.randomUUID()}`, process_id: null, process_name: "", rate: "" });
  const blankFabric = (): FabricDraft => ({
    key: newKey(),
    fabric_id: null,
    quality: "",
    yarn_rate: "",
    // Both nested grids open with a row ready (AGENTS.md "Editable sub-tables
    // open with a row"); a blank one is dropped by `isBlankYarn` / `isBlankProcess`.
    yarns: [blankYarn()],
    knitting_rate: "",
    dyeing_rate: "",
    finishing_rate: "",
    process_loss_pct: "",
    // Clean spec §3.1: a fabric starts as ONE typed rate; "Detailed breakdown"
    // opens the derivation.
    is_direct: true,
    direct_rate: "",
    processes: [blankProcess()],
  });
  const blankTrim = (pieceKey: string): TrimDraft => ({
    key: newKey(),
    piece_key: pieceKey,
    item_id: null,
    description: "",
    qty: "",
    rate: "",
    // 0694. Direct rate is the default; `isBlankTrim` never tests it, so an untouched
    // seeded row is still blank and the save drops it.
    is_direct: true,
    pack_price: "",
    pack_size: "",
  });

  /**
   * THE PIECES ARE THE STYLE LINE'S COORDINATES (Sample Entry, 0683): a SET's
   * Top and Pants each get their own costing; a PCS line is one piece.
   * Re-picking the style keeps the figures of a piece whose name survives, and
   * moves the lines of a piece that vanished onto the first piece rather than
   * dropping what the operator typed.
   */
  function piecesFor(st: CostingStyleOption | null, prev: PieceDraft[]): PieceDraft[] {
    const coords = st?.coordinates.length
      ? st.unit_kind === "set"
        ? st.coordinates
        : st.coordinates.slice(0, 1)
      : [{ id: null, name: "GARMENT" }];
    return coords.map((c, i) => {
      const same =
        prev.find((p) => p.piece_name === c.name) ?? (i === 0 && prev.length === 1 ? prev[0] : undefined);
      return same ? { ...same, piece_name: c.name, coordinate_id: c.id } : blankPiece(c.name, c.id);
    });
  }
  /**
   * THE STYLE'S EMBELLISHMENTS BECOME EMBELLISHMENT LINES (client 2026-10-14:
   * Sample Entry ▸ Combos ▸ Embellishments "auto-feed … into the Embellishment
   * Cost"). The entry names the processes and carries no rate — the Process
   * master has none — so each arrives as a line with its process picked and the
   * ₹ / pc box empty for the costing to fill.
   *
   * WHICH PIECE: a Garment Process is done to the whole stitched garment, so on
   * a SET it lands on every piece (each piece is washed, each is charged). A
   * Component Process is on one cut panel, and the entry's panel does not name
   * a piece, so it lands on the first — the same home `applyStyle` gives the
   * lines of a piece that vanished.
   *
   * Only while NO piece has an embellishment picked, so re-picking the style
   * never doubles lines or overwrites rates already typed (the fabric seed's rule).
   */
  function seedEmbellishments(st: CostingStyleOption | null, next: PieceDraft[]): PieceDraft[] {
    if (!st?.processes.length) return next;
    if (next.some((p) => p.lines.some((l) => l.kind === "embellishment" && l.process_id))) return next;
    return next.map((p, i) => {
      const add = st.processes
        .filter((x) => x.kind === "garment" || i === 0)
        // One line per process on a piece — the picker refuses a second.
        .filter((x, xi, all) => all.findIndex((y) => y.id === x.id) === xi)
        .map((x) => ({ ...blankPieceLine("embellishment"), process_id: x.id, process_name: x.name }));
      return add.length ? { ...p, lines: [...p.lines.filter((l) => !(l.kind === "embellishment" && !l.process_id)), ...add] } : p;
    });
  }
  function applyStyle(st: CostingStyleOption | null, fresh = false) {
    const next = seedEmbellishments(st, piecesFor(st, fresh ? [] : pieces));
    const keep = new Set(next.map((p) => p.key));
    const first = next[0].key;
    setPieces(next);
    setWeights((xs) => xs.map((w) => (keep.has(w.piece_key) ? w : { ...w, piece_key: first })));
    setTrims((xs) => xs.map((t) => (keep.has(t.piece_key) ? t : { ...t, piece_key: first })));
    // The style's sizes are NOT pushed into Garment weight (client 2026-10-14:
    // "make it user control remove the auto fetch from style tab"). Size wise
    // Yes / No on that step decides, and the operator adds the sizes.
    // THE STYLE'S FABRIC STRUCTURES BECOME THE FABRIC LINES (client 2026-10-14:
    // Product Info → Costing fabric tab). Sample Entry already says which
    // structures the style is made in, so the costing opens with one line per
    // structure instead of asking for them again. Only while every fabric line is
    // blank, so a re-picked style never overwrites rates already typed.
    if (st?.structures.length && (fresh || fabrics.every(isBlankFabric))) {
      const seeded = st.structures.map((x) => {
        const f = blankFabric();
        const picked: FabricDraft = { ...f, ...pickedFabric(f, { id: x.id, name: x.name }) };
        // THE COMPOSITION SAMPLE ENTRY NAMED (spec v8 §7.1, 0726) becomes the
        // Yarn Mix — fibre and % — when nothing (rate memory) filled it first.
        // Rates stay blank: the composition says what, not what it costs.
        if (x.mix.length && picked.yarns.every(isBlankYarn)) {
          picked.yarns = x.mix.map((m) => ({ ...blankYarn(), yarn_name: m.name, mix_pct: m.pct }));
        }
        return picked;
      });
      setFabrics(seeded);
      // Each structure gets its own Component consumption line (`weightsForFabrics`).
      setWeights((xs) => weightsForFabrics(xs, seeded.map((x) => x.key), next[0].key));
    }
    setDirty(true);
  }

  // ---- open / close -----------------------------------------------------------
  function seedAndOpen(d: CostingDraft) {
    const firstPiece = d.pieces[0]?.key ?? "";
    const seededFabrics = (d.fabrics.length ? d.fabrics : [blankFabric()]).map((f) => ({
      ...f,
      yarns: f.yarns.length ? f.yarns : [blankYarn()],
      processes: f.processes.length ? f.processes : [blankProcess()],
    }));
    setHeader(d.header);
    // Every sheet opens per operation; a Direct one with every trim ₹ / pc (client 2026-11-30) — same money, so not an edit.
    const openDirect = d.header.costing_mode === "direct";
    setPieces(d.pieces.map(seedPiece).map(toPerOperation));
    // Seeded in STATE before `setDirty(false)`, never by a grid's `seedRow`,
    // which would mark an untouched sheet "Unsaved".
    setFabrics(seededFabrics);
    // A new sheet opens with one blank "All sizes" line.
    setWeights(d.weights.length ? d.weights : newWeightRows(firstPiece, [], null, [null]));
    setTrims((d.trims.length ? d.trims : [blankTrim(firstPiece)]).map((t) => (openDirect ? toDirectTrim(t) : t)));
    setExtras(d.extras);
    // A stored quote equal to its Calculated price follows the costs again (2026-10-22).
    setQuotes(releaseCalculatedQuotes(d).quotes);
    setCopiedFrom(null);
    setBuyerFill(null);
    buyerFilled.current = null;
    sheetSeq.current += 1;
    setSizeWiseAsked(false);
    setCompare(null);
    setFilesEdit(null);
    // A read belongs to the sheet it was made on: its chips never follow to the next one.
    setReadState({ busy: false });
    setDirty(false);
    setMode("edit");
  }

  /**
   * COPY FROM — OTHERS, CMT AND TRIMS, WITH THEIR RATES (client 2026-11-30). What a
   * costing repeats from style to style comes across priced: the CMT operations and
   * their rates, the trims and their rates, and Others (the "+ Add" charges under
   * Overheads and Price & quote). What belongs to THIS style is left for fresh entry
   * and kept exactly as it is here: the fabrics and their grams, the garment
   * processes, testing / bank, the selling terms, the sample, style, date and quotes.
   *
   * This reverses 2026-11-28's "every rate arrives blank": the client now wants the
   * rates, and the copy no longer touches fabrics at all, which is where the stale
   * last-season price was the risk.
   *
   * Pieces are matched by NAME (a SET's TOP to TOP), else by position, so a copy
   * from a PCS style lands on the one piece. New keys throughout: nothing in the
   * copy can point back into the source.
   */
  /** The source's CMT on these pieces (matched by NAME, else position): its operations with
   *  their rates — a flat rate arrives as one "CMT" line (`toPerOperation`). Each piece's own
   *  garment processes stay. Also returns the source → here piece map, for the trims. */
  function cmtFrom(d: CostingDraft, keepPieces: PieceDraft[]) {
    const pieceMap = new Map<string, string>();
    const next = keepPieces.map((p, i) => {
      const from = d.pieces.find((x) => x.piece_name === p.piece_name) ?? d.pieces[i] ?? d.pieces[0];
      if (!from) return p;
      pieceMap.set(from.key, p.key);
      const cmtLines = from.cmt_direct ? [] : copyPieceLines(from.lines.filter((l) => l.kind === "cmt" && !isBlankPieceLine(l)));
      return toPerOperation(
        seedPiece({
          ...p,
          cmt_direct: from.cmt_direct,
          cmt: from.cmt_direct ? from.cmt : "",
          lines: [...cmtLines, ...p.lines.filter((l) => l.kind !== "cmt")],
        }),
      );
    });
    return { pieces: next, pieceMap };
  }
  /** The source's trim lines with their rates, on the matching pieces here. */
  function trimsFrom(d: CostingDraft, pieceMap: Map<string, string>, firstPiece: string): TrimDraft[] {
    const copied = d.trims
      .filter((t) => !isBlankTrim(t))
      .map((t) => ({ ...t, key: newKey(), piece_key: pieceMap.get(t.piece_key) ?? firstPiece }))
      .map((t) => (header.costing_mode === "direct" ? toDirectTrim(t) : t));
    return copied.length ? copied : [blankTrim(firstPiece)];
  }
  function applyCopy(src: CostingRecord, keepPieces: PieceDraft[]) {
    const d = src.draft;
    const { pieces: nextPieces, pieceMap } = cmtFrom(d, keepPieces);
    setPieces(nextPieces);
    setTrims(trimsFrom(d, pieceMap, nextPieces[0]?.key ?? ""));
    setExtras(d.extras.filter((x) => !isBlankExtra(x)).map((x) => ({ ...x, key: newKey() })));
    setCopiedFrom(`${src.code ?? "a costing"} · ${revisionShort(src.version)}`);
    setDirty(true);
  }

  /**
   * A NEW COSTING STARTS FROM THE BUYER'S LAST ONE (client 2026-11-30: "trim item lines and
   * CMT operational steps automatically pre-fill from the buyer's previous order"). When a
   * new sheet's sample — so its customer — is known, the customer's latest APPROVED costing
   * (else their latest of any status) gives its CMT operations and trim lines, with rates.
   * Only into a sheet whose CMT and trims are still empty, and only the half that is empty:
   * nothing typed is ever replaced. Fabrics, terms and Others are not touched — Copy from is
   * the way to take those. A sheet opened or closed meanwhile is left alone (`sheetSeq`).
   */
  function prefillFromBuyer(oppId: string | null) {
    const cust = data.enquiries.find((e) => e.id === oppId)?.customer_name;
    if (!cust) return;
    const prev = current
      .filter((r) => !r.awaiting && r.customer_name === cust)
      .sort((a, b) => (a.status === "approved" ? 0 : 1) - (b.status === "approved" ? 0 : 1) || b.created_at.localeCompare(a.created_at))[0];
    if (!prev) return;
    const seq = sheetSeq.current;
    void loadSampleCosting(prev.id).then((res) => {
      // CALCULATED ONLY (client 2026-11-30, screenshot 4440): a Direct costing is typed
      // fresh, so a sheet that is Direct by the time the answer lands is left alone.
      if (!res.ok || sheetSeq.current !== seq || modeNow.current === "direct") return;
      const d = res.record.draft;
      const ps = piecesNow.current;
      const cmtEmpty = ps.every((p) => !(Number(p.cmt) > 0) && !p.lines.some((l) => l.kind === "cmt" && !isBlankPieceLine(l)));
      const trimsEmpty = trimsNow.current.every(isBlankTrim);
      if (!cmtEmpty && !trimsEmpty) return;
      const { pieces: nextPieces, pieceMap } = cmtFrom(d, ps);
      const had = new Set(ps.flatMap((p) => p.lines.map((l) => l.key)));
      const filledTrims = trimsEmpty ? trimsFrom(d, pieceMap, ps[0]?.key ?? "") : [];
      buyerFilled.current = {
        lines: new Set(cmtEmpty ? nextPieces.flatMap((p) => p.lines.filter((l) => l.kind === "cmt" && !had.has(l.key)).map((l) => l.key)) : []),
        trims: new Set(filledTrims.filter((t) => !isBlankTrim(t)).map((t) => t.key)),
      };
      if (cmtEmpty) setPieces(nextPieces);
      if (trimsEmpty) setTrims(filledTrims);
      setBuyerFill(`${prev.code ?? "an earlier costing"} · ${revisionShort(prev.version)}`);
    });
  }
  /** Copy from… — the chooser has already loaded `src` for its preview, so
   *  pressing Copy applies it with no second fetch. */
  function copyFrom(src: CostingRecord) {
    setCopyOpen(false);
    applyCopy(src, pieces);
    success(`Copied Others, CMT and Trims from ${src.code ?? "the costing"} — check the rates, then save.`);
  }

  /**
   * AUTO-FILL, QUIETLY (clean spec §4) — BLANK fields only, no badge: the
   * customer's last approved terms and today's Quotes / Orders rate when the
   * style is chosen; the rate when the currency is picked; a fabric's last
   * approved rate (or its construction's usual loss) when the fabric is picked.
   * A typed value is never overwritten.
   */
  function fillFromCustomer(oppId: string | null) {
    const custId = data.enquiries.find((e) => e.id === oppId)?.customer_id ?? null;
    const memo = data.customerTerms.find((m) => m.customer_id === custId) ?? null;
    const patch: Partial<CostingHeaderDraft> = {};
    if (memo) {
      for (const field of ["margin_pct", "overhead_pct", "garment_waste_pct", "discount_pct"] as const) {
        if (!header[field].trim() && memo[field]) patch[field] = memo[field];
      }
      if (!header.currency_code && memo.currency_code) patch.currency_code = memo.currency_code;
    }
    const cur = patch.currency_code ?? header.currency_code;
    if (cur && !header.exchange_rate.trim()) {
      const r = cur === "INR" ? 1 : data.quoteRates[cur];
      if (r) patch.exchange_rate = String(r);
    }
    if (Object.keys(patch).length) setH(patch);
  }
  /** What picking fabric `v` on line `f` writes: the remembered rates when none are typed, else the structure's usual loss. */
  function pickedFabric(f: FabricDraft, v: { id: string | null; name: string }): Partial<FabricDraft> {
    const typed =
      [f.yarn_rate, f.knitting_rate, f.dyeing_rate, f.finishing_rate, f.direct_rate].some((x) => x.trim()) ||
      f.yarns.some((y) => y.mix_pct.trim() || y.rate.trim()) ||
      f.processes.some((x) => x.rate.trim());
    const memo = data.rateMemory.find((m) => m.key === rateMemoryKey(v.id, v.name));
    if (memo && !typed) {
      return {
        ...memo.fabric,
        fabric_id: v.id,
        quality: v.name,
        yarns: memo.fabric.yarns.length ? memo.fabric.yarns.map((y) => ({ ...y, key: newKey() })) : [blankYarn()],
        processes: memo.fabric.processes.length ? memo.fabric.processes.map((x) => ({ ...x, key: newKey() })) : [blankProcess()],
      };
    }
    const lossMemo =
      v.id && !f.process_loss_pct.trim()
        ? data.constructionLoss.find((c) => c.category_id === data.fabrics.find((x) => x.id === v.id)?.category_id)
        : undefined;
    return { fabric_id: v.id, quality: v.name, ...(lossMemo ? { process_loss_pct: lossMemo.loss_pct } : {}) };
  }

  function openAdd() {
    setEditId(null);
    setRevisingFrom(null);
    setRevisions([]);
    setDecision(null);
    setMeta({ code: null, version: 1, status: "draft", isDraft: false, decisionRemark: null });
    setPreview(nextCostingNo);
    // The default currency's rate comes with it: the register's, else fetched at once.
    const r = data.quoteRates[DEFAULT_CURRENCY];
    seedAndOpen({ header: { ...blankHeader(), exchange_rate: r ? String(r) : "" }, pieces: [blankPiece("GARMENT", null)], fabrics: [], weights: [], trims: [], quotes: {}, extras: [] });
    // Written without setDirty: a default is not an edit, so the new sheet stays clean.
    if (!r)
      void fetchQuoteRate(DEFAULT_CURRENCY, today()).then((res) => {
        if (res.ok) setHeader((h) => (h.currency_code === DEFAULT_CURRENCY && !h.exchange_rate.trim() ? { ...h, exchange_rate: String(res.rate) } : h));
      });
  }
  /**
   * NEW SAMPLE COSTING STARTS ON A SAMPLE (user 2026-10-17, screenshot 3587: "already
   * we will fetch smp numbers why its again asking here so default fetch that"). The
   * button used to open with SMP Number blank; it now takes the NEWEST saved sample
   * that still has a style to cost — the one a merchandiser is about to cost — with
   * its style when it has only one, exactly as "Start costing" on a row does. The
   * picker stays live, so a different sample is one pick away.
   */
  function openNew() {
    openAdd();
    // `data.enquiries` is in entry order (oldest first), so the last eligible is the newest.
    const pick = [...data.enquiries].reverse().find((e) => !e.all_costed && !e.is_draft);
    if (!pick) return;
    const only = data.styles.filter((st) => st.opportunity_id === pick.id && !st.costed);
    setHeader((h) => ({ ...h, opportunity_id: pick.id, style_id: only.length === 1 ? only[0].id : null }));
    if (only.length === 1) applyStyle(only[0], true);
    fillFromCustomer(pick.id);
    prefillFromBuyer(pick.id);
  }
  useCreateIntent(() => {
    if (perms.canCreate) openNew();
  });

  /* THE COSTING'S OWN REVISE (0725, spec v8 §1 / §8.1: "Revise" for the
     quotation, "Revision" only for Sample Info and the plans). The server copies
     the stored sheet into version + 1 and supersedes this one — Under Progress
     stays Under Progress (each counter-offer is a Rev), Approved re-opens the
     negotiation, Rejected comes back as a new Draft. Then the new Rev opens.
     DECLARED ABOVE `openById`, which calls it: the React Compiler refuses a
     function read before its declaration (react-hooks/immutability). */
  /* REVISE IN THE ENTRY SCREEN (user 2026-10-22: "we need the costing entry screen
     for the revise also" — Costing 6, the newest). It used to open the Reports page's
     one-page sheet, an older editor than the one the costing was entered in. Now the
     saved Rev loads HERE as "Rev N (new)": every figure kept, the same tabs, tables and
     bottom bar. Nothing is written until Save, which makes version + 1 under the same
     Costing No and supersedes this one (`saveSampleCosting`'s parentId, 0688/0725);
     Cancel leaves the old Rev exactly as it was. The `revisingFrom` branches below were
     already in place — only this door was pointing elsewhere. Its own transition, not
     `start`, so loading the Rev never reads "Saving…" (see `opening`). */
  function reviseNow(id: string) {
    if (!perms.canEdit) {
      toastError("Revise needs the edit permission.");
      return;
    }
    startOpening(async () => {
      const res = await loadSampleCosting(id);
      if (!res.ok) {
        toastError(res.error);
        return;
      }
      const r = res.record;
      if (!isRevisableStatus(r.status)) {
        toastError("Only an Under Progress, Approved or Rejected costing is revised — a Draft is edited directly, a superseded Rev is history.");
        return;
      }
      setEditId(r.id);
      setRevisingFrom(r.id);
      setRevisions(res.revisions);
      // The NEXT Rev's number; the status and the buyer's last answer belong to the old one.
      setMeta({ code: r.code, version: r.version + 1, status: r.status, isDraft: false, decisionRemark: null });
      seedAndOpen({ ...r.draft, pieces: r.draft.pieces.length ? r.draft.pieces : [blankPiece("GARMENT", null)] });
      setDecision(null);
      setRevOf(null);
    });
  }

  function openById(id: string, opts?: { revise?: boolean }) {
    start(async () => {
      const res = await loadSampleCosting(id);
      if (!res.ok) {
        toastError(res.error);
        return;
      }
      const r = res.record;
      setEditId(r.id);
      setRevisingFrom(null);
      setRevisions(res.revisions);
      setMeta({ code: r.code, version: r.version, status: r.status, isDraft: r.is_draft, decisionRemark: r.decision_remark });
      seedAndOpen({ ...r.draft, pieces: r.draft.pieces.length ? r.draft.pieces : [blankPiece("GARMENT", null)] });
      setDecision(null);
      setRevOf(await costingRevisionOf(r.id));
      /* STARTED FROM THE REPORT'S "Revise" (`?reviseFrom=`). Since 0725 that is
         the costing's own Revise again — version + 1, made on the server from
         the stored sheet (0716–0724 sent it to a Sample Revision instead). */
      if (opts?.revise) {
        if (isRevisableStatus(r.status) && perms.canEdit) {
          reviseNow(r.id);
        } else {
          toastError("Only an Under Progress, Approved or Rejected costing is revised, and only by someone who can edit.");
        }
      }
    });
  }
  // `?open=<id>` — the approvals inbox's row link (WORKFLOWS.sample_costing).
  useOpenIntent((id) => openById(id));

  /**
   * `?costFor=<enquiry>` — Sample Entry's "Cost this sample" (UX plan P1.3).
   * An enquiry that already has a costing opens its LATEST revision rather
   * than starting a second chain; otherwise a new sheet opens on that sample,
   * with the style chosen when the enquiry has only one.
   */
  const params = useSearchParams();
  const pathname = usePathname();
  // The top-navigation tab reopens THIS costing, not the list (user 2026-10-09).
  useTabResume(pathname, mode === "edit" && editId ? `?open=${editId}` : null);
  const startFor = useEffectEvent((oppId: string) => {
    const existing = rows.filter((r) => r.opportunity_id === oppId && r.status !== "superseded");
    if (existing.length) {
      openById(existing[existing.length - 1].id);
      return;
    }
    if (!perms.canCreate) return;
    openAdd();
    const only = data.styles.filter((st) => st.opportunity_id === oppId);
    setHeader((h) => ({ ...h, opportunity_id: oppId, style_id: only.length === 1 ? only[0].id : null }));
    if (only.length === 1) applyStyle(only[0], true);
    fillFromCustomer(oppId);
    prefillFromBuyer(oppId);
  });
  /** "Start costing" on a Not costed row — a new sheet on that sample and
   *  style, the way Sample Entry's "Cost this sample" opens one. */
  function startCostingFor(r: CostingListRow) {
    if (!perms.canCreate) return;
    openAdd();
    const st = r.style_id ? data.styles.find((x) => x.id === r.style_id) : undefined;
    setHeader((h) => ({ ...h, opportunity_id: r.opportunity_id, style_id: st?.id ?? null }));
    if (st) applyStyle(st, true);
    fillFromCustomer(r.opportunity_id);
    prefillFromBuyer(r.opportunity_id);
  }
  /**
   * `?reviseFrom=<id>` (the Reports page's "open the full editor" link) and
   * `?costFor=<enquiry>` (Sample Entry's "Cost this sample") are ONE-SHOT
   * SHORTCUTS: act once, then take the parameter out of the address.
   *
   * IT USED TO TAKE IT OUT WITH `router.replace`, AND THAT WAS THE BUG (client
   * 2026-10-09: "I click the report, it is not opening"). `router.replace`
   * re-runs the server component; the Status chips rewrite the address with
   * `replaceState` from `window.location`, parameter still in it. The two undid
   * each other, the effect re-fired on every change, and the churn of replaces
   * cancelled the click's own `router.push` to a report — so the Reports icon
   * did nothing while a stale `?reviseFrom=` sat in the URL.
   *
   * So: remember what was handled (a ref), and clear the parameter with
   * `history.replaceState` — no navigation, no refetch, nothing to race. Next
   * keeps `useSearchParams` in step with it.
   */
  const reviseFor = useEffectEvent((id: string) => reviseNow(id));
  const handledIntent = useRef<Set<string>>(new Set());
  useEffect(() => {
    for (const [name, act] of [
      ["reviseFrom", (id: string) => reviseFor(id)],
      ["costFor", (id: string) => startFor(id)],
    ] as const) {
      const id = params.get(name);
      if (!id) continue;
      // Strip it from the address whether or not it was already handled — a
      // stale copy re-added by another writer must not linger.
      const next = new URLSearchParams(window.location.search);
      next.delete(name);
      const qs = next.toString();
      window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
      const once = `${name}:${id}`;
      if (handledIntent.current.has(once)) continue;
      handledIntent.current.add(once);
      // After the effect, not inside it: opening sets a dozen pieces of state.
      queueMicrotask(() => act(id));
    }
  }, [params, pathname]);
  /* THE EXCHANGE RATE FILLS ITSELF (user 2026-10-21: "Fetch rate — no need, we can automate
     it"). Whenever the currency or the costing date changes, that date's rate is looked up
     (register first, then the market — `fetchQuoteRate`) and remembered here. The note
     under the rate box reads it: where the rate came from, or — on a saved costing whose
     rate differs — the newer rate with "Use". A saved rate is never replaced behind the
     operator: the buyer may already hold the price it makes. */
  const [rateInfo, setRateInfo] = useState<{ code: string; date: string; rate: number; source: string; from: string | null } | null>(null);
  useEffect(() => {
    const code = header.currency_code;
    const date = header.costing_date;
    if (mode !== "edit" || !code || code === "INR") return;
    let live = true;
    void fetchQuoteRate(code, date || null).then((res) => {
      if (live && res.ok) setRateInfo({ code, date, rate: res.rate, source: res.source, from: res.effectiveFrom });
    });
    return () => {
      live = false;
    };
  }, [mode, header.currency_code, header.costing_date]);

  /**
   * A DRAFT IS NEVER LOST (UX plan P1.4): the app's `useFormDraft` keeps the
   * sheet in this browser while it is edited, and offers it back when the same
   * sheet is opened again. One slot per sheet (a revision being written has
   * its own). Cleared on a successful save.
   */
  const formDraft = useFormDraft({
    // "-2": the shape changed in 0693 (sizes are names, Loss % is per size) — an older saved draft is not offered back.
    storageKey: `sample-costing-copy-7:${revisingFrom ? `rev-${revisingFrom}` : (editId ?? "new")}`,
    enabled: mode === "edit" && (isEditableStatus(meta.status) || !!revisingFrom),
    value: { header, pieces, fabrics, weights, trims, quotes, extras },
    onRestore: (v) => {
      setHeader(v.header);
      setPieces(v.pieces.map(seedPiece));
      setFabrics(v.fabrics);
      setWeights(v.weights);
      setTrims(v.trims);
      setExtras(v.extras ?? []);
      setQuotes(v.quotes);
      setDirty(true);
    },
  });

  function closeEditor() {
    setBreakup({ open: false, asking: false });
    breakupDone.current = false;
    setMode("list");
    setDirty(false);
    setCopyOpen(false);
    setCompareOpen(false);
  }

  /** Revision compare (P3.1): load the other revision once, then diff. */
  function openCompare(otherId: string) {
    setCompareOpen(true);
    if (compare?.id === otherId) return;
    start(async () => {
      const res = await loadSampleCosting(otherId);
      if (!res.ok) {
        toastError(res.error);
        return;
      }
      setCompare({ id: otherId, record: res.record });
    });
  }

  /**
   * REVISE (costing spec §2 "Version / Revision": negotiation history). The
   * editor keeps every figure and becomes the NEXT revision — unsaved until
   * Save, which writes version + 1 under the same Costing No and supersedes
   * this one in the same transaction (0688).
   */
  function revise() {
    if (editId) reviseNow(editId);
  }

  // ---- validity ---------------------------------------------------------------
  const problems = costingProblems(draft);
  const asProblem = (p: CostingProblem): Problem => ({
    // ONE section: the canvas holds every card.
    section: "costing",
    fieldId: p.fieldId,
    label: p.label,
    message: p.message,
    kind: "custom",
  });
  const validity = sectionValidity({
    sections: [{ key: "costing" }],
    values: header,
    // Every rule is in `costingProblems`, which the server action re-runs.
    fields: [],
    extra: problems.map(asProblem),
  });
  /* The tab screen has no step to open or field to ring: the message names the
     field, and the tab it sits on is one click away. */
  const reveal = (p: CostingProblem | undefined) => {
    if (p) toastError(p.message);
  };
  const revealFirstProblem = () => {
    reveal(problems[0]);
  };


  /** Editing a costing that is already with the buyer (Under Progress): a saved change becomes
   *  the next Rev, never an overwrite of the quote they hold. */
  const counterOffer = !revisingFrom && !!editId && meta.status === "submitted" && !meta.isDraft;

  function submit(asDraft: boolean) {
    if (asDraft) {
      const structural = costingProblems(draft, { draft: true });
      if (structural.length) {
        reveal(structural[0]);
        return;
      }
    } else if (!validity.canSave) {
      revealFirstProblem();
      return;
    } else if (!breakupDone.current && directBreakupMissing(draft)) {
      /* A DIRECT SHEET WITH A TYPED CMT / TRIMS FIGURE AND NOTHING ITEMISED: offer the
         breakup first (client 2026-12-01). Optional — Skip saves as it is. */
      setBreakup({ open: true, asking: true });
      return;
    }
    // AN UNDER PROGRESS COSTING'S CHANGE IS THE NEXT REV (user 2026-11-03: "costing rev is not
    // updating"; the server does the same in `saveSampleCosting`). With nothing changed there is
    // no counter-offer, so no Rev is made — the editor just closes.
    if (counterOffer && !dirty) {
      success(`No changes — still ${revisionShort(meta.version)}`);
      closeEditor();
      return;
    }
    start(async () => {
      const res = await saveSampleCosting(revisingFrom ? null : editId, draft, { isDraft: asDraft, parentId: revisingFrom });
      if (!res.ok) {
        toastError(res.error);
        return;
      }
      success(
        asDraft
          ? `Draft saved — ${res.code ?? ""}`
          : revisingFrom || (counterOffer && res.version !== meta.version)
            ? `${revisionShort(res.version)} saved — ${res.code ?? ""}`
            : editId
              ? "Costing updated"
              : `Costing created — ${res.code ?? ""}`,
      );
      formDraft.clear();
      router.refresh();
      // SAVE CLOSES THE EDITOR (user 2026-10-16: "after saving costing it needs to
      // automatically close"). It used to re-open the saved record; the list now
      // shows it, and the row's pencil opens it again.
      closeEditor();
    });
  }

  /* NO SEND STEP (0728, user 2026-10-14): a saved costing IS Under Progress —
     the quote is with the buyer. Their answer is Customer Approved / Rejected. */

  function del(r: CostingListRow) {
    start(async () => {
      const res = await deleteSampleCosting(r.id);
      if (res.ok) {
        success("Costing deleted");
        router.refresh();
      } else {
        toastError(res.error);
      }
    });
  }


  // ---- the list -----------------------------------------------------------------
  const lockReason = (r: CostingListRow) =>
    isEditableStatus(r.status) ? null : `${STATUS_LABEL[r.status]} — open it to view or revise.`;
  // ==========================================================================
  // THE ENTRY IS THE REPORT'S TAB SCREEN (client 2026-10-16)
  // ==========================================================================
  /*
   * "For the costing screen, use the report's Revise screen." The seven
   * step-by-step cards and the Quotation summary rail are gone: a costing is
   * entered on the same Details · Fabric · Operations & trims · Cost & overheads
   * · Quotation · Revisions · Charts tabs that Costing ▸ Reports shows and Revise
   * edits — one screen, one set of editable tables (`CostSheetDocument`).
   *
   * The sheet draws from a model built here on every render, from this editor's
   * own state, by the same `buildCostSheetModel` the Reports page and its PDF
   * use — so what is typed here and what is printed cannot disagree. The few
   * things a revision copies but a NEW costing must choose (sample, style, date,
   * sizes, currency, ship mode) are this screen's own controls, handed into the
   * tabs they belong on. Everything the editor did before around them still
   * runs: the style's pieces, structures and embellishments seed on pick, the
   * customer's last terms fill blanks, a picked fabric brings its last rates.
   */
  const head = summary.groups[0]?.total ?? null;

  /* SMP NUMBER AND STYLE ARE ASKED ONLY ON A NEW SHEET (user 2026-10-17: "no need this
     two field, show the SMP number in the details section"). A saved costing or a
     revision cannot change either — the boxes were disabled pickers repeating a fact —
     so they become the first two facts of the line below. */
  const pickSample = !editId && !revisingFrom;
  /* A NEW SHEET'S CURSOR STARTS ON SMP NUMBER (2026-10-07), which now sits in
     the title band — outside the editor's pane, where the editor's own landing
     (60 ms after open) cannot see it. So the sheet puts it there itself, just
     after that landing, and only while no sample is picked yet. */
  useEffect(() => {
    if (mode !== "edit" || !pickSample || header.opportunity_id) return;
    const id = window.setTimeout(() => document.getElementById(costingFieldId.sample)?.focus(), 120);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on opening only, not on each pick
  }, [mode, pickSample]);
  /* NO INHERITED-FACTS LIST ON THE PAGE (2026-11-28, "Costing Alignment Fix"): Buyer,
     Date, Season, Unit and Currency are the sheet's own fact line; SMP Number and
     Style are in the title band. */

  /* THE STYLE'S FILES, FROM THE COSTING (user 2026-11-27: "it's replacing — see Order
     Entry's file upload"). The same control as Sample Entry's and Order Entry's style
     rows: any number of files, ★ the cover, "Print on reports" for what this sheet,
     its Quotation and its reports show. The costing has no Save for these rows, so
     each change is written straight away (`saveStyleFiles`) and the page refreshed
     to sign the new picture. A failed write puts the list back as it was. */
  const styleFiles =
    filesEdit && filesEdit.styleId === header.style_id
      ? filesEdit.rows
      : (data.styles.find((x) => x.id === header.style_id)?.files ?? []);
  /* THE PHOTO IN THE TITLE BAND SHOWS A REAL PICTURE (user 2026-11-28, screenshot 4422:
     "show that image instead of that image icon"): the "Print on reports" picture when one
     is ticked, else the ★ cover, else the first picture on the style. Signed here — the
     band is drawn under the editor's early return, and a hook may not sit below it. */
  const isPicture = (r: AttachmentRow) => r.mime_type.startsWith("image/");
  const coverFile = styleFiles.find((r) => r.is_primary && isPicture(r)) ?? styleFiles.find(isPicture) ?? null;
  const coverSigned = useSignedUrl("sample-docs", style?.report_image_url ? null : (coverFile?.storage_path ?? null));
  const coverUrl = style?.report_image_url ?? (coverSigned.broken ? null : coverSigned.url);
  const changeFiles = (next: AttachmentRow[]) => {
    const styleId = header.style_id;
    if (!styleId) return;
    const before = styleFiles;
    setFilesEdit({ styleId, rows: next });
    // Sample Entry offers only Garment Image / Tech Pack; any other kind is stored blank.
    const send = next.map((r) => ({ ...r, doc_kind: r.doc_kind === "sketch" || r.doc_kind === "order_sheet" ? r.doc_kind : ("" as const) }));
    void saveStyleFiles(styleId, send).then((res) => {
      if (!res.ok) {
        toastError(res.error);
        setFilesEdit({ styleId, rows: before });
        return;
      }
      router.refresh();
    });
  };

  /* READ TECH PACK (doc/sample/ai-costing-implementation-plan.md, Part A). The style's
     file goes to Claude through `/api/sales/costing-read`; the answer is written into
     THIS UNSAVED DRAFT by `applyTechPack` — blanks only, masters matched by name — and
     the panel lists what it filled, what it kept and what it could not match. Save is
     the merchandiser's, as ever. */
  /* ITS OWN UPLOAD (user 2026-11-28: "Files is for the thumbnail / report print
     reference, and Read AI will upload the tech pack — two different things, so a
     separate upload for AI"). The chosen file goes straight from the browser to
     `sample-docs/techpack/<style>/` — a request body stops near 4.5 MB on Vercel and a
     buyer's PDF often does not — and the route reads it from there. It never becomes a
     style file, so it shows in neither Files nor a report. */
  const readTechPack = async (file: File) => {
    if (!header.style_id) return;
    if (!isReadable(file.type)) {
      setReadState({ busy: false, error: `${file.name}: only a PDF or a picture (JPG, PNG, WEBP) can be read.` });
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setReadState({ busy: false, error: `${file.name}: larger than 20 MB.` });
      return;
    }
    setReadState({ busy: true, file: file.name });
    try {
      const path = `techpack/${header.style_id}/${crypto.randomUUID()}-${file.name.replace(/[^A-Za-z0-9._-]+/g, "_")}`;
      const { error: upErr } = await createBrowserSupabase()
        .storage.from("sample-docs")
        .upload(path, file, { upsert: false, contentType: file.type });
      if (upErr) {
        setReadState({ busy: false, error: `The tech pack could not be uploaded: ${upErr.message}` });
        return;
      }
      const res = await fetch("/api/sales/costing-read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ styleId: header.style_id, storagePath: path, uploaded: true }),
      });
      const body = (await res.json().catch(() => ({}))) as { pack?: TechPack; fileName?: string; refused?: string };
      if (!res.ok || !body.pack) {
        setReadState({ busy: false, error: body.refused ?? `The reader answered ${res.status}.` });
        return;
      }
      const { draft: next, report } = applyTechPack(draft, body.pack, {
        /* By the name the factory sees: most component masters keep it in
           `short_name` (here `code`) with a blank description — matching on the
           description alone matched nothing on a real tech pack (2026-11-27). */
        components: data.components.filter((c) => !isInactive(c)).map((c) => ({ id: c.id, name: c.name?.trim() || c.code?.trim() || "" })),
        trims: data.trims.filter((t) => !isInactive(t)).map((t) => ({ id: t.id, name: t.name?.trim() || t.code?.trim() || "" })),
        garmentProcesses: editOptions.garmentProcesses,
        styleSizes: style?.sizes ?? [],
        style: style ? { name: style.name, description: style.description } : null,
      });
      applyDraft(next);
      setReadState({ busy: false, report, file: body.fileName ?? file.name });
      success(report.filled.length ? `Filled ${report.filled.length} from the tech pack — check, then save` : "Nothing new to fill from the tech pack");
    } catch (e) {
      setReadState({ busy: false, error: e instanceof Error ? e.message : "The tech pack could not be read." });
    }
  };

  /* SMP NUMBER AND STYLE, BESIDE THE COSTING NO AND REV (client 2026-11-28,
     screenshot 142427). Pickers on a new sheet; on a saved one the same two
     answers as text, since a sheet's sample and style are fixed once saved. */
  const samplePickers = pickSample ? (
              <>
              {/* DRAWN LIKE THE CST NUMBER (client 2026-11-28: "same like the CST
                  number … not like this drop down") — label · bold value, no box. */}
              <span className="flex items-baseline gap-1.5">
                <label htmlFor={costingFieldId.sample} className="text-[10.5px] font-semibold uppercase tracking-[.08em] text-muted-foreground">
                  SMP Number
                </label>
                <RecordPicker
                  id={costingFieldId.sample}
                  label="SMP Number"
                  compact
                  plain
                  placeholder="Choose…"
                  required
                  disabled={!!editId || !!revisingFrom}
                  /* AN ALREADY-COSTED SAMPLE IS NOT OFFERED AGAIN (client spec
                     2026-10-12 §3: "once a costing sheet is created for a Sample
                     Number, filter it out … to prevent duplicate costing"). A
                     new costing of one is a REVISION of its sheet (Revise), not
                     a second sheet. The value this sheet already holds always
                     survives ("Disabled rows"). */
                  items={data.enquiries
                    .filter((e) => !e.all_costed || e.id === header.opportunity_id)
                    .map((e) => ({ id: e.id, code: e.code, name: e.name, inactive: e.is_draft && e.id !== header.opportunity_id }))}
                  emptyHint="Every saved sample is costed already — open its sheet to revise it."
                  value={header.opportunity_id}
                  onChange={(id) => {
                    setH({ opportunity_id: id, style_id: null });
                    // A one-style enquiry answers the Style question itself.
                    const only = data.styles.filter((s) => s.opportunity_id === id && !s.costed);
                    if (only.length === 1) {
                      setH({ opportunity_id: id, style_id: only[0].id });
                      applyStyle(only[0]);
                    }
                  }}
                />
              </span>
              <span className="flex items-baseline gap-1.5">
                <label htmlFor={costingFieldId.style} className="text-[10.5px] font-semibold uppercase tracking-[.08em] text-muted-foreground">
                  Style
                </label>
                <RecordPicker
                  id={costingFieldId.style}
                  label="Style"
                  compact
                  plain
                  placeholder="Choose…"
                  required
                  disabled={!header.opportunity_id || !!editId || !!revisingFrom}
                  // A costed style leaves the list too — the held one always stays.
                  items={enquiryStyles
                    .filter((s) => !s.costed || s.id === header.style_id)
                    // Named by the style alone — no PRD number in the Sample module (client 2026-10-14).
                    .map((s) => ({ id: s.id, code: s.name, name: s.name }))}
                  value={header.style_id}
                  onChange={(id) => {
                    setH({ style_id: id });
                    applyStyle(data.styles.find((s) => s.id === id) ?? null);
                    fillFromCustomer(header.opportunity_id);
                  }}
                />
              </span>
              </>
  ) : (
    <>
      {[
        ["SMP Number", enquiry?.code ?? ""],
        ["Style", style?.name ?? ""],
      ]
        .filter(([, v]) => !!v)
        .map(([label, v]) => (
          <span key={label} className="flex items-baseline gap-1.5">
            <span className="text-[10.5px] font-semibold uppercase tracking-[.08em] text-muted-foreground">{label}</span>
            <span className="text-sm font-semibold text-foreground">{v}</span>
          </span>
        ))}
    </>
  );

  /* ONE ROW (user 2026-11-28, artifact "Costing One Row", option A). The details row
     is gone: SMP Number, Style, Customer, Unit and the Revision are in the title band,
     and Files, Read tech pack and Direct | Calculated ride the tab strip (`sheetTools`)
     beside the Quoted FOB card. Its "Show details" fold went with it — nothing is
     left to fold. Only the buyer's rejection reason stays above the tabs. */
  const detailsBlock =
    meta.decisionRemark && meta.status === "rejected" ? (
      <p className="rounded-md border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">
        Rejected by the buyer: {meta.decisionRemark}
      </p>
    ) : null;

  /** Direct | Calculated — drawn after the tabs (`tabTools`). No caption: the two words
   *  say what it is. Files went to the right end, beside Read tech pack (`sheetFileActions`). */
  const sheetTools = (
    <>
      {/* EACH MODE SAYS WHAT IT MEANS (user 2026-11-28: "Direct | Calculated button also
          better"): a pen for Direct (grams and one Price / KG, typed) and a calculator for
          Calculated (the price built up from yarn and processes). Still the app's one
          Segmented control — the shape every word-switch shares — not a one-off button. */}
      <span title="Direct: type the grams and one Price / KG per fabric. Calculated: the price is built from yarn, knitting and process rates.">
                <Segmented
                  name="sc-costing-mode"
                  value={header.costing_mode}
                  disabled={!editable}
                  onChange={(mode) => {
                    setH({ costing_mode: mode });
                    /* THE BUYER FILL IS CALCULATED'S (client 2026-11-30, screenshot 4440): going
                       Direct takes out the CMT lines and trims it put in, and its banner; a line
                       added by hand stays. Back to Calculated on a new sheet fills again. */
                    const filled = buyerFilled.current;
                    if (mode === "direct" && filled) {
                      buyerFilled.current = null;
                      setBuyerFill(null);
                      setPieces((ps) => ps.map((p) => ({ ...p, lines: p.lines.filter((l) => !filled.lines.has(l.key)) })));
                      setTrims((ts) => {
                        const left = ts.filter((t) => !filled.trims.has(t.key));
                        return left.length ? left : [blankTrim(pieces[0]?.key ?? "")];
                      });
                    }
                    if (mode === "calculated" && !editId && !revisingFrom) prefillFromBuyer(header.opportunity_id);
                    if (mode === "direct") {
                      setFabrics((fs) => fs.map(toDirectFabric));
                      setTrims((ts) => ts.map(toDirectTrim));
                      /* NO SIZE-WISE ON DIRECT (client 2026-11-30): one grams column costs
                         every size. Its size columns fold to the medium one, as "No" did. */
                      setSizeWise(false);
                    }
                  }}
                  options={[
                    { value: "direct", label: "Direct", icon: PenLine },
                    { value: "calculated", label: "Calculated", icon: Calculator },
                  ]}
                />
      </span>
    </>
  );

  /* READ TECH PACK — THE AI PILL (user 2026-11-28, artifact "Read Tech Pack Button",
     option D). A rounded pill with a blue → violet edge at the end of the fact line.
     ONE CLICK TO THE FILE: the pill opens the file chooser itself, and the read starts
     as soon as a file is picked; the edge turns while the AI reads. When it is done the
     pill becomes "Read again" and two chips hold the result — "12 filled", "2 to check"
     — each opening the panel that lists them line by line. (The mock-up lit the filled
     cells; the read reports lines, not cells, so the chips open the list instead.)
     Outline, never filled: Save stays the one filled button. */
  const readInputRef = useRef<HTMLInputElement>(null);
  const readReport = readState.report;
  const toCheck = readReport ? readReport.warnings.length + readReport.unmatched.length : 0;
  const sheetAiAction =
    header.style_id && editable && perms.canEdit ? (
      <span className="flex items-center gap-1.5">
        {readReport && !readState.busy ? (
          <>
            <button type="button" className="ai-chip ai-chip-ok" onClick={() => setReadOpen(true)} title="See what the AI filled">
              <Check aria-hidden />
              {readReport.filled.length} filled
            </button>
            {toCheck ? (
              <button type="button" className="ai-chip ai-chip-warn" onClick={() => setReadOpen(true)} title="See what to check">
                {toCheck} to check
              </button>
            ) : null}
          </>
        ) : null}
        {readState.error && !readState.busy ? (
          <button type="button" className="ai-chip ai-chip-warn" onClick={() => setReadOpen(true)} title={readState.error}>
            Could not read
          </button>
        ) : null}
        {/* GLOW, THEN SETTLE (user 2026-12-01, artifact "Costing Fill-from Buttons", option
            E): the AI button glows while the sheet still waits for its tech pack, and once
            a read has filled it, it drops to a plain outline "Read again" so the result
            chips beside it carry the attention. */}
        <Button
          variant={readReport && !readState.busy ? "outline" : "ai"}
          data-busy={readState.busy || undefined}
          disabled={readState.busy}
          aria-label={readState.busy ? "Reading the tech pack" : "Read a tech pack into this costing"}
          onClick={() => readInputRef.current?.click()}
        >
          <Sparkles aria-hidden className={readReport && !readState.busy ? "text-[#7c5cff]" : undefined} />
          {readState.busy ? "Reading tech pack…" : readReport ? "Read again" : "Read tech pack"}
        </Button>
        <input
          ref={readInputRef}
          type="file"
          accept="application/pdf,image/jpeg,image/png,image/webp"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void readTechPack(file);
          }}
        />
      </span>
    ) : null;

  /** The Revision picker, in the title band in place of the "Rev n" text, only while
   *  there is another revision to open (user 2026-10-17: no blank dead box). */
  const revisionPick =
    editId && revisions.length > 1 && !revisingFrom ? (
                <Select
                  id="sc-rev"
                  disabled={!editId || revisions.length < 2 || !!revisingFrom}
                  value={revisingFrom ? "next" : (editId ?? "")}
                  onChange={(e) => {
                    if (dirty) {
                      toastError("Save or cancel your changes before opening another revision.");
                      return;
                    }
                    openById(e.target.value);
                  }}
                >
                  {revisingFrom ? <option value="next">{revisionLabel(meta.version)} (new)</option> : null}
                  {/* Revision only, no status (user 2026-10-15): the header's pill
                      already says Under Progress / Approved for the one on screen. */}
                  {(revisions.length ? revisions : [{ id: editId ?? "", version: meta.version, status: meta.status }]).map((r) => (
                    <option key={r.id} value={r.id}>
                      {revisionLabel(r.version)}
                    </option>
                  ))}
                </Select>
    ) : null;

  /* SIZES — the columns of Component consumption. None = one "All sizes" column.
     The first size added takes over the All-sizes rows; each later size starts
     as a copy of the first size's lines, grams included, to be adjusted. */
  const sheetSizes = [...new Set(weights.map((w) => w.size_name).filter((z): z is string => !!z))];
  const styleSizes = style?.sizes ?? [];
  const offered = offeredSizes([...styleSizes, ...data.sizeMaster], sheetSizes);
  const offeredFromStyle = offeredSizes(styleSizes, sheetSizes);
  const sizeOrder = [...offeredFromStyle, ...offered.filter((z) => !offeredFromStyle.includes(z))];
  const addSize = (name: string) => {
    if (!name || sheetSizes.some((x) => x.trim().toUpperCase() === name.trim().toUpperCase())) return;
    const first = sheetSizes[0];
    setWeights((ws) =>
      first
        ? [...ws, ...ws.filter((w) => w.size_name === first).map((w) => ({ ...w, key: newKey(), size_name: name }))]
        : ws.map((w) => ({ ...w, size_name: name })),
    );
    setDirty(true);
  };
  const removeSize = (name: string) => {
    setWeights((ws) =>
      sheetSizes.length === 1 ? ws.map((w) => (w.size_name === name ? { ...w, size_name: null } : w)) : ws.filter((w) => w.size_name !== name),
    );
    setDirty(true);
  };
  /* SIZE-WISE YES / NO (client 2026-10-17). No = one medium piece's weight costs every
     size (the "All sizes" column, headed Avg Pcs Wgt); Yes = a column per size added
     here, averaged in Component consumption. Turning it off keeps the MEDIUM size's
     weights — the middle of the sizes added, so S·M·L·XL keeps M — as that one column. */
  const sizeWise = sizeWiseAsked || sheetSizes.length > 0;
  const setSizeWise = (on: boolean) => {
    setSizeWiseAsked(on);
    /* YES SHOWS THE SIZES AT ONCE (user 2026-10-17, screenshot 3593): the style's own
       sizes become the columns, each starting from the Pcs Wgt already typed, and the
       Pcs Wgt column goes. A style with no sizes leaves the "+ Add size" pick. */
    if (on) {
      const names = offeredFromStyle;
      if (!sheetSizes.length && names.length) {
        setWeights((ws) => names.flatMap((name) => ws.map((w) => ({ ...w, key: w.size_name == null && name === names[0] ? w.key : newKey(), size_name: name }))));
        setDirty(true);
      }
      return;
    }
    if (!sheetSizes.length) return;
    const mid = sheetSizes[Math.floor((sheetSizes.length - 1) / 2)];
    setWeights((ws) => ws.filter((w) => w.size_name === mid || w.size_name == null).map((w) => ({ ...w, size_name: null })));
    setDirty(true);
  };
  const sizesBar = (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <span className="text-[10.5px] font-semibold uppercase tracking-[.08em] text-muted-foreground">Size-Wise</span>
      <Segmented<"yes" | "no">
        name="costing-size-wise"
        value={sizeWise ? "yes" : "no"}
        onChange={(v) => setSizeWise(v === "yes")}
        options={[
          { value: "no", label: "No" },
          { value: "yes", label: "Yes" },
        ]}
      />
      {!sizeWise ? null : sheetSizes.length ? (
        sheetSizes.map((z) => (
          <span key={z} className="inline-flex items-center gap-1 rounded-control border border-border bg-surface px-2 py-1 text-sm font-medium">
            {z}
            {/* button-shape: exempt -- a 20px ✕ inside a size chip, not an action button */}
            <button
              type="button"
              aria-label={`Remove size ${z}`}
              onClick={() => removeSize(z)}
              className="inline-flex h-5 w-5 items-center justify-center rounded-control text-muted-foreground hover:bg-danger-soft hover:text-danger"
            >
              <X className="h-3 w-3" aria-hidden />
            </button>
          </span>
        ))
      ) : (
        <span className="text-sm text-muted-foreground">Add the sizes to weigh</span>
      )}
      {sizeWise && sizeOrder.length ? (
        <Select aria-label="Add a size" className="w-40" value="" onChange={(e) => addSize(e.target.value)}>
          <option value="">+ Add size…</option>
          {sizeOrder.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </Select>
      ) : null}
    </div>
  );

  /* SHIP MODE and the rate fetch — Currency moved to the Details row (2026-10-17); the
     Quotation tab's terms table edits the margin, exchange rate, commission, discount,
     freight and insurance itself. */
  // No terms bar (Costing 3, 2026-10-21): Ship Mode is on Details and the rate fills itself.

  /** Under the exchange-rate box: where the rate came from, or a newer one to use. */
  const shortSource = (src: string) => (src.includes("register") ? "Register" : src.includes("ECB") ? "ECB" : "Market");
  const rateNote =
    rateInfo && rateInfo.code === header.currency_code && rateInfo.date === header.costing_date ? (
      header.exchange_rate.trim() && Math.abs(Number(header.exchange_rate) - rateInfo.rate) < 0.00005 ? (
        <span title={`Rate from ${rateInfo.source}${rateInfo.from ? `, ${fmtDate(rateInfo.from)}` : ""}`}>
          {shortSource(rateInfo.source)}
          {rateInfo.from ? ` · ${fmtDate(rateInfo.from)}` : ""}
        </span>
      ) : (
        <>
          {header.costing_date === today() ? "today" : fmtDate(header.costing_date)} {rateInfo.rate} ·{" "}
          <button type="button" tabIndex={-1} title={`Use ${rateInfo.rate} from ${rateInfo.source}`} onClick={() => setH({ exchange_rate: String(rateInfo.rate) })}>
            Use
          </button>
        </>
      )
    ) : null;

  const sheetModel = buildCostSheetModel(
    {
      id: editId ?? "new",
      code: meta.code ?? preview,
      version: meta.version,
      status: meta.status,
      is_draft: meta.isDraft,
      parent_id: null,
      decision_remark: meta.decisionRemark,
      draft,
    },
    { enquiries: data.enquiries, styles: data.styles, components: data.components, trims: data.trims, quoteRates: data.quoteRates },
    letterhead,
    /* The Revisions tab (2026-11-03): built from the same rows and the same
       `buildRevisionHistory` as the Reports page. Omitting it is what made the
       editor's tab read "This is the first revision" on a Rev 4 costing. */
    buildRevisionHistory(revisions, editId ?? ""),
  );
  /** The masters the tables' row pickers list: live rows only (AGENTS.md "Disabled rows"). */
  const liveOpts = <T extends { id: string; name: string } & Deactivatable>(xs: readonly T[]) =>
    xs.filter((r) => !isInactive(r)).map((r) => ({ id: r.id, name: r.name }));
  const editOptions: EditOptions = {
    fabrics: liveOpts(data.fabrics),
    yarns: liveOpts(data.yarns),
    processes: liveOpts(data.processes),
    garmentProcesses: data.garmentProcesses
      .filter((r) => !isInactive(r))
      .map((r) => ({ id: r.id, name: r.name, garment_kind: r.garment_kind, cmt_stage: r.cmt_stage, standard_rate: r.standard_rate })),
    components: liveOpts(data.components),
    trims: liveOpts(data.trims),
    lockedFabrics: style?.structures.map((x) => x.id) ?? [],
  };
  /** One edit in a tab writes the whole draft back into this editor's state. */
  const applyDraft = (next: CostingDraft) => {
    setHeader(next.header);
    setPieces(next.pieces.map(toPerOperation));
    /* A DIRECT SHEET'S FABRICS ARE ALL DIRECT-RATE (0941). The Direct screen asks one
       Price / Kg per fabric and nothing else, so a fabric added there (a Component
       consumption pick makes one, born `is_direct: false`) is turned direct here —
       the price build-up it would otherwise be costed by is not on screen to fill. */
    setFabrics(next.header.costing_mode === "direct" ? next.fabrics.map(toDirectFabric) : next.fabrics);
    setWeights(next.weights);
    setTrims(next.header.costing_mode === "direct" ? next.trims.map(toDirectTrim) : next.trims);
    setQuotes(next.quotes);
    setExtras(next.extras);
    setDirty(true);
  };

  const workspace = (
    <div className="space-y-3">
      {buyerFill && !copiedFrom ? (
        <p className="m-0 rounded-md border border-border bg-primary-soft px-3 py-2 text-sm text-foreground">
          {`CMT operations and trims filled from this buyer's last costing, ${buyerFill} — check the rates.`}
        </p>
      ) : null}
      {copiedFrom ? (
        <p className="m-0 rounded-md border border-border bg-primary-soft px-3 py-2 text-sm text-foreground">
          {`Copied from ${copiedFrom} — Others, CMT and Trims with their rates. Fabrics and grams are this style's own: enter them, then Save.`}
        </p>
      ) : null}
      <CostSheetDocument
        model={sheetModel}
        currencyCodes={quoteCurrencyCodes(data.currencies)}
        // COSTING 3: Operations, Overheads and Quotation as one split-screen tab (2026-10-21).
        merged
        // COSTING 4: the Price build side is a quarter of the width, set tight (2026-10-21).
        narrowValues
        // COSTING 4: processes | CMT | trims in one row, then overheads | terms (2026-10-21).
        opsRow
        // COSTING 5: CMT operations under Garment processes, Trims beside the pair (2026-10-21).
        opsStack
        // COSTING 5: the Direct Rate tick decides which trim fields show (2026-10-21).
        trimsByTick
        // COSTING 5: Fabric processing cost folds one fabric at a time (2026-10-21).
        fabricFold
        // COSTING 5: Overheads, Terms and Quoted price as ONE table (2026-10-21).
        chargesTable
        // COSTING 5: Enter-only entry — a blank row ends every table, no "+ Add" (2026-10-21).
        enterFlow
        // COSTING 6: each percentage shows its ₹ amount beside the entry (2026-10-22).
        liveAmounts
        // COSTING 6: Size-wise over both Fabric tables, fabric table to the right edge (2026-10-22).
        fabricAlign
        // 0941: Direct = one screen (Fabric on the Cost & Quote screen); Calculated = the tabs.
        direct={header.costing_mode === "direct"}
        // The Trims & CMT breakup sheet (2026-12-01): Save opens it on a Direct sheet with a
        // typed figure and nothing itemised; Price build's "Breakup" link opens it any time.
        breakup={
          editable
            ? {
                ...breakup,
                onOpen: () => setBreakup({ open: true, asking: false }),
                onClose: () => setBreakup({ open: false, asking: false }),
                onSkip: () => {
                  breakupDone.current = true;
                  setBreakup({ open: false, asking: false });
                  submit(false);
                },
                onConfirm: () => {
                  breakupDone.current = true;
                  setBreakup({ open: false, asking: false });
                  submit(false);
                },
              }
            : undefined
        }
        // ONE ROW (2026-11-28): Files, Read tech pack and Direct | Calculated in the tab strip.
        tabTools={editable ? sheetTools : undefined}
        // The photo and the AI pill are in the title band (option A); the sheet draws neither.
        thumbInHeader
        // The cost ENTRY: no letterhead, no Print / Download (user 2026-10-17).
        // Reports and Revise keep both.
        entry
        // Nothing unsaved is downloaded or printed — the file would not match the record.
        locked={dirty || !editId}
        edit={
          editable
            ? {
                draft,
                onChange: applyDraft,
                options: editOptions,
                details: detailsBlock,
                // No Size-wise Yes / No on a Direct sheet (client 2026-11-30): one grams column.
                sizes: header.costing_mode === "direct" ? undefined : sizesBar,
                sizeWise: header.costing_mode === "direct" ? false : sizeWise,
                rateNote,
                pickFabric: pickedFabric,
              }
            : undefined
        }
      />
    </div>
  );

  /* THE FOOTER'S STATUS is just the state of the sheet: the price bar at the top
     carries Net → Margin → FOB, so the dock that repeated them is gone. */
  /* NOTHING THE PAGE ALREADY SAYS (user 2026-10-15): "Editing sample costing"
     is the header's own label, and the Quoted / margin / Net figures are the
     Quotation Summary's — so the footer keeps only a state the page shows
     nowhere else. */
  const footerWord = dirty
    ? "Unsaved changes"
    : revisingFrom
      ? `New ${revisionShort(meta.version)}`
      : editId
        ? null
        : "New sample costing";
  const dock = footerWord ? <span>{footerWord}</span> : null;

  const sections: FullScreenSection[] = [
    {
      key: "costing",
      label: "Sample Costing",
      icon: Calculator,
      done: !!header.opportunity_id && !!header.style_id,
      problems: validity.blocking.length,
      // Edge to edge (user 2026-10-07): the 1720 cap, footer included.
      wide: true,
      content: workspace,
    },
  ];

  /* 0725: Approved / Rejected are the BUYER'S answer, and Revise is the way on. */
  const lockMessage = !editable
    ? meta.status === "approved"
      ? "Approved by the buyer and locked. To change the price, Raise Revise — the next revision opens Under Progress."
      : meta.status === "rejected"
        ? "Rejected by the buyer. Raise Revise opens the next revision as a Draft; saving it sends it back to the buyer (Under Progress)."
        : "This revision has been superseded by a later one. Open the latest from Revision."
    : null;

  /** Copy from… (P2.2): every other live costing, the same customer first, newest first.
   *  A "Not costed" row (`awaiting`) has no sheet behind it, so nothing to copy. */
  const copyCandidates = current
    .filter((r) => !r.awaiting && r.id !== editId && r.id !== revisingFrom)
    .sort((a, b) => {
      const ca = a.customer_name && a.customer_name === enquiry?.customer_name ? 0 : 1;
      const cb = b.customer_name && b.customer_name === enquiry?.customer_name ? 0 : 1;
      return ca - cb || b.created_at.localeCompare(a.created_at);
    });

  /** Revision compare (P3.1): only the figures that differ, old → new. */
  const compareRows = (() => {
    if (!compare) return [] as { key: string; label: string; before: string; after: string }[];
    const a = compare.record.draft;
    const out: { key: string; label: string; before: string; after: string }[] = [];
    const push = (label: string, before: string, after: string) => {
      if (before !== after) out.push({ key: `${label}-${out.length}`, label, before: before || "—", after: after || "—" });
    };
    const terms: [string, keyof CostingHeaderDraft][] = [
      ["Margin %", "margin_pct"],
      ["Garment Rejection %", "garment_waste_pct"],
      ["Overhead %", "overhead_pct"],
      ["Discount %", "discount_pct"],
      ["Freight / pc ₹", "freight_per_pc"],
      ["Insurance / pc ₹", "insurance_per_pc"],
      ["Exchange rate", "exchange_rate"],
      ["Currency", "currency_code"],
    ];
    for (const [label, k] of terms) push(label, String(a.header[k] ?? ""), String(header[k] ?? ""));
    const fabA = liveRows(a).fabrics;
    const names = new Set([...fabA.map((f, i) => fabricLabel(f, i)), ...live.fabrics.map((f, i) => fabricLabel(f, i))]);
    for (const n of names) {
      const fa = fabA.find((f, i) => fabricLabel(f, i) === n);
      const fb = live.fabrics.find((f, i) => fabricLabel(f, i) === n);
      push(`${n} · Price / KG`, fa ? money(fabricPricePerKg(fa)) : "", fb ? money(fabricPricePerKg(fb)) : "");
    }
    const pieceFields: [string, (p: PieceDraft) => string][] = [
      ["CMT", (p) => money(pieceCmt(p))],
      ["Embellishment", (p) => money(pieceEmbellishment(p))],
      ["Testing", (p) => p.testing_cost],
      ["Bank", (p) => p.bank_cost],
    ];
    for (const pb of pieces) {
      const pa = a.pieces.find((x) => x.piece_name === pb.piece_name);
      for (const [label, get] of pieceFields) push(`${pb.piece_name} · ${label}`, pa ? get(pa) : "", get(pb));
    }
    const ta = summaryOf(a).groups[0]?.total;
    const tb = head;
    if (ta && tb) {
      push("Fabric cost ₹", money(ta.fabric), money(tb.fabric));
      push("Net cost ₹", money(ta.net), money(tb.net));
      push("Gross cost ₹", money(ta.grossCost), money(tb.grossCost));
      push("Price ₹", money(ta.gross), money(tb.gross));
      push(`Calc ${ccy ?? ""}`.trim(), ta.calc == null ? "" : ta.calc.toFixed(4), tb.calc == null ? "" : tb.calc.toFixed(4));
      push(`Quoted ${ccy ?? ""}`.trim(), ta.quoted == null ? "" : ta.quoted.toFixed(2), tb.quoted == null ? "" : tb.quoted.toFixed(2));
      push("Margin %", pct(ta.effectiveMarginPct), pct(tb.effectiveMarginPct));
    }
    return out;
  })();
  const compareColumns: Column<{ key: string; label: string; before: string; after: string }>[] = [
    { header: "Changed", cell: (r) => <span className="text-xs">{r.label}</span> },
    {
      header: compare ? revisionShort(compare.record.version) : "Other",
      align: "right",
      cell: (r) => <span className="block text-right font-mono text-xs tabular-nums text-muted-foreground">{r.before}</span>,
    },
    {
      header: revisingFrom ? `${revisionShort(meta.version)} (new)` : revisionShort(meta.version),
      align: "right",
      cell: (r) => <span className="block text-right font-mono text-xs font-semibold tabular-nums">{r.after}</span>,
    },
  ];

  if (mode === "edit") {
    // A Sample Revision's proposal is sent to the MD by the revision, not here.
    /** Under Progress, saved and untouched: the buyer's answer can be recorded (0725). */
    const decideNow = !!editId && !revisingFrom && !revOf && meta.status === "submitted" && !meta.isDraft && perms.canEdit && !dirty;
    const costingLabel = `${meta.code ?? "Costing"} · ${revisionShort(meta.version)}`;
    return (
      <div className="flex h-full flex-col gap-3">
        {/* HEADER — ORDER ENTRY'S BAND (browser compare 2026-10-07): what the
            screen is doing · the document number, a hairline to the actions.
            The mono "CST/… · Rev 0" line and the ghost / outline / filled mix
            of buttons were the two things that read as a different app. */}
        {/* ONE ROW (user 2026-11-28, screenshot 4423: "two rows only"): the band holds the
            photo, the number, SMP · Style and the Fill from group, so its gaps are 16px, the
            hairline may shrink to nothing, and SMP's long "code · customer" ends in "…". */}
        <div data-focus-region="header" className="flex w-full flex-wrap items-baseline gap-x-4 gap-y-2 max-md:gap-x-2">
          <Button variant="ghost" size="sm" onClick={closeEditor} aria-label="Back to list" className="h-10 w-10 shrink-0 px-0 text-lg md:hidden">
            ←
          </Button>
          {/* THE DESKTOP BACK, ON EVERY COSTING PAGE (user 2026-10-23, screenshot
              100852: "ella costing page layum … ulla pona back button venum"),
              as the main Costing editor has had since 2026-10-21. The app's own
              BackLink — reads "← Back", asks before discarding unsaved work. */}
          <BackLink onBack={closeEditor} label="Costing" className="max-md:hidden" />
          {/* THE PHOTO IS THE FILES BUTTON (user 2026-11-28: "why the file is there in one
              section and the photo somewhere — think logically"). Files holds the style's
              photos and report-print pictures, so the cover photo and the Files control are
              one thing: the "Print on reports" picture with a count badge, first in the band
              beside the number it names. A click opens the Files panel (add, cover, print,
              enlarge). No picture yet: an image placeholder with "+". */}
          {header.style_id ? (
            <button
              type="button"
              onClick={() => setFilesOpen(true)}
              aria-label={`Photos and files of this style: ${styleFiles.length}`}
              title={styleFiles.length ? "Photos and files" : "Add a photo or file"}
              className="relative size-11 shrink-0 self-center rounded-lg border border-border bg-surface hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {coverUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={coverUrl} alt="" onError={coverSigned.onBroken} className="size-full rounded-[7px] object-cover" />
              ) : (
                <ImageIcon aria-hidden className="m-auto size-5 text-muted-foreground" />
              )}
              <span className="absolute -right-1.5 -top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-primary px-1 text-[11px] font-bold text-white ring-2 ring-surface">
                {styleFiles.length || "+"}
              </span>
            </button>
          ) : null}
          <div className="flex min-w-0 shrink-0 items-baseline gap-2 max-md:shrink max-md:flex-wrap">
            <span className="text-[10.5px] font-semibold uppercase tracking-[.08em] text-muted-foreground">
              {revisingFrom ? "Revise Sample Costing" : !editable ? "View Sample Costing" : editId ? "Edit Sample Costing" : "New Sample Costing"}
            </span>
            <span className="text-sm font-semibold text-foreground">{meta.code ?? preview ?? "—"}</span>
            <span className="text-xs text-muted-foreground">
              {revisionPick ? <span className="inline-block w-28 align-baseline">{revisionPick}</span> : revisionShort(meta.version)}
              {/* Said while it is true, so Save's new Rev is no surprise. */}
              {counterOffer && dirty ? ` → saves as ${revisionShort(meta.version + 1)}` : null}
            </span>
            {/* No "New revision" pill (client spec 2026-10-12 §7: no extra
                status labels or revision flags) — the label above already
                says "Revise Sample Costing" and the Rev number. */}
            {!revisingFrom && editId ? (
              <StatusPill tone={statusTone(meta.isDraft ? "draft" : meta.status)}>{meta.isDraft ? "Draft" : STATUS_LABEL[meta.status]}</StatusPill>
            ) : null}
          </div>
          {/* The SMP · style · customer · season line stood here and was removed
              (user 2026-10-15) — the editor's own sections already name them.
              SMP Number and Style came back to the band as FIELDS (2026-11-28). */}
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
            {samplePickers}
          </div>
          <div aria-hidden className="h-px min-w-0 flex-1 self-center bg-border" />
          {/* THE BUTTON PLAN (user 2026-10-09): More and the ONE next step,
              filled — at 36px like every header. Copy from and Compare are
              now-and-then actions, folded under More. REPORTS AND SUBMIT ARE ON
              THE LIST (user 2026-10-14): the card's Reports and Send icons, so a
              saved costing is sent without opening it again. The way back is
              the ← text link at the start of this band. */}
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {/* NO "MORE ▾" — EACH ACTION IS ITS OWN BUTTON (user 2026-11-27: "that More
                option — instead give Copy, no more More… in right top"). The menu held
                at most what applies to this sheet, so each is drawn only when it does:
                a new sheet shows Copy from… alone. Outline, so the one filled next
                step (below) still reads as the step. */}
            {/* FILL FROM — THE TWO WAYS TO START THIS SHEET, AS ONE GROUP (user 2026-11-28,
                artifact "Costing Header Placement", option A): the buyer's tech pack, read
                by the AI, or another costing's structure. Two real buttons, no ▾ menu
                (user 2026-11-27: no "More…"). Each shows only where it applies. */}
            {/* NO TRAY (user 2026-12-01, option E): the grey box and its wide-screen-only
                "Fill from" label were a third frame around two buttons. The button words
                already say where the data comes from. */}
            {sheetAiAction || (editable && copyCandidates.length) ? (
              <div role="group" aria-label="Fill this costing from" className="flex items-center gap-2">
                {sheetAiAction}
                {editable && copyCandidates.length ? (
                  <Button variant="outline" onClick={() => setCopyOpen(true)}>
                    <Copy />
                    Copy from
                  </Button>
                ) : null}
              </div>
            ) : null}
            {revisions.length > 1 && editId ? (
              <Button variant="outline" onClick={() => openCompare(revisions.find((r) => r.id !== editId)!.id)}>
                <GitCompare />
                Compare
              </Button>
            ) : null}
            {/* 0725: a counter-offer is a new Rev; the buyer's "no" is an answer, not a step. */}
            {decideNow ? (
              <>
                <Button variant="outline" onClick={revise} disabled={opening}>
                  <RotateCcw />
                  {opening ? "Opening…" : "Raise Revise"}
                </Button>
                <Button variant="outline" onClick={() => setDecision("rejected")}>
                  <X />
                  Customer Rejected
                </Button>
              </>
            ) : null}
            {/* THE ONE FILLED NEXT STEP (button plan Rule 2). Under Progress: the
                buyer's yes. Approved / Rejected: Revise (0725 — the costing's own,
                no Sample Revision, no MD). */}
            {decideNow ? <Button onClick={() => setDecision("approved")}>Customer Approved</Button> : null}
            {(meta.status === "approved" || meta.status === "rejected") && !revisingFrom && !revOf && perms.canEdit ? (
              <Button onClick={revise} disabled={opening}>
                {opening ? "Opening…" : "Raise Revise"}
              </Button>
            ) : null}
          </div>
        </div>

        {/* NO "PROPOSED COSTING OF SAMPLE REVISION … SEND IT TO THE MD" BANNER
            (user 2026-10-14: "remove this, there is no approval, just the status
            updated as approved"). 0729 closed costing revisions; a costing's
            next Rev is its own Revise, decided by the buyer. */}
        {decision && editId ? (
          <CustomerDecisionSheet
            decision={decision}
            costingId={editId}
            costingLabel={costingLabel}
            onClose={() => setDecision(null)}
            onDone={() => {
              setDecision(null);
              router.refresh();
              openById(editId);
            }}
          />
        ) : null}

        <MasterFullScreen
          ref={shellRef}
          mount="page"
          open
          dirty={dirty}
          onClose={closeEditor}
          modeLabel={null}
          sections={sections}
          // One section: the canvas is the whole costing, so there is no rail.
          railCollapsed
          locked={lockMessage ? { message: lockMessage } : false}
          footer={{
            status: dock,
            onCancel: closeEditor,
            onSave: () => submit(false),
            // ONE PLAIN "Save" (client spec 2026-10-12 §7, Costing · Grouping ·
            // Fabric Plan) — no "Save costing" / "Save Rev N", no Save as Draft.
            saveLabel: "Save",
            canSave: validity.canSave,
            // Submit is the next step once saved, so Save steps down (Rule 2).
            // Save names the first missing field and steers to it with a brief
            // ring (clean spec §4) — no counts, no progress bar.
            onBlockedSave: revealFirstProblem,
            // Saved and untouched: Submit stands where Save stood (user 2026-10-14).
            // 0725: Draft → Under Progress. The quote goes to the BUYER; no MD step.
            submit: null,
            // THE DRAFT OFFER LIVES IN THE BOTTOM BAR (user 2026-10-07), beside
            // the buttons that act on the whole sheet — not as a banner taking
            // the top of the canvas. LINKS, NOT BUTTONS (user 2026-10-09,
            // button plan Rule 5): a one-time notice drawn as two more buttons
            // read as part of the bar, and Discard sat beside Cancel. The bar
            // keeps the same three buttons on every visit.
            extra: formDraft.hasDraft ? (
              <span className="flex items-center gap-3 text-xs">
                <span className="text-warning">Unsaved changes from an earlier visit —</span>
                <button type="button" className="font-semibold text-primary hover:underline" onClick={formDraft.restore}>
                  Restore
                </button>
                <button type="button" className="font-semibold text-muted-foreground hover:text-foreground hover:underline" onClick={formDraft.discard}>
                  Discard
                </button>
              </span>
            ) : undefined,
            isPending,
          }}
        />

        {/* COPY FROM, ONE LIST (client 2026-11-30): the right-hand preview is gone. Each
            row is a card — the sample's photo, SMP No, Style, Customer — and a copy
            brings Others, CMT and Trims with their rates (`applyCopy`). */}
        <CopySourceChooser<CostingListRow, CostingRecord>
          open={copyOpen}
          onClose={() => setCopyOpen(false)}
          title="Copy from"
          intro="Brings Others, CMT operations and Trims, with their rates. Fabrics and grams stay this style's own."
          items={copyCandidates}
          getId={(r) => r.id}
          searchText={(r) => [r.style_name, r.customer_name, r.code, r.sample_no, r.enquiry_no]}
          searchPlaceholder="Search SMP No, style or customer…"
          filters={[
            ...(enquiry?.customer_name
              ? [{ key: "customer", label: "This customer", test: (r: CostingListRow) => r.customer_name === enquiry.customer_name }]
              : []),
            { key: "approved", label: "Approved", test: (r: CostingListRow) => r.status === "approved" },
          ]}
          renderRow={(r) => (
            <span className="flex min-w-0 items-center gap-3">
              <SampleThumb path={r.cover_path} label={r.style_name} />
              {/* THE ROW SELECTS ON CLICK, so `touch={false}`: a press-and-hold
                  meant to read a long style would reveal it and pick the row. */}
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-baseline gap-2">
                  <span className="shrink-0 font-mono text-xs font-semibold text-primary">{r.enquiry_no ?? "—"}</span>
                  <Truncated touch={false} text={r.style_name || "—"} className="block text-sm font-semibold text-foreground" />
                </span>
                <Truncated touch={false} text={r.customer_name || "—"} className="mt-0.5 block text-xs text-muted-foreground" />
              </span>
              {/* PROGRESS STATUS (client 2026-11-30): the word the costing list files it under. */}
              <SampleQueuePill state={COPY_STATE[costingTabOf(r)]}>{TAB_LABEL[costingTabOf(r)]}</SampleQueuePill>
            </span>
          )}
          loadPreview={async (id) => {
            const res = await loadSampleCosting(id);
            return res.ok ? { ok: true, data: res.record } : { ok: false, error: res.error };
          }}
          onCopy={(_, rec) => rec && copyFrom(rec)}
          copyLabel={(r) => `Copy ${r.style_name || r.code || "this costing"}`}
          loadingLabel="Getting its CMT operations, trims and other charges…"
          emptyHint="No other costing to copy from yet."
        />

        {/* READ TECH PACK — ITS OWN PANEL AND UPLOAD (2026-11-28), apart from Files. */}
        <SubDetailSheet open={readOpen} onClose={() => setReadOpen(false)} parent="costing" title={`Read tech pack · ${style?.name ?? "style"}`}>
            {editable && perms.canEdit ? (
              <section className="space-y-3" aria-label="Read tech pack">
                <p className="text-sm text-muted-foreground">
                  Upload the buyer&apos;s tech pack — a PDF, or a picture of its spec sheet. The AI fills blank grams, trims and
                  processes only; anything already typed stays, and nothing is saved until you press Save. This file is kept
                  apart from the style&apos;s Files.
                </p>
                <label
                  htmlFor="sc-read-upload"
                  className={cn(
                    "flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-primary/40 bg-surface px-4 py-6 text-center text-sm hover:border-primary",
                    readState.busy && "pointer-events-none opacity-60",
                  )}
                >
                  {readState.busy ? <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden /> : <Sparkles className="h-5 w-5 text-primary" aria-hidden />}
                  <span className="font-semibold text-foreground">
                    {readState.busy ? `Reading ${readState.file ?? "the tech pack"}… (up to a minute)` : "Choose tech pack to read"}
                  </span>
                  <span className="text-xs text-muted-foreground">PDF, JPG, PNG or WEBP · up to 20 MB</span>
                </label>
                <input
                  id="sc-read-upload"
                  type="file"
                  accept="application/pdf,image/jpeg,image/png,image/webp"
                  className="sr-only"
                  disabled={readState.busy}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void readTechPack(file);
                  }}
                />
                {readState.error ? <p className="text-sm text-danger">{readState.error}</p> : null}
                {readState.report ? (
                  <div className="space-y-2 text-sm">
                    {readState.file ? <p className="text-xs text-muted-foreground">From {readState.file}</p> : null}
                    {(
                      [
                        ["Check", readState.report.warnings, "text-danger"],
                        ["Filled", readState.report.filled, "text-success"],
                        ["Kept yours", readState.report.kept, "text-muted-foreground"],
                        ["Not matched", readState.report.unmatched, "text-warning"],
                        ["For reference", readState.report.info, "text-muted-foreground"],
                      ] as const
                    ).map(([title, lines, tone]) =>
                      lines.length ? (
                        <div key={title}>
                          <div className={`text-xs font-semibold uppercase tracking-wide ${tone}`}>
                            {title} · {lines.length}
                          </div>
                          <ul className="mt-1 space-y-0.5">
                            {lines.map((l) => (
                              <li key={l} className="text-foreground">
                                {l}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null,
                    )}
                  </div>
                ) : null}
              </section>
            ) : null}
        </SubDetailSheet>

        <SubDetailSheet open={filesOpen} onClose={() => setFilesOpen(false)} parent="costing" title={`Files · ${style?.name ?? "style"}`}>
          {/* Sample Entry's style files, edited here and saved as each change is made
              (`changeFiles`). `control` is the Add button, `tiles` the pictures with
              their ★ cover and Print on reports — one list behind both. */}
          <div className="space-y-3">
            <FileAttachments
              variant="control"
              label="Add file"
              rows={styleFiles}
              onChange={changeFiles}
              bucket="sample-docs"
              folder={`sample/${header.opportunity_id ?? "costing"}`}
              kinds={SAMPLE_FILE_KINDS}
              disabled={!editable || !perms.canEdit}
            />
            <FileAttachments
              variant="tiles"
              rows={styleFiles}
              onChange={changeFiles}
              bucket="sample-docs"
              folder={`sample/${header.opportunity_id ?? "costing"}`}
              kinds={SAMPLE_FILE_KINDS}
              primaryToggle
              printToggle
              disabled={!editable || !perms.canEdit}
            />
            {styleFiles.length === 0 ? <p className="text-sm text-muted-foreground">No files on this style yet.</p> : null}
          </div>
        </SubDetailSheet>
        <SubDetailSheet open={compareOpen} onClose={() => setCompareOpen(false)} parent="costing" grid title="Compare revisions">
          <div className="space-y-3">
            <Field label="Compare with" w="term" htmlFor="sc-cmp">
              <Select id="sc-cmp" value={compare?.id ?? ""} onChange={(e) => openCompare(e.target.value)}>
                {revisions
                  .filter((r) => r.id !== editId)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {revisionLabel(r.version)}
                    </option>
                  ))}
              </Select>
            </Field>
            {compare ? (
              <DataTable
                columns={compareColumns}
                rows={compareRows}
                compact
                paginate={false}
                getKey={(r) => r.key}
                empty="No figure differs between these two revisions."
              />
            ) : (
              <p className="text-xs text-muted-foreground">Loading the other revision…</p>
            )}
          </div>
        </SubDetailSheet>
      </div>
    );
  }

  return (
    /* THE SAMPLE ENTRY HEADER, TABLE ONLY, NO "NEW" BUTTON (user 2026-11-28,
       screenshot 4421). The brand band holds Back and the status switch; the
       card view toggle is gone, and a costing is started from its sample's row
       (a Pending row with no sheet opens a new costing), so the header carries
       no "New Sample Costing". */
    <ListBand
      title="Costing"
      status={
        <ToggleGroup<CostingTab>
          label={`Status: ${TAB_LABEL[tab]}`}
          value={tab}
          onChange={pickTab}
          options={COSTING_TABS.map((t) => ({ value: t.value, label: t.label, icon: t.icon, count: tabCounts[t.value] }))}
        />
      }
      toolbar={
        <FilterBar
          search={query}
          onSearch={setQuery}
          searchPlaceholder="Search Costing No, SMP Number, customer or style…"
          searchWide
          activeCount={facets.activeCount}
          onReset={facets.activeCount ? facets.reset : undefined}
          panel={facets.panel}
        />
      }
    >
      {listDecision ? (
        <CustomerDecisionSheet
          decision={listDecision.decision}
          costingId={listDecision.id}
          costingLabel={listDecision.label}
          onClose={() => setListDecision(null)}
          onDone={() => {
            setListDecision(null);
            router.refresh();
          }}
        />
      ) : null}
      <SampleCards<CostingListRow>
        rows={filtered}
        /* THE BUYER'S ANSWERED PILES ARE A TABLE (as PD Request's Updated): an
           Approved or Rejected costing is looked up, not worked, so the open
           piles keep their cards and these two read as a register. */
        table={{ title: "Costing No", subtitle: "SMP · Customer · Style" }}
        /* THE SAMPLE'S PICTURE, FIRST COLUMN (client 2026-11-30): the style's
           ★ cover — uploaded, or cut from the tech pack on Sample Entry. */
        thumb={{ header: "Sample", cell: (r) => <SampleThumb path={r.cover_path} label={r.style_name} /> }}
        view="list"
        getKey={(r) => r.id}
        title={(r) => <span className="font-mono">{r.awaiting ? (r.enquiry_no ?? "—") : (r.code ?? "—")}</span>}
        subtitle={(r) => (
          <span>{[r.awaiting ? null : r.enquiry_no, r.customer_name, r.style_name].filter(Boolean).join(" · ") || "—"}</span>
        )}
        state={(r): SampleCardState =>
          // status-tone: exempt -- maps a costing TAB to a queue CARD state, not to a tone
          ({ pending: "pending", progress: "pending", rejected: "neutral", draft: "draft", approved: "updated" } as const)[costingTabOf(r)]
        }
        /* THE PILL SAYS THE TAB THE CARD IS IN (user 2026-10-14: "draft na draft
           la … pending na pending … updated na updated"). It read the sheet's
           approval stage, so a saved-not-sent sheet said "Draft" under Pending
           and a sample with no sheet said "Not costed". One word, one answer. */
        pillText={(r) => TAB_LABEL[costingTabOf(r)]}
        /* THE COSTING PAGE'S CARD (user 2026-10-23): the same build as Costing's,
           from costing-card.tsx — each word once, five icon actions. */
        renderCard={(r) => {
          const label = `${r.code ?? "Costing"} · ${revisionShort(r.version)}`;
          return (
            <CostingQueueCard
              r={r}
              live={costingTabOf(r) === "progress"}
              shared={cardShared}
              canCreate={perms.canCreate}
              canEdit={perms.canEdit}
              canDelete={perms.canDelete}
              isPending={isPending}
              onStart={() => startCostingFor(r)}
              onOpen={() => openById(r.id)}
              onDecide={(decision) => setListDecision({ id: r.id, label, decision })}
              onReports={() => router.push(`/sales/sample-costing/${r.id}/reports`)}
              onRevise={() => reviseNow(r.id)}
              onDelete={() => del(r)}
            />
          );
        }}
        /* NO QUOTED · MARGIN · DATE ON THE LIST (client 2026-11-28): the three
           figures came off the cards and the register table alike. The sheet
           itself still shows its price and margin. */
        stats={() => []}
        onOpen={(r) => (r.awaiting ? perms.canCreate && startCostingFor(r) : openById(r.id))}
        /* NO "Created …" LINE, AND THE ACTIONS ARE ICONS (user 2026-10-15,
           screenshot 3542: "the date is in two times … no need, remove it;
           report, revise, delete icon in single row"). The card's Date figure
           already dates it, and with the words gone Reports · Raise Revise ·
           Delete fit one footer row instead of wrapping onto a second. */
        iconActions
        canDelete={perms.canDelete}
        /* A LOCKED COSTING KEEPS ITS PENCIL AND BIN, GREYED, SAYING WHY (AGENTS
           "Row actions"). Only a sample with no sheet yet has nothing to delete;
           the server deletes a Draft only (`isDeletableStatus`), so the bin says
           that rather than offering a click the action refuses. */
        canDeleteRow={(r) => !r.awaiting}
        deleteDisabledReason={(r) =>
          r.awaiting || isDeletableStatus(r.status) ? null : `${STATUS_LABEL[r.status]} — only a Draft or Under Progress costing can be deleted; revise it instead.`
        }
        editDisabledReason={(r) => (r.awaiting ? null : lockReason(r))}
        onDelete={del}
        /* THE BUYER'S ANSWER FROM THE CARD (user 2026-10-16, screenshot 3570:
           "approval, rejected icon option in under progress"). The same two
           decisions as the open costing's Customer Approved / Customer Rejected,
           through the same sheet (it asks for the buyer's remark), on the card
           the answer is about. Under Progress only — the server takes a
           decision on a `submitted` costing and nothing else. Greyed with the
           reason for someone who cannot edit (AGENTS "Row actions"). */
        actions={(r) => {
          if (r.awaiting || costingTabOf(r) !== "progress") return null;
          const label = `${r.code ?? "Costing"} · ${revisionShort(r.version)}`;
          const why = perms.canEdit ? null : "needs the edit permission";
          return (
            <>
              <RowIconAction
                label="Customer Approved"
                name={r.code}
                icon={Check}
                className="text-success"
                onClick={() => setListDecision({ id: r.id, label, decision: "approved" })}
                disabledReason={why && `Customer Approved — ${why}`}
              />
              <RowIconAction
                label="Customer Rejected"
                name={r.code}
                icon={X}
                className="text-danger"
                onClick={() => setListDecision({ id: r.id, label, decision: "rejected" })}
                disabledReason={why && `Customer Rejected — ${why}`}
              />
            </>
          );
        }}
        onReports={(r) => router.push(`/sales/sample-costing/${r.id}/reports`)}
        canReportsRow={(r) => !r.awaiting}
        /* RAISE REVISE ON AN UNDER PROGRESS CARD (user 2026-10-14) — the card's
           action slot, opening the Quotation report already revising. */
        onSend={(r) => reviseNow(r.id)}
        canSendRow={(r) => perms.canEdit && !r.awaiting && costingTabOf(r) === "progress"}
        sendLabel={opening ? "Opening…" : "Raise Revise"}
        cardSendLabel={opening ? "Opening…" : "Raise Revise"}
        sendIcon={RotateCcw}
        isPending={isPending}
        empty={
          !current.length
            ? "No sample costings yet. A costing starts from its sample's row under Pending."
            : filtered.length === 0 && searched.length
              ? `Nothing is ${TAB_LABEL[tab]} — the counts above show which tab the costings are in.`
              : "No costings match the search or filters."
        }
      />
    </ListBand>
  );
}
