import "server-only";
import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";
import { getAppRules } from "@/lib/admin/app-rules";
import { knitCloseLimit } from "./knit-close-gate";
import { withCreators } from "@/lib/created-by";
import { getCurrentLocation } from "@/lib/auth/location";
import { isInactive } from "@/lib/masters/inactive";
import { currentFabricBom } from "@/lib/orders/fabric-requirement/service";
import { getBomYarnComposition, getGaugeRows } from "@/lib/orders/fabric-bom/service";
import { withYdRepeatBlend, type YdBlendRepeat } from "@/lib/orders/fabric-bom/yarn-dyed";
import {
  knitSourceKey,
  type KnitCandidate,
  type KnitCandidatesResult,
  type KnitFabric,
  type KnitOption,
  type KnitPartyTarget,
  type KnitWidthForm,
  type KnittingOrder,
  type KnittingOrderListRow,
  type KnitGroupType,
  type KnitOrderType,
  type KnittingOrderStatus,
  type KnitYarnAtKnitter,
} from "./knitting-types";
import { knitPlacedKg, knitReceivedKg, knitYarnBackKg, type KnitReceivedRow } from "./knit-placed";
import type { KnitFabricBinInput, KnitFabricSizeInput, KnitQcAction, KnitQcStatus } from "./knitting-qc-types";

/** 0882: a QC-FAILED fabric line never counts as received — passed and pending do. Every net_kg sum filters by it. */
const qcCounts = (f: { qc_status?: string | null }) => f.qc_status !== "failed";

/**
 * KNITTING HUB reads (DB 0825, doc/process/knitting-plan.md).
 *
 * A FAILED QUERY IS AN ERROR, NOT AN EMPTY LIST: every read below throws or refuses on
 * `error`, because an empty knitting register and a broken one look identical (AGENTS.md,
 * "A SECOND FK BREAKS EVERY EXISTING EMBED").
 */

const num = (v: unknown): number => (v == null || v === "" ? 0 : Number(v));
const numN = (v: unknown): number | null => (v == null || v === "" ? null : Number(v));
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

/** Distinct RE numbers in first-seen order, joined — or null when there are none. */
const reNumbers = (xs: (string | null)[]): string | null => {
  const u = [...new Set(xs.filter((x): x is string => !!x))];
  return u.length ? u.join(", ") : null;
};

/** A Knitting Order's REs from its fabric lines (0836), else its header's — for a receipt's RE No. */
const koReNos = (ko: { so?: unknown; kf?: unknown } | null): string | null =>
  reNumbers(
    ((ko?.kf as { fso: unknown }[] | null) ?? []).map((f) => one(f.fso as { order_number: string | null } | null)?.order_number ?? null),
  ) ??
  one(ko?.so as { order_number: string | null } | null)?.order_number ??
  null;

/** DC statuses that mean the goods have left (a draft has moved nothing; a cancelled one never will). */
const SENT_DC = ["issued", "dispatched", "partially_returned", "received", "closed"];

export async function listKnittingOrders(): Promise<KnittingOrderListRow[]> {
  const s = await createClient();
  const { data, error } = await s
    .from("process_orders")
    .select(
      "id, code, status, vendor_id, order_date, expected_date, created_at, created_by, is_by_vendor, iwo_id, " +
        "iwo:internal_work_orders!iwo_id(code, is_sample), " +
        "vendor:master_vendors!vendor_id(name), so:sales_orders!sales_order_id(id, order_number, buyer:buyers!buyer_id(name)), " +
        "fabrics:process_order_knit_fabrics(programmed_kg, so:sales_orders!sales_order_id(id, order_number, buyer:buyers!buyer_id(name)), " +
        "fabric:items!fabric_item_id(category_id, category:categories!category_id(name)), " +
        "yarns:process_order_knit_yarns(id, yarn_item_id, required_kg, process_order_line_id, by_vendor, yarn:items!yarn_item_id(name)))",
    )
    .eq("process_type", "knitting")
    // LISTED IN ENTRY ORDER — 1, 2, 3 (user 2026-09-22).
    .order("created_at", { ascending: true });
  if (error) throw new Error(`Could not read the knitting orders: ${error.message}`);

  type Yarn = { id: string; yarn_item_id: string; required_kg: number | null; process_order_line_id: string | null; by_vendor: boolean | null; yarn: unknown };
  type Fabric = { programmed_kg: number; so: unknown; fabric: unknown; yarns: Yarn[] | null };
  const raw = (data ?? []) as unknown as Record<string, unknown>[];
  const fabricsOf = (r: Record<string, unknown>) => (r.fabrics as Fabric[] | null) ?? [];

  // LIVE STOCK METRICS (Session 2, 2026-11-14). Two reads beside the list, in parallel: what has
  // left on sent DCs per order line (the rule getKnittingOrder uses), and this unit's bin stock
  // per yarn. Computed here, not in a view: the spec's view named knitting_programs, which 0828
  // dropped, and a KO's DCs are reached through process_order_line_id (0832), never the DC header.
  const lineIds = raw
    .flatMap((r) => fabricsOf(r).flatMap((f) => (f.yarns ?? []).map((y) => y.process_order_line_id)))
    .filter((x): x is string => !!x);
  const reIdsOnList = raw.flatMap((r) => [one(r.so as { id: string } | null)?.id, ...fabricsOf(r).map((f) => one(f.so as { id: string } | null)?.id)]).filter((x): x is string => !!x);
  const [sentByLine, stockByItem, partyByRe] = await Promise.all([
    sentKgByLine(s, lineIds),
    unitStockByItem(s),
    garmentOrderParty(s, reIdsOnList),
  ]);

  const live = (st: KnittingOrderStatus) => st === "draft" || st === "issued" || st === "in_process" || st === "partially_received";
  const r3 = (n: number) => Math.round(n * 1000) / 1000;

  return withCreators(
    raw.map((r) => {
      const fabrics = fabricsOf(r);
      const status = r.status as KnittingOrderStatus;
      const cats = new Map<string, string>();
      for (const f of fabrics) {
        const it = one(f.fabric as { category_id: string | null; category: unknown } | null);
        if (it?.category_id) cats.set(it.category_id, one(it.category as { name: string | null } | null)?.name ?? "—");
      }
      let program = 0;
      let issued = 0;
      let pending = 0;
      // Pending per YARN ITEM: one yarn on two fabrics draws on the same bins, so it is checked once.
      const pendingByItem = new Map<string, { name: string; kg: number }>();
      /* ONE YARN LINE PER FABRIC (0895): the dias of a fabric share an order line, so its sent kg is
         split over their rows by required kg — counted once, not once per dia. */
      const reqOfLine = new Map<string, number>();
      for (const f of fabrics) for (const y of f.yarns ?? []) if (y.process_order_line_id && !y.by_vendor) reqOfLine.set(y.process_order_line_id, (reqOfLine.get(y.process_order_line_id) ?? 0) + num(y.required_kg));
      for (const f of fabrics) {
        for (const y of f.yarns ?? []) {
          // BY VENDOR (0857): the knitter's own yarn is never ours to issue.
          if (y.by_vendor) continue;
          const req = num(y.required_kg);
          /* A RETURN SHRINKS THE KO (0884, client 2026-11-19 — reverses 0848's "owed again"): yarn the
             knitter returned, or moved onto another KO (0833), is NOT sent again on this order; the
             RE's To Program balance rises instead (knitPlacedKg). So sent is simply what left. */
          const lineReq = y.process_order_line_id ? (reqOfLine.get(y.process_order_line_id) ?? 0) : 0;
          const sent = y.process_order_line_id ? (sentByLine.get(y.process_order_line_id) ?? 0) * (lineReq > 0 ? req / lineReq : 1) : 0;
          const left = Math.max(req - sent, 0);
          program += req;
          issued += sent;
          pending += left;
          if (left > 0) {
            const t = pendingByItem.get(y.yarn_item_id) ?? { name: one(y.yarn as { name: string } | null)?.name ?? "Yarn", kg: 0 };
            t.kg += left;
            pendingByItem.set(y.yarn_item_id, t);
          }
        }
      }
      const short = [...pendingByItem.entries()]
        .map(([item, p]) => ({ name: p.name, gap: p.kg - (stockByItem.get(item) ?? 0) }))
        .filter((x) => x.gap > 1e-6)
        .map((x) => `${x.name} — short ${r3(x.gap)} kg`);
      return {
        id: r.id as string,
        code: (r.code as string | null) ?? null,
        status,
        vendor_id: (r.vendor_id as string | null) ?? null,
        vendor_name: one(r.vendor as { name: string } | null)?.name ?? null,
        // Every RE on the order (0836), the header's when no fabric names one.
        order_number:
          reNumbers(fabrics.map((f) => one(f.so as { order_number: string | null } | null)?.order_number ?? null)) ??
          one(r.so as { order_number: string | null } | null)?.order_number ??
          null,
        order_date: (r.order_date as string | null) ?? null,
        expected_date: (r.expected_date as string | null) ?? null,
        programmed_kg: fabrics.reduce((t, f) => t + num(f.programmed_kg), 0),
        fabric_count: fabrics.length,
        categories: [...cats.entries()].map(([id, name]) => ({ id, name })),
        yarn_program_kg: r3(program),
        yarn_issued_kg: r3(issued),
        // AUTOMATIC CLEARANCE (client 2026-11-14): a closed / cancelled / received order owes nothing.
        yarn_pending_kg: live(status) ? r3(pending) : 0,
        stock_status: !live(status) || pending <= 1e-6 ? null : short.length ? ("deficit" as const) : ("available" as const),
        stock_short: short,
        yarn_stock_kg: r3([...pendingByItem.keys()].reduce((t, item) => t + (stockByItem.get(item) ?? 0), 0)),
        ...(() => {
          // Every RE on the order and its buyer — the drawer's RE No / Buyer facets (header RE when no line names one).
          type So = { id: string; order_number: string | null; buyer: unknown } | null;
          const sos = [...fabrics.map((f) => one(f.so as So)), one(r.so as So)].filter((x): x is NonNullable<So> => !!x);
          const res = [...new Set(sos.map((x) => x.order_number).filter((x): x is string => !!x))];
          // THE BUYER LIVES ON THE GARMENT ORDER (client 2026-11-19): Order Entry never sets
          // sales_orders.buyer_id, so the RE's buyer is the fallback, not the source.
          const buyerOf = (x: NonNullable<So>) => partyByRe.get(x.id) ?? one(x.buyer as { name: string | null } | null)?.name ?? null;
          const buyers = [...new Set(sos.map(buyerOf).filter((x): x is string => !!x))];
          // One entry per RE: its buyer and the categories of ITS fabric lines (a line naming no RE is the header's).
          const headerSo = one(r.so as So);
          const details = new Map<string, { re_no: string; buyer: string | null; categories: Set<string> }>();
          for (const x of sos) if (x.order_number && !details.has(x.id)) details.set(x.id, { re_no: x.order_number, buyer: buyerOf(x), categories: new Set() });
          for (const f of fabrics) {
            const so = one(f.so as So) ?? headerSo;
            const name = one(one(f.fabric as { category: unknown } | null)?.category as { name: string | null } | null)?.name;
            if (so && name) details.get(so.id)?.categories.add(name);
          }
          const re_details = [...details.values()].map((d) => ({ re_no: d.re_no, buyer: d.buyer, categories: [...d.categories].sort() }));
          // GRN facets (2026-11-19): RE / IWO / sample IWO, and the group they make.
          const iwo = one(r.iwo as { code: string | null; is_sample: boolean | null } | null);
          const types: KnitOrderType[] = [];
          if (sos.length) types.push("re");
          if (r.iwo_id) types.push(iwo?.is_sample ? "sample" : "iwo");
          const group: KnitGroupType = types.includes("re") ? "bulk" : types.includes("sample") ? "sample" : "general";
          return { re_numbers: res, buyer_names: buyers, re_details, order_types: types, group_type: group, iwo_code: iwo?.code ?? null };
        })(),
        is_by_vendor: !!r.is_by_vendor,
        created_at: r.created_at as string,
        created_by: (r.created_by as string | null) ?? null,
      };
    }),
  );
}

type Sb = Awaited<ReturnType<typeof createClient>>;

/** Each RE's party from its LATEST garment order (`garment_order_amendments.customer_id`) — where Order Entry keeps it. */
async function garmentOrderParty(s: Sb, reIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = [...new Set(reIds)];
  if (!ids.length) return out;
  const { data, error } = await s
    .from("garment_order_amendments")
    .select("sales_order_id, created_at, customer:customers!customer_id(name)")
    .in("sales_order_id", ids)
    .order("created_at", { ascending: false });
  if (error) throw new Error(`Could not read the orders' buyers: ${error.message}`);
  const seen = new Set<string>();
  for (const g of (data ?? []) as { sales_order_id: string | null; customer: unknown }[]) {
    if (!g.sales_order_id || seen.has(g.sales_order_id)) continue;
    seen.add(g.sales_order_id);
    const name = one(g.customer as { name: string | null } | null)?.name;
    if (name) out.set(g.sales_order_id, name);
  }
  return out;
}

/** Kg sent per process order line on DCs that have left (SENT_DC). Chunked: a long `in` list overflows the URL. */
async function sentKgByLine(s: Sb, lineIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const ids = [...new Set(lineIds)];
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 150) chunks.push(ids.slice(i, i + 150));
  const results = await Promise.all(
    chunks.map((c) =>
      s
        .from("dc_line_items")
        .select("process_order_line_id, sent_qty, dc:delivery_challans!inner(status)")
        .in("process_order_line_id", c)
        .in("dc.status", SENT_DC),
    ),
  );
  for (const res of results) {
    if (res.error) throw new Error(`Could not read the yarn sent so far: ${res.error.message}`);
    for (const l of (res.data ?? []) as unknown as { process_order_line_id: string; sent_qty: number }[]) {
      out.set(l.process_order_line_id, (out.get(l.process_order_line_id) ?? 0) + num(l.sent_qty));
    }
  }
  return out;
}

/** On-hand qty per item across this unit's stores and bins — the balances the editor's In Stock reads. */
async function unitStockByItem(s: Sb): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const { location } = await getCurrentLocation();
  if (!location) return out;
  const { data, error } = await s.from("stock_bin_balances").select("item_id, quantity").eq("location_id", location.id).gt("quantity", 0);
  if (error) throw new Error(`Could not read the yarn stock: ${error.message}`);
  for (const b of (data ?? []) as { item_id: string; quantity: number }[]) out.set(b.item_id, (out.get(b.item_id) ?? 0) + num(b.quantity));
  return out;
}

/**
 * 0923 — THE SIZES A FLAT-KNIT TRIM IS MADE IN (client 2026-11-20): a collar or cuff is knitted per
 * garment size, so its receipt opens one row per size asking Pieces and Weight. The sizes and the
 * garment pieces planned per size come from the RE's CURRENT Fabric BOM (latest sent Order Entry
 * document → its latest non-draft BOM) — the requirement rows for that fabric, summed over colourways.
 * Keyed by the knitting-order line. An empty list means the receipt asks one row of pieces + kg.
 */
async function flatKnitSizes(
  s: Awaited<ReturnType<typeof createClient>>,
  lines: { id: string; item_id: string; sales_order_id: string | null }[],
): Promise<Map<string, { size_id: string; size_name: string; planned_pcs: number }[]>> {
  const out = new Map<string, { size_id: string; size_name: string; planned_pcs: number }[]>();
  const soIds = [...new Set(lines.map((l) => l.sales_order_id).filter((x): x is string => !!x))];
  if (!soIds.length) return out;
  const { data: gos, error: gErr } = await s
    .from("garment_order_amendments")
    .select("id, sales_order_id, created_at")
    .in("sales_order_id", soIds)
    .eq("is_draft", false)
    .order("created_at", { ascending: false });
  if (gErr) throw new Error(`Could not read the orders for the flat-knit sizes: ${gErr.message}`);
  const goOfSo = new Map<string, string>();
  for (const g of (gos ?? []) as { id: string; sales_order_id: string }[]) if (!goOfSo.has(g.sales_order_id)) goOfSo.set(g.sales_order_id, g.id);
  if (!goOfSo.size) return out;
  const { data: boms, error: bErr } = await s
    .from("order_fabric_boms")
    .select("id, garment_order_id, bom_date")
    .in("garment_order_id", [...goOfSo.values()])
    .eq("is_draft", false)
    .order("bom_date", { ascending: false });
  if (bErr) throw new Error(`Could not read the Fabric BOMs for the flat-knit sizes: ${bErr.message}`);
  const bomOfGo = new Map<string, string>();
  for (const b of (boms ?? []) as { id: string; garment_order_id: string }[]) if (!bomOfGo.has(b.garment_order_id)) bomOfGo.set(b.garment_order_id, b.id);
  const bomIds = [...new Set(bomOfGo.values())];
  if (!bomIds.length) return out;
  const { data: reqs, error: rErr } = await s
    .from("order_fabric_bom_requirements")
    // Sizes have no sort column of their own; the BOM's row order (`sno`) follows the order's size run.
    .select("bom_id, item_id, size_id, basis_qty, sno, size:config_lookups!size_id(name)")
    .in("bom_id", bomIds)
    .in("item_id", [...new Set(lines.map((l) => l.item_id))]);
  if (rErr) throw new Error(`Could not read the flat-knit sizes: ${rErr.message}`);
  type Req = { bom_id: string; item_id: string; size_id: string | null; basis_qty: number | null; sno: number | null; size: unknown };
  for (const l of lines) {
    const go = l.sales_order_id ? goOfSo.get(l.sales_order_id) : undefined;
    const bom = go ? bomOfGo.get(go) : undefined;
    if (!bom) continue;
    const bySize = new Map<string, { size_id: string; size_name: string; planned_pcs: number; sort: number }>();
    for (const q of (reqs ?? []) as Req[]) {
      if (q.bom_id !== bom || q.item_id !== l.item_id || !q.size_id) continue;
      const sz = one(q.size as { name: string | null } | null);
      const cur = bySize.get(q.size_id) ?? { size_id: q.size_id, size_name: sz?.name ?? "—", planned_pcs: 0, sort: q.sno ?? 9999 };
      cur.planned_pcs += Number(q.basis_qty ?? 0);
      cur.sort = Math.min(cur.sort, q.sno ?? 9999);
      bySize.set(q.size_id, cur);
    }
    out.set(
      l.id,
      [...bySize.values()].sort((a, b) => a.sort - b.sort || a.size_name.localeCompare(b.size_name)).map(({ sort: _sort, ...x }) => x),
    );
  }
  return out;
}

export async function getKnittingOrder(id: string): Promise<KnittingOrder | null> {
  const s = await createClient();
  const { data, error } = await s
    .from("process_orders")
    .select(
      "id, code, status, process_type, vendor_id, sales_order_id, order_date, expected_date, allowed_loss_pct, notes, total_amount, created_at, created_by, close_pending, close_reason, close_remark, cancel_reason, gst_rate_pct, is_by_vendor, rate_approval, rate_approval_note, " +
        "vendor:master_vendors!vendor_id(name), so:sales_orders!sales_order_id(order_number), " +
        "fabrics:process_order_knit_fabrics(id, sno, sales_order_id, fabric_item_id, source_key, width_form, knit_dia, finished_dia, gsm, knit_gsm, loop_length, loop_length_ref, gauge_id, ply, programmed_kg, roll_weight_kg, expected_rolls, rate_per_kg, " +
        "fabric:items!fabric_item_id(name, category_id, category:categories!category_id(name), structure:config_lookups!fabric_structure_id(code)), fso:sales_orders!sales_order_id(order_number), gauge:config_lookups!gauge_id(name), " +
        "yarns:process_order_knit_yarns(id, sno, yarn_item_id, blend_pct, allowance_pct, required_kg, bag_weight_kg, required_bags, dc_cap_override_kg, process_order_line_id, by_vendor, yarn:items!yarn_item_id(name)))",
    )
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Could not read the knitting order: ${error.message}`);
  if (!data) return null;
  const r = data as unknown as Record<string, unknown>;
  if (r.process_type !== "knitting") return null;

  type YarnRow = {
    id: string; sno: number; yarn_item_id: string; blend_pct: number; allowance_pct: number; required_kg: number;
    bag_weight_kg: number | null; required_bags: number | null; dc_cap_override_kg: number | null; process_order_line_id: string | null;
    by_vendor: boolean | null;
    yarn: { name: string } | { name: string }[] | null;
  };
  type FabricItem = { name: string; category_id?: string | null; category?: { name: string | null } | { name: string | null }[] | null; structure?: { code: string | null } | { code: string | null }[] | null };
  type FabricRow = Omit<KnitFabric, "fabric_name" | "yarns" | "re_no" | "category_id" | "category_name"> & {
    fabric: FabricItem | FabricItem[] | null;
    fso: { order_number: string | null } | { order_number: string | null }[] | null;
    gauge: { name: string | null } | { name: string | null }[] | null;
    yarns: YarnRow[] | null;
  };
  const fabricRows = ((r.fabrics as FabricRow[] | null) ?? []).sort((a, b) => a.sno - b.sno);

  // What has left on Process DCs, per order line (= per yarn row).
  const lineIds = fabricRows.flatMap((f) => (f.yarns ?? []).map((y) => y.process_order_line_id)).filter((x): x is string => !!x);
  const sentByLine = new Map<string, number>();
  if (lineIds.length) {
    const { data: dcl, error: dcErr } = await s
      .from("dc_line_items")
      .select("process_order_line_id, sent_qty, dc:delivery_challans!inner(status)")
      .in("process_order_line_id", lineIds)
      .in("dc.status", SENT_DC);
    if (dcErr) throw new Error(`Could not read the yarn sent so far: ${dcErr.message}`);
    for (const l of (dcl ?? []) as unknown as { process_order_line_id: string; sent_qty: number }[]) {
      sentByLine.set(l.process_order_line_id, (sentByLine.get(l.process_order_line_id) ?? 0) + num(l.sent_qty));
    }
  }

  // The Yarn DCs carrying this order's lines (0832: one DC may carry several Knitting Orders,
  // so never `delivery_challans.process_order_id`) — and only THIS order's kg on each. Separate
  // reads: delivery_challans carries several FKs to the same tables (AGENTS.md "A SECOND FK").
  const dcLines = lineIds.length
    ? await s.from("dc_line_items").select("delivery_challan_id, sent_qty, bags").in("process_order_line_id", lineIds)
    : { data: [], error: null };
  const dcIds = [...new Set(((dcLines.data ?? []) as { delivery_challan_id: string }[]).map((l) => l.delivery_challan_id))];
  const { data: dcRows, error: dcListErr } = dcIds.length
    ? await s.from("delivery_challans").select("id, code, dc_date, status, created_at, knit_transfer_from").in("id", dcIds).order("created_at", { ascending: true })
    : { data: [], error: null };
  if (dcListErr) throw new Error(`Could not read the yarn DCs: ${dcListErr.message}`);
  // A paper DC (0833) names the order its yarn was moved from.
  const fromIds = [...new Set(((dcRows ?? []) as { knit_transfer_from: string | null }[]).map((d) => d.knit_transfer_from).filter((x): x is string => !!x))];
  const movedFromCode = new Map<string, string>();
  if (fromIds.length) {
    const { data: fromRows } = await s.from("process_orders").select("id, code").in("id", fromIds);
    for (const f of (fromRows ?? []) as { id: string; code: string | null }[]) movedFromCode.set(f.id, f.code ?? "another order");
  }
  if (dcLines.error) throw new Error(`Could not read the yarn DC lines: ${dcLines.error.message}`);
  const dcSum = new Map<string, { kg: number; bags: number | null }>();
  for (const l of (dcLines.data ?? []) as { delivery_challan_id: string; sent_qty: number; bags: number | null }[]) {
    const t = dcSum.get(l.delivery_challan_id) ?? { kg: 0, bags: null };
    t.kg += num(l.sent_qty);
    if (l.bags != null) t.bags = (t.bags ?? 0) + Number(l.bags);
    dcSum.set(l.delivery_challan_id, t);
  }

  // Phase 3 (0830): what came back, and where each kilo of yarn went.
  const [rcRes, kyRes, rateRes, rules, isAdmin] = await Promise.all([
    s
      .from("knitting_receipts")
      .select("id, kind, code, receipt_date, vendor_dc_no, created_at, payable_id, fabrics:knitting_receipt_fabrics(knit_fabric_id, rolls, net_kg, qc_status)")
      .eq("process_order_id", id)
      .order("created_at", { ascending: true }),
    s.from("knitting_receipt_yarns").select("receipt_id, knit_yarn_id, kind, qty_kg").eq("process_order_id", id),
    // 0845 — each fabric line's approved budget Knitting rate (null = none to compare).
    s.rpc("knitting_rate_lines", { p_order_id: id }),
    // 0917 — the close gate: the Admin's loss / gain limit, and whether this viewer is an Admin.
    getAppRules(),
    can("system_admin", "edit"),
  ]);
  // A read failure here only hides the budget column; it never blocks opening the order.
  const budgetRate = new Map(
    ((rateRes.data ?? []) as { knit_fabric_id: string; budget_rate: number | null }[]).map((x) => [x.knit_fabric_id, x.budget_rate == null ? null : Number(x.budget_rate)]),
  );
  if (rcRes.error) throw new Error(`Could not read the fabric receipts: ${rcRes.error.message}`);
  if (kyRes.error) throw new Error(`Could not read the yarn accounting: ${kyRes.error.message}`);
  const flatSizes = await flatKnitSizes(
    s,
    fabricRows
      .filter((f) => one(one(f.fabric)?.structure ?? null)?.code === "flat_knit")
      .map((f) => ({ id: f.id, item_id: f.fabric_item_id, sales_order_id: f.sales_order_id ?? ((r.sales_order_id as string | null) ?? null) })),
  );
  type RcRow = { id: string; kind: "fabric" | "yarn_return"; code: string | null; receipt_date: string; vendor_dc_no: string | null; payable_id: string | null; fabrics: { knit_fabric_id: string; rolls: number | null; net_kg: number; qc_status: string | null }[] | null };
  // 0882: a QC-FAILED line went back to the knitter — it is never "received" (passed + pending are).
  const receiptsRaw = ((rcRes.data ?? []) as unknown as RcRow[]).map((rc) => ({ ...rc, fabrics: (rc.fabrics ?? []).filter(qcCounts) }));
  const yarnMoves = (kyRes.data ?? []) as { receipt_id: string | null; knit_yarn_id: string; kind: "used" | "returned" | "written_off" | "transferred"; qty_kg: number }[];
  const byYarn = new Map<string, { used: number; returned: number; written_off: number; transferred: number }>();
  const returnedByReceipt = new Map<string, number>();
  for (const m of yarnMoves) {
    const t = byYarn.get(m.knit_yarn_id) ?? { used: 0, returned: 0, written_off: 0, transferred: 0 };
    t[m.kind] += num(m.qty_kg);
    byYarn.set(m.knit_yarn_id, t);
    if (m.kind === "returned" && m.receipt_id) returnedByReceipt.set(m.receipt_id, (returnedByReceipt.get(m.receipt_id) ?? 0) + num(m.qty_kg));
  }
  const fabricIn = new Map<string, { kg: number; rolls: number }>();
  for (const rc of receiptsRaw) for (const f of rc.fabrics ?? []) {
    const t = fabricIn.get(f.knit_fabric_id) ?? { kg: 0, rolls: 0 };
    t.kg += num(f.net_kg);
    t.rolls += num(f.rolls);
    fabricIn.set(f.knit_fabric_id, t);
  }
  const payIds = receiptsRaw.map((x) => x.payable_id).filter((x): x is string => !!x);
  const bills = new Map<string, number>();
  if (payIds.length) {
    const { data: pays } = await s.from("payables").select("id, total_amount").in("id", payIds);
    for (const p of (pays ?? []) as { id: string; total_amount: number }[]) bills.set(p.id, num(p.total_amount));
  }
  const r3 = (n: number) => Math.round(n * 1000) / 1000;

  /* ONE YARN LINE PER FABRIC (0895): every finishing dia of a fabric points its yarn rows at ONE
     order line, so a line's sent kg belongs to all of them together. It is reported once — on the
     line's FIRST row (fabric sno, then yarn sno) — with the line's at-knitter net of every row's
     moves; the other rows read 0. A sum over the rows is then the line's own figure, never N×. */
  const leadOfLine = new Map<string, string>();
  const movesOfLine = new Map<string, number>();
  for (const f of fabricRows) {
    for (const y of [...(f.yarns ?? [])].sort((a, b) => a.sno - b.sno)) {
      if (!y.process_order_line_id) continue;
      if (!leadOfLine.has(y.process_order_line_id)) leadOfLine.set(y.process_order_line_id, y.id);
      const m = byYarn.get(y.id);
      const moved = (m?.used ?? 0) + (m?.returned ?? 0) + (m?.written_off ?? 0) + (m?.transferred ?? 0);
      movesOfLine.set(y.process_order_line_id, (movesOfLine.get(y.process_order_line_id) ?? 0) + moved);
    }
  }
  const lineSent = (y: { id: string; process_order_line_id: string | null }) =>
    y.process_order_line_id && leadOfLine.get(y.process_order_line_id) === y.id ? (sentByLine.get(y.process_order_line_id) ?? 0) : 0;
  const lineAtKnitter = (y: { id: string; process_order_line_id: string | null }) =>
    y.process_order_line_id && leadOfLine.get(y.process_order_line_id) === y.id
      ? Math.max(0, (sentByLine.get(y.process_order_line_id) ?? 0) - (movesOfLine.get(y.process_order_line_id) ?? 0))
      : 0;

  const doc = {
    id: r.id as string,
    code: (r.code as string | null) ?? null,
    status: r.status as KnittingOrderStatus,
    vendor_id: r.vendor_id as string,
    vendor_name: one(r.vendor as { name: string } | null)?.name ?? null,
    sales_order_id: (r.sales_order_id as string | null) ?? null,
    order_number:
      reNumbers(fabricRows.map((f) => one(f.fso)?.order_number ?? null)) ??
      one(r.so as { order_number: string | null } | null)?.order_number ??
      null,
    res: (() => {
      const seen = new Map<string, string | null>();
      for (const f of fabricRows) if (f.sales_order_id && !seen.has(f.sales_order_id)) seen.set(f.sales_order_id, one(f.fso)?.order_number ?? null);
      const head = (r.sales_order_id as string | null) ?? null;
      if (head && !seen.size) seen.set(head, one(r.so as { order_number: string | null } | null)?.order_number ?? null);
      return [...seen].map(([id, order_number]) => ({ id, order_number }));
    })(),
    order_date: (r.order_date as string | null) ?? null,
    expected_date: (r.expected_date as string | null) ?? null,
    allowed_loss_pct: numN(r.allowed_loss_pct),
    notes: (r.notes as string | null) ?? null,
    total_amount: num(r.total_amount),
    created_at: r.created_at as string,
    created_by: (r.created_by as string | null) ?? null,
    fabrics: fabricRows.map((f) => ({
      id: f.id,
      sno: f.sno,
      sales_order_id: f.sales_order_id ?? ((r.sales_order_id as string | null) ?? null),
      re_no: one(f.fso)?.order_number ?? one(r.so as { order_number: string | null } | null)?.order_number ?? null,
      fabric_item_id: f.fabric_item_id,
      fabric_name: one(f.fabric)?.name ?? "",
      category_id: one(f.fabric)?.category_id ?? null,
      category_name: one(one(f.fabric)?.category ?? null)?.name ?? null,
      fabric_structure: one(one(f.fabric)?.structure ?? null)?.code ?? null,
      flat_sizes: flatSizes.get(f.id) ?? [],
      source_key: f.source_key,
      width_form: (f.width_form as KnitWidthForm | null) ?? null,
      knit_dia: f.knit_dia,
      finished_dia: f.finished_dia,
      gsm: numN(f.gsm),
      knit_gsm: numN(f.knit_gsm) ?? numN(f.gsm),
      loop_length: numN(f.loop_length),
      loop_length_ref: numN(f.loop_length_ref),
      gauge_id: f.gauge_id,
      gauge_name: one(f.gauge)?.name ?? null,
      ply: f.ply,
      programmed_kg: num(f.programmed_kg),
      roll_weight_kg: numN(f.roll_weight_kg),
      expected_rolls: numN(f.expected_rolls),
      rate_per_kg: num(f.rate_per_kg),
      budget_rate: budgetRate.get(f.id) ?? null,
      yarns: (f.yarns ?? [])
        .sort((a, b) => a.sno - b.sno)
        .map((y) => ({
          id: y.id,
          yarn_item_id: y.yarn_item_id,
          yarn_name: one(y.yarn)?.name ?? "",
          blend_pct: num(y.blend_pct),
          allowance_pct: num(y.allowance_pct),
          required_kg: num(y.required_kg),
          bag_weight_kg: numN(y.bag_weight_kg),
          required_bags: numN(y.required_bags),
          dc_cap_override_kg: numN(y.dc_cap_override_kg),
          process_order_line_id: y.process_order_line_id,
          by_vendor: !!y.by_vendor,
          // 0895: the shared line's figures, on its first row only (lineSent / lineAtKnitter above).
          dispatched_kg: lineSent(y),
          used_kg: r3(byYarn.get(y.id)?.used ?? 0),
          returned_kg: r3(byYarn.get(y.id)?.returned ?? 0),
          written_off_kg: r3(byYarn.get(y.id)?.written_off ?? 0),
          transferred_kg: r3(byYarn.get(y.id)?.transferred ?? 0),
          at_knitter_kg: r3(lineAtKnitter(y)),
        })),
      received_kg: r3(fabricIn.get(f.id)?.kg ?? 0),
      received_rolls: fabricIn.get(f.id)?.rolls ?? 0,
    })),
    receipts: receiptsRaw.map((rc) => ({
      id: rc.id,
      kind: rc.kind,
      code: rc.code,
      receipt_date: rc.receipt_date,
      vendor_dc_no: rc.vendor_dc_no,
      rolls: (rc.fabrics ?? []).reduce((t, f) => t + num(f.rolls), 0),
      fabric_kg: r3((rc.fabrics ?? []).reduce((t, f) => t + num(f.net_kg), 0)),
      returned_kg: r3(returnedByReceipt.get(rc.id) ?? 0),
      bill: rc.payable_id ? (bills.get(rc.payable_id) ?? null) : null,
    })),
    close_pending: !!r.close_pending,
    close_reason: (r.close_reason as string | null) ?? null,
    close_remark: (r.close_remark as string | null) ?? null,
    close_rule: {
      max_allowed_loss_pct: rules.max_allowed_loss_pct,
      limit_pct: knitCloseLimit(rules.max_allowed_loss_pct, numN(r.allowed_loss_pct)),
      is_admin: isAdmin,
    },
    cancel_reason: (r.cancel_reason as string | null) ?? null,
    gst_rate_pct: numN(r.gst_rate_pct),
    is_by_vendor: !!r.is_by_vendor,
    rate_approval: (r.rate_approval as KnittingOrder["rate_approval"]) ?? null,
    rate_approval_note: (r.rate_approval_note as string | null) ?? null,
    dcs: ((dcRows ?? []) as { id: string; code: string | null; dc_date: string | null; status: string; knit_transfer_from: string | null }[]).map((d) => ({
      id: d.id,
      code: d.code,
      dc_date: d.dc_date,
      status: d.status,
      moved_from: d.knit_transfer_from ? (movedFromCode.get(d.knit_transfer_from) ?? "another order") : null,
      kg: Math.round((dcSum.get(d.id)?.kg ?? 0) * 1000) / 1000,
      bags: dcSum.get(d.id)?.bags ?? null,
    })),
  };
  const [withCreator] = await withCreators([doc]);
  return withCreator as KnittingOrder;
}

/**
 * Vendors who knit: an APPROVED master vendor with a KNITTING process on its master
 * (`master_vendor_processes` → `processes.is_knitting`). The vendor a saved order already
 * names always survives (AGENTS.md, Disabled rows).
 */
/**
 * PARTY STOCK TARGETS (0837): the open Knitting Orders (issued · in knitting · partly received,
 * not waiting on a close) of a knitter OTHER than `vendorId`, in this unit, with the yarn items
 * each carries — a Yarn Return line can send yarn straight there. The server refuses a target
 * without the yarn (`knitting_transfer_to_party`); this list only offers ones that have it.
 */
// created-by: exempt -- an options feeder for the Party Stock picker, not a listing
export async function listKnitPartyTargets(vendorId: string | null, excludeOrderId: string): Promise<KnitPartyTarget[]> {
  const s = await createClient();
  const { data, error } = await s
    .from("process_orders")
    .select("id, code, vendor_id, close_pending, vendor:master_vendors!vendor_id(name), fabrics:process_order_knit_fabrics(yarns:process_order_knit_yarns(yarn_item_id))")
    .eq("process_type", "knitting")
    .in("status", ["issued", "in_process", "partially_received"])
    .neq("id", excludeOrderId)
    .order("created_at", { ascending: true });
  if (error) throw new Error(`Could not read the other knitters' orders: ${error.message}`);
  type Row = {
    id: string;
    code: string | null;
    vendor_id: string | null;
    close_pending: boolean | null;
    vendor: { name: string } | { name: string }[] | null;
    fabrics: { yarns: { yarn_item_id: string }[] | null }[] | null;
  };
  return ((data ?? []) as unknown as Row[])
    .filter((r) => !r.close_pending && r.vendor_id !== vendorId)
    .map((r) => ({
      id: r.id,
      code: r.code,
      vendor_name: one(r.vendor)?.name ?? null,
      yarn_item_ids: [...new Set((r.fabrics ?? []).flatMap((f) => (f.yarns ?? []).map((y) => y.yarn_item_id)))],
    }));
}

/** An RE the Knitting Order can take, with what the header pills filter it by. */
export type KnitOrderOption = {
  id: string;
  order_number: string | null;
  /** The party the RE is for — its garment order's customer (Order Entry writes no
   *  `sales_orders.buyer_id`), else the RE's buyer mapped to its customer (0380), else the buyer. */
  buyer_id: string | null;
  buyer_name: string | null;
  /** Ship date, else delivery date (the RE's, then its garment order's) — the "Ship date" pill's
   *  bands, and what a new KO's Delivery Date starts from. */
  ship_date: string | null;
  /** An approved (non-draft) Fabric BOM stands behind the RE — without one there is nothing to knit. */
  has_bom: boolean;
  /** Categories of the fabrics on that Fabric BOM. */
  category_ids: string[];
  /** Already on another (not cancelled) Knitting Order. */
  programmed: boolean;
};
export type KnitOrderChoices = { orders: KnitOrderOption[]; categories: { id: string; name: string }[] };

/**
 * The open REs for the KO header's pills (user 2026-11-13, screenshot 4143 + "we need all that
 * filters"): Raise PO's row, each pill meaning the knitting equivalent — Buyer, Category (the
 * fabrics on the current Fabric BOM), Ship date, Fabric BOM ready, Progress (programmed on
 * another KO). Same RE rows as `getOrdersForPicker` (not cancelled / closed, newest first).
 * "Current BOM" = the latest approved BOM of the RE's latest garment order — `currentFabricBom`'s
 * rule, read here for every RE in four list queries instead of one call per RE.
 * A failed read is an error, never an empty list (an empty picker reads as "nothing to knit").
 */
export async function getKnitOrderOptions(): Promise<KnitOrderChoices> {
  const s = await createClient();
  const [so, go, boms, kf] = await Promise.all([
    s
      .from("sales_orders")
      .select("id, order_number, buyer_id, ship_date, delivery_date, buyer:buyers!buyer_id(name, customer_id)")
      .not("status", "in", "(cancelled,closed)")
      .order("order_number", { ascending: false }),
    s
      .from("garment_order_amendments")
      .select("id, sales_order_id, created_at, delivery_date, customer_id, is_draft, customer:customers!customer_id(name)")
      .order("created_at", { ascending: false }),
    s.from("order_fabric_boms").select("id, garment_order_id, bom_date").eq("is_draft", false).order("bom_date", { ascending: false }),
    s.from("process_order_knit_fabrics").select("sales_order_id, po:process_orders!inner(status)"),
  ]);
  for (const r of [so, go, boms, kf]) if (r.error) throw new Error(`Could not read the orders: ${r.error.message}`);

  // Latest garment order per RE, then its latest approved Fabric BOM (lists come newest first).
  const goOf = new Map<string, string>();
  /* THE BUYER LIVES ON THE GARMENT ORDER (client 2026-11-19, "Buyer list is empty"): Order Entry
     saves the party as `garment_order_amendments.customer_id` and never sets
     `sales_orders.buyer_id` — every Raagam HO RE has a customer there and no buyer, so the pill
     offered "No buyer" alone. Read the latest garment order's customer first. */
  const goParty = new Map<string, { id: string; name: string | null; delivery: string | null }>();
  /* A DRAFT IS NOT AN ORDER YET (user 2026-11-20, screenshot 4277: three "General Work (No RE)" rows,
     all AARSAN). Since 0700 a draft takes no RE No, so its sales order has a NULL number — and this
     list labels a NULL number "General Work", which made three saved-but-unsent Order Entry drafts
     look like the General Work order. An RE whose every document is a draft is left off. */
  const liveSo = new Set<string>();
  const draftSo = new Set<string>();
  for (const g of (go.data ?? []) as { sales_order_id: string | null; is_draft: boolean | null }[]) {
    if (!g.sales_order_id) continue;
    if (g.is_draft) draftSo.add(g.sales_order_id);
    else liveSo.add(g.sales_order_id);
  }
  for (const g of (go.data ?? []) as { id: string; sales_order_id: string | null; delivery_date: string | null; customer_id: string | null; is_draft: boolean | null; customer: unknown }[]) {
    if (!g.sales_order_id || goOf.has(g.sales_order_id)) continue;
    if (g.is_draft) continue; // the latest LIVE document is the order's; a draft beside it is work in progress
    goOf.set(g.sales_order_id, g.id);
    if (g.customer_id || g.delivery_date)
      goParty.set(g.sales_order_id, {
        id: g.customer_id ?? "",
        name: one(g.customer as { name: string | null } | null)?.name ?? null,
        delivery: g.delivery_date,
      });
  }
  const bomOfGo = new Map<string, string>();
  for (const b of (boms.data ?? []) as { id: string; garment_order_id: string | null }[])
    if (b.garment_order_id && !bomOfGo.has(b.garment_order_id)) bomOfGo.set(b.garment_order_id, b.id);

  const bomIds = [...new Set([...goOf.values()].map((g) => bomOfGo.get(g)).filter((x): x is string => !!x))];
  const catsOfBom = new Map<string, Set<string>>();
  const catNames = new Map<string, string>();
  if (bomIds.length) {
    const { data, error } = await s
      .from("order_fabric_bom_requirements")
      .select("bom_id, item:items!item_id(category_id, category:categories!category_id(name))")
      .in("bom_id", bomIds);
    if (error) throw new Error(`Could not read the Fabric BOMs: ${error.message}`);
    for (const r of (data ?? []) as { bom_id: string; item: unknown }[]) {
      const it = one(r.item as { category_id: string | null; category: unknown } | null);
      if (!it?.category_id) continue;
      catsOfBom.set(r.bom_id, (catsOfBom.get(r.bom_id) ?? new Set()).add(it.category_id));
      const name = one(it.category as { name: string | null } | null)?.name;
      if (name) catNames.set(it.category_id, name);
    }
  }
  const programmed = new Set(
    ((kf.data ?? []) as { sales_order_id: string | null; po: unknown }[])
      .filter((r) => r.sales_order_id && one(r.po as { status: string } | null)?.status !== "cancelled")
      .map((r) => r.sales_order_id as string),
  );

  const orders = (
    (so.data ?? []) as { id: string; order_number: string | null; buyer_id: string | null; ship_date: string | null; delivery_date: string | null; buyer: unknown }[]
  )
    .filter((r) => liveSo.has(r.id) || !draftSo.has(r.id))
    .map((r) => {
    const g = goOf.get(r.id);
    const bom = g ? bomOfGo.get(g) : undefined;
    const party = goParty.get(r.id);
    const buyer = one(r.buyer as { name: string | null; customer_id: string | null } | null);
    // One key per party: a buyer linked to a customer (0380) files under that customer's id, so the
    // same party read from either table is one choice on the pill.
    const partyId = party?.id || buyer?.customer_id || r.buyer_id;
    return {
      id: r.id,
      order_number: r.order_number,
      buyer_id: partyId || null,
      buyer_name: (party?.id ? party.name : null) ?? buyer?.name ?? null,
      ship_date: r.ship_date ?? r.delivery_date ?? party?.delivery ?? null,
      has_bom: !!bom,
      category_ids: bom ? [...(catsOfBom.get(bom) ?? [])] : [],
      programmed: programmed.has(r.id),
    };
  });
  const categories = [...catNames.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  return { orders, categories };
}

/** One RE fabric slice with kg still to put on a Knitting Order (0847 partial allocation). */
export type KnitBalanceRow = {
  sales_order_id: string;
  re_no: string | null;
  customer: string | null;
  key: string;
  fabric_name: string;
  finish_dia: string | null;
  width_form: KnitCandidate["width_form"];
  bom_kg: number;
  placed_kg: number;
  balance_kg: number;
  placed_on: string | null;
};

/**
 * TO PROGRAM (user 2026-11-14: "RE 13 also has 157.2 kg remaining … you are not listing it"). Every
 * fabric slice of an RE that already has a Knitting Order, with its balance still to program — the
 * same BOM − placed figure the KO editor shows (getKnitCandidates). Short-closed slices are done.
 * Scoped to REs knitting has started on: an RE with no KO yet is the "new order" case, and reading
 * every open RE's Fabric BOM here would cost a BOM read per RE on every list load.
 */
export async function listKnitBalancesToProgram(): Promise<KnitBalanceRow[]> {
  const s = await createClient();
  const { data, error } = await s
    .from("process_order_knit_fabrics")
    .select("sales_order_id, po:process_orders!inner(status, process_type)")
    // Cancelled orders too (0884): a cancel reopens the RE's balance, so the RE belongs here.
    .eq("po.process_type", "knitting");
  if (error) throw new Error(`Could not read the knitting orders: ${error.message}`);
  const reIds = [...new Set(((data ?? []) as { sales_order_id: string | null }[]).map((r) => r.sales_order_id).filter((x): x is string => !!x))];
  const results = await Promise.all(reIds.map((re) => getKnitCandidates(re, null).catch(() => null)));
  const out: KnitBalanceRow[] = [];
  results.forEach((res) => {
    if (!res || !res.ok) return;
    for (const c of res.candidates) {
      if (c.short_closed) continue;
      const balance = Math.round((c.bom_kg - c.placed_kg) * 1000) / 1000;
      if (balance <= 0.0005) continue;
      out.push({
        sales_order_id: c.sales_order_id,
        re_no: c.re_no,
        customer: res.customer,
        key: c.key,
        fabric_name: c.fabric_name,
        finish_dia: c.finish_dia,
        width_form: c.width_form,
        bom_kg: c.bom_kg,
        placed_kg: c.placed_kg,
        balance_kg: balance,
        placed_on: c.placed_on,
      });
    }
  });
  return out.sort((a, b) => (a.re_no ?? "").localeCompare(b.re_no ?? "") || a.fabric_name.localeCompare(b.fabric_name));
}

export async function getKnitters(currentVendorId?: string | null): Promise<KnitOption[]> {
  const s = await createClient();
  const { data, error } = await s
    .from("master_vendor_processes")
    .select("vendor:master_vendors!vendor_id(id, name, status), process:processes!inner(is_knitting)")
    .eq("process.is_knitting", true);
  if (error) throw new Error(`Could not read the knitters: ${error.message}`);
  const byId = new Map<string, KnitOption>();
  for (const row of (data ?? []) as unknown as { vendor: { id: string; name: string; status: string | null } | null }[]) {
    const v = one(row.vendor);
    if (v && v.status === "Approved") byId.set(v.id, { id: v.id, name: v.name });
  }
  if (currentVendorId && !byId.has(currentVendorId)) {
    const { data: cur } = await s.from("master_vendors").select("id, name").eq("id", currentVendorId).maybeSingle();
    if (cur) byId.set(cur.id as string, { id: cur.id as string, name: cur.name as string, inactive: true });
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function getKnitGauges(): Promise<KnitOption[]> {
  const rows = await getGaugeRows();
  return rows.map((g) => ({ id: g.id, name: g.name, inactive: isInactive(g) }));
}

/**
 * THE FABRICS THIS ORDER NEEDS KNITTED — read off its CURRENT Fabric BOM (`currentFabricBom`,
 * the one rule every per-order report uses), one pick per fabric × DIA × width form: the same
 * split Raise PO's fabric lines use (0760), so the two screens name a slice the same way.
 *
 *  - A fabric whose BOM source BUYS the cloth (greige / dyed purchase, 0770) is not knitted
 *    by us and is not offered.
 *  - GSM is the order's (combo structure), one distinct value or nothing (0762's rule).
 *  - The blend is the fabric master's `material_mixings` — never retyped here.
 */
export async function getKnitCandidates(salesOrderId: string, excludeOrderId: string | null): Promise<KnitCandidatesResult> {
  const current = await currentFabricBom(salesOrderId);
  if ("refused" in current) return { ok: false, error: current.refused };
  const { go, bom } = current;
  const s = await createClient();

  const [reqRes, entryRes, scopeRes, structRes, elseRes, ydRes, soRes, { data: scRows }] = await Promise.all([
    s.from("order_fabric_bom_requirements").select("item_id, entry_id, size_id, required_qty").eq("bom_id", bom.id),
    s.from("order_fabric_bom_manual_entries").select("id, width_form, structure_id").eq("bom_id", bom.id),
    s.from("order_fabric_bom_process_scope").select("item_id, source").eq("bom_id", bom.id),
    s
      .from("garment_order_amendment_combo_structures")
      .select("structure_id, gsm, combo:garment_order_amendment_combos!inner(amendment_id)")
      .eq("combo.amendment_id", go.id),
    s
      .from("process_order_knit_fabrics")
      /* 0884 placed-kg rule (knitPlacedKg): CANCELLED orders are read too — they hold the fabric
         they received. The line's yarns carry what came back; its receipt rows carry qc_status
         (0882, live) so QC-failed fabric is not counted as received. */
      .select(
        "source_key, fabric_item_id, finished_dia, width_form, programmed_kg, po:process_orders!inner(id, code, sales_order_id, status), " +
          "yarns:process_order_knit_yarns(required_kg, back:knitting_receipt_yarns(kind, qty_kg)), rf:knitting_receipt_fabrics(net_kg, qc_status)",
      )
      .eq("sales_order_id", salesOrderId), // the FABRIC line's RE (0836)
    // Yarn Dyed Details — a yarn-dyed fabric's blend when the master holds no Mixing %.
    s.from("order_fabric_bom_yd_repeats").select("item_id, yd_part, yarn_item_id, value").eq("bom_id", bom.id),
    s.from("sales_orders").select("order_number").eq("id", salesOrderId).maybeSingle(),
    // 0847 — balances closed by hand on this RE. In the batch (2026-11-19): it
    // needs only the RE, and read after the batch it was a round trip of its own.
    s.from("knit_slice_short_closes").select("slice_key, short_closed_kg, reason").eq("sales_order_id", salesOrderId),
  ]);
  const shortClosed = new Map(((scRows ?? []) as { slice_key: string; short_closed_kg: number; reason: string }[]).map((x) => [x.slice_key, { kg: num(x.short_closed_kg), reason: x.reason }]));
  for (const [what, res] of [
    ["the requirement", reqRes],
    ["the Manual entries", entryRes],
    ["the fabric sources", scopeRes],
    ["the order's GSM", structRes],
    ["the knitting already programmed", elseRes],
    ["the Yarn Dyed Details", ydRes],
    ["the RE No", soRes],
  ] as const) {
    if (res.error) return { ok: false, error: `Could not read ${what}: ${res.error.message}` };
  }

  const entries = new Map(
    ((entryRes.data ?? []) as { id: string; width_form: string | null; structure_id: string | null }[]).map((e) => [e.id, e]),
  );
  const bought = new Set(
    ((scopeRes.data ?? []) as { item_id: string; source: string | null }[])
      .filter((r) => r.source === "greige_purchase" || r.source === "dyed_purchase")
      .map((r) => r.item_id),
  );
  const gsmSeen = new Map<string, Set<number>>();
  for (const r of (structRes.data ?? []) as unknown as { structure_id: string | null; gsm: number | null }[]) {
    if (!r.structure_id || r.gsm == null) continue;
    const set = gsmSeen.get(r.structure_id) ?? new Set<number>();
    set.add(Number(r.gsm));
    gsmSeen.set(r.structure_id, set);
  }
  const gsmOf = (structureId: string | null) => {
    const set = structureId ? gsmSeen.get(structureId) : undefined;
    return set && set.size === 1 ? [...set][0] : null;
  };

  const reqs = ((reqRes.data ?? []) as { item_id: string | null; entry_id: string | null; size_id: string | null; required_qty: number | null }[]).filter(
    (r) => r.item_id && r.entry_id && r.required_qty != null && Number(r.required_qty) > 0 && !bought.has(r.item_id),
  );

  // The dia of each (entry, size) — the Manual entry's size row, as 0760 reads it.
  const entryIds = [...new Set(reqs.map((r) => r.entry_id as string))];
  const diaOf = new Map<string, string | null>();
  if (entryIds.length) {
    const { data: sizes, error: sizeErr } = await s
      .from("order_fabric_bom_manual_sizes")
      .select("entry_id, size_id, dia, sno")
      .in("entry_id", entryIds)
      .order("sno");
    if (sizeErr) return { ok: false, error: `Could not read the dias: ${sizeErr.message}` };
    for (const z of (sizes ?? []) as { entry_id: string; size_id: string | null; dia: string | null }[]) {
      const k = `${z.entry_id}|${z.size_id ?? ""}`;
      if (!diaOf.has(k)) diaOf.set(k, z.dia?.trim() ? z.dia.trim().toUpperCase() : null);
    }
  }

  const slices = new Map<string, Omit<KnitCandidate, "fabric_name" | "yarns" | "programmed_elsewhere_kg" | "placed_on" | "sales_order_id" | "re_no" | "category_id" | "budget_rate" | "placed_kg" | "short_closed"> & { gsms: Set<number> }>();
  for (const r of reqs) {
    const e = entries.get(r.entry_id as string);
    const widthForm = (e?.width_form === "open_width" || e?.width_form === "tubular" ? e.width_form : null) as KnitWidthForm | null;
    const dia = diaOf.get(`${r.entry_id}|${r.size_id ?? ""}`) ?? null;
    const key = knitSourceKey(r.item_id as string, dia, widthForm);
    const held = slices.get(key) ?? {
      key,
      fabric_item_id: r.item_id as string,
      finish_dia: dia,
      width_form: widthForm,
      gsm: null,
      bom_kg: 0,
      gsms: new Set<number>(),
    };
    held.bom_kg += Number(r.required_qty);
    const g = gsmOf(e?.structure_id ?? null);
    if (g != null) held.gsms.add(g);
    slices.set(key, held);
  }

  const elsewhere = new Map<string, number>();
  /* ONE PROGRAM PER FABRIC (user 2026-11-12, 0835): the slice already on another PLACED
     knitting order of this RE (not draft, not cancelled) — the first such KO's code. The key is
     the line's source_key, or for a line saved without one the same shape off its own fabric,
     finished dia and form — `knit_fabric_key` in 0835, which is the guard that counts. */
  const placedOn = new Map<string, string>();
  /** PARTIAL ALLOCATION (0847): kg of the slice on PLACED orders — what the balance is net of.
   *  0884: each line counts `knitPlacedKg` (open = program − yarn returned, ended = fabric received). */
  const placedKg = new Map<string, number>();
  type ElseRow = {
    source_key: string | null;
    fabric_item_id: string;
    finished_dia: string | null;
    width_form: string | null;
    programmed_kg: number;
    po: { id: string; code: string | null; status: string } | { id: string; code: string | null; status: string }[];
    yarns: { required_kg: number | null; back: { kind: string; qty_kg: number | null }[] | null }[] | null;
    rf: KnitReceivedRow[] | null;
  };
  for (const f of (elseRes.data ?? []) as unknown as ElseRow[]) {
    const po = one(f.po);
    if (po?.id === excludeOrderId) continue;
    const key = f.source_key || knitSourceKey(f.fabric_item_id, f.finished_dia, f.width_form);
    if (po?.status !== "cancelled") elsewhere.set(key, (elsewhere.get(key) ?? 0) + num(f.programmed_kg));
    const placed = po
      ? knitPlacedKg({
          status: po.status,
          programmed_kg: num(f.programmed_kg),
          yarn_required_kg: (f.yarns ?? []).reduce((t, y) => t + num(y.required_kg), 0),
          yarn_back_kg: (f.yarns ?? []).reduce((t, y) => t + knitYarnBackKg(y.back), 0),
          fabric_received_kg: knitReceivedKg(f.rf),
        })
      : 0;
    // A cancelled / fully returned line holding nothing is not "placed on" anything.
    if (po && po.status !== "draft" && (placed > 0.0005 || po.status !== "cancelled")) {
      placedKg.set(key, (placedKg.get(key) ?? 0) + placed);
      // Every placed KO's code, joined — "KO/26-27/0001, KO/26-27/0004".
      const codes = placedOn.get(key);
      const code = po.code ?? "another knitting order";
      if (!codes) placedOn.set(key, code);
      else if (!codes.split(", ").includes(code)) placedOn.set(key, `${codes}, ${code}`);
    }
  }

  const fabricIds = [...new Set([...slices.values()].map((x) => x.fabric_item_id))];
  /* 0845 — each fabric's Category (the header pill narrows the picker) and this RE's approved
     budget Knitting rate (shown beside Net Rate; above it, the MD approves). Read in the
     same wave as the blend (2026-11-19): all of it needs only the fabric ids. */
  const [{ compositions, yarns }, catRes, ...rateRes] = await Promise.all([
    getBomYarnComposition(fabricIds),
    fabricIds.length ? s.from("items").select("id, category_id").in("id", fabricIds) : Promise.resolve({ data: [] as { id: string; category_id: string | null }[] }),
    ...fabricIds.map((fid) => s.rpc("knitting_budget_rate", { p_sales_order_id: salesOrderId, p_fabric_item_id: fid })),
  ]);
  /* A YARN-DYED fabric's master hides Mixing %; its blend is this BOM's Yarn Dyed Details
     (RE 22, 2026-11-12) — the same `withYdRepeatBlend` the Fabric BOM's own Save uses. */
  const compByFabric = withYdRepeatBlend(
    new Map(compositions.map((c) => [c.fabric_id, c])),
    (ydRes.data ?? []) as YdBlendRepeat[],
  );
  const yarnName = new Map(yarns.map((y) => [y.id, y.name]));
  const catOf = new Map(((catRes.data ?? []) as { id: string; category_id: string | null }[]).map((x) => [x.id, x.category_id]));
  const budgetOf = new Map(fabricIds.map((fid, i) => [fid, rateRes[i]?.data == null ? null : Number(rateRes[i].data)]));

  const candidates: KnitCandidate[] = [...slices.values()]
    .map(({ gsms, ...x }) => {
      const comp = compByFabric.get(x.fabric_item_id);
      return {
        ...x,
        sales_order_id: salesOrderId,
        re_no: (soRes.data as { order_number: string | null } | null)?.order_number ?? null,
        gsm: gsms.size === 1 ? [...gsms][0] : null,
        bom_kg: Math.round(x.bom_kg * 1000) / 1000,
        fabric_name: comp?.fabric_name ?? "",
        programmed_elsewhere_kg: elsewhere.get(x.key) ?? 0,
        placed_on: placedOn.get(x.key) ?? null,
        placed_kg: Math.round((placedKg.get(x.key) ?? 0) * 1000) / 1000,
        short_closed: shortClosed.get(x.key) ?? null,
        category_id: catOf.get(x.fabric_item_id) ?? null,
        budget_rate: budgetOf.get(x.fabric_item_id) ?? null,
        // ONE YARN IS 100% THAT YARN (user 2026-11-12, RE 13: SOLID SINGLE JERSEY (34'S BCI COTTON)
        // 100% had its only yarn saved with the % blank, so every kg on the row read 0). With two
        // or more yarns a blank % stays blank — that split is not ours to guess.
        yarns: (comp?.components ?? []).map((c, _i, all) => ({
          yarn_item_id: c.yarn_id,
          yarn_name: yarnName.get(c.yarn_id) ?? "",
          // A single yarn with a 0 % is the same unassigned blend (spec §3.1), so it reads 100 too.
          blend_pct: all.length === 1 && !((c.blend_pct ?? 0) > 0) ? 100 : c.blend_pct,
        })),
      };
    })
    .sort((a, b) => a.fabric_name.localeCompare(b.fabric_name) || (a.finish_dia ?? "").localeCompare(b.finish_dia ?? ""));

  // Names for a fabric with no composition (the composition helper names only what it found).
  const unnamed = candidates.filter((c) => !c.fabric_name).map((c) => c.fabric_item_id);
  if (unnamed.length) {
    const { data: items } = await s.from("items").select("id, name").in("id", unnamed);
    const n = new Map(((items ?? []) as { id: string; name: string }[]).map((i) => [i.id, i.name]));
    for (const c of candidates) if (!c.fabric_name) c.fabric_name = n.get(c.fabric_item_id) ?? "(fabric not found)";
  }

  const customer = one(go.customer as { name: string } | { name: string }[] | null)?.name ?? null;
  return {
    ok: true,
    customer,
    bom_code: bom.code,
    candidates,
    note: candidates.length
      ? null
      : bought.size
        ? "Every fabric on this order's Fabric BOM is bought as cloth — nothing to knit."
        : "This order's Fabric BOM has no fabric requirement yet — save the Fabric BOM first.",
  };
}

// ---------------------------------------------------------------------------
// KNITTING ANALYSIS — the legacy statement's rows (screenshot 4105, user 2026-11-11)
// ---------------------------------------------------------------------------

export type KnitAnalysisSheet = {
  customer: string | null;
  /** Knitting Order & Receipt — one block per KO fabric, its receipts beside it. */
  fabrics: {
    id: string;
    item: string;
    width_form: string | null;
    /** Knitting dia, then the finished dia it knits to. */
    ordered_dia: string | null;
    finish_dia: string | null;
    ordered_kg: number;
    receipts: { grn: string | null; grn_date: string; supp_dc: string | null; supp_dt: string | null; dia: string | null; rolls: number | null; kg: number }[];
  }[];
  /** Yarn Issue & Return — DC by DC, then the returns receipt by receipt. */
  issues: { dc_id: string; doc: string | null; date: string | null; lines: { yarn: string; mill: string | null; lot: string | null; bags: number | null; kg: number }[] }[];
  returns: { receipt: string | null; date: string; supp_dc: string | null; supp_dt: string | null; yarn: string; bags: number | null; kg: number }[];
  issued_kg: number;
  fabric_kg: number;
  returned_kg: number;
  written_off_kg: number;
  /** Issued − fabric − returned (the legacy "YARN TO BE RETURNED"). */
  to_return_kg: number;
  to_return_pct: number | null;
};

export async function getKnitAnalysisSheet(doc: KnittingOrder): Promise<KnitAnalysisSheet> {
  const s = await createClient();
  const dcIds = doc.dcs.filter((d) => d.status !== "draft" && d.status !== "cancelled").map((d) => d.id);
  const [custRes, rcRes, retRes, dclRes] = await Promise.all([
    doc.sales_order_id
      ? s.from("garment_order_amendments").select("customer:customers(name)").eq("sales_order_id", doc.sales_order_id).order("created_at", { ascending: false }).limit(1)
      : Promise.resolve({ data: [], error: null }),
    s
      .from("knitting_receipts")
      .select("code, receipt_date, vendor_dc_no, vendor_dc_date, fabrics:knitting_receipt_fabrics(knit_fabric_id, received_dia, rolls, net_kg, qc_status)")
      .eq("process_order_id", doc.id)
      .order("created_at", { ascending: true }),
    s
      .from("knitting_receipt_yarns")
      .select("qty_kg, bags, receipt:knitting_receipts!inner(code, receipt_date, vendor_dc_no, vendor_dc_date, created_at), yarn:items!yarn_item_id(name)")
      .eq("process_order_id", doc.id)
      .eq("kind", "returned"),
    dcIds.length
      ? s
          .from("dc_line_items")
          .select("delivery_challan_id, item_id, sent_qty, bags, lot_no, sort_order")
          .in("delivery_challan_id", dcIds)
          // only this order's lines of a DC it shares with another Knitting Order (0832)
          .in("process_order_line_id", doc.fabrics.flatMap((f) => f.yarns.map((y) => y.process_order_line_id)).filter((x): x is string => !!x))
          .order("sort_order")
      : Promise.resolve({ data: [], error: null }),
  ]);
  for (const [what, res] of [["the receipts", rcRes], ["the yarn returned", retRes], ["the yarn DCs", dclRes]] as const) {
    if (res.error) throw new Error(`Knitting Analysis — could not read ${what}: ${res.error.message}`);
  }

  // Receipts beside each KO fabric.
  type Rc = { code: string | null; receipt_date: string; vendor_dc_no: string | null; vendor_dc_date: string | null; fabrics: { knit_fabric_id: string; received_dia: string | null; rolls: number | null; net_kg: number; qc_status: string | null }[] | null };
  const rcByFabric = new Map<string, KnitAnalysisSheet["fabrics"][number]["receipts"]>();
  for (const rc of (rcRes.data ?? []) as unknown as Rc[]) {
    for (const f of (rc.fabrics ?? []).filter(qcCounts)) {
      const list = rcByFabric.get(f.knit_fabric_id) ?? [];
      list.push({ grn: rc.code, grn_date: rc.receipt_date, supp_dc: rc.vendor_dc_no, supp_dt: rc.vendor_dc_date, dia: f.received_dia, rolls: f.rolls, kg: num(f.net_kg) });
      rcByFabric.set(f.knit_fabric_id, list);
    }
  }

  // Yarn names, and the MILL: the supplier of the GRN that brought that lot in.
  const dcl = (dclRes.data ?? []) as { delivery_challan_id: string; item_id: string; sent_qty: number; bags: number | null; lot_no: string | null }[];
  const yarnIds = [...new Set(dcl.map((l) => l.item_id))];
  const lots = [...new Set(dcl.map((l) => (l.lot_no ?? "").trim().toUpperCase()).filter(Boolean))];
  const [itemRes, grnRes] = await Promise.all([
    yarnIds.length ? s.from("items").select("id, name").in("id", yarnIds) : Promise.resolve({ data: [] }),
    yarnIds.length && lots.length
      ? s
          .from("grn_line_items")
          .select("item_id, roll_batch_no, grn:grns!grn_id(vendor:master_vendors!master_vendor_id(name))")
          .in("item_id", yarnIds)
          .in("roll_batch_no", lots)
      : Promise.resolve({ data: [] }),
  ]);
  const yarnName = new Map(((itemRes.data ?? []) as { id: string; name: string }[]).map((i) => [i.id, i.name]));
  const millOf = new Map<string, string>();
  for (const g of (grnRes.data ?? []) as unknown as { item_id: string; roll_batch_no: string | null; grn: unknown }[]) {
    const grn = one(g.grn as { vendor: unknown } | null);
    const v = one((grn?.vendor ?? null) as { name: string } | null);
    if (v?.name && g.roll_batch_no) millOf.set(`${g.item_id}|${g.roll_batch_no.trim().toUpperCase()}`, v.name);
  }

  const issues = doc.dcs
    .filter((d) => dcIds.includes(d.id))
    .map((d) => ({
      dc_id: d.id,
      doc: d.code,
      date: d.dc_date,
      lines: dcl
        .filter((l) => l.delivery_challan_id === d.id)
        .map((l) => {
          const lot = (l.lot_no ?? "").trim().toUpperCase() || null;
          return {
            yarn: yarnName.get(l.item_id) ?? "",
            mill: lot ? (millOf.get(`${l.item_id}|${lot}`) ?? null) : null,
            lot,
            bags: l.bags == null ? null : Number(l.bags),
            kg: num(l.sent_qty),
          };
        }),
    }));

  type Ret = { qty_kg: number; bags: number | null; receipt: unknown; yarn: unknown };
  const returns = ((retRes.data ?? []) as unknown as Ret[])
    .map((r) => {
      const rc = one(r.receipt as { code: string | null; receipt_date: string; vendor_dc_no: string | null; vendor_dc_date: string | null; created_at: string } | null);
      return {
        receipt: rc?.code ?? null,
        date: rc?.receipt_date ?? "",
        supp_dc: rc?.vendor_dc_no ?? null,
        supp_dt: rc?.vendor_dc_date ?? null,
        yarn: one(r.yarn as { name: string } | null)?.name ?? "",
        bags: r.bags == null ? null : Number(r.bags),
        kg: num(r.qty_kg),
        at: rc?.created_at ?? "",
      };
    })
    .sort((a, b) => a.at.localeCompare(b.at))
    .map(({ at: _at, ...r }) => (void _at, r));

  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  // Yarn moved at the knitter onto another order (0833) leaves this order's issue.
  const moved = r3(doc.fabrics.reduce((t, f) => t + f.yarns.reduce((u, y) => u + y.transferred_kg, 0), 0));
  const issued = r3(dcl.reduce((t, l) => t + num(l.sent_qty), 0) - moved);
  const fabric = r3(doc.fabrics.reduce((t, f) => t + f.received_kg, 0));
  const returned = r3(returns.reduce((t, r) => t + r.kg, 0));
  const off = r3(doc.fabrics.reduce((t, f) => t + f.yarns.reduce((u, y) => u + y.written_off_kg, 0), 0));
  const toReturn = r3(issued - fabric - returned);

  return {
    customer: one(((custRes.data ?? []) as unknown as { customer: { name: string } | { name: string }[] | null }[])[0]?.customer ?? null)?.name ?? null,
    fabrics: doc.fabrics.map((f) => ({
      id: f.id,
      item: f.fabric_name,
      width_form: f.width_form,
      ordered_dia: f.knit_dia,
      finish_dia: f.finished_dia,
      ordered_kg: f.programmed_kg,
      receipts: rcByFabric.get(f.id) ?? [],
    })),
    issues,
    returns,
    issued_kg: issued,
    fabric_kg: fabric,
    returned_kg: returned,
    written_off_kg: off,
    to_return_kg: toReturn,
    to_return_pct: issued > 0 ? Math.round((toReturn / issued) * 100 * 1000) / 1000 : null,
  };
}

/**
 * YARN ALREADY AT THIS KNITTER (client 2026-11-11, 0833): the same yarns as this order's, at the
 * same knitter on its OTHER open Knitting Orders — what Tab 2 offers to move here without a
 * transport DC. "At the knitter" is per order line: sent on its DCs − used − returned − written
 * off − moved on (the DC lines' returned/shortage carry all four).
 */
export async function listYarnAtKnitter(doc: KnittingOrder): Promise<KnitYarnAtKnitter[]> {
  const yarnIds = [...new Set(doc.fabrics.flatMap((f) => f.yarns.map((y) => y.yarn_item_id)))];
  if (!doc.vendor_id || !yarnIds.length) return [];
  const s = await createClient();
  const { data: others, error } = await s
    .from("process_orders")
    .select(
      "id, code, so:sales_orders!sales_order_id(order_number), " +
        "fabrics:process_order_knit_fabrics(fabric:items!fabric_item_id(name), " +
        "yarns:process_order_knit_yarns(id, yarn_item_id, process_order_line_id, yarn:items!yarn_item_id(name)))",
    )
    .eq("process_type", "knitting")
    .eq("vendor_id", doc.vendor_id)
    .in("status", ["in_process", "partially_received"])
    .eq("close_pending", false)
    .neq("id", doc.id);
  if (error) throw new Error(`Yarn at the knitter: ${error.message}`);
  type Y = { id: string; yarn_item_id: string; process_order_line_id: string | null; yarn: { name: string } | { name: string }[] | null };
  type O = { id: string; code: string | null; so: unknown; fabrics: { fabric: unknown; yarns: Y[] | null }[] | null };
  const rows: (Omit<KnitYarnAtKnitter, "at_knitter_kg"> & { pol: string })[] = [];
  for (const o of (others ?? []) as unknown as O[]) {
    const re = one(o.so as { order_number: string | null } | { order_number: string | null }[] | null)?.order_number ?? null;
    for (const f of o.fabrics ?? []) {
      for (const y of f.yarns ?? []) {
        if (!y.process_order_line_id || !yarnIds.includes(y.yarn_item_id)) continue;
        // 0895: the dias of a fabric share one line — list the line once (its first row).
        if (rows.some((x) => x.pol === y.process_order_line_id)) continue;
        rows.push({
          from_yarn_id: y.id,
          from_order_code: o.code,
          from_re_no: re,
          yarn_item_id: y.yarn_item_id,
          yarn_name: one(y.yarn)?.name ?? "",
          fabric: one(f.fabric as { name: string } | { name: string }[] | null)?.name ?? "",
          pol: y.process_order_line_id,
        });
      }
    }
  }
  if (!rows.length) return [];
  const { data: lines, error: lErr } = await s
    .from("dc_line_items")
    .select("process_order_line_id, sent_qty, returned_qty, shortage_qty, dc:delivery_challans!inner(status)")
    .in("process_order_line_id", rows.map((r) => r.pol))
    .in("dc.status", ["issued", "partially_returned"]);
  if (lErr) throw new Error(`Yarn at the knitter: ${lErr.message}`);
  const held = new Map<string, number>();
  for (const l of (lines ?? []) as unknown as { process_order_line_id: string; sent_qty: number; returned_qty: number | null; shortage_qty: number | null }[]) {
    held.set(l.process_order_line_id, (held.get(l.process_order_line_id) ?? 0) + num(l.sent_qty) - num(l.returned_qty) - num(l.shortage_qty));
  }
  return rows
    .map(({ pol, ...r }) => ({ ...r, at_knitter_kg: Math.round((held.get(pol) ?? 0) * 1000) / 1000 }))
    .filter((r) => r.at_knitter_kg > 0.0005);
}

/** One posted Fabric Receipt or Yarn Return, for its register (0831: separate menus). */
export type KnitReceiptListRow = {
  id: string;
  code: string | null;
  receipt_date: string;
  vendor_dc_no: string | null;
  order_id: string;
  order_code: string | null;
  re_no: string | null;
  knitter: string | null;
  /** The Knitting Order's status — a receipt is deletable (0839) only while it is open. */
  order_status: string | null;
  rolls: number;
  kg: number;
  created_at: string;
  created_by: string | null;
};

/**
 * Process ▸ Knitting ▸ Fabric Receipts / Yarn Returns (client 2026-11-11: "distinct
 * screens/menus"). Each document belongs to its Knitting Order, which is where it is posted;
 * the register lists them across orders, in entry order.
 */
export async function listKnittingReceipts(kind: "fabric" | "yarn_return"): Promise<KnitReceiptListRow[]> {
  const s = await createClient();
  const { data, error } = await s
    .from("knitting_receipts")
    .select(
      "id, code, receipt_date, vendor_dc_no, created_at, created_by, process_order_id, " +
        "ko:process_orders!process_order_id(code, status, vendor:master_vendors!vendor_id(name), so:sales_orders!sales_order_id(order_number), " +
        "kf:process_order_knit_fabrics(fso:sales_orders!sales_order_id(order_number))), " +
        "fabrics:knitting_receipt_fabrics(rolls, net_kg, qc_status), yarns:knitting_receipt_yarns(kind, qty_kg)",
    )
    .eq("kind", kind)
    .order("created_at", { ascending: true });
  if (error) throw new Error(`Could not read the knitting ${kind === "fabric" ? "receipts" : "yarn returns"}: ${error.message}`);
  type R = {
    id: string; code: string | null; receipt_date: string; vendor_dc_no: string | null; created_at: string; created_by: string | null;
    process_order_id: string; ko: unknown;
    fabrics: { rolls: number | null; net_kg: number; qc_status: string | null }[] | null; yarns: { kind: string; qty_kg: number }[] | null;
  };
  return withCreators(
    ((data ?? []) as unknown as R[]).map((r0) => {
      // 0882: QC-failed fabric went back — the register counts what was kept (passed + pending).
      const r = { ...r0, fabrics: (r0.fabrics ?? []).filter(qcCounts) };
      const ko = one(r.ko as { code: string | null; status: string | null; vendor: unknown; so: unknown } | null);
      return {
        id: r.id,
        code: r.code,
        receipt_date: r.receipt_date,
        vendor_dc_no: r.vendor_dc_no,
        order_id: r.process_order_id,
        order_code: ko?.code ?? null,
        // Every RE on the Knitting Order (0836), else its header RE.
        re_no: koReNos(ko),
        knitter: one(ko?.vendor as { name: string } | null)?.name ?? null,
        order_status: ko?.status ?? null,
        rolls: (r.fabrics ?? []).reduce((t, f) => t + num(f.rolls), 0),
        kg:
          kind === "fabric"
            ? Math.round((r.fabrics ?? []).reduce((t, f) => t + num(f.net_kg), 0) * 1000) / 1000
            : Math.round((r.yarns ?? []).filter((y) => y.kind === "returned").reduce((t, y) => t + num(y.qty_kg), 0) * 1000) / 1000,
        created_at: r.created_at,
        created_by: r.created_by,
      };
    }),
  );
}

/** One stored receipt-fabric row as an edit carries it — QC and bin split exactly as posted (0882). */
export type KnitReceiptEditLine = {
  knit_fabric_id: string;
  rolls: number | null;
  net_kg: number;
  gross_kg: number | null;
  received_dia: string | null;
  store_id: string | null;
  bin_id: string | null;
  lot_no: string | null;
  qc_status: KnitQcStatus;
  qc_action: KnitQcAction | null;
  qc_reason: string | null;
  /** knitting_receipt_fabric_bins — empty for a single-bin line (its bin is `bin_id`). */
  bins: KnitFabricBinInput[];
  /** 0923 — a flat-knit line's pieces, and its size rows (empty on a circular line). */
  pieces: number | null;
  sizes: KnitFabricSizeInput[];
};

/** A posted Fabric Receipt as the entry screen re-opens it for EDIT (0884/0892, D2) — ids, not names. */
export type KnitReceiptEdit = {
  id: string;
  code: string | null;
  order_id: string;
  /** Other orders' receipts share this GRN's header — date, Knitter DC, vehicle stay as stored. */
  shared: boolean;
  receipt_date: string;
  vendor_dc_no: string | null;
  vendor_dc_date: string | null;
  vehicle_no: string | null;
  transporter: string | null;
  notes: string | null;
  /** One entry per STORED row, never merged: rows differing in QC or bins stay apart. */
  lines: KnitReceiptEditLine[];
};

export async function getKnitReceiptForEdit(id: string): Promise<KnitReceiptEdit | null> {
  const s = await createClient();
  const { data, error } = await s
    .from("knitting_receipts")
    .select(
      "id, kind, code, process_order_id, grn_id, receipt_date, vendor_dc_no, vendor_dc_date, vehicle_no, transporter, notes, " +
        "grn:knitting_grns(receipts:knitting_receipts(id)), " +
        "fabrics:knitting_receipt_fabrics!receipt_id(knit_fabric_id, rolls, net_kg, gross_kg, received_dia, store_id, bin_id, lot_no, sort_order, " +
        "qc_status, qc_action, qc_reason, pieces, bins:knitting_receipt_fabric_bins(bin_id, rolls, net_kg, sort_order), " +
        "sizes:knitting_receipt_fabric_sizes(size_id, pieces, net_kg, sort_order))",
    )
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Could not read the fabric receipt: ${error.message}`);
  if (!data) return null;
  type F = {
    knit_fabric_id: string; rolls: number | null; net_kg: number; gross_kg: number | null; received_dia: string | null;
    store_id: string | null; bin_id: string | null; lot_no: string | null; sort_order: number;
    qc_status: KnitQcStatus | null; qc_action: KnitQcAction | null; qc_reason: string | null;
    bins: { bin_id: string; rolls: number | null; net_kg: number; sort_order: number }[] | null;
    pieces: number | null;
    sizes: { size_id: string | null; pieces: number; net_kg: number; sort_order: number }[] | null;
  };
  type R = {
    id: string; kind: string; code: string | null; process_order_id: string; grn_id: string | null; receipt_date: string;
    vendor_dc_no: string | null; vendor_dc_date: string | null; vehicle_no: string | null; transporter: string | null; notes: string | null;
    grn: { receipts: { id: string }[] | null } | { receipts: { id: string }[] | null }[] | null;
    fabrics: F[] | null;
  };
  const r = data as unknown as R;
  if (r.kind !== "fabric") return null;
  return {
    id: r.id,
    code: r.code,
    order_id: r.process_order_id,
    shared: (one(r.grn)?.receipts ?? []).some((x) => x.id !== r.id),
    receipt_date: r.receipt_date,
    vendor_dc_no: r.vendor_dc_no,
    vendor_dc_date: r.vendor_dc_date,
    vehicle_no: r.vehicle_no,
    transporter: r.transporter,
    notes: r.notes,
    lines: [...(r.fabrics ?? [])]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((f) => ({
        knit_fabric_id: f.knit_fabric_id,
        rolls: f.rolls,
        net_kg: num(f.net_kg),
        gross_kg: numN(f.gross_kg),
        received_dia: f.received_dia,
        store_id: f.store_id,
        bin_id: f.bin_id,
        lot_no: f.lot_no,
        // The stored value, never a default: a row read without one is the column's own default.
        qc_status: f.qc_status ?? "passed",
        qc_action: f.qc_action,
        qc_reason: f.qc_reason,
        bins: [...(f.bins ?? [])]
          .sort((a, b) => a.sort_order - b.sort_order)
          .map((b) => ({ bin_id: b.bin_id, rolls: b.rolls, net_kg: num(b.net_kg) })),
        pieces: f.pieces ?? null,
        sizes: [...(f.sizes ?? [])]
          .sort((a, b) => a.sort_order - b.sort_order)
          .map((z) => ({ size_id: z.size_id, pieces: z.pieces, net_kg: num(z.net_kg) })),
      })),
  };
}

/** One posted Fabric Receipt / Yarn Return, with its lines — the read-only document screen. */
export type KnitReceiptDoc = {
  id: string;
  kind: "fabric" | "yarn_return";
  code: string | null;
  receipt_date: string;
  vendor_dc_no: string | null;
  vendor_dc_date: string | null;
  vehicle_no: string | null;
  notes: string | null;
  created_at: string;
  created_by: string | null;
  order_id: string;
  order_code: string | null;
  re_no: string | null;
  knitter: string | null;
  fabrics: { id: string; fabric: string; rolls: number | null; net_kg: number; gross_kg: number | null; dia: string | null; finish_dia: string | null; knit_dia: string | null; store: string | null; bin: string | null; lot: string | null;
    /** 0882 — the line's QC, and its bin split (empty = the one bin in `bin`). */
    qc_status: KnitQcStatus; qc_action: KnitQcAction | null; qc_reason: string | null;
    bins: { bin: string | null; rolls: number | null; net_kg: number }[] }[];
  yarns: { id: string; yarn: string; kind: "used" | "returned" | "written_off"; qty_kg: number; bags: number | null; lot: string | null; store: string | null; bin: string | null; reason: string | null }[];
};

/**
 * Open a posted receipt or return (user 2026-11-12: "need to show the exact screen for the
 * receipt and return") — the register had no way into the document it listed.
 */
export async function getKnittingReceiptDoc(id: string): Promise<KnitReceiptDoc | null> {
  const s = await createClient();
  const { data, error } = await s
    .from("knitting_receipts")
    .select(
      "id, kind, code, receipt_date, vendor_dc_no, vendor_dc_date, vehicle_no, notes, created_at, created_by, process_order_id, " +
        "ko:process_orders!process_order_id(code, vendor:master_vendors!vendor_id(name), so:sales_orders!sales_order_id(order_number), " +
        "kf:process_order_knit_fabrics(fso:sales_orders!sales_order_id(order_number))), " +
        "fabrics:knitting_receipt_fabrics!receipt_id(id, rolls, net_kg, gross_kg, received_dia, lot_no, sort_order, item:items!fabric_item_id(name), kf:process_order_knit_fabrics!knit_fabric_id(knit_dia, finished_dia), store:stores!store_id(name), bin:bins!bin_id(bin_code), " +
        "qc_status, qc_action, qc_reason, bins:knitting_receipt_fabric_bins(rolls, net_kg, sort_order, bin:bins!bin_id(bin_code))), " +
        "yarns:knitting_receipt_yarns!receipt_id(id, kind, qty_kg, bags, lot_no, reason, created_at, item:items!yarn_item_id(name), store:stores!store_id(name), bin:bins!bin_id(bin_code))",
    )
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Could not read the knitting receipt: ${error.message}`);
  if (!data) return null;
  type Named = { name: string } | null;
  type R = {
    id: string; kind: "fabric" | "yarn_return"; code: string | null; receipt_date: string; vendor_dc_no: string | null;
    vendor_dc_date: string | null; vehicle_no: string | null; notes: string | null; created_at: string; created_by: string | null;
    process_order_id: string; ko: unknown;
    fabrics: { id: string; rolls: number | null; net_kg: number; gross_kg: number | null; received_dia: string | null; lot_no: string | null; sort_order: number; item: unknown; kf: unknown; store: unknown; bin: unknown;
      qc_status: KnitQcStatus | null; qc_action: KnitQcAction | null; qc_reason: string | null;
      bins: { rolls: number | null; net_kg: number; sort_order: number; bin: unknown }[] | null }[] | null;
    yarns: { id: string; kind: "used" | "returned" | "written_off"; qty_kg: number; bags: number | null; lot_no: string | null; reason: string | null; created_at: string; item: unknown; store: unknown; bin: unknown }[] | null;
  };
  const r = data as unknown as R;
  const ko = one(r.ko as { code: string | null; vendor: unknown; so: unknown } | null);
  const [doc] = await withCreators([
    {
      id: r.id,
      kind: r.kind,
      code: r.code,
      receipt_date: r.receipt_date,
      vendor_dc_no: r.vendor_dc_no,
      vendor_dc_date: r.vendor_dc_date,
      vehicle_no: r.vehicle_no,
      notes: r.notes,
      created_at: r.created_at,
      created_by: r.created_by,
      order_id: r.process_order_id,
      order_code: ko?.code ?? null,
      // Every RE on the Knitting Order (0836), else its header RE.
        re_no: koReNos(ko),
      knitter: one(ko?.vendor as Named)?.name ?? null,
      fabrics: [...(r.fabrics ?? [])]
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((f) => ({
          id: f.id,
          fabric: one(f.item as Named)?.name ?? "—",
          rolls: f.rolls,
          net_kg: num(f.net_kg),
          gross_kg: numN(f.gross_kg),
          dia: f.received_dia,
          finish_dia: one(f.kf as { finished_dia: string | null } | null)?.finished_dia ?? null,
          knit_dia: one(f.kf as { knit_dia: string | null } | null)?.knit_dia ?? null,
          store: one(f.store as Named)?.name ?? null,
          bin: one(f.bin as { bin_code: string } | null)?.bin_code ?? null,
          lot: f.lot_no,
          qc_status: f.qc_status ?? "passed",
          qc_action: f.qc_action,
          qc_reason: f.qc_reason,
          bins: [...(f.bins ?? [])]
            .sort((a, b) => a.sort_order - b.sort_order)
            .map((b) => ({ bin: one(b.bin as { bin_code: string } | null)?.bin_code ?? null, rolls: b.rolls, net_kg: num(b.net_kg) })),
        })),
      yarns: [...(r.yarns ?? [])]
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map((y) => ({
          id: y.id,
          yarn: one(y.item as Named)?.name ?? "—",
          kind: y.kind,
          qty_kg: num(y.qty_kg),
          bags: y.bags,
          lot: y.lot_no,
          store: one(y.store as Named)?.name ?? null,
          bin: one(y.bin as { bin_code: string } | null)?.bin_code ?? null,
          reason: y.reason,
        })),
    } satisfies KnitReceiptDoc,
  ]);
  return doc;
}
