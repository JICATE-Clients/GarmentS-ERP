"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { FilterPill, type FilterPillOption } from "@/components/ui/filter-pill";
import { FileText, Layers, LayoutGrid, Store, Tag, User } from "lucide-react";
import { Toggle } from "@/components/ui/toggle";
import { Field, FieldRow, FIELD_WIDTH_CSS } from "@/components/ui/field";
import { Truncated } from "@/components/ui/truncated";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/components/ui/toast";
import { ChildGrid, type ChildGridColumn } from "@/components/masters/child-grid";
import { DENSE, DOC_BOTTOM_BAR, DOC_FRAME, DocRemarksLine, GRID_HEAD } from "@/components/purchase/doc-surface";
import { fmtNumber } from "@/lib/format";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { dupFieldProps } from "@/lib/masters/use-duplicate-check";
import { knitBalance, knitGainProblem } from "@/lib/production/knit-gain";
import { editKnittingReceipt, receiveKnittingGrn } from "@/lib/production/knitting-actions";
import type { KnitReceiptEdit, KnitReceiptEditLine } from "@/lib/production/knitting-service";
import type { KnitGrnFabricInput, KnitQcAction, KnitQcStatus } from "@/lib/production/knitting-qc-types";
import type { SheetOrigin } from "@/components/ui/sheet";
import { KnitBinSplitSheet, knitBinSummary } from "@/components/process/knit-bin-split";
import { KnitQcFailedSheet } from "@/components/process/knit-qc-failed";
import { knitBinRowsFrom, knitBinsProblem, type KnitBinValue } from "@/lib/production/knit-bin-split";
import {
  KNIT_GROUP_TYPE_LABELS,
  KNIT_ORDER_TYPE_LABELS,
  WIDTH_FORM_LABELS,
  knitAnalysis,
  type KnitGroupType,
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
};

type Row = {
  key: string;
  fabric: string;
  /** The RE this line is knitted for, and its buyer — one inline chip, never a second line. */
  reNo: string | null;
  buyer: string | null;
  /** The KO line's programme, read-only — two lines of one fabric differ only by these. */
  finDia: string | null;
  form: string | null;
  gauge: string | null;
  loop: number | null;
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
type FacetKey = "group" | "type" | "category" | "buyer";
type Facets = Record<FacetKey, string>;
/* The chain runs in the PILL ROW's order (QA 2026-11-19): Group → Order Type → Buyer → Category.
   It ran category → buyer while Buyer sat left of Category, so picking a Category quietly
   narrowed — and could clear — a Buyer already chosen. */
const FACET_ORDER: FacetKey[] = ["group", "type", "buyer", "category"];
const NO_FACETS: Facets = { group: "", type: "", category: "", buyer: "" };
const GROUP_ORDER: KnitGroupType[] = ["bulk", "sample", "general"];
const TYPE_ORDER: KnitOrderType[] = ["re", "iwo", "sample"];
const facetMatches = (o: KnittingOrderListRow, k: FacetKey, v: string) =>
  !v ||
  (k === "group"
    ? o.group_type === v
    : k === "type"
      ? o.order_types.includes(v as KnitOrderType)
      : k === "category"
        ? o.categories.some((c) => c.id === v)
        : o.buyer_names.includes(v));
/** The options facet `i` offers: what the orders passing every facet ABOVE it hold. */
function facetOptions(pool: KnittingOrderListRow[], f: Facets, i: number): [string, string][] {
  const k = FACET_ORDER[i];
  const scope = pool.filter((o) => FACET_ORDER.slice(0, i).every((u) => facetMatches(o, u, f[u])));
  if (k === "group") return GROUP_ORDER.filter((g) => scope.some((o) => o.group_type === g)).map((g) => [g, KNIT_GROUP_TYPE_LABELS[g]]);
  if (k === "type") return TYPE_ORDER.filter((t) => scope.some((o) => o.order_types.includes(t))).map((t) => [t, KNIT_ORDER_TYPE_LABELS[t]]);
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
  const [confirm, setConfirm] = useState(false);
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
    // "KO · RE No · Buyer · Fabric Category" (client 2026-11-19); an order for no RE and no IWO
    // reads "General Work (No RE)".
    .map((o) => {
      const res = reInfosOf(o).map(reInfoLabel);
      const label = [o.code ?? "(no number)", ...res, o.iwo_code, !res.length && !o.iwo_code ? NO_RE_LABEL : null].filter(Boolean).join(" · ");
      return { id: o.id, label };
    });
  const setFacet = (k: FacetKey, v: string) =>
    setFacets((cur) => {
      const next = { ...cur, [k]: v };
      // A downstream value the new choice put out of scope is cleared — only when it really is.
      for (let i = FACET_ORDER.indexOf(k) + 1; i < FACET_ORDER.length; i++) {
        const d = FACET_ORDER[i];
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
  const orderPill: FilterPillOption[] = orderOptions.map((o) => ({ value: o.id, label: o.label, searchOnly: o.label }));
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
    const weight = t?.weight ?? "";
    // In an edit, the receipt being re-typed is not "before" — its own kg come out (0884).
    const before = r3(Math.max(0, f.received_kg - (editKgOf.get(f.id) ?? 0)));
    const held = editGroups.get(f.id)?.held ?? null;
    return {
      key: f.id,
      fabric: f.fabric_name,
      reNo: f.re_no,
      buyer: f.re_no ? (buyerOf.get(f.re_no) ?? null) : null,
      finDia: f.finished_dia,
      form: f.width_form ? WIDTH_FORM_LABELS[f.width_form] : null,
      gauge: f.gauge_name ?? null,
      loop: f.loop_length,
      programmed: f.programmed_kg,
      receivedBefore: before,
      // A held line is not re-typed, so the database's own check on the re-post speaks for it.
      gainError: n(weight) > 0 && !held && t?.qc !== "failed" ? knitGainProblem(f.programmed_kg, r3(before + n(weight)), maxGainPct) : null,
      held,
      rolls: t?.rolls ?? "",
      weight,
      dia: t?.dia ?? f.knit_dia ?? "",
      plannedDia: f.knit_dia ?? "",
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
    const over = pct != null && a.allowed_loss_pct != null && pct > a.allowed_loss_pct + 0.0005;
    return { doc: d, all, rows, hiddenTyped, now, a, fabric, left, pct, over };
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
  const closing = closeAll && !anyPending;
  const leftToWriteOff = closing ? r3(blocks.reduce((t, b) => t + Math.max(0, b.left), 0)) : 0;
  const needReason = closing && leftToWriteOff > 0.0005;
  const dirty = edit
    ? !editLocked && JSON.stringify([typed, date, dcNo, dcDate, vehicle, notes]) !== editStart
    : typedRows.length > 0 || !!dcNo.trim() || !!vehicle.trim() || !!notes.trim() || docs.length > 0;
  useUnsavedGuard(dirty || isPending);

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
    !(needReason && !reason.trim());

  const set = (key: string, patch: Partial<Typed>) =>
    setTyped((m) => {
      const cur = m[key] ?? { rolls: "", weight: "", dia: null, storeId: null, binId: "", lot: "" };
      // A split holds THIS store, weight and rolls — change any of them and it starts again.
      const reset = ("storeId" in patch || "weight" in patch || "rolls" in patch) && !("bins" in patch) ? { bins: [] } : {};
      return { ...m, [key]: { ...cur, ...reset, ...patch } };
    });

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
                    rolls: r.rolls.trim() ? Math.trunc(n(r.rolls)) : null,
                    net_kg: n(r.weight),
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
        setConfirm(false);
        if (!res.ok) return toastError(res.error);
        success(`${edit.code ?? "Fabric Receipt"} saved — its stock, yarn used and bill follow the new figures`);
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
                rolls: rollsOf(r),
                net_kg: n(r.weight),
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
      setConfirm(false);
      if (!res.ok) return toastError(res.error);
      const qcNote = [
        pendingCount ? `${pendingCount} line${pendingCount === 1 ? "" : "s"} to Pending QC — not in stock until passed` : null,
        failedCount ? `${failedCount} failed line${failedCount === 1 ? "" : "s"} going back on a DC` : null,
      ]
        .filter(Boolean)
        .join("; ");
      success(
        `${closing ? "GRN saved — fabric is in stock and the knitting orders are closed" : "GRN saved — fabric is in stock and the yarn it used is accounted for"}${qcNote ? ` · ${qcNote}` : ""}`,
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
    if (r.qc === "pending") return <span className="text-xs text-muted-foreground">At QC</span>;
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
    return binSelect(r);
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
   * inside the Fabric cell instead of stacking under it, and the KO's programme (Fin Dia, Gauge,
   * Loop) gets columns of its own so every line reads straight across.
   * Fabric 200 · Fin Dia 88 · Knit Dia 88 · Gauge 72 · Loop 72 · Rolls 72 · Weight 88 · Balance 72 ·
   * QC 88 · Store 112 · Bin 88 · Lot 72 = 1112, + 40 chrome = 1152 <= 1155 -> tableFrom="5xl".
   * QC (0882) took its 88 from Fabric (name 288 -> party 200; the RE chip caps at 7rem) — the grid had
   * 3px headroom, and Fabric is the one column whose overflow already reveals on hover (Truncated).
   * An edit has no QC column (a QC'd line is carried as posted), so it is 88px narrower. Knit Dia is the dia
   * RECEIVED, pre-filled with the KO's knit dia — one box, not a programme column beside an input
   * holding the same number. Weight is not held mandatory: a fabric that did not arrive today
   * stays blank, and Save asks for at least one line.
   */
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
      cell: (r) => (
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
      header: "Gauge",
      width: FIELD_WIDTH_CSS.num,
      cell: (r) => <span className="text-sm tabular-nums">{r.gauge ?? "—"}</span>,
    },
    {
      header: "Loop",
      width: FIELD_WIDTH_CSS.num,
      align: "right",
      cell: (r) => <span className="text-sm tabular-nums">{r.loop == null ? "—" : fmtNumber(r.loop)}</span>,
    },
    {
      header: "Rolls",
      width: FIELD_WIDTH_CSS.num,
      align: "right",
      total: { kind: "sum", of: (r) => n(r.rolls) },
      cell: (r) => <Input type="number" min="0" step="1" aria-label={`Rolls, ${r.fabric}`} value={r.rolls} onChange={(e) => set(r.key, { rolls: e.target.value })} disabled={!!r.held} />,
    },
    {
      header: "Weight (kg)",
      width: FIELD_WIDTH_CSS.hug,
      align: "right",
      total: { kind: "sum", of: (r) => n(r.weight) },
      cell: (r) => (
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
      width: FIELD_WIDTH_CSS.hug,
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
    b.a.allowed_loss_pct == null || b.pct == null ? "bg-muted text-muted-foreground" : b.over ? "bg-danger/10 text-danger" : "bg-success/10 text-success";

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
                  label="Group Type"
                  family="order"
                  icon={Layers}
                  disabled={!vendorId}
                  options={facetPill("group")}
                  anyCount={facetScope("group")}
                  value={facets.group}
                  emptyText={vendorId ? "Nothing to narrow on these orders" : "Choose the knitter first"}
                  onChange={(v) => setFacet("group", v)}
                />
                <FilterPill
                  label="Order Type"
                  family="order"
                  icon={LayoutGrid}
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
              </>
            )}
            <FilterPill
              id="grn-orders"
              label="Knitting Orders"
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
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b-2 border-primary/60 pb-1 text-sm">
                        <Link href={`/process/knitting-hub/${b.doc.id}`} className="font-mono font-bold text-primary hover:underline">
                          {b.doc.code ?? "(no number)"}
                        </Link>
                        {b.doc.order_number ? null : <span className="text-muted-foreground">{NO_RE_LABEL}</span>}
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {`Yarn issued ${fmtNumber(b.a.yarn_sent_kg)} kg · fabric ${fmtNumber(b.fabric)} of ${fmtNumber(b.a.programmed_kg)} kg`}
                        </span>
                        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${tone(b)}`}>
                          {/* VAR-01 (QA 2026-11-19): this chip is YARN still at the knitter once the GRN saves
                              (sent − fabric − returned), against yarn sent — a different measure from a
                              line's Gain / To come, so it says "yarn" and "process loss" in words. */}
                          {`${b.left < 0 ? `Fabric over yarn by ${fmtNumber(-b.left)} kg · process gain` : `Yarn at knitter ${fmtNumber(b.left)} kg · process loss`} ${b.pct == null ? "—" : `${fmtNumber(Math.abs(b.pct))} %`}${b.a.allowed_loss_pct == null ? "" : ` · allowed ${fmtNumber(b.a.allowed_loss_pct)} %`}`}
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

          {closing ? (
            <FieldRow>
              <Field label="Reason for the write-off" required={needReason} w="name">
                <Input value={reason} onChange={(e) => setReason(e.target.value)} required={needReason} disabled={!needReason} placeholder={needReason ? "" : "Nothing left to write off"} />
              </Field>
            </FieldRow>
          ) : null}
        </div>
        </fieldset>

        {canEdit ? (
          <div className={DOC_BOTTOM_BAR}>
            {/* An edit never closes the order (0884) — Close stays on the order and on a new GRN. */}
            {edit ? null : <Toggle checked={closing} onChange={setCloseAll} label="Close & Completion" disabled={!docs.length || anyPending} />}
            {anyPending ? <span className="text-sm text-muted-foreground">Decide Pending QC first</span> : null}
            {closing ? (
              <span className="text-sm text-muted-foreground">
                {`Closes ${docs.length === 1 ? "the order" : `all ${docs.length} orders`} on Save${leftToWriteOff > 0.0005 ? ` — ${fmtNumber(leftToWriteOff)} kg written off` : ""}`}
              </span>
            ) : null}
            <div className="ml-auto flex items-center gap-2">
              <Button type="button" variant="outline" disabled={isPending} onClick={() => router.push("/process/knitting-receipts")}>
                Cancel
              </Button>
              <Button type="button" disabled={isPending || !canSave} onClick={() => setConfirm(true)}>
                Save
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
      <ConfirmDialog
        open={confirm}
        title={
          edit
            ? `Save the changes to ${edit.code ?? "this Fabric Receipt"}?`
            : `Save this GRN for ${docs.length === 1 ? (docs[0].code ?? "the knitting order") : `${docs.length} knitting orders`}?`
        }
        body={[
          edit
            ? `The receipt's posting is reversed and posted again with ${fmtNumber(totalNow)} kg — stock, the yarn it used and the draft bill follow the new figures. Its number stays ${edit.code ?? "the same"}.`
            : `${fmtNumber(keptNow)} kg of fabric goes into stock, and the yarn it used (by blend %) comes off what the knitter holds. A draft bill is raised per order at fabric kg × rate.`,
          pendingCount ? `${pendingCount} line${pendingCount === 1 ? "" : "s"} wait${pendingCount === 1 ? "s" : ""} on Knitting ▸ Pending QC — no stock, no bin and no bill until decided.` : null,
          failedCount ? `${failedCount} failed line${failedCount === 1 ? "" : "s"} go${failedCount === 1 ? "es" : ""} back on a Rejection / Replacement DC — never billed.` : null,
          closing
            ? `Close & Completion: ${docs.map((d) => d.code ?? "—").join(", ")} close now${leftToWriteOff > 0.0005 ? `, writing off ${fmtNumber(leftToWriteOff)} kg still at the knitter` : ""}.`
            : null,
        ]
          .filter(Boolean)
          .join(" ")}
        confirmLabel="Save"
        tone="primary"
        isPending={isPending}
        onConfirm={save}
        onCancel={() => setConfirm(false)}
      />
    </div>
  );
}
