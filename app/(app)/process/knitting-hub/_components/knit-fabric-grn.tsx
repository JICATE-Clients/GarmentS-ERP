"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { FilterPill, type FilterPillOption } from "@/components/ui/filter-pill";
import { AlertTriangle, CalendarDays, FileText, Layers, LayoutGrid, Lock, PackageCheck, Store, Tag, User } from "lucide-react";
import { Toggle } from "@/components/ui/toggle";
import { Field, FieldRow, FIELD_WIDTH_CSS } from "@/components/ui/field";
import { Truncated } from "@/components/ui/truncated";
import { DocRefHeader } from "@/components/ui/doc-ref-header";
import { useToast } from "@/components/ui/toast";
import { ChildGrid, type ChildGridColumn } from "@/components/masters/child-grid";
import { DENSE, DOC_BOTTOM_BAR, DOC_FRAME, DocRemarksLine, GRID_HEAD } from "@/components/purchase/doc-surface";
import { fmtNumber } from "@/lib/format";
import { DATE_PRESETS, decodeDateFilter, encodeDateFilter, matchesCreatedDate } from "@/lib/date-filter";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { dupFieldProps } from "@/lib/masters/use-duplicate-check";
import { knitBalance, knitGainProblem } from "@/lib/production/knit-gain";
import { closeGate } from "@/lib/production/knit-close-gate";
import { editKnittingReceipt, receiveKnittingGrn } from "@/lib/production/knitting-actions";
import type { KnitReceiptEdit, KnitReceiptEditLine } from "@/lib/production/knitting-service";
import type { KnitGrnFabricInput, KnitQcAction, KnitQcStatus } from "@/lib/production/knitting-qc-types";
import type { SheetOrigin } from "@/components/ui/sheet";
import { KnitBinSplitSheet, knitBinSummary } from "@/components/process/knit-bin-split";
import { KnitQcFailedSheet } from "@/components/process/knit-qc-failed";
import { knitBinRowsFrom, knitBinsProblem, type KnitBinValue } from "@/lib/production/knit-bin-split";
import {
  KNIT_GROUP_TYPE_LABELS,
  WIDTH_FORM_LABELS,
  knitAnalysis,
  type KnitOrderType,
  type KnittingOrder,
  type KnittingOrderListRow,
} from "@/lib/production/knitting-types";
import type { BinOption, StoreOption } from "@/lib/stores/production-dc-service";
import { NO_RE_LABEL, reInfoLabel, reInfosOf } from "./knitting-orders-list";

/** What the keeper types on one fabric line, keyed by the KO fabric line id. */
type Typed = {
  rolls: string;
  weight: string;
  dia: string | null;
  storeId: string | null;
  binId: string;
  lot: string;
  /** 0882 — QC per line (default Passed), a Failed line's Rejection / Replacement, and a bin split. */
  qc?: KnitQcStatus;
  qcAction?: KnitQcAction | null;
  qcReason?: string;
  bins?: KnitBinValue[];
  /** 0923 — FLAT KNIT: pieces and kg per size, keyed by size id ("_" = a trim with no size). */
  sizes?: Record<string, { pcs: string; kg: string }>;
};

/** 0923 — a flat-knit line's size rows: the BOM's sizes, or one unsized row when it has none. */
type FlatSize = { key: string; size_id: string | null; size_name: string; planned_pcs: number | null };

type Row = {
  key: string;
  fabric: string;
  /** The RE this line is knitted for, and its buyer — one inline chip, never a second line. */
  reNo: string | null;
  buyer: string | null;
  /** The KO line's programme, read-only. Gauge and Loop Length are NOT carried here (client
      2026-11-20): they belong to the Knitting Order programme, not to what was received. */
  finDia: string | null;
  form: string | null;
  /** FLAT KNIT (client 2026-11-20) — collars, cuffs and trims: no diameter, and received in PIECES
      AND KG, size by size (0923). The line's Weight is the sum of its size rows; Rolls are not asked. */
  flat: boolean;
  /** 0923 — the size rows a flat line opens with, and what is typed on them. */
  flatSizes: FlatSize[];
  sizes: Record<string, { pcs: string; kg: string }>;
  /** Σ pieces over the size rows (flat lines only). */
  pieces: number;
  /** 0881 — the line's programme and what earlier receipts already brought, for Gain / To come. */
  programmed: number;
  receivedBefore: number;
  /** Past programme + the allowed gain % — holds the cursor on Weight and keeps Save off. */
  gainError: string | null;
  /** EDIT (0892): a line posted with a QC decision or a bin split is carried as posted — why. */
  held: string | null;
  rolls: string;
  weight: string;
  dia: string;
  /** The KO line's knit dia — shown beside the box once the received dia differs from it (QA 2026-11-19). */
  plannedDia: string;
  storeId: string;
  binId: string;
  lot: string;
  /** 0882 — Passed: stock into the bin(s); Pending: no stock until Knitting ▸ Pending QC; Failed: a DC back. */
  qc: KnitQcStatus;
  qcAction: KnitQcAction | null;
  qcReason: string;
  /** More than one = a bin split (KnitBinSplitSheet); one bin lives on `binId`. */
  bins: KnitBinValue[];
};

const BASE = "/process/knitting-receipts/new";
/** The Bin box's "+ Split…" entry — an action, never stored. */
const SPLIT = "__split__";

/**
 * THE ORDER FILTERS (client 2026-11-19) — Knitter → Group Type → Order Type → Category → Buyer, each
 * narrowing the next and all of them the Knitting Orders offered. Options are only what the
 * knitter's open orders actually hold; an upstream change clears a downstream value it put out of
 * scope. Knitter is the header's own field (it is saved); these four only find orders.
 */
/*
 * THE FILTER ROW, 2026-11-21 (client spec "Updated Filter Toolbar"):
 *   * GROUP TYPE AND ORDER TYPE ARE ONE PILL — "Order / Group Type". They were two pills over one
 *     fact: the group is DERIVED from the order types (knitting-service: RE → Bulk, Sample → Sample,
 *     IWO only → General), so every Group choice had exactly one Order Type twin. One pill, worded
 *     with both names ("Bulk · RE").
 *   * RE NO IS ITS OWN PILL, and the Knitting Orders pill (now "KO No") lists KO numbers only — an
 *     RE is found on the RE pill, a KO on the KO pill. Typing an RE in the KO search still finds its
 *     orders (`searchOnly`).
 *   * ORDER DATE — the KO's order date: Today … Last Month, or a custom From – To (lib/date-filter,
 *     the same presets as every Created Date filter).
 * The chain runs in the PILL ROW's order (QA 2026-11-19 — a facet never narrows one LEFT of it):
 * Type → Buyer → RE No → Order Date → Category; KO No reads all of them.
 */
type FacetKey = "type" | "buyer" | "re" | "date" | "category";
type Facets = Record<FacetKey, string>;
const FACET_ORDER: FacetKey[] = ["type", "buyer", "re", "date", "category"];
const NO_FACETS: Facets = { type: "", buyer: "", re: "", date: "", category: "" };
const TYPE_ORDER: KnitOrderType[] = ["re", "sample", "iwo"];
/** The merged pill's words: the group it means, and the order type it is. */
const TYPE_GROUP_LABEL: Record<KnitOrderType, string> = {
  re: `${KNIT_GROUP_TYPE_LABELS.bulk} · RE`,
  sample: `${KNIT_GROUP_TYPE_LABELS.sample} · SIW`,
  iwo: `${KNIT_GROUP_TYPE_LABELS.general} · IWO`,
};
const facetMatches = (o: KnittingOrderListRow, k: FacetKey, v: string) =>
  !v ||
  (k === "type"
    ? o.order_types.includes(v as KnitOrderType)
    : k === "re"
      ? o.re_details.some((d) => d.re_no === v)
      : k === "date"
        ? matchesCreatedDate(o.order_date, v)
        : k === "category"
          ? o.categories.some((c) => c.id === v)
          : o.buyer_names.includes(v));
/** The options facet `i` offers: what the orders passing every facet ABOVE it hold. */
function facetOptions(pool: KnittingOrderListRow[], f: Facets, i: number): [string, string][] {
  const k = FACET_ORDER[i];
  const scope = pool.filter((o) => FACET_ORDER.slice(0, i).every((u) => facetMatches(o, u, f[u])));
  if (k === "type") return TYPE_ORDER.filter((t) => scope.some((o) => o.order_types.includes(t))).map((t) => [t, TYPE_GROUP_LABEL[t]]);
  if (k === "re") return [...new Set(scope.flatMap((o) => o.re_details.map((d) => d.re_no)))].sort((a, b) => a.localeCompare(b)).map((r) => [r, r]);
  // Presets that leave at least one order, and Custom always (its window is typed after).
  if (k === "date") return DATE_PRESETS.filter((p) => p.value === "custom" || scope.some((o) => matchesCreatedDate(o.order_date, p.value))).map((p) => [p.value, p.label]);
  if (k === "category") return [...new Map(scope.flatMap((o) => o.categories.map((c) => [c.id, c.name] as const))).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  return [...new Set(scope.flatMap((o) => o.buyer_names))].sort((a, b) => a.localeCompare(b)).map((b) => [b, b]);
}
const n = (s: string) => {
  const v = Number(s);
  return s.trim() && Number.isFinite(v) ? v : 0;
};
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/**
 * EDIT (0892 on 0882): the receipt's stored rows per KO line, and whether the line is HELD — carried
 * to the re-post exactly as posted (QC status / action / reason, bin split) because this screen has
 * no QC or bin-split controls of its own. A held line never comes back as "passed, one bin": 0882's
 * knitting_receipt_post defaults an absent qc_status to passed, so dropping it would silently undo a
 * QC decision. Only a plain line — one row, passed, at most one bin — is re-typed here.
 */
function editLineGroups(lines: readonly KnitReceiptEditLine[]): Map<string, { rows: KnitReceiptEditLine[]; held: string | null }> {
  const out = new Map<string, { rows: KnitReceiptEditLine[]; held: string | null }>();
  for (const l of lines) {
    const g = out.get(l.knit_fabric_id) ?? { rows: [], held: null };
    g.rows.push(l);
    out.set(l.knit_fabric_id, g);
  }
  for (const g of out.values()) {
    const qc = g.rows.find((r) => r.qc_status !== "passed")?.qc_status;
    g.held =
      qc === "failed"
        ? "QC failed — kept as posted"
        : qc === "pending"
          ? "QC pending — decide it on Pending QC; kept as posted"
          : g.rows.some((r) => r.bins.length > 1)
            ? "Split across bins — kept as posted"
            : g.rows.some((r) => r.sizes.length > 0)
            ? "Pieces by size — kept as posted"
            : g.rows.length > 1
              ? "Posted as several lines — kept as posted"
              : null;
  }
  return out;
}

/** A stored row as knitting_receipt_post takes it back — every 0882 field as it was. */
const asPosted = (l: KnitReceiptEditLine): KnitGrnFabricInput => ({
  knit_fabric_id: l.knit_fabric_id,
  rolls: l.rolls,
  net_kg: l.net_kg,
  gross_kg: l.gross_kg,
  received_dia: l.received_dia,
  store_id: l.store_id,
  bin_id: l.bin_id,
  lot_no: l.lot_no,
  bins: l.bins,
  qc_status: l.qc_status,
  qc_action: l.qc_action,
  qc_reason: l.qc_reason,
  // 0923 — a flat-knit line goes back with its pieces and size rows exactly as posted.
  sizes: l.sizes,
  pieces: l.sizes.length ? null : l.pieces,
});

/**
 * PROCESS ▸ KNITTING ▸ FABRIC RECEIPTS ▸ New — MULTI-ORDER FABRIC GRN (Session 3, 0846).
 *
 * One knitter's DC often brings rolls for SEVERAL Knitting Orders. The header is the GRN —
 * Knitter, the Knitting Orders on it (multi-select, that knitter's open ones), Category,
 * GRN Date, Knitter DC No / Date, Vehicle — and under it one block per order: its live process
 * loss and its fabric lines. Gross and Net are ONE "Weight (kg)" (saved as net kg).
 *
 * CLOSE & COMPLETION, ticked, closes every order on the GRN as it saves — whatever balance is
 * still at the knitter is written off with the reason given (asked only when something is left).
 * Post and close are one database call (`knitting_grn_post`): a close that fails saves nothing.
 *
 * The chosen orders live in the URL (?orders=a,b — ?order=a from a Knitting Order link still
 * works), so the server loads each one; everything typed is keyed by fabric line and survives
 * adding or removing an order.
 */
export function KnitFabricGrn({
  orders,
  waiting,
  docs,
  stores,
  bins,
  canEdit,
  today,
  maxGainPct,
  edit,
}: {
  /** Knitting Orders whose yarn is out and that are not closed. */
  orders: KnittingOrderListRow[];
  /** Issued orders still waiting for their yarn — named, so an empty list explains itself. */
  waiting: KnittingOrderListRow[];
  /** The chosen orders, loaded in full. */
  docs: KnittingOrder[];
  stores: StoreOption[];
  bins: BinOption[];
  canEdit: boolean;
  today: string;
  /** Administration ▸ System ▸ Master Rules — Max Allowed Fabric Gain % (0881, default 3). */
  maxGainPct: number;
  /**
   * EDIT A POSTED FABRIC RECEIPT (0884, D2) — the same screen, filled from the receipt, for its one
   * order: no order picking, no Close & Completion. `block` is `knitting_receipt_edit_block`'s
   * sentence — set, the screen is read-only and says why. `shared`: other orders' receipts hang on
   * the same GRN, so its date / Knitter DC / vehicle are read-only (the SQL keeps them too).
   */
  edit?: KnitReceiptEdit & { block: string | null };
}) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, start] = useTransition();

  const [vendorId, setVendorId] = useState(docs[0]?.vendor_id ?? "");
  const [facets, setFacets] = useState<Facets>(NO_FACETS);
  const [date, setDate] = useState(edit?.receipt_date ?? today);
  const [dcNo, setDcNo] = useState(edit?.vendor_dc_no ?? "");
  // Defaults to today (client 2026-11-19) — the DC usually comes the day it is received.
  const [dcDate, setDcDate] = useState(edit ? (edit.vendor_dc_date ?? "") : today);
  const [vehicle, setVehicle] = useState(edit?.vehicle_no ?? "");
  const [notes, setNotes] = useState(edit?.notes ?? "");
  /** EDIT: the receipt's rows per KO line, and which lines are held as posted (QC / bin split). */
  const editGroups = editLineGroups(edit?.lines ?? []);
  const [typed, setTyped] = useState<Record<string, Typed>>(() =>
    Object.fromEntries(
      [...editGroups].map(([kfId, g]) => {
        const l = g.rows[0];
        const kg = r3(g.rows.reduce((t, x) => t + x.net_kg, 0));
        const rolls = g.rows.every((x) => x.rolls == null) ? null : g.rows.reduce((t, x) => t + (x.rolls ?? 0), 0);
        return [
          kfId,
          {
            rolls: rolls == null ? "" : String(rolls),
            weight: String(kg),
            dia: l.received_dia ?? "",
            storeId: l.store_id,
            // A one-bin line saved through the split table has its bin there, not on bin_id.
            binId: l.bin_id ?? l.bins[0]?.bin_id ?? "",
            lot: l.lot_no ?? "",
            // 0923 — a posted flat-knit line shows its size rows as posted (held, read-only).
            sizes: Object.fromEntries(
              g.rows.flatMap((x) => x.sizes).map((z) => [z.size_id ?? "_", { pcs: String(z.pieces), kg: String(z.net_kg) }]),
            ),
          },
        ];
      }),
    ),
  );
  /** The edit as it opened — `dirty` is a change from it, not "anything filled". */
  const [editStart] = useState(() => (edit ? JSON.stringify([typed, date, dcNo, dcDate, vehicle, notes]) : ""));
  /** What THIS receipt holds per KO line — taken out of "received before" while it is re-typed. */
  const editKgOf = new Map([...editGroups].map(([kfId, g]) => [kfId, r3(g.rows.reduce((t, x) => t + x.net_kg, 0))] as const));
  const editLocked = !!edit?.block;
  const headerShared = !!edit?.shared;
  const [closeAll, setCloseAll] = useState(false);
  const [reason, setReason] = useState("");
  /** 0882 sub-sheets: the line whose QC is being failed, and the line being split across bins. */
  const [failFor, setFailFor] = useState<string | null>(null);
  const [splitFor, setSplitFor] = useState<{ key: string; origin: SheetOrigin; value: KnitBinValue[] } | null>(null);
  const [sheetSeq, setSheetSeq] = useState(0);

  // Receive into a holding store, never Processing (the knitter's side) or Transit.
  const holdStores = stores.filter((s) => s.store_type !== "processing" && s.store_type !== "transit");
  const defaultStore = holdStores.find((s) => s.store_type === "material")?.id ?? holdStores[0]?.id ?? "";

  // ---- header options ----------------------------------------------------------------------
  const knitters = [...new Map(orders.flatMap((o) => (o.vendor_id ? [[o.vendor_id, o.vendor_name ?? "—"] as const] : []))).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const ofKnitter = orders.filter((o) => o.vendor_id === vendorId);
  const categoryId = facets.category;
  const chosenIds = docs.map((d) => d.id);
  // The filters narrow the orders offered; an order already chosen is never filtered away.
  const orderOptions = ofKnitter
    .filter((o) => FACET_ORDER.every((k) => facetMatches(o, k, facets[k])) || chosenIds.includes(o.id))
    // KO NO ONLY (client 2026-11-21: RE No has its own pill). The old "KO · RE · Buyer · Category"
    // line stays as the SEARCH text, so typing an RE or buyer in the KO search still finds the order.
    .map((o) => {
      const res = reInfosOf(o).map(reInfoLabel);
      const search = [o.code ?? "(no number)", ...res, o.iwo_code, !res.length && !o.iwo_code ? NO_RE_LABEL : null].filter(Boolean).join(" · ");
      return { id: o.id, label: o.code ?? "(no number)", search };
    });
  const setFacet = (k: FacetKey, v: string) =>
    setFacets((cur) => {
      const next = { ...cur, [k]: v };
      // A downstream value the new choice put out of scope is cleared — only when it really is.
      for (let i = FACET_ORDER.indexOf(k) + 1; i < FACET_ORDER.length; i++) {
        const d = FACET_ORDER[i];
        // A date is a window, not a value from a list — narrowing above it never puts it "out of scope".
        if (d === "date") continue;
        if (next[d] && !facetOptions(ofKnitter, next, i).some(([id]) => id === next[d])) next[d] = "";
      }
      return next;
    });

  /* THE KNITTING ORDER'S PILL ROW (user 2026-11-19, screenshots 4263 → 4264: "like knitting order
     detail section and filter"). Same FilterPill row, families and colours as the Knitting Order
     header. Knitter leads here, not trails: a GRN is ONE knitter's DC, and it scopes every order
     offered. A choice's count is the knitter's orders it would leave under the pills before it. */
  const facetPill = (k: FacetKey): FilterPillOption[] => {
    const i = FACET_ORDER.indexOf(k);
    const scope = ofKnitter.filter((o) => FACET_ORDER.slice(0, i).every((u) => facetMatches(o, u, facets[u])));
    return facetOptions(ofKnitter, facets, i).map(([value, label]) => ({
      value,
      label,
      count: scope.filter((o) => facetMatches(o, k, value)).length,
    }));
  };
  const facetScope = (k: FacetKey) => {
    const i = FACET_ORDER.indexOf(k);
    return ofKnitter.filter((o) => FACET_ORDER.slice(0, i).every((u) => facetMatches(o, u, facets[u]))).length;
  };
  const knitterPill: FilterPillOption[] = knitters.map(([value, label]) => ({
    value,
    label,
    count: orders.filter((o) => o.vendor_id === value).length,
  }));
  // An edit's knitter may have no other open order — still name it on the pill.
  if (vendorId && !knitterPill.some((k) => k.value === vendorId) && docs[0]?.vendor_name)
    knitterPill.push({ value: vendorId, label: docs[0].vendor_name });
  const orderPill: FilterPillOption[] = orderOptions.map((o) => ({ value: o.id, label: o.label, searchOnly: o.search }));
  // The Order Date pill shows the PRESET; the stored value is lib/date-filter's encoding ("custom:from:to").
  const dateParts = decodeDateFilter(facets.date);
  const setOrderDateRange = (from: string, to: string) => setFacet("date", encodeDateFilter({ preset: "custom", from, to }));
  if (edit) for (const d of docs) if (!orderPill.some((o) => o.value === d.id)) orderPill.push({ value: d.id, label: d.code ?? "(no number)" });

  /* THE ORDER RAIL — one Knitting Order on screen at a time, as the Knitting Order's RE rail. What is
     typed is keyed by fabric line, so a folded order keeps its weights and Save still posts them all. */
  const [openKo, setOpenKo] = useState<string | null>(null);
  const shownKo = openKo && chosenIds.includes(openKo) ? openKo : (chosenIds[0] ?? null);

  const pickOrders = (ids: string[]) => router.replace(ids.length ? `${BASE}?orders=${ids.join(",")}` : BASE, { scroll: false });
  const pickKnitter = (v: string) => {
    setVendorId(v);
    setFacets(NO_FACETS);
    // A new knitter is a new DC: nothing typed against the last one's lines carries over.
    setTyped({});
    setCloseAll(false);
    setReason("");
    if (docs.length) pickOrders([]);
  };

  // ---- rows: one block per chosen order, its fabrics narrowed by the Category ---------------
  const rowOf = (f: KnittingOrder["fabrics"][number], buyerOf: Map<string, string | null>): Row => {
    const t = typed[f.id];
    // In an edit, the receipt being re-typed is not "before" — its own kg come out (0884).
    const before = r3(Math.max(0, f.received_kg - (editKgOf.get(f.id) ?? 0)));
    const held = editGroups.get(f.id)?.held ?? null;
    const flat = f.fabric_structure === "flat_knit";
    const flatSizes: FlatSize[] = !flat
      ? []
      : f.flat_sizes?.length
        ? f.flat_sizes.map((z) => ({ key: z.size_id, size_id: z.size_id, size_name: z.size_name, planned_pcs: z.planned_pcs }))
        : [{ key: "_", size_id: null, size_name: "All sizes", planned_pcs: null }];
    const sizes = t?.sizes ?? {};
    /* A FLAT LINE'S WEIGHT IS ITS SIZES' TOTAL (0923) — so the gain cap, the totals, the footer and the
       post read one figure. A held (posted) flat line keeps the weight it was posted with. */
    const flatKg = r3(flatSizes.reduce((t2, z) => t2 + n(sizes[z.key]?.kg ?? ""), 0));
    const weight = flat && !held ? (flatKg > 0 ? String(flatKg) : "") : (t?.weight ?? "");
    return {
      key: f.id,
      fabric: f.fabric_name,
      reNo: f.re_no,
      buyer: f.re_no ? (buyerOf.get(f.re_no) ?? null) : null,
      finDia: f.finished_dia,
      form: f.width_form ? WIDTH_FORM_LABELS[f.width_form] : null,
      flat,
      flatSizes,
      sizes,
      pieces: flatSizes.reduce((t2, z) => t2 + Math.trunc(n(sizes[z.key]?.pcs ?? "")), 0),
      programmed: f.programmed_kg,
      receivedBefore: before,
      // A held line is not re-typed, so the database's own check on the re-post speaks for it.
      gainError: n(weight) > 0 && !held && t?.qc !== "failed" ? knitGainProblem(f.programmed_kg, r3(before + n(weight)), maxGainPct) : null,
      held,
      rolls: t?.rolls ?? "",
      weight,
      // A flat knit has no diameter — nothing is pre-filled, nothing is posted.
      dia: f.fabric_structure === "flat_knit" ? "" : (t?.dia ?? f.knit_dia ?? ""),
      plannedDia: f.fabric_structure === "flat_knit" ? "" : (f.knit_dia ?? ""),
      storeId: t?.storeId ?? defaultStore,
      binId: t?.binId ?? "",
      lot: t?.lot ?? "",
      qc: t?.qc ?? "passed",
      qcAction: t?.qcAction ?? null,
      qcReason: t?.qcReason ?? "",
      bins: t?.bins ?? [],
    };
  };
  const blocks = docs.map((d) => {
    const listRow = orders.find((o) => o.id === d.id);
    const buyerOf = new Map((listRow ? reInfosOf(listRow) : []).map((i) => [i.re_no, i.buyer] as const));
    /* THE CATEGORY PILL ONLY HIDES (QA 2026-11-19): `all` is every line of the order and is what
       Save posts and the totals count; `rows` is what the Category pill leaves on screen. Before, the
       pill narrowed `rows` and the save read `rows`, so weights typed on a line the pill then hid
       were dropped from the GRN without a word. */
    const all = d.fabrics.map((f) => rowOf(f, buyerOf));
    const rows = all.filter((r) => !categoryId || d.fabrics.find((f) => f.id === r.key)?.category_id === categoryId);
    const hiddenTyped = all.filter((r) => n(r.weight) > 0 && !rows.includes(r)).length;
    // 0882: a QC-failed line goes back to the knitter — it is never "received".
    const now = all.reduce((t, r) => (r.qc === "failed" ? t : t + n(r.weight)), 0);
    const a = knitAnalysis(d.fabrics, d.allowed_loss_pct);
    // An edit replaces its receipt's kg rather than adding to them.
    const replaced = d.fabrics.reduce((t, f) => t + (editKgOf.get(f.id) ?? 0), 0);
    const fabric = r3(a.fabric_received_kg - replaced + now);
    // What is left at the knitter once this GRN saves — what Close writes off.
    const left = r3(a.yarn_sent_kg - fabric - a.yarn_returned_kg);
    const pct = a.yarn_sent_kg > 0 ? r3((left / a.yarn_sent_kg) * 100) : null;
    /* 0917 (client 2026-11-20): Close & Completion is bound to the Admin's loss / gain limit — loss OR
       gain past it is an Admin's close alone. `close_rule.limit_pct` already folds in the order's own
       Allowed Loss %; the database refuses the same thing in knitting_order_close. */
    const gate = closeGate({ pct, limit: d.close_rule.limit_pct, isAdmin: d.close_rule.is_admin });
    const over = gate.adminOnly;
    // The card's reference line: the RE(s) its lines are knitted for, and the category of the lines shown.
    const reNos = [...new Set(d.fabrics.map((f) => f.re_no).filter((x): x is string => !!x))];
    const shownIds = new Set(rows.map((r) => r.key));
    const categories = [...new Set(d.fabrics.filter((f) => shownIds.has(f.id)).map((f) => f.category_name).filter((x): x is string => !!x))];
    return { doc: d, all, rows, hiddenTyped, now, a, fabric, left, pct, over, gate, reNos, categories };
  });

  const typedRows = blocks.flatMap((b) => b.all.filter((r) => n(r.weight) > 0));
  const totalNow = r3(typedRows.reduce((t, r) => t + n(r.weight), 0));
  const rowByKey = new Map(blocks.flatMap((b) => b.all.map((r) => [r.key, r] as const)));
  const pendingCount = edit ? 0 : typedRows.filter((r) => r.qc === "pending").length;
  const failedCount = edit ? 0 : typedRows.filter((r) => r.qc === "failed").length;
  const keptNow = r3(typedRows.reduce((t, r) => (r.qc === "passed" ? t + n(r.weight) : t), 0));
  /* 0882: a Knitting Order cannot close while a line of it waits for QC — the database refuses the
     GRN's force-close too. So Close & Completion is greyed (and reads off) while any line is Pending. */
  const anyPending = pendingCount > 0;
  /* The first order past the limit decides: a non-Admin cannot close it, so the toggle greys and
     reads off — and stays off if a weight typed AFTER switching it on pushes an order over. */
  const closeRefused = blocks.find((b) => !b.gate.allowed);
  const closeOverride = blocks.filter((b) => b.gate.adminOnly && b.gate.allowed);
  const closing = closeAll && !anyPending && !closeRefused;
  const leftToWriteOff = closing ? r3(blocks.reduce((t, b) => t + Math.max(0, b.left), 0)) : 0;
  const needReason = closing && leftToWriteOff > 0.0005;
  const dirty = edit
    ? !editLocked && JSON.stringify([typed, date, dcNo, dcDate, vehicle, notes]) !== editStart
    : typedRows.length > 0 || !!dcNo.trim() || !!vehicle.trim() || !!notes.trim() || docs.length > 0;
  useUnsavedGuard(dirty || isPending);

  /*
   * FLAT KNIT ASKS ROLLS AND WEIGHT (client 2026-11-20). Requiredness is per LINE, not per column: a
   * circular line keeps Rolls optional, and a flat line that did not arrive today (both blank) holds
   * nothing — the same reason Weight is not held on every line. The moment either box of a flat line
   * is typed, the other is held (Mandatory fields: `required` on the control), and Save waits on it.
   */
  /* FLAT KNIT IS PIECES AND KG, SIZE BY SIZE (client 2026-11-20, 0923 — reverses this morning's
     "Rolls and Weight"). Requiredness is per SIZE ROW: a size that did not arrive (both blank) holds
     nothing; the moment either of its boxes is typed, the other is held, and Save waits on it. */
  const sizeAsksPcs = (r: Row, k: string) => !r.held && n(r.sizes[k]?.kg ?? "") > 0;
  const sizeAsksKg = (r: Row, k: string) => !r.held && !!(r.sizes[k]?.pcs ?? "").trim();
  const sizeShort = (r: Row, k: string) => {
    const z = r.sizes[k];
    const pcs = n(z?.pcs ?? "");
    const kg = n(z?.kg ?? "");
    return (pcs > 0 || kg > 0) && !(pcs > 0 && kg > 0 && Number.isInteger(pcs));
  };
  const flatShort = blocks.flatMap((b) => b.all).filter((r) => r.flat && !r.held && r.flatSizes.some((z) => sizeShort(r, z.key)));

  /** The one line beside Save — what it will do, or what a flat-knit line still needs. */
  const saveSummary = flatShort.length
    ? `${flatShort.length} flat-knit line${flatShort.length === 1 ? "" : "s"} need${flatShort.length === 1 ? "s" : ""} both Pcs and Weight (kg) on each size received`
    : typedRows.length
      ? [
          edit ? `Re-posts ${fmtNumber(totalNow)} kg` : `${fmtNumber(keptNow)} kg into stock`,
          pendingCount ? `${pendingCount} to Pending QC` : null,
          failedCount ? `${failedCount} failed — back on a DC` : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : "";

  // ---- the action footer's figures (zone 1: into stock; zone 2: the close gate) ----------------
  const stockRows = typedRows.filter((r) => r.qc === "passed");
  const totalRolls = stockRows.reduce((t, r) => t + (rollsOf(r) ?? 0), 0);
  /** Where the stock goes: one bin by its code, several as a count, none yet as a prompt. */
  const binIds = [...new Set(stockRows.flatMap((r) => (r.bins.length > 1 ? r.bins.map((b) => b.bin_id) : r.binId ? [r.binId] : [])))];
  const binLabel = !stockRows.length
    ? ""
    : binIds.length === 0
      ? "Bin not chosen"
      : binIds.length === 1
        ? `→ ${bins.find((b) => b.id === binIds[0])?.code ?? "1 bin"}`
        : `→ ${binIds.length} bins`;
  const gateWords = (b: (typeof blocks)[number]) =>
    `${blocks.length > 1 ? `${b.doc.code ?? "KO"}: ` : ""}${(b.pct ?? 0) < 0 ? "gain" : "loss"} ${fmtNumber(Math.abs(b.pct ?? 0))}% over ${fmtNumber(b.doc.close_rule.limit_pct)}%`;

  const canSave =
    canEdit &&
    !editLocked &&
    (!edit || dirty) &&
    docs.length > 0 &&
    typedRows.length > 0 &&
    !!date &&
    !!dcNo.trim() &&
    !!dcDate &&
    !typedRows.some((r) => !r.held && r.qc === "passed" && !r.storeId) &&
    !typedRows.some((r) => r.qc === "failed" && (!r.qcAction || !r.qcReason.trim())) &&
    !typedRows.some((r) => r.qc === "passed" && r.bins.length > 1 && !!knitBinsProblem(knitBinRowsFrom(r.bins), n(r.weight), rollsOf(r))) &&
    !typedRows.some((r) => r.gainError) &&
    !flatShort.length &&
    !(needReason && !reason.trim());

  const set = (key: string, patch: Partial<Typed>) =>
    setTyped((m) => {
      const cur = m[key] ?? { rolls: "", weight: "", dia: null, storeId: null, binId: "", lot: "" };
      // A split holds THIS store, weight and rolls — change any of them and it starts again.
      const reset = ("storeId" in patch || "weight" in patch || "rolls" in patch) && !("bins" in patch) ? { bins: [] } : {};
      return { ...m, [key]: { ...cur, ...reset, ...patch } };
    });
  /** 0923 — one size row of a flat-knit line: pieces or kg typed. */
  const setSize = (key: string, sizeKey: string, patch: Partial<{ pcs: string; kg: string }>) =>
    setTyped((all) => {
      const cur = all[key] ?? { rolls: "", weight: "", dia: null, storeId: null, binId: "", lot: "" };
      const sizes = { ...(cur.sizes ?? {}) };
      sizes[sizeKey] = { ...(sizes[sizeKey] ?? { pcs: "", kg: "" }), ...patch };
      return { ...all, [key]: { ...cur, sizes } };
    });
  /** 0923 — a flat line's size rows as knitting_receipt_post takes them (only rows with both typed). */
  const sizesOf = (r: Row) =>
    r.flatSizes
      .map((z) => ({ size_id: z.size_id, pieces: Math.trunc(n(r.sizes[z.key]?.pcs ?? "")), net_kg: n(r.sizes[z.key]?.kg ?? "") }))
      .filter((z) => z.pieces > 0 && z.net_kg > 0);

  function rollsOf(r: Row) {
    return r.rolls.trim() ? Math.trunc(n(r.rolls)) : null;
  }
  const openSplit = (r: Row, origin: SheetOrigin) => {
    setSheetSeq((x) => x + 1);
    // A single bin already picked opens as Bin 1 holding the whole line.
    const seed: KnitBinValue[] =
      r.bins.length > 1 ? r.bins : r.binId ? [{ bin_id: r.binId, rolls: rollsOf(r), net_kg: n(r.weight) }] : [];
    setSplitFor({ key: r.key, origin, value: seed });
  };

  function save() {
    if (edit) {
      // 0884: one call — the receipt's posting reversed and re-posted under the same id and code.
      start(async () => {
        const res = await editKnittingReceipt(edit.id, {
          header: {
            receipt_date: date,
            vendor_dc_no: dcNo.trim(),
            vendor_dc_date: dcDate,
            vehicle_no: vehicle.trim() || null,
            transporter: edit.transporter,
            notes: notes.trim() || null,
          },
          // A held line goes back exactly as posted (QC, bins); a plain one as typed, passed, one bin.
          fabrics: typedRows.flatMap((r): KnitGrnFabricInput[] =>
            r.held
              ? (editGroups.get(r.key)?.rows ?? []).map(asPosted)
              : [
                  {
                    knit_fabric_id: r.key,
                    rolls: r.flat ? null : r.rolls.trim() ? Math.trunc(n(r.rolls)) : null,
                    net_kg: n(r.weight),
                    sizes: r.flat ? sizesOf(r) : [],
                    gross_kg: null,
                    received_dia: r.dia.trim() || null,
                    store_id: r.storeId,
                    bin_id: r.binId || null,
                    lot_no: r.lot.trim() || null,
                    bins: [],
                    qc_status: "passed",
                    qc_action: null,
                    qc_reason: null,
                  },
                ],
          ),
        });
        if (!res.ok) return toastError(res.error);
        success(`${edit.code ?? "Fabric Receipt"} saved — re-posted with ${fmtNumber(totalNow)} kg; its stock, yarn used and bill follow the new figures`);
        router.push("/process/knitting-receipts");
      });
      return;
    }
    start(async () => {
      const res = await receiveKnittingGrn({
        header: { receipt_date: date, vendor_id: vendorId, vendor_dc_no: dcNo.trim(), vendor_dc_date: dcDate, vehicle_no: vehicle.trim() || null, category_id: categoryId || null, notes: notes.trim() || null },
        orders: blocks.map((b) => ({
          order_id: b.doc.id,
          fabrics: b.all
            .filter((r) => n(r.weight) > 0)
            .map((r): KnitGrnFabricInput => {
              // 0882: Passed — its store and bin(s); Pending — a store if chosen, the bin at QC;
              // Failed — neither (it goes to the Rejection store and back on a DC).
              const split = r.qc === "passed" && r.bins.length > 1;
              return {
                knit_fabric_id: r.key,
                rolls: r.flat ? null : rollsOf(r),
                net_kg: n(r.weight),
                // 0923 — a flat knit's pieces and kg per size (Σ kg = net_kg, checked by the database).
                sizes: r.flat ? sizesOf(r) : [],
                gross_kg: null,
                received_dia: r.dia.trim() || null,
                store_id: r.qc === "failed" ? null : r.storeId || null,
                bin_id: r.qc === "passed" && !split ? r.binId || null : null,
                lot_no: r.lot.trim() || null,
                bins: split ? r.bins : [],
                qc_status: r.qc,
                qc_action: r.qc === "failed" ? r.qcAction : null,
                qc_reason: r.qc === "failed" ? r.qcReason.trim().toUpperCase() : null,
              };
            }),
        })),
        close: closing,
        reason,
      });
      if (!res.ok) return toastError(res.error);
      const qcNote = [
        pendingCount ? `${pendingCount} line${pendingCount === 1 ? "" : "s"} to Pending QC — not in stock until passed` : null,
        failedCount ? `${failedCount} failed line${failedCount === 1 ? "" : "s"} going back on a DC` : null,
      ]
        .filter(Boolean)
        .join("; ");
      success(
        `GRN saved — ${fmtNumber(keptNow)} kg in stock${closing ? `, the knitting orders closed${leftToWriteOff > 0.0005 ? ` (${fmtNumber(leftToWriteOff)} kg written off)` : ""}` : " and the yarn it used is accounted for"}${qcNote ? ` · ${qcNote}` : ""}`,
      );
      setTyped({});
      router.push("/process/knitting-receipts");
    });
  }

  // ---- grid ------------------------------------------------------------------------------
  const storeSelect = (r: Row) => (
    <Select aria-label={`Store, ${r.fabric}`} value={r.storeId} onChange={(e) => set(r.key, { storeId: e.target.value, binId: "" })} required={!r.held && r.qc === "passed" && n(r.weight) > 0} disabled={!!r.held}>
      <option value=""></option>
      {holdStores.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
    </Select>
  );
  const binSelect = (r: Row) => (
    <Select
      aria-label={`Bin, ${r.fabric}`}
      value={r.binId}
      onChange={(e) => {
        if (e.target.value === SPLIT) {
          // "+ Split…" is an action, not a value: the box keeps its bin and the split sheet opens from it.
          openSplit(r, e.currentTarget.getBoundingClientRect());
          return;
        }
        set(r.key, { binId: e.target.value, bins: [] });
      }}
      disabled={!!r.held}
    >
      <option value=""></option>
      {bins
        .filter((b) => !b.store_id || b.store_id === r.storeId)
        .map((b) => (
          <option key={b.id} value={b.id}>
            {b.code}
          </option>
        ))}
      {/* Split across bins (0882) — a new GRN only; an edit carries a split line as posted. */}
      {!edit && r.storeId && n(r.weight) > 0 ? <option value={SPLIT}>+ Split…</option> : null}
    </Select>
  );

  /** The Bin cell by QC: Failed has nothing to put away; Pending is chosen at QC; a split is one line that reopens it. */
  const binCell = (r: Row) => {
    if (r.qc === "failed") return <span className="text-xs text-muted-foreground">—</span>;
    // QC PENDING IS A QUARANTINE (2026-11-20): the line is held off stock — not issuable, not billed —
    // until Process ▸ Knitting ▸ Pending QC passes it into a bin (or splits it) or fails it back.
    if (r.qc === "pending")
      return (
        <span
          className="text-xs font-semibold text-warning"
          title="Held in quarantine on Knitting ▸ Pending QC — not in stock, not billed. The bin (or a split) is chosen when QC passes it."
        >
          Quarantine
        </span>
      );
    if (r.bins.length > 1) {
      const text = knitBinSummary(r.bins, bins);
      return (
        // button-shape: exempt -- a grid cell's one-line trigger reopening the bin split, styled as the field
        <button
          type="button"
          data-field-trigger
          data-enter-opens
          aria-haspopup="dialog"
          aria-label={`Bins, ${r.fabric}: ${text}`}
          onClick={(e) => openSplit(r, e.currentTarget.getBoundingClientRect())}
          className="flex h-8 w-full min-w-0 items-center px-2 text-left text-xs text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Truncated text={text} className="min-w-0" />
        </button>
      );
    }
    // An edit carries a split as posted and re-posts a plain line to one bin (0892) — no trigger there.
    if (edit) return binSelect(r);
    return (
      <span className="flex min-w-0 items-center gap-1">
        <span className="min-w-0 flex-1">{binSelect(r)}</span>
        {splitTrigger(r)}
      </span>
    );
  };

  /*
   * "+ SPLIT BIN" (client 2026-11-20: "divide received fabric weights across multiple store bin
   * locations"). The split was there since 0882 but only as the last option of the Bin box, so
   * nobody found it. Now a visible trigger beside the box on every passed line. It is OFF the Tab
   * path (tabIndex -1, no field marker — Tab lands on fields only, lib/focus.ts); the keyboard
   * route stays the Bin box's own "+ Split…" option. Without a store or a weight it stays on screen,
   * greyed, saying what it needs first.
   */
  const splitTrigger = (r: Row) => {
    const needs = !r.storeId ? "Choose the store first" : !(n(r.weight) > 0) ? "Type the weight first" : null;
    return (
      // button-shape: exempt -- a grid cell's inline text trigger opening the bin split sheet, not an action button
      <button
        type="button"
        tabIndex={-1}
        disabled={!!r.held || !!needs}
        title={needs ? `Split Bin — ${needs}` : `Split ${fmtNumber(n(r.weight))} kg across bins`}
        aria-label={`Split bin, ${r.fabric}${needs ? ` — ${needs}` : ""}`}
        onClick={(e) => openSplit(r, e.currentTarget.getBoundingClientRect())}
        className="shrink-0 whitespace-nowrap px-0.5 text-[11px] font-medium text-primary hover:underline disabled:cursor-not-allowed disabled:text-muted-foreground disabled:no-underline"
      >
        + Split Bin
      </button>
    );
  };

  /** QC per line (0882): Passed by default; Failed asks Rejection / Replacement and a reason first. */
  const qcSelect = (r: Row) => (
    <Select
      aria-label={`QC, ${r.fabric}`}
      value={r.qc}
      title={r.qc === "failed" ? `${r.qcAction === "replacement" ? "Replacement" : "Rejection"} — ${r.qcReason}` : undefined}
      disabled={!!r.held}
      onChange={(e) => {
        const v = e.target.value as KnitQcStatus;
        if (v === "failed") {
          setSheetSeq((x) => x + 1);
          setFailFor(r.key);
          return;
        }
        // Pending holds no bin — it is chosen when QC is decided.
        set(r.key, { qc: v, qcAction: null, qcReason: "", ...(v === "pending" ? { bins: [], binId: "" } : {}) });
      }}
    >
      <option value="passed">Passed</option>
      <option value="pending">Pending</option>
      <option value="failed">Failed</option>
    </Select>
  );

  /*
   * ONE LINE PER FABRIC, ONE ROW HIGH (client 2026-11-19): the RE and its buyer sit as a chip
   * inside the Fabric cell instead of stacking under it, and Fin Dia gets a column of its own so
   * every line reads straight across. Gauge and Loop were dropped (client 2026-11-20: "those
   * parameters are strictly part of the Knitting Order program") — receiving asks only Fin Dia,
   * Knit Dia, Rolls and Weight. That freed 144px.
   * Fabric 200 · Fin Dia 88 · Knit Dia 88 · Rolls 72 · Weight 88 · Balance 72 ·
   * QC 88 · Store 112 · Bin 144 · Lot 72 = 1024, + 40 chrome = 1064 <= 1155 -> tableFrom="5xl".
   * Bin went hug -> code (2026-11-20) for the "+ Split Bin" trigger beside the box.
   * QC (0882) took its 88 from Fabric (name 288 -> party 200; the RE chip caps at 7rem) — the grid had
   * 3px headroom, and Fabric is the one column whose overflow already reveals on hover (Truncated).
   * An edit has no QC column (a QC'd line is carried as posted), so it is 88px narrower. Knit Dia is the dia
   * RECEIVED, pre-filled with the KO's knit dia — one box, not a programme column beside an input
   * holding the same number. Weight is not held mandatory: a fabric that did not arrive today
   * stays blank, and Save asks for at least one line.
   */
  /* FLAT KNIT — PIECES AND KG BY SIZE (client 2026-11-20, 0923). Opened inline under the order's
     fabric table for every flat-knit line, no popup: Size · Planned · Pcs · Weight. Widths: hug 88 +
     num 72 + num 72 + hug 88 = 320px (+72 grid chrome), well inside the pane. */
  const flatSizeColumns = (r: Row): ChildGridColumn<FlatSize>[] => [
    {
      header: "Size",
      width: FIELD_WIDTH_CSS.hug,
      cell: (z) => <span className="block px-2 text-sm font-medium">{z.size_name}</span>,
    },
    {
      header: "Planned",
      width: FIELD_WIDTH_CSS.num,
      align: "right",
      cell: (z) => (
        <span className="block px-2 text-right text-sm tabular-nums text-muted-foreground" title="Garment pieces planned for this size on the Fabric BOM">
          {z.planned_pcs == null ? "—" : fmtNumber(z.planned_pcs)}
        </span>
      ),
    },
    {
      header: "Pcs",
      width: FIELD_WIDTH_CSS.num,
      align: "right",
      total: { kind: "sum", of: (z) => Math.trunc(n(r.sizes[z.key]?.pcs ?? "")) },
      cell: (z) => (
        <Input
          type="number"
          min="0"
          step="1"
          aria-label={`Pieces, ${r.fabric}, ${z.size_name}`}
          value={r.sizes[z.key]?.pcs ?? ""}
          onChange={(e) => setSize(r.key, z.key, { pcs: e.target.value })}
          disabled={!!r.held}
          // Held once this size's weight is typed — pieces AND kg, never one alone.
          required={sizeAsksPcs(r, z.key)}
        />
      ),
    },
    {
      header: "Weight (kg)",
      width: FIELD_WIDTH_CSS.hug,
      align: "right",
      total: { kind: "sum", of: (z) => n(r.sizes[z.key]?.kg ?? "") },
      cell: (z) => (
        <Input
          type="number"
          min="0"
          step="any"
          aria-label={`Weight kg, ${r.fabric}, ${z.size_name}`}
          value={r.sizes[z.key]?.kg ?? ""}
          onChange={(e) => setSize(r.key, z.key, { kg: e.target.value })}
          disabled={!!r.held}
          required={sizeAsksKg(r, z.key)}
        />
      ),
    },
  ];

  const grnFabricColumns: ChildGridColumn<Row>[] = [
    {
      header: "Fabric",
      width: FIELD_WIDTH_CSS.party,
      cell: (r) => (
        <span className="flex min-w-0 items-center gap-1.5 text-sm">
          {r.reNo ? (
            <Truncated
              text={[r.reNo, r.buyer].filter(Boolean).join(" · ")}
              className="max-w-[7rem] shrink-0 rounded-md border border-border bg-muted/50 px-1.5 py-0.5 text-xs font-medium tabular-nums"
            />
          ) : null}
          <Truncated text={r.fabric} className="min-w-0 flex-1" />
        </span>
      ),
    },
    {
      header: "Fin Dia",
      width: FIELD_WIDTH_CSS.hug,
      cell: (r) =>
        r.flat ? (
          // A flat knit has no diameter — the cell says why the dia is blank (client 2026-11-20).
          <span className="block text-xs text-muted-foreground" title="Flat knit — no diameter; receive Rolls and Weight (kg)">
            Flat knit
          </span>
        ) : (
          <Truncated text={[r.finDia, r.form].filter(Boolean).join(" · ") || "—"} className="block text-sm tabular-nums" />
        ),
    },
    {
      header: "Knit Dia",
      width: FIELD_WIDTH_CSS.hug,
      /* PLANNED vs RECEIVED (QA 2026-11-19): the box is the dia RECEIVED, pre-filled with the KO's knit
         dia. Once the knitter's dia differs, the KO's stays in sight beside it ("30→") — before, typing
         over it was the last the operator saw of the planned value. */
      cell: (r) => {
        if (r.flat) return <span className="block text-sm text-muted-foreground">—</span>;
        const differs = !!r.plannedDia && r.dia.trim() !== r.plannedDia;
        return (
          <span className="flex min-w-0 items-center gap-0.5" title={r.plannedDia ? `Planned on the Knitting Order: ${r.plannedDia}` : undefined}>
            {differs ? <span className="shrink-0 text-[10.5px] tabular-nums text-warning">{`${r.plannedDia}→`}</span> : null}
            <Input
              aria-label={`Received knit dia, ${r.fabric}${r.plannedDia ? ` (planned ${r.plannedDia})` : ""}`}
              className="min-w-0 flex-1"
              value={r.dia}
              onChange={(e) => set(r.key, { dia: e.target.value })}
              disabled={!!r.held}
            />
          </span>
        );
      },
    },
    {
      header: "Rolls",
      width: FIELD_WIDTH_CSS.num,
      align: "right",
      total: { kind: "sum", of: (r) => n(r.rolls) },
      cell: (r) =>
        r.flat ? (
          // 0923 — a flat knit is counted in PIECES, typed size by size under the table; here, its total.
          <span className="block px-2 text-right text-sm tabular-nums" title="Flat knit — pieces are entered size by size below">
            {r.pieces ? `${fmtNumber(r.pieces)} pcs` : "— pcs"}
          </span>
        ) : (
          <Input
            type="number"
            min="0"
            step="1"
            aria-label={`Rolls, ${r.fabric}`}
            value={r.rolls}
            onChange={(e) => set(r.key, { rolls: e.target.value })}
            disabled={!!r.held}
          />
        ),
    },
    {
      header: "Weight (kg)",
      width: FIELD_WIDTH_CSS.hug,
      align: "right",
      total: { kind: "sum", of: (r) => n(r.weight) },
      cell: (r) =>
        r.flat && !r.held ? (
          // 0923 — a flat line's weight is the sum of its size rows below; the gain cap still reads it.
          <span
            className={`block px-2 text-right text-sm tabular-nums ${r.gainError ? "text-danger" : ""}`}
            title={r.gainError ?? "Flat knit — the total of the size rows below"}
          >
            {n(r.weight) > 0 ? fmtNumber(n(r.weight)) : "—"}
          </span>
        ) : (
          <Input
            type="number"
            min="0"
            step="any"
            aria-label={`Weight kg, ${r.fabric}`}
            disabled={!!r.held}
            value={r.weight}
            onChange={(e) => set(r.key, { weight: e.target.value })}
            // 0881: past programme + the allowed gain % is refused — held here, as the database will.
            {...dupFieldProps(r.gainError)}
            title={r.gainError ?? undefined}
          />
        ),
    },
    {
      /* GAIN vs TO COME (client 2026-11-19): received MORE than programmed is a Gain, never a
         loss. Posted receipts + what is typed now, against this line's programme. */
      header: "Balance",
      width: FIELD_WIDTH_CSS.num,
      align: "right",
      cell: (r) => {
        // EDIT (0892): a held line says why it cannot be re-typed here — no column of its own.
        if (r.held)
          return (
            <span className="text-xs font-semibold text-warning" title={r.held}>
              {r.held.startsWith("QC failed") ? "QC failed" : r.held.startsWith("QC pending") ? "QC pending" : r.held.startsWith("Split") ? "Bin split" : "As posted"}
            </span>
          );
        // 0882: a failed line never counts — it goes back, so it is neither Gain nor To come.
        if (r.qc === "failed")
          return (
            <span className="text-xs font-semibold text-danger" title={r.qcReason}>
              Failed
            </span>
          );
        const b = knitBalance(r.programmed, r3(r.receivedBefore + n(r.weight)));
        if (r.gainError) return <span className="text-xs font-semibold text-danger tabular-nums" title={r.gainError}>{`Gain ${fmtNumber(b.kg)}`}</span>;
        if (b.kind === "gain") return <span className="text-xs font-semibold text-success tabular-nums">{`Gain ${fmtNumber(b.kg)}`}</span>;
        if (b.kind === "to_come") return <span className="text-xs text-warning tabular-nums">{`To come ${fmtNumber(b.kg)}`}</span>;
        return <span className="text-xs text-muted-foreground">Done</span>;
      },
    },
    ...(edit
      ? []
      : [
          {
            header: "QC",
            width: FIELD_WIDTH_CSS.hug,
            // QC STATUS IS MANDATORY PER LINE (2026-11-20): the star states it; the box can never be
            // blank — it opens Passed (Purchase GRN's rule, 2026-10-31) — so it never holds the cursor.
            required: true,
            // pick-once: exempt -- every line has its own QC
            cell: qcSelect,
          } satisfies ChildGridColumn<Row>,
        ]),
    {
      header: "Store",
      width: FIELD_WIDTH_CSS.range,
      // pick-once: exempt -- several fabrics may go into the same store
      cell: (r) =>
        r.qc === "failed" ? (
          <span className="text-xs text-muted-foreground" title={r.qcReason}>
            {r.qcAction === "replacement" ? "Replacement DC" : "Rejection DC"}
          </span>
        ) : (
          storeSelect(r)
        ),
    },
    {
      header: "Bin",
      // code, not hug (2026-11-20): the box and its "+ Split Bin" trigger share the cell.
      width: FIELD_WIDTH_CSS.code,
      // pick-once: exempt -- several fabrics may share a bin
      cell: binCell,
    },
    {
      header: "Lot",
      // num, not hug (0881): the Balance column needed the 16px — a lot reads "PRC-12".
      width: FIELD_WIDTH_CSS.num,
      cell: (r) => <Input aria-label={`Lot, ${r.fabric}`} placeholder="(GRN no)" value={r.lot} onChange={(e) => set(r.key, { lot: e.target.value })} disabled={!!r.held} />,
    },
  ];

  const tone = (b: (typeof blocks)[number]) =>
    b.pct == null ? "bg-muted text-muted-foreground" : b.over ? "bg-danger/10 text-danger" : "bg-success/10 text-success";

  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <Link href="/process/knitting-receipts" className="text-sm text-primary hover:underline">
          ← Fabric Receipts
        </Link>
      </div>
      {edit?.block ? (
        // 0884: the edit's own refusal, asked on open — the screen stays as posted.
        <p role="status" className="rounded-control border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
          {`${edit.code ?? "This receipt"} cannot be edited: ${edit.block}`}
        </p>
      ) : null}
      <div className={DOC_FRAME} data-focus-scope="">
        {/* A blocked edit is read-only whole: a disabled fieldset reaches every control at once. */}
        <fieldset disabled={editLocked} className="m-0 min-w-0 border-0 p-0">
        <div className="space-y-3 p-4">
          {/*
            THE GRN HEADER — the Knitting Order's shape (user 2026-11-19, screenshot 4264): the document's
            own facts in one row, the pills under it. GRN No 144 · GRN Date 144 · Knitter DC No 144 ·
            Knitter DC Date 144 · Vehicle No 144 = 720. The GRN No is given on Save (PRC series).
            EDIT (0884): the receipt's own number; in a GRN shared with other orders, date / Knitter DC /
            vehicle are the GRN's and stay as posted.
          */}
          <FieldRow>
            {/* GRN No (spec 2026-11-14): read-only, shown before Save so the header reads as the
                spec's — the number itself is given on Save (PRC series). Never a Tab stop. */}
            <Field label="GRN No" w="code">
              <Input readOnly tabIndex={-1} value={edit?.code ?? ""} placeholder="Given on Save" aria-label={edit ? "GRN No" : "GRN No — given on Save"} />
            </Field>
            <Field label="GRN Date" required w="code">
              <Input type="date" value={date} max={today || undefined} onChange={(e) => setDate(e.target.value)} required readOnly={headerShared} />
            </Field>
            <Field label="Knitter DC No" required w="code">
              <Input value={dcNo} onChange={(e) => setDcNo(e.target.value)} required readOnly={headerShared} />
            </Field>
            <Field label="Knitter DC Date" required w="code">
              <Input type="date" value={dcDate} max={today || undefined} onChange={(e) => setDcDate(e.target.value)} required readOnly={headerShared} />
            </Field>
            <Field label="Vehicle No" w="code">
              <Input value={vehicle} onChange={(e) => setVehicle(e.target.value)} readOnly={headerShared} />
            </Field>
          </FieldRow>
          {headerShared ? (
            <p className="text-xs text-muted-foreground">
              This GRN also holds other Knitting Orders&apos; receipts — its date, Knitter DC and vehicle stay as posted. Fabric lines and remarks can change.
            </p>
          ) : null}

          {/* THE PILL ROW — the Knitting Order header's FilterPill row. Knitter and Knitting Orders are
              required pills (amber until chosen); Group Type → Order Type → Buyer narrow the orders
              offered, and Category also narrows the fabric lines. An EDIT (0884) is one order's
              receipt: the knitter and the order are fixed, the finders are not shown. */}
          <div className="flex flex-wrap items-center gap-x-1 gap-y-2 rounded-xl border border-[#dde4eb] bg-[#fafbfc] px-3 py-2.5">
            <FilterPill
              id="grn-knitter"
              label="Knitter"
              family="vendor"
              icon={Store}
              required
              wide
              disabled={!!edit}
              placeholder="Choose the knitter"
              options={knitterPill}
              value={vendorId}
              emptyText="No knitter has yarn out"
              onChange={pickKnitter}
            />
            {edit ? null : (
              <>
                <span aria-hidden className="mx-0.5 hidden h-5 w-px shrink-0 bg-[#dde4eb] sm:block" />
                <FilterPill
                  label="Order / Group Type"
                  family="order"
                  icon={Layers}
                  disabled={!vendorId}
                  options={facetPill("type")}
                  anyCount={facetScope("type")}
                  value={facets.type}
                  emptyText={vendorId ? "Nothing to narrow on these orders" : "Choose the knitter first"}
                  onChange={(v) => setFacet("type", v)}
                />
                <FilterPill
                  label="Buyer"
                  family="order"
                  icon={User}
                  wide
                  disabled={!vendorId}
                  options={facetPill("buyer")}
                  anyCount={facetScope("buyer")}
                  value={facets.buyer}
                  emptyText={vendorId ? "No buyer on this knitter's orders — General Work has none" : "Choose the knitter first"}
                  onChange={(v) => setFacet("buyer", v)}
                />
                <FilterPill
                  label="RE No"
                  family="order"
                  icon={LayoutGrid}
                  wide
                  disabled={!vendorId}
                  options={facetPill("re")}
                  anyCount={facetScope("re")}
                  value={facets.re}
                  emptyText={vendorId ? "No RE on these orders — General Work and IWO orders have none" : "Choose the knitter first"}
                  onChange={(v) => setFacet("re", v)}
                />
              </>
            )}
            <FilterPill
              id="grn-orders"
              label="KO No"
              family="order"
              icon={FileText}
              required
              wide
              multiple
              disabled={!vendorId || !!edit}
              placeholder={vendorId ? "Choose the orders" : "Choose the knitter first"}
              options={orderPill}
              value={chosenIds}
              emptyText={vendorId ? "No open order of this knitter matches the pills" : "Choose the knitter first"}
              onChange={pickOrders}
            />
            {edit ? null : (
              <>
                <FilterPill
                  label="Order Date"
                  family="status"
                  icon={CalendarDays}
                  disabled={!vendorId}
                  options={facetPill("date")}
                  anyCount={facetScope("date")}
                  value={dateParts.preset}
                  emptyText={vendorId ? "No order dates to narrow" : "Choose the knitter first"}
                  onChange={(v) => setFacet("date", v === "custom" ? encodeDateFilter({ preset: "custom", from: "", to: "" }) : v)}
                />
                {dateParts.preset === "custom" ? (
                  // The custom window, inline beside its pill — no popup.
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Input type="date" aria-label="Order date from" className="w-36" value={dateParts.from} max={dateParts.to || undefined} onChange={(e) => setOrderDateRange(e.target.value, dateParts.to)} />
                    –
                    <Input type="date" aria-label="Order date to" className="w-36" value={dateParts.to} min={dateParts.from || undefined} onChange={(e) => setOrderDateRange(dateParts.from, e.target.value)} />
                  </span>
                ) : null}
              <FilterPill
                label="Category"
                family="item"
                icon={Tag}
                disabled={!vendorId}
                options={facetPill("category")}
                anyCount={facetScope("category")}
                value={facets.category}
                emptyText={vendorId ? "No fabric category on these orders" : "Choose the knitter first"}
                onChange={(v) => setFacet("category", v)}
              />
              </>
            )}
          </div>

          {orders.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Fabric comes back only after yarn has gone to the knitter, and no Knitting Order has yarn out yet.
              {waiting.length ? (
                <>
                  {" "}
                  Issued, waiting for their yarn:{" "}
                  {waiting.map((o, i) => (
                    <span key={o.id}>
                      {i ? ", " : ""}
                      <Link href={`/process/knitting-hub/${o.id}`} className="text-primary hover:underline">
                        {o.code ?? "(no number)"}
                      </Link>
                    </span>
                  ))}
                  {" "}— send it from the order with Send Yarn.
                </>
              ) : null}
            </p>
          ) : null}

          {/* THE ORDER STRIP (user 2026-11-19, screenshots 4264 → 4265). First built as the Knitting
              Order's side rail — but this grid is 12 columns / 1152px and the rail's 10.5rem pushed its
              container under the 5xl switch, so every line fell to stacked cards. The same rail rows,
              laid ACROSS the top: KO No + its RE · buyer + the kg typed so far; one order's lines below
              at the full width. */}
          {blocks.length ? (
            <div className="space-y-3">
              <nav aria-label="Knitting Orders on this GRN" className="flex flex-wrap items-stretch overflow-hidden rounded-lg border border-border">
                <div className="flex items-center bg-[var(--table-head-bg)] px-2 py-1 text-[10.5px] font-bold uppercase tracking-wide text-[var(--table-head-fg)]">
                  Knitting Order
                </div>
                {blocks.map((b) => {
                  const on = b.doc.id === shownKo;
                  const listRow = orders.find((o) => o.id === b.doc.id);
                  const sub = listRow ? reInfosOf(listRow).map((i) => [i.re_no, i.buyer].filter(Boolean).join(" · ")).join(", ") : "";
                  return (
                    // button-shape: exempt -- a rail row, styled as the Knitting Order's RE rail
                    <button
                      key={b.doc.id}
                      type="button"
                      tabIndex={-1}
                      aria-current={on ? "true" : undefined}
                      onClick={() => setOpenKo(b.doc.id)}
                      className={`block w-60 max-w-full border-b-[3px] border-l border-l-border px-2 py-1.5 text-left ${on ? "border-b-primary bg-primary/10" : "border-b-transparent bg-muted/50 hover:bg-muted"}`}
                    >
                      <span className="flex items-baseline justify-between gap-2">
                        <span className={`font-mono text-xs font-bold ${on ? "text-primary" : "text-foreground"}`}>{b.doc.code ?? "(no number)"}</span>
                        {b.now > 0 ? <span className="text-[11.5px] font-semibold tabular-nums text-success">{`${fmtNumber(r3(b.now))} kg now`}</span> : null}
                      </span>
                      <Truncated className="block text-[11.5px] text-muted-foreground" text={sub || (b.doc.order_number ? "" : NO_RE_LABEL)} />
                    </button>
                  );
                })}
              </nav>

              <div className="min-w-0 space-y-3">
                {blocks
                  .filter((b) => b.doc.id === shownKo)
                  .map((b) => (
                    // default-row: exempt -- one row per fabric on the knitting order, derived
                    <section key={b.doc.id} className={`${DENSE} space-y-1.5`}>
                      {/* THE CARD'S REFERENCE LINE (client 2026-11-20): KO No · its RE No(s) on the left, the
                          fabric category of the lines on screen as an outline badge on the right. */}
                      <DocRefHeader
                        refs={[b.doc.code ?? "(no number)", ...(b.reNos.length ? b.reNos : [NO_RE_LABEL])]}
                        badge={b.categories.join(" · ") || null}
                      />
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b-2 border-primary/60 pb-1 text-sm">
                        <Link href={`/process/knitting-hub/${b.doc.id}`} className="text-xs font-medium text-primary hover:underline">
                          Open order
                        </Link>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {`Yarn issued ${fmtNumber(b.a.yarn_sent_kg)} kg · fabric ${fmtNumber(b.fabric)} of ${fmtNumber(b.a.programmed_kg)} kg`}
                        </span>
                        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${tone(b)}`}>
                          {/* VAR-01 (QA 2026-11-19): this chip is YARN still at the knitter once the GRN saves
                              (sent − fabric − returned), against yarn sent — a different measure from a
                              line's Gain / To come, so it says "yarn" and "process loss" in words. */}
                          {`${b.left < 0 ? `Fabric over yarn by ${fmtNumber(-b.left)} kg · process gain` : `Yarn at knitter ${fmtNumber(b.left)} kg · process loss`} ${b.pct == null ? "—" : `${fmtNumber(Math.abs(b.pct))} %`} · close limit ${fmtNumber(b.doc.close_rule.limit_pct)} %`}
                        </span>
                      </div>
                      {b.rows.length ? (
                        <ChildGrid<Row>
                          columns={grnFabricColumns}
                          rows={b.rows}
                          tableFrom="5xl"
                          flatRows
                          headerClassName={GRID_HEAD}
                          totalsLabel="Total"
                          hideAdd
                          hideRemove
                          keepOne={false}
                          onAdd={() => false}
                          onRemove={() => {}}
                        />
                      ) : (
                        <p className="text-sm text-muted-foreground">No fabric of this category on this order.</p>
                      )}
                      {/* 0923 — every flat-knit line opens its size rows here, inline: Pcs + Weight per size. */}
                      {b.rows
                        .filter((r) => r.flat)
                        .map((r) => (
                          <div key={`${r.key}-sizes`} className="mt-2 space-y-1">
                            <p className="text-xs font-semibold text-heading">
                              {r.fabric} <span className="font-normal text-muted-foreground">— flat knit · pieces and weight by size</span>
                              {r.held ? <span className="ml-1 font-normal text-muted-foreground">({r.held})</span> : null}
                            </p>
                            <ChildGrid<FlatSize>
                              columns={flatSizeColumns(r)}
                              rows={r.flatSizes}
                              tableFrom="4xl"
                              flatRows
                              headerClassName={GRID_HEAD}
                              totalsLabel="Total"
                              hideAdd
                              hideRemove
                              keepOne={false}
                              onAdd={() => false}
                              onRemove={() => {}}
                            />
                          </div>
                        ))}
                      {b.hiddenTyped ? (
                        <p role="status" className="text-xs text-warning">
                          {`${b.hiddenTyped} line${b.hiddenTyped === 1 ? "" : "s"} with a weight ${b.hiddenTyped === 1 ? "is" : "are"} hidden by the Category pill — ${b.hiddenTyped === 1 ? "it is" : "they are"} still saved. Clear Category to see ${b.hiddenTyped === 1 ? "it" : "them"}.`}
                        </p>
                      ) : null}
                    </section>
                  ))}
              </div>
            </div>
          ) : null}

          {/* Remarks — one line at the foot, as on the Knitting Order. They go on every receipt the GRN
              writes (knitting_receipts.notes, via the header). */}
          <DocRemarksLine maxWidthClass="max-w-none" value={notes} onChange={setNotes} />
        </div>
        </fieldset>

        {/*
          THE ACTION FOOTER — ONE ROW (client 2026-11-20: "slim by default, inputs only when the
          context asks"). Nothing renders for a state that is not true:
            left   — what goes into stock (kg · rolls · bin); nothing when no kg is typed; a flat-knit
                     line short of Rolls/Weight replaces it with the one warning.
            centre — Close & Completion; a chip ONLY when the 0917 gate is breached (red lock for a
                     non-Admin, amber for an Admin); the write-off reason box ONLY when closing leaves
                     yarn at the knitter. That box used to be a full form row above the bar.
            right  — Cancel · Save GRN.
          Detail lives in titles, not text: the variance is already the red/green chip over the grid.
        */}
        {canEdit ? (
          <div className={DOC_BOTTOM_BAR}>
            <div role="status" className="flex min-w-0 items-center gap-2 text-sm">
              {flatShort.length ? (
                <span className="text-warning">{saveSummary}</span>
              ) : typedRows.length ? (
                <>
                  <PackageCheck aria-hidden className="size-4 shrink-0 text-success" />
                  <span className="font-semibold tabular-nums">{`${fmtNumber(edit ? totalNow : keptNow)} kg`}</span>
                  <span className="text-xs text-muted-foreground">
                    {[
                      `${totalRolls} roll${totalRolls === 1 ? "" : "s"}`,
                      pendingCount ? `${pendingCount} to QC` : null,
                      failedCount ? `${failedCount} failed` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  {binLabel ? (
                    <span className="rounded-md border border-border bg-background px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">{binLabel}</span>
                  ) : null}
                </>
              ) : null}
            </div>

            {/* An edit never closes the order (0884). */}
            {edit ? null : (
              <div className="flex min-w-0 items-center gap-2.5 md:mx-auto">
                <Toggle checked={closing} onChange={setCloseAll} label="Close & Completion" disabled={!docs.length || anyPending || !!closeRefused} />
                {anyPending ? (
                  <span className="text-xs text-muted-foreground">Decide Pending QC first</span>
                ) : closeRefused ? (
                  <span role="status" title={closeRefused.gate.message ?? undefined} className="inline-flex shrink-0 items-center gap-1 rounded-full bg-danger/10 px-2 py-0.5 text-xs font-medium text-danger">
                    <Lock aria-hidden className="size-3" />
                    {gateWords(closeRefused)}
                  </span>
                ) : closeOverride.length ? (
                  <span role="status" title={closeOverride.map((b) => b.gate.message).join(" ")} className="inline-flex shrink-0 items-center gap-1 rounded-full bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning">
                    <AlertTriangle aria-hidden className="size-3" />
                    {closing ? `Admin override · ${closeOverride.map(gateWords).join(", ")}` : closeOverride.map(gateWords).join(", ")}
                  </span>
                ) : null}
                {needReason ? (
                  <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                    {/* One-row footer: Field has no inline layout and its stacked label would double the bar.
                        The Input below carries `required` itself, so it holds the cursor and gates Save. */}
                    <span className="whitespace-nowrap">
                      {`Write-off ${fmtNumber(leftToWriteOff)} kg — reason`}
                      <span className="text-danger"> *</span>{/* required-star: exempt -- inline footer label; the Input carries required */}
                    </span>
                    <Input
                      aria-label={`Reason for the write-off — ${fmtNumber(leftToWriteOff)} kg`}
                      title={`Closes ${docs.length === 1 ? "the order" : `all ${docs.length} orders`} on Save — ${fmtNumber(leftToWriteOff)} kg written off`}
                      className="w-56"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      required
                    />
                  </label>
                ) : null}
              </div>
            )}

            {/* Save posts directly (no popup); Ctrl+S is the same Save. */}
            <div className="ml-auto flex items-center gap-2">
              <Button type="button" variant="outline" disabled={isPending} onClick={() => router.push("/process/knitting-receipts")}>
                Cancel
              </Button>
              <Button type="button" disabled={isPending || !canSave} onClick={save} title="Save GRN (Ctrl+S)">
                {isPending ? "Saving…" : "Save GRN"}
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      {failFor && rowByKey.get(failFor) ? (
        <KnitQcFailedSheet
          key={sheetSeq}
          description={rowByKey.get(failFor)!.fabric}
          rolls={rollsOf(rowByKey.get(failFor)!)}
          kg={n(rowByKey.get(failFor)!.weight)}
          onClose={() => setFailFor(null)}
          onConfirm={(c) => {
            set(failFor, { qc: "failed", qcAction: c.action, qcReason: c.reason, bins: [], binId: "" });
            setFailFor(null);
          }}
        />
      ) : null}
      {splitFor && rowByKey.get(splitFor.key) ? (
        <KnitBinSplitSheet
          key={sheetSeq}
          origin={splitFor.origin}
          onClose={() => setSplitFor(null)}
          description={rowByKey.get(splitFor.key)!.fabric}
          parent="GRN"
          storeId={rowByKey.get(splitFor.key)!.storeId}
          bins={bins}
          value={splitFor.value}
          kg={n(rowByKey.get(splitFor.key)!.weight)}
          rolls={rollsOf(rowByKey.get(splitFor.key)!)}
          onDone={(v) => {
            // One bin back is a plain line again; more is the split.
            set(splitFor.key, { bins: v.length > 1 ? v : [], binId: v.length === 1 ? v[0].bin_id : "" });
            setSplitFor(null);
          }}
        />
      ) : null}
    </div>
  );
}
