import "server-only";
import { createClient } from "@/lib/supabase/server";
import { withCreators } from "@/lib/created-by";
import { returnedKgByOrderLine } from "./fabric-return-service";
import { isInactive } from "@/lib/masters/inactive";
import { currentFabricBom, isFabricSheetRefusal } from "@/lib/orders/fabric-requirement/service";
import { yarnFabricRequirementReport } from "@/lib/orders/fabric-bom/reports";
import { isReportRefusal } from "@/lib/orders/fabric-bom/report-refusal";
import {
  compoundedLoss,
  type ProcessKind,
  type ProcessingAnalysisRow,
  type ProcessingCandidate,
  type ProcessingDeliveryRow,
  type ProcessingDraft,
  type ProcessingProcess,
  type ProcessingStock,
  type StageLabel,
  type ChainStepRate,
  type ProcessingReceiptSheet,
  type ReceiptStage,
  type RouteHop,
  type ProcessingPendingQcLine,
  type FlatSize,
  type LineSize,
} from "./processing-types";

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));
const num = (v: unknown) => (v == null || v === "" ? 0 : Number(v));
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * The fabric processes a Processing Delivery can be raised for — active, for fabric, not knitting
 * (its own Knitting Order) and not a cloth purchase ("… PURCHASE"). Each carries the stages it runs on
 * (`process_fabric_stages`, the "Process Only Show" filter) and the stage it produces (its base).
 */
export async function listProcessingProcesses(): Promise<ProcessingProcess[]> {
  const s = await createClient();
  const [pRes, sRes, lRes, scRes] = await Promise.all([
    s.from("processes").select("id, name, inactive, is_dyeing, is_print").eq("for_fabric", true).eq("is_knitting", false).order("name"),
    s.from("process_fabric_stages").select("process_id, stage_id, is_base"),
    s.from("config_lookups").select("id, code").eq("kind", "fabric_stage"),
    // Sub-processes (0227) — DYEING ▸ WITH BIOWASH; the delivery's optional Sub Process (0874).
    s.from("process_sub_categories").select("id, process_id, sub_category").order("sub_category"),
  ]);
  if (scRes.error) throw new Error(`Could not read the sub-processes: ${scRes.error.message}`);
  const subs = (scRes.data ?? []) as { id: string; process_id: string; sub_category: string }[];
  if (pRes.error) throw new Error(`Could not read the processes: ${pRes.error.message}`);
  if (sRes.error) throw new Error(`Could not read the process stages: ${sRes.error.message}`);
  const stages = (sRes.data ?? []) as { process_id: string; stage_id: string; is_base: boolean }[];
  /* THE ROUTE ORDER of the fabric stages — Greige → Dyed → Wash → Print (0563's four ledgers). A process
     that OPENS a stage (its `is_base` row: Dyeing opens Dyed) takes the stages BEFORE it — Dyeing takes
     Greige, never Dyed (user 2026-11-17, screenshot 4245: "stock at DYED is offered for DYEING"). A process
     that opens none (compacting, stentering, heat setting) takes the stages it is listed against. */
  const ORDER = ["grey", "dyed", "wash", "print"];
  const rank = new Map(((lRes.data ?? []) as { id: string; code: string }[]).map((x) => [x.id, ORDER.indexOf((x.code ?? "").toLowerCase())]));
  const allStageIds = [...rank.entries()].filter(([, r]) => r >= 0).sort((a, b) => a[1] - b[1]).map(([id]) => id);
  return ((pRes.data ?? []) as { id: string; name: string; inactive: boolean | null; is_dyeing: boolean | null; is_print: boolean | null }[])
    .filter((p) => !/PURCHASE$/i.test(p.name.trim()))
    .map((p) => {
      const kind: ProcessKind = p.is_dyeing ? "dyeing" : p.is_print ? "printing" : /WASH/i.test(p.name) ? "washing" : "finishing";
      const mine = stages.filter((x) => x.process_id === p.id);
      return {
        id: p.id,
        name: p.name,
        kind,
        input_stage_ids: (() => {
          const base = mine.find((x) => x.is_base);
          if (base) {
            const r = rank.get(base.stage_id) ?? -1;
            return r > 0 ? allStageIds.filter((id) => (rank.get(id) ?? -1) < r) : mine.filter((x) => !x.is_base).map((x) => x.stage_id);
          }
          return mine.map((x) => x.stage_id);
        })(),
        output_stage_id: mine.find((x) => x.is_base)?.stage_id ?? null,
        inactive: isInactive(p),
        sub_categories: subs.filter((x) => x.process_id === p.id).map((x) => ({ id: x.id, name: x.sub_category })),
      };
    });
}

/**
 * A SAVED DRAFT, AS THE EDITOR REOPENS IT (0869). `locked` says why it cannot be changed — the same three
 * refusals `processing_draft_replace` makes, so the page can say so before the operator types anything.
 */
export async function getProcessingDraft(id: string): Promise<ProcessingDraft | null> {
  const s = await createClient();
  const { data, error } = await s
    .from("process_orders")
    .select(
      "id, code, status, rate_approval, vendor_id, process_id, sub_category_id, chain_type, order_date, expected_date, gst_rate_pct, allowed_loss_pct, notes, sales_order_id, " +
        "chain:process_order_chain_steps(sno, process_id, sub_category_id, loss_pct, basic_rate, rate_auto), " +
        "lines:process_order_lines(id, item_id, sent_qty, rate, color_name, shade_group, shade_no, sales_order_id, target_gsm, target_dia, rolls, pieces, sort_order, dcs:dc_line_items(id))",
    )
    .eq("id", id)
    .maybeSingle();
  if (error || !data) return null;
  type L = { id: string; item_id: string | null; sent_qty: number | string; rate: number | string | null; color_name: string | null; shade_group: string | null; shade_no: string | null; sales_order_id: string | null; target_gsm: number | string | null; target_dia: string | null; rolls: number | null; pieces: number | null; sort_order: number; dcs: { id: string }[] | null };
  const o = data as unknown as {
    id: string; code: string | null; status: string; rate_approval: string | null; vendor_id: string | null; process_id: string | null; sub_category_id: string | null; chain_type: string | null;
    order_date: string | null; expected_date: string | null; gst_rate_pct: number | string | null; allowed_loss_pct: number | string | null; notes: string | null; sales_order_id: string | null;
    chain: { sno: number; process_id: string; sub_category_id: string | null; loss_pct: number | string | null; basic_rate: number | string | null; rate_auto: boolean | null }[] | null;
    lines: L[] | null;
  };
  if (!o.process_id) return null;
  const lines = [...(o.lines ?? [])].sort((a, b) => a.sort_order - b.sort_order);
  const locked =
    o.status !== "draft"
      ? `${o.code ?? "This delivery"} is ${o.status.replace(/_/g, " ")} — only a draft can be changed.`
      : o.rate_approval === "pending"
        ? `${o.code ?? "This delivery"} is with the MD for its rates — it can be changed once the MD answers.`
        : lines.some((l) => (l.dcs ?? []).length)
          ? `A DC has been raised on ${o.code ?? "this delivery"} — it can no longer be changed.`
          : null;
  const nul = (v: number | string | null) => (v == null || v === "" ? null : Number(v));
  // 0921: a chain line's Basic Rate per step. Read on its own (not embedded) so a database without 0921
  // yet still opens the draft — the editor then falls back to the line's one rate.
  const stepRates = new Map<string, ChainStepRate[]>();
  if (o.chain_type === "multiple" && lines.length) {
    const { data: sr } = await s
      .from("process_order_line_step_rates")
      .select("line_id, sno, process_id, sub_category_id, basic_rate, rate_auto, loss_pct")
      .in("line_id", lines.map((l) => l.id));
    for (const r of (sr ?? []) as { line_id: string; sno: number; process_id: string; sub_category_id: string | null; basic_rate: number | string; rate_auto: boolean; loss_pct: number | string | null }[]) {
      const list = stepRates.get(r.line_id) ?? [];
      list.push({ sno: r.sno, process_id: r.process_id, sub_category_id: r.sub_category_id, basic_rate: Number(r.basic_rate ?? 0), rate_auto: !!r.rate_auto, loss_pct: Number(r.loss_pct ?? 0) });
      stepRates.set(r.line_id, list);
    }
  }
  // 0926: a flat-knit line's sizes (pieces + kg). Read on its own, like the step rates above.
  const sizesOf = new Map<string, LineSize[]>();
  if (lines.length) {
    const { data: sz } = await s
      .from("process_order_line_sizes")
      .select("line_id, size_id, pieces, net_kg, sort_order")
      .in("line_id", lines.map((l) => l.id))
      .order("sort_order");
    for (const r of (sz ?? []) as { line_id: string; size_id: string; pieces: number; net_kg: number | string }[]) {
      const list = sizesOf.get(r.line_id) ?? [];
      list.push({ size_id: r.size_id, pieces: r.pieces, net_kg: Number(r.net_kg) });
      sizesOf.set(r.line_id, list);
    }
  }
  return {
    id: o.id,
    code: o.code,
    vendor_id: o.vendor_id,
    process_id: o.process_id,
    sub_category_id: o.sub_category_id,
    chain_type: o.chain_type === "multiple" ? "multiple" : "single",
    chain: [...(o.chain ?? [])].sort((a, b) => a.sno - b.sno).map((c) => ({ process_id: c.process_id, sub_category_id: c.sub_category_id, loss_pct: Number(c.loss_pct ?? 0), basic_rate: nul(c.basic_rate), rate_auto: c.rate_auto ?? true })),
    dc_date: o.order_date,
    expected_return_date: o.expected_date,
    gst_rate_pct: nul(o.gst_rate_pct),
    allowed_loss_pct: nul(o.allowed_loss_pct),
    notes: o.notes,
    re_ids: [...new Set(lines.map((l) => l.sales_order_id ?? o.sales_order_id).filter((x): x is string => !!x))],
    lines: lines
      .filter((l) => l.item_id && (l.sales_order_id ?? o.sales_order_id))
      .map((l) => ({
        re_id: (l.sales_order_id ?? o.sales_order_id)!,
        item_id: l.item_id!,
        dispatch_kg: Number(l.sent_qty ?? 0),
        rate: Number(l.rate ?? 0),
        color_name: l.color_name,
        shade_group: l.shade_group,
        shade_no: l.shade_no,
        target_gsm: nul(l.target_gsm),
        target_dia: l.target_dia,
        rolls: l.rolls,
        pieces: l.pieces,
        ...(sizesOf.has(l.id) ? { sizes: sizesOf.get(l.id)! } : {}),
        ...(stepRates.has(l.id) ? { step_rates: stepRates.get(l.id)!.sort((a, b) => a.sno - b.sno) } : {}),
      })),
    locked,
  };
}

/** The DC No the next Job Work DC will take (0868) — a peek at the sequence, never consumed. */
export async function getNextDcCode(): Promise<string | null> {
  const s = await createClient();
  const { data, error } = await s.rpc("next_dc_code");
  return error ? null : ((data as string | null) ?? null);
}

/** GREIGE / DYED / WASH / PRINT, by id — the stage words the screen prints. */
export async function listStageLabels(): Promise<StageLabel[]> {
  const s = await createClient();
  const { data, error } = await s.from("config_lookups").select("id, name").eq("kind", "fabric_stage").order("name");
  if (error) throw new Error(`Could not read the fabric stages: ${error.message}`);
  return ((data ?? []) as { id: string; name: string }[]).map((x) => ({ id: x.id, label: x.name }));
}

/**
 * WHAT THIS RE NEEDS PROCESSED — the fabrics its CURRENT Fabric BOM routes through the chosen process,
 * one per fabric × colour, with the plan's weight into that process (the "Yarn & Fabric Requirement"
 * report's section for it — the same figures the Budget prices). `placed_kg` = already on another
 * processing delivery for the same process (not cancelled).
 */
export async function getProcessingCandidates(
  reId: string,
  /** null = EVERY process the BOM routes (Process is a column of the lines, user 2026-11-20): each candidate
   *  then carries its fabric's whole route in `bom_route`, and its program / placed kg are its FIRST step's. */
  processId: string | null,
  /** A draft being changed: its own lines are not "on other deliveries". */
  exceptOrderId: string | null = null,
  /** The sub-process (0874) — only the route steps naming it; null = the plain process's. */
  subCategoryId: string | null = null,
): Promise<{ ok: true; candidates: ProcessingCandidate[]; /** Fabrics whose route here is knitting only. */ knit_only: number } | { ok: false; error: string }> {
  const cur = await currentFabricBom(reId);
  if (isFabricSheetRefusal(cur)) return { ok: false, error: cur.refused };
  const rep = await yarnFabricRequirementReport(cur.bom.id, { allocation: false });
  if (isReportRefusal(rep)) return { ok: false, error: rep.refused };
  const s = await createClient();
  /* KNITTING IS NEVER A PROCESSING STEP (user 2026-11-25, screenshot 4332): a Fabric BOM route starts at
     KNITTING, and a line whose processor priced none of its steps fell back to that first step — offering
     a knitting rate on a dyeing DC. Knitting goes on a Knitting Order, so its groups are skipped here; a
     fabric that only had knitting is counted (`knit_only`) for the RE header, never silently dropped. */
  const { data: knitRows } = await s.from("processes").select("id").eq("is_knitting", true);
  const knitIds = new Set(((knitRows ?? []) as { id: string }[]).map((p) => p.id));
  const allGroups = processId == null ? rep.stageBreakdown : rep.stageBreakdown.filter((g) => g.processId === processId);
  const groups = allGroups.filter((g) => !knitIds.has(g.processId));
  const knitKeys = new Set(
    allGroups
      .filter((g) => knitIds.has(g.processId))
      .flatMap((g) => g.lines.filter((l) => l.itemId).map((l) => `${l.itemId}#${(l.combo ?? l.fabricColour ?? "").trim().toUpperCase()}`)),
  );
  if (!groups.length) return { ok: true, candidates: [], knit_only: knitKeys.size };

  const [soRes, placedRes] = await Promise.all([
    s.from("sales_orders").select("order_number").eq("id", reId).maybeSingle(),
    processId == null
      ? s
          .from("process_order_lines")
          .select("item_id, color_name, sent_qty, sales_order_id, process_order_id, po:process_orders!process_order_id(process_id, sub_category_id, status, sales_order_id)")
          .eq("sales_order_id", reId)
      : s
          .from("process_order_lines")
          .select("item_id, color_name, sent_qty, sales_order_id, process_order_id, po:process_orders!process_order_id(process_id, sub_category_id, status, sales_order_id)")
          .eq("po.process_id", processId),
  ]);
  const reNo = (soRes.data as { order_number: string | null } | null)?.order_number ?? null;
  type Placed = { item_id: string | null; color_name: string | null; sent_qty: number | string; sales_order_id: string | null; process_order_id: string; po: { process_id: string | null; sub_category_id: string | null; status: string; sales_order_id: string | null } | { process_id: string | null; sub_category_id: string | null; status: string; sales_order_id: string | null }[] | null };
  const placed = new Map<string, number>();
  for (const p of (placedRes.data ?? []) as unknown as Placed[]) {
    const po = one(p.po);
    if (!po || po.status === "cancelled" || p.process_order_id === exceptOrderId) continue;
    if (processId != null && po.process_id !== processId) continue;
    // A Biowash delivery does not eat the plain Dyeing program, nor the other way round (0874).
    if (processId != null && (po.sub_category_id ?? null) !== subCategoryId) continue;
    if ((p.sales_order_id ?? po.sales_order_id) !== reId || !p.item_id) continue;
    // Keyed by the delivery's process too, so "all processes" can read each step's own placed kg.
    const k = `${p.item_id}#${(p.color_name ?? "").toUpperCase()}${processId == null ? `@${po.process_id ?? ""}|${po.sub_category_id ?? ""}` : ""}`;
    placed.set(k, (placed.get(k) ?? 0) + num(p.sent_qty));
  }

  const byKey = new Map<string, ProcessingCandidate>();
  for (const group of groups)
  for (const l of group.lines) {
    if (!l.itemId) continue;
    if (processId != null && (l.subCategoryId ?? null) !== subCategoryId) continue;
    const colour = (l.combo ?? l.fabricColour ?? "").trim().toUpperCase() || null;
    const k = `${l.itemId}#${colour ?? ""}`;
    const step = { process_id: group.processId, sub_category_id: l.subCategoryId ?? null, name: group.processName };
    const prev = byKey.get(k);
    if (prev) {
      const route = prev.bom_route ?? [];
      const known = route.some((x) => x.process_id === step.process_id && x.sub_category_id === step.sub_category_id);
      if (!known) route.push(step);
      prev.bom_route = route;
      // The plan's weight is the FIRST step's (what goes out on this DC); later steps' rows are not added.
      const first = route[0];
      if (first.process_id === step.process_id && first.sub_category_id === step.sub_category_id) prev.program_kg = r3(prev.program_kg + num(l.toOrderedWt));
      continue;
    }
    byKey.set(k, {
      bom_route: [step],
      key: `${reId}#${k}`,
      re_id: reId,
      re_no: reNo,
      item_id: l.itemId,
      fabric_name: l.fabricName,
      category_name: null,
      colour,
      dia: l.dia,
      program_kg: r3(num(l.toOrderedWt)),
      placed_kg: r3(placed.get(processId == null ? `${k}@${step.process_id}|${step.sub_category_id ?? ""}` : k) ?? 0),
    });
  }
  const list = [...byKey.values()];
  if (list.length) {
    const { data: items } = await s.from("items").select("id, category:categories!category_id(name)").in("id", [...new Set(list.map((c) => c.item_id))]);
    const cat = new Map(((items ?? []) as unknown as { id: string; category: { name: string | null } | { name: string | null }[] | null }[]).map((i) => [i.id, one(i.category)?.name ?? null]));
    for (const c of list) c.category_name = cat.get(c.item_id) ?? null;
    /* FLAT KNIT (redesign phase 3, 0926): a collar or cuff goes out in pieces AND kg, size by size. The
       sizes and planned pieces are this RE's current Fabric BOM requirement rows for the fabric — the
       same source the knitting GRN reads (0923). A flat item with no sized rows still asks one row. */
    const { data: flat } = await s
      .from("items")
      .select("id, fs:config_lookups!fabric_structure_id(code)")
      .in("id", [...new Set(list.map((c) => c.item_id))]);
    const flatIds = new Set(
      ((flat ?? []) as unknown as { id: string; fs: { code: string | null } | { code: string | null }[] | null }[])
        .filter((i) => (one(i.fs)?.code ?? "").toLowerCase() === "flat_knit")
        .map((i) => i.id),
    );
    if (flatIds.size) {
      const { data: reqs } = await s
        .from("order_fabric_bom_requirements")
        .select("item_id, size_id, basis_qty, sno, size:config_lookups!size_id(name)")
        .eq("bom_id", cur.bom.id)
        .in("item_id", [...flatIds]);
      type Req = { item_id: string; size_id: string | null; basis_qty: number | null; sno: number | null; size: { name: string | null } | { name: string | null }[] | null };
      for (const c of list) {
        if (!flatIds.has(c.item_id)) continue;
        const bySize = new Map<string, FlatSize & { sort: number }>();
        for (const q of (reqs ?? []) as unknown as Req[]) {
          if (q.item_id !== c.item_id || !q.size_id) continue;
          const cur2 = bySize.get(q.size_id) ?? { size_id: q.size_id, size_name: one(q.size)?.name ?? "—", planned_pcs: 0, sort: q.sno ?? 9999 };
          cur2.planned_pcs += num(q.basis_qty);
          cur2.sort = Math.min(cur2.sort, q.sno ?? 9999);
          bySize.set(q.size_id, cur2);
        }
        c.is_flat_knit = true;
        c.flat_sizes = [...bySize.values()].sort((a, b) => a.sort - b.sort || a.size_name.localeCompare(b.size_name)).map(({ sort: _s, ...x }) => x);
      }
    }
  }
  return { ok: true, candidates: list, knit_only: [...knitKeys].filter((k) => !byKey.has(k)).length };
}

/**
 * THE STOCK A PROCESS MAY TAKE — "Process Only Show" (spec §3): fabric OWNED by these REs, at a stage
 * the process runs on (`process_fabric_stages`), in this unit's holding stores (never Processing or
 * Transit). Unstaged stock (no stage known — purchased cloth, stock older than 0864) is offered under
 * every process, never hidden. Lot by lot, oldest first.
 */
export async function getProcessingStock(reIds: string[], itemIds: string[], stageIds: string[]): Promise<ProcessingStock[]> {
  if (!reIds.length || !itemIds.length) return [];
  const s = await createClient();
  const { data: goas, error: gErr } = await s.from("garment_order_amendments").select("id, sales_order_id").in("sales_order_id", reIds);
  if (gErr) throw new Error(`Could not read the orders: ${gErr.message}`);
  const reOf = new Map(((goas ?? []) as { id: string; sales_order_id: string }[]).map((g) => [g.id, g.sales_order_id]));
  if (!reOf.size) return [];
  const [bRes, stRes, binRes] = await Promise.all([
    s
      .from("fabric_stage_balances")
      .select("store_id, bin_id, item_id, lot_no, garment_order_id, fabric_stage_id, qty, first_in, finishing_dia, knitting_dia")
      .in("garment_order_id", [...reOf.keys()])
      .in("item_id", itemIds)
      .gt("qty", 0),
    s.from("stores").select("id, name, store_type"),
    s.from("bins").select("id, code"),
  ]);
  if (bRes.error) throw new Error(`Could not read the fabric stock: ${bRes.error.message}`);
  const stores = new Map(((stRes.data ?? []) as { id: string; name: string; store_type: string }[]).map((x) => [x.id, x]));
  const bins = new Map(((binRes.data ?? []) as { id: string; code: string }[]).map((x) => [x.id, x.code]));
  const allowed = new Set(stageIds);
  type B = {
    store_id: string;
    bin_id: string | null;
    item_id: string;
    lot_no: string | null;
    garment_order_id: string;
    fabric_stage_id: string | null;
    qty: number | string;
    first_in: string | null;
    finishing_dia: string | null;
    knitting_dia: string | null;
  };
  return ((bRes.data ?? []) as B[])
    .filter((b) => {
      const st = stores.get(b.store_id);
      if (!st || st.store_type === "processing" || st.store_type === "transit") return false;
      return b.fabric_stage_id == null || allowed.has(b.fabric_stage_id);
    })
    .map((b) => ({
      re_id: reOf.get(b.garment_order_id)!,
      item_id: b.item_id,
      store_id: b.store_id,
      store_name: stores.get(b.store_id)?.name ?? "Store",
      bin_id: b.bin_id,
      bin_code: b.bin_id ? (bins.get(b.bin_id) ?? null) : null,
      lot_no: b.lot_no,
      stage_id: b.fabric_stage_id,
      qty: r3(num(b.qty)),
      first_in: b.first_in,
      finishing_dia: b.finishing_dia ?? null,
      knitting_dia: b.knitting_dia ?? null,
    }))
    .sort((a, b) => ((a.first_in ?? "9999") < (b.first_in ?? "9999") ? -1 : (a.first_in ?? "9999") > (b.first_in ?? "9999") ? 1 : b.qty - a.qty));
}

type OrderRow = {
  id: string;
  code: string | null;
  status: string;
  rate_approval: string | null;
  allowed_loss_pct: number | string | null;
  created_at: string;
  created_by: string | null;
  sales_order_id: string | null;
  process: { name: string } | { name: string }[] | null;
  vendor: { name: string } | { name: string }[] | null;
  chain: { sno: number; loss_pct: number | string; process: { name: string } | { name: string }[] | null }[] | null;
  lines: { id: string; sales_order_id: string | null; sent_qty: number | string; received_qty: number | string; rate: number | string }[] | null;
};

/** Processing deliveries — process orders raised with a primary process (0864), newest first. */
async function readDeliveries(): Promise<{ rows: OrderRow[]; reNo: Map<string, string | null>; dcs: Map<string, { id: string; code: string | null; status: string }[]>; sent: Map<string, number>; used: Map<string, number>; billed: Map<string, number> }> {
  const s = await createClient();
  const { data, error } = await s
    .from("process_orders")
    .select(
      "id, code, status, rate_approval, allowed_loss_pct, created_at, created_by, sales_order_id, " +
        "process:processes!process_id(name), vendor:master_vendors!vendor_id(name), " +
        "chain:process_order_chain_steps(sno, loss_pct, process:processes!process_id(name)), " +
        "lines:process_order_lines(id, sales_order_id, sent_qty, received_qty, rate)",
    )
    .not("process_id", "is", null)
    .neq("process_type", "knitting")
    .order("created_at", { ascending: false });
  if (error) throw new Error(`Could not read the processing deliveries: ${error.message}`);
  const rows = (data ?? []) as unknown as OrderRow[];
  const ids = rows.map((r) => r.id);
  const reIds = [...new Set(rows.flatMap((r) => [r.sales_order_id, ...(r.lines ?? []).map((l) => l.sales_order_id)]).filter((x): x is string => !!x))];
  const lineIds = rows.flatMap((r) => (r.lines ?? []).map((l) => l.id));
  const [soRes, dcRes, dlRes, rlRes, payRes] = await Promise.all([
    reIds.length ? s.from("sales_orders").select("id, order_number").in("id", reIds) : Promise.resolve({ data: [], error: null }),
    ids.length ? s.from("delivery_challans").select("id, code, status, process_order_id").in("process_order_id", ids) : Promise.resolve({ data: [], error: null }),
    lineIds.length ? s.from("dc_line_items").select("process_order_line_id, sent_qty, dc:delivery_challans!delivery_challan_id(status)").in("process_order_line_id", lineIds) : Promise.resolve({ data: [], error: null }),
    lineIds.length ? s.from("dc_receipt_lines").select("process_order_line_id, input_used_qty").in("process_order_line_id", lineIds) : Promise.resolve({ data: [], error: null }),
    ids.length ? s.from("dc_receipts").select("process_order_id, payable:payables!payable_id(total_amount)").in("process_order_id", ids) : Promise.resolve({ data: [], error: null }),
  ]);
  const reNo = new Map(((soRes.data ?? []) as { id: string; order_number: string | null }[]).map((x) => [x.id, x.order_number]));
  const dcs = new Map<string, { id: string; code: string | null; status: string }[]>();
  for (const d of (dcRes.data ?? []) as { id: string; code: string | null; status: string; process_order_id: string }[]) {
    dcs.set(d.process_order_id, [...(dcs.get(d.process_order_id) ?? []), { id: d.id, code: d.code, status: d.status }]);
  }
  const orderOfLine = new Map(rows.flatMap((r) => (r.lines ?? []).map((l) => [l.id, r.id] as const)));
  const sent = new Map<string, number>();
  for (const d of (dlRes.data ?? []) as unknown as { process_order_line_id: string; sent_qty: number | string; dc: { status: string } | { status: string }[] | null }[]) {
    const st = one(d.dc)?.status;
    if (!st || st === "draft" || st === "cancelled") continue;
    const o = orderOfLine.get(d.process_order_line_id);
    if (o) sent.set(o, r3((sent.get(o) ?? 0) + num(d.sent_qty)));
  }
  const used = new Map<string, number>();
  for (const r of (rlRes.data ?? []) as { process_order_line_id: string; input_used_qty: number | string }[]) {
    const o = orderOfLine.get(r.process_order_line_id);
    if (o) used.set(o, r3((used.get(o) ?? 0) + num(r.input_used_qty)));
  }
  const billed = new Map<string, number>();
  for (const p of (payRes.data ?? []) as unknown as { process_order_id: string; payable: { total_amount: number | string } | { total_amount: number | string }[] | null }[]) {
    billed.set(p.process_order_id, (billed.get(p.process_order_id) ?? 0) + num(one(p.payable)?.total_amount));
  }
  return { rows, reNo, dcs, sent, used, billed };
}

const chainOf = (r: OrderRow) =>
  (r.chain ?? []).sort((a, b) => a.sno - b.sno).map((c) => one(c.process)?.name ?? "Step");
const reNosOf = (r: OrderRow, reNo: Map<string, string | null>) =>
  [...new Set([r.sales_order_id, ...(r.lines ?? []).map((l) => l.sales_order_id)].filter((x): x is string => !!x))].map((id) => reNo.get(id) ?? "RE");

export async function listProcessingDeliveries(): Promise<ProcessingDeliveryRow[]> {
  const { rows, reNo, dcs, sent, used } = await readDeliveries();
  return withCreators(
    rows.map((r) => ({
      id: r.id,
      code: r.code,
      status: r.status,
      rate_approval: r.rate_approval,
      process_name: one(r.process)?.name ?? null,
      chain: chainOf(r),
      vendor_name: one(r.vendor)?.name ?? null,
      re_nos: reNosOf(r, reNo),
      sent_kg: sent.get(r.id) ?? 0,
      received_kg: r3((r.lines ?? []).reduce((t, l) => t + num(l.received_qty), 0)),
      dc_codes: dcs.get(r.id) ?? [],
      // A receipt always records the input it used (process_receipt_post refuses used = 0), so any used kg = a GRN exists.
      has_grn: (used.get(r.id) ?? 0) > 0,
      created_at: r.created_at,
      created_by: r.created_by,
    })),
  );
}

/**
 * PROCESSING ANALYSIS — per delivery: kg sent on its DCs, kg the processor used (received back as
 * fabric + its loss), kg received, still at the vendor, loss and loss % against the allowed % — the
 * order's own, or a chain's steps COMPOUNDED. Red past it.
 */
export async function getProcessingAnalysis(): Promise<ProcessingAnalysisRow[]> {
  const { rows, reNo, sent, used, billed } = await readDeliveries();
  // Fabric sent back UNPROCESSED (0877) is no longer at the vendor — and was never "used".
  const back = await returnedKgByOrderLine(rows.flatMap((r) => (r.lines ?? []).map((l) => l.id)));
  const backOf = (r: OrderRow) => r3((r.lines ?? []).reduce((t, l) => t + (back.get(l.id) ?? 0), 0));
  return rows
    .filter((r) => r.status !== "cancelled" && r.status !== "draft")
    .map((r) => {
      const s = sent.get(r.id) ?? 0;
      const u = used.get(r.id) ?? 0;
      const rec = r3((r.lines ?? []).reduce((t, l) => t + num(l.received_qty), 0));
      const loss = r3(Math.max(0, u - rec));
      const lossPct = u > 0 ? Math.round((loss / u) * 100 * 1000) / 1000 : null;
      const steps = (r.chain ?? []).map((c) => num(c.loss_pct)).filter((x) => x > 0);
      const allowed = steps.length ? compoundedLoss(steps) : r.allowed_loss_pct == null ? null : num(r.allowed_loss_pct);
      return {
        id: r.id,
        code: r.code,
        process_name: one(r.process)?.name ?? null,
        chain: chainOf(r),
        vendor_name: one(r.vendor)?.name ?? null,
        re_nos: reNosOf(r, reNo),
        sent_kg: s,
        used_kg: u,
        received_kg: rec,
        at_vendor_kg: r3(Math.max(0, s - u - backOf(r))),
        loss_kg: loss,
        loss_pct: lossPct,
        allowed_pct: allowed,
        over: lossPct != null && allowed != null && lossPct > allowed + 0.0005,
        billed: Math.round((billed.get(r.id) ?? 0) * 100) / 100,
        status: r.status,
      };
    });
}

/** The DCs of processing deliveries still waiting for fabric back — the GRN's "receive" list. */
export async function listProcessingDcsToReceive(): Promise<{ id: string; code: string | null; status: string; order_code: string | null; vendor_name: string | null; process_name: string | null; dc_date: string | null }[]> {
  const s = await createClient();
  const { data, error } = await s
    .from("delivery_challans")
    .select("id, code, status, dc_date, po:process_orders!process_order_id(code, process_id, process_type, process:processes!process_id(name), vendor:master_vendors!vendor_id(name))")
    .eq("dc_kind", "process")
    .in("status", ["issued", "partially_returned"])
    .order("dc_date", { ascending: false });
  if (error) throw new Error(`Could not read the DCs: ${error.message}`);
  type D = { id: string; code: string | null; status: string; dc_date: string | null; po: { code: string | null; process_id: string | null; process_type: string; process: { name: string } | { name: string }[] | null; vendor: { name: string } | { name: string }[] | null } | { code: string | null; process_id: string | null; process_type: string; process: unknown; vendor: unknown }[] | null };
  return ((data ?? []) as unknown as D[])
    .map((d) => ({ d, po: one(d.po as never) as { code: string | null; process_id: string | null; process_type: string; process: { name: string } | { name: string }[] | null; vendor: { name: string } | { name: string }[] | null } | null }))
    .filter(({ po }) => !!po && !!po.process_id && po.process_type !== "knitting")
    .map(({ d, po }) => ({
      id: d.id,
      code: d.code,
      status: d.status,
      dc_date: d.dc_date,
      order_code: po!.code,
      vendor_name: one(po!.vendor)?.name ?? null,
      process_name: one(po!.process)?.name ?? null,
    }));
}

/** Fabric receipts posted against processing deliveries, newest first. */
export async function listProcessingReceipts(): Promise<{ id: string; code: string | null; receipt_date: string | null; dc_code: string | null; order_code: string | null; vendor_name: string | null; process_name: string | null; received_kg: number; loss_kg: number; order_status: string; bill_status: string | null; created_at: string; created_by: string | null }[]> {
  const s = await createClient();
  const { data, error } = await s
    .from("dc_receipts")
    .select(
      "id, code, receipt_date, created_at, created_by, dc:delivery_challans!delivery_challan_id(code), bill:payables!payable_id(status), " +
        "po:process_orders!process_order_id(code, status, process_id, process_type, process:processes!process_id(name), vendor:master_vendors!vendor_id(name)), " +
        "lines:dc_receipt_lines(received_qty, loss_qty)",
    )
    .order("created_at", { ascending: false });
  if (error) throw new Error(`Could not read the receipts: ${error.message}`);
  type R = {
    id: string; code: string | null; receipt_date: string | null; created_at: string; created_by: string | null;
    dc: { code: string | null } | { code: string | null }[] | null;
    bill: { status: string } | { status: string }[] | null;
    po: { code: string | null; status: string; process_id: string | null; process_type: string; process: { name: string } | { name: string }[] | null; vendor: { name: string } | { name: string }[] | null } | null;
    lines: { received_qty: number | string; loss_qty: number | string | null }[] | null;
  };
  const rows = ((data ?? []) as unknown as R[])
    .map((r) => ({ r, po: one(r.po as never) as R["po"] }))
    .filter(({ po }) => !!po && !!po.process_id && po.process_type !== "knitting")
    .map(({ r, po }) => ({
      id: r.id,
      code: r.code,
      receipt_date: r.receipt_date,
      dc_code: one(r.dc)?.code ?? null,
      order_code: po!.code,
      vendor_name: one(po!.vendor)?.name ?? null,
      process_name: one(po!.process)?.name ?? null,
      received_kg: r3((r.lines ?? []).reduce((t, l) => t + num(l.received_qty), 0)),
      loss_kg: r3((r.lines ?? []).reduce((t, l) => t + num(l.loss_qty), 0)),
      order_status: po!.status,
      bill_status: one(r.bill)?.status ?? null,
      created_at: r.created_at,
      created_by: r.created_by,
    }));
  return withCreators(rows);
}

/** PROCESSING ANALYSIS — ONE DELIVERY, its sheet (the processing twin of the Knitting Analysis). */
export type ProcessingSheet = {
  id: string;
  code: string | null;
  order_date: string | null;
  expected_date: string | null;
  status: string;
  /** 0863 — the MD's answer on rates above the RE budget: null / pending / approved / rejected. */
  rate_approval: string | null;
  rate_approval_note: string | null;
  vendor_name: string | null;
  unit: string | null;
  process_name: string | null;
  chain: { name: string; loss_pct: number }[];
  allowed_pct: number | null;
  gst_pct: number;
  lines: {
    id: string;
    description: string;
    re_no: string | null;
    colour: string | null;
    shade: string | null;
    target: string | null;
    program_kg: number | null;
    rate: number;
    sent_kg: number;
    used_kg: number;
    received_kg: number;
    written_off_kg: number;
    at_vendor_kg: number;
  }[];
  dcs: { id: string; code: string | null; dc_date: string | null; status: string; line: string; store: string | null; lot: string | null; kg: number }[];
  receipts: { id: string; code: string | null; receipt_date: string | null; vendor_dc_no: string | null; line: string; used_kg: number; received_kg: number; loss_kg: number; loss_pct: number | null; store: string | null; lot: string | null }[];
  totals: { sent: number; used: number; received: number; written_off: number; at_vendor: number; loss: number; loss_pct: number | null; over: boolean };
};

const SHADE_WORDS: Record<string, string> = {
  white_bleach: "White / Bleach",
  light_pastels: "Light / Pastels",
  medium_brights: "Medium / Brights",
  dark_extra_dark: "Dark / Extra Dark",
  special_melange: "Special / Melange",
};

/**
 * One processing delivery, read for its sheet: per line what was sent on its DCs, used by the processor,
 * received back, written off at close and still at the vendor; every DC line and every receipt line; and
 * the totals against the allowed loss (the order's, or a chain's steps compounded).
 * LOSS = (used − received) + written off; its % is of what the processor consumed (used + written off).
 */
export async function getProcessingSheet(orderId: string): Promise<ProcessingSheet | null> {
  const s = await createClient();
  const { data: o, error } = await s
    .from("process_orders")
    .select(
      "id, code, order_date, expected_date, status, rate_approval, rate_approval_note, allowed_loss_pct, gst_rate_pct, process_id, " +
        "vendor:master_vendors!vendor_id(name), location:locations!location_id(name), process:processes!process_id(name), " +
        "chain:process_order_chain_steps(sno, loss_pct, process:processes!process_id(name)), " +
        "lines:process_order_lines(id, description, color_name, shade_group, target_gsm, target_dia, program_kg, rate, sort_order, so:sales_orders!sales_order_id(order_number))",
    )
    .eq("id", orderId)
    .maybeSingle();
  if (error) throw new Error(`Could not read the delivery: ${error.message}`);
  if (!o) return null;
  type N = { name: string | null } | { name: string | null }[] | null;
  const nm = (x: N) => one(x)?.name ?? null;
  const row = o as unknown as {
    id: string; code: string | null; order_date: string | null; expected_date: string | null; status: string; rate_approval: string | null; rate_approval_note: string | null;
    allowed_loss_pct: number | string | null; gst_rate_pct: number | string | null; process_id: string | null;
    vendor: N; location: N; process: N;
    chain: { sno: number; loss_pct: number | string; process: N }[] | null;
    lines: { id: string; description: string | null; color_name: string | null; shade_group: string | null; target_gsm: number | string | null; target_dia: string | null; program_kg: number | string | null; rate: number | string; sort_order: number; so: { order_number: string | null } | { order_number: string | null }[] | null }[] | null;
  };
  if (!row.process_id) return null;
  const lineIds = (row.lines ?? []).map((l) => l.id);
  const [dlRes, rlRes, stRes] = await Promise.all([
    lineIds.length
      ? s.from("dc_line_items").select("process_order_line_id, sent_qty, returned_qty, shortage_qty, lot_no, from_store_id, dc:delivery_challans!delivery_challan_id(id, code, dc_date, status)").in("process_order_line_id", lineIds)
      : Promise.resolve({ data: [], error: null }),
    lineIds.length
      ? s.from("dc_receipt_lines").select("process_order_line_id, received_qty, input_used_qty, loss_qty, loss_pct, lot_no, store_id, receipt:dc_receipts!receipt_id(id, code, receipt_date, vendor_dc_no)").in("process_order_line_id", lineIds)
      : Promise.resolve({ data: [], error: null }),
    s.from("stores").select("id, name"),
  ]);
  if (dlRes.error) throw new Error(`Could not read the DCs: ${dlRes.error.message}`);
  if (rlRes.error) throw new Error(`Could not read the receipts: ${rlRes.error.message}`);
  const store = new Map(((stRes.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]));
  const lines = (row.lines ?? []).sort((a, b) => a.sort_order - b.sort_order);
  const labelOf = new Map(lines.map((l) => [l.id, l.description ?? "Line"]));
  type Dc = { id: string; code: string | null; dc_date: string | null; status: string };
  type Dl = { process_order_line_id: string; sent_qty: number | string; returned_qty: number | string | null; shortage_qty: number | string | null; lot_no: string | null; from_store_id: string | null; dc: Dc | Dc[] | null };
  type Rc = { id: string; code: string | null; receipt_date: string | null; vendor_dc_no: string | null };
  type Rl = { process_order_line_id: string; received_qty: number | string; input_used_qty: number | string; loss_qty: number | string | null; loss_pct: number | string | null; lot_no: string | null; store_id: string | null; receipt: Rc | Rc[] | null };
  // A draft or cancelled DC carried nothing.
  const dls = ((dlRes.data ?? []) as unknown as Dl[]).filter((d) => {
    const st = one(d.dc)?.status;
    return !!st && st !== "draft" && st !== "cancelled";
  });
  const rls = (rlRes.data ?? []) as unknown as Rl[];
  // Fabric sent back UNPROCESSED (0877) — off "at vendor", never counted as used or lost.
  const back = await returnedKgByOrderLine(lines.map((l) => l.id));
  const outLines = lines.map((l) => {
    const mine = dls.filter((d) => d.process_order_line_id === l.id);
    const sent = r3(mine.reduce((t, d) => t + num(d.sent_qty), 0));
    const off = r3(mine.reduce((t, d) => t + num(d.shortage_qty), 0));
    const rec = rls.filter((r) => r.process_order_line_id === l.id);
    const used = r3(rec.reduce((t, r) => t + num(r.input_used_qty), 0));
    const received = r3(rec.reduce((t, r) => t + num(r.received_qty), 0));
    return {
      id: l.id,
      description: l.description ?? "Line",
      re_no: (Array.isArray(l.so) ? l.so[0]?.order_number : l.so?.order_number) ?? null,
      colour: l.color_name,
      shade: l.shade_group ? (SHADE_WORDS[l.shade_group] ?? null) : null,
      target: [l.target_gsm != null ? `${num(l.target_gsm)} GSM` : null, l.target_dia].filter(Boolean).join(" · ") || null,
      program_kg: l.program_kg == null ? null : num(l.program_kg),
      rate: num(l.rate),
      sent_kg: sent,
      used_kg: used,
      received_kg: received,
      written_off_kg: off,
      at_vendor_kg: r3(Math.max(0, sent - used - off - (back.get(l.id) ?? 0))),
    };
  });
  const sum = (k: "sent_kg" | "used_kg" | "received_kg" | "written_off_kg" | "at_vendor_kg") => r3(outLines.reduce((t, l) => t + l[k], 0));
  const t = { sent: sum("sent_kg"), used: sum("used_kg"), received: sum("received_kg"), written_off: sum("written_off_kg"), at_vendor: sum("at_vendor_kg") };
  const loss = r3(Math.max(0, t.used - t.received) + t.written_off);
  const base = t.used + t.written_off;
  const lossPct = base > 0 ? Math.round((loss / base) * 100 * 1000) / 1000 : null;
  const chain = (row.chain ?? []).sort((a, b) => a.sno - b.sno).map((c) => ({ name: nm(c.process) ?? "Step", loss_pct: num(c.loss_pct) }));
  const steps = chain.map((c) => c.loss_pct).filter((x) => x > 0);
  const allowed = steps.length ? compoundedLoss(steps) : row.allowed_loss_pct == null ? null : num(row.allowed_loss_pct);
  return {
    id: row.id,
    code: row.code,
    order_date: row.order_date,
    expected_date: row.expected_date,
    status: row.status,
    rate_approval: row.rate_approval,
    rate_approval_note: row.rate_approval_note,
    vendor_name: nm(row.vendor),
    unit: nm(row.location),
    process_name: nm(row.process),
    chain,
    allowed_pct: allowed,
    gst_pct: num(row.gst_rate_pct),
    lines: outLines,
    dcs: dls.map((d) => {
      const dc = one(d.dc)!;
      return {
        id: dc.id,
        code: dc.code,
        dc_date: dc.dc_date,
        status: dc.status,
        line: labelOf.get(d.process_order_line_id) ?? "Line",
        store: d.from_store_id ? (store.get(d.from_store_id) ?? null) : null,
        lot: d.lot_no,
        kg: r3(num(d.sent_qty)),
      };
    }),
    receipts: rls.map((r) => {
      const rc = one(r.receipt);
      return {
        id: rc?.id ?? "",
        code: rc?.code ?? null,
        receipt_date: rc?.receipt_date ?? null,
        vendor_dc_no: rc?.vendor_dc_no ?? null,
        line: labelOf.get(r.process_order_line_id) ?? "Line",
        used_kg: r3(num(r.input_used_qty)),
        received_kg: r3(num(r.received_qty)),
        loss_kg: r3(num(r.loss_qty)),
        loss_pct: r.loss_pct == null ? null : num(r.loss_pct),
        store: r.store_id ? (store.get(r.store_id) ?? null) : null,
        lot: r.lot_no,
      };
    }),
    totals: { ...t, loss, loss_pct: lossPct, over: lossPct != null && allowed != null && lossPct > allowed + 0.0005 },
  };
}

/**
 * THE RE Nos A PROCESS (+ SUB-PROCESS) CAN BE DELIVERED FOR (0874, client recording 2026-11-19):
 * the open REs whose CURRENT Fabric BOM routes fabric through it. `processing_re_options` picks the
 * current BOM exactly as `currentFabricBom()` does. Null sub-process = the plain process only.
 */
export async function listProcessingReIds(processId: string, subCategoryId: string | null): Promise<string[]> {
  const s = await createClient();
  const { data, error } = await s.rpc("processing_re_options", { p_process_id: processId, p_sub_category_id: subCategoryId });
  if (error) throw new Error(`Could not read the RE Nos for this process: ${error.message}`);
  return ((data ?? []) as unknown as (string | { processing_re_options: string })[]).map((x) => (typeof x === "string" ? x : x.processing_re_options));
}

/**
 * THE PROCESSING GRN SHEET (0922) — what the receive form needs beyond `getProcessDc`: whether the DC is
 * a chain (one DC, N steps at one vendor), its steps with the loss each is allowed, and per DC line the kg
 * already accounted for and one blank stage row per step. The RPC (`process_receipt_post`) checks the same
 * chain: step 1 received = used kg, step k+1 received = step k delivered, last delivered = received kg.
 */
export async function getProcessingReceiptSheet(dcId: string): Promise<ProcessingReceiptSheet | null> {
  const s = await createClient();
  const { data: dc, error } = await s
    .from("delivery_challans")
    .select("id, code, dc_kind, process_order_id")
    .eq("id", dcId)
    .maybeSingle();
  if (error) throw new Error(`Could not read the DC: ${error.message}`);
  const d = dc as { id: string; code: string | null; dc_kind: string | null; process_order_id: string | null } | null;
  if (!d || d.dc_kind !== "process" || !d.process_order_id) return null;

  const [oRes, cRes, lRes] = await Promise.all([
    s.from("process_orders").select("id, code, chain_type, allowed_loss_pct, vendor_id, process_id").eq("id", d.process_order_id).maybeSingle(),
    s.from("process_order_chain_steps").select("sno, process_id, loss_pct").eq("process_order_id", d.process_order_id).order("sno"),
    s.from("dc_line_items").select("id, process_order_line_id, item_id, description, lot_no, sent_qty, sort_order").eq("delivery_challan_id", dcId).order("sort_order"),
  ]);
  if (oRes.error) throw new Error(`Could not read the delivery: ${oRes.error.message}`);
  if (cRes.error) throw new Error(`Could not read the chain: ${cRes.error.message}`);
  if (lRes.error) throw new Error(`Could not read the DC lines: ${lRes.error.message}`);
  const o = oRes.data as { id: string; code: string | null; chain_type: string | null; allowed_loss_pct: number | string | null; vendor_id: string | null; process_id: string | null } | null;
  if (!o) return null;
  const chainType = o.chain_type === "multiple" ? "multiple" : "single";
  const chain = chainType === "multiple" ? ((cRes.data ?? []) as { sno: number; process_id: string; loss_pct: number | string | null }[]) : [];
  const dlines = (lRes.data ?? []) as { id: string; process_order_line_id: string | null; item_id: string | null; description: string; lot_no: string | null; sent_qty: number | string; sort_order: number }[];

  // 0927: EACH LINE ITS OWN STEPS — the delivery line's step rows are its route; a line without any (saved
  // before 0927) takes the order's chain.
  const polIds = [...new Set(dlines.map((l) => l.process_order_line_id).filter((x): x is string => !!x))];
  const { data: lsr } =
    chainType === "multiple" && polIds.length
      ? await s.from("process_order_line_step_rates").select("line_id, sno, process_id, loss_pct").in("line_id", polIds).order("sno")
      : { data: [] };
  const lineSteps = new Map<string, { sno: number; process_id: string; loss_pct: number | string | null }[]>();
  for (const r of (lsr ?? []) as { line_id: string; sno: number; process_id: string; loss_pct: number | string | null }[]) {
    const list = lineSteps.get(r.line_id) ?? [];
    list.push(r);
    lineSteps.set(r.line_id, list);
  }
  // 0930: FLAT KNIT — which items are flat, and the sizes each delivery line sent (0926 process_order_line_sizes).
  const flatItems = new Set<string>();
  const sentSizes = new Map<string, { size_id: string | null; size_name: string; pieces: number }[]>();
  {
    const itemIdsAll = [...new Set(dlines.map((l) => l.item_id).filter((x): x is string => !!x))];
    const [flatRes, sizeRes] = await Promise.all([
      itemIdsAll.length ? s.from("items").select("id, fs:config_lookups!fabric_structure_id(code)").in("id", itemIdsAll) : Promise.resolve({ data: [] }),
      polIds.length
        ? s.from("process_order_line_sizes").select("line_id, size_id, pieces, sort_order, size:config_lookups!size_id(name)").in("line_id", polIds).order("sort_order")
        : Promise.resolve({ data: [] }),
    ]);
    for (const i of (flatRes.data ?? []) as unknown as { id: string; fs: { code: string | null } | { code: string | null }[] | null }[]) {
      if ((one(i.fs)?.code ?? "").toLowerCase() === "flat_knit") flatItems.add(i.id);
    }
    for (const z of (sizeRes.data ?? []) as unknown as { line_id: string; size_id: string | null; pieces: number; size: { name: string | null } | { name: string | null }[] | null }[]) {
      const list = sentSizes.get(z.line_id) ?? [];
      list.push({ size_id: z.size_id, size_name: one(z.size)?.name ?? "—", pieces: Number(z.pieces) });
      sentSizes.set(z.line_id, list);
    }
  }
  const procIds = [...new Set([o.process_id, ...chain.map((c) => c.process_id), ...[...lineSteps.values()].flat().map((c) => c.process_id)].filter((x): x is string => !!x))];
  const itemIds = [...new Set(dlines.map((l) => l.item_id).filter((x): x is string => !!x))];
  const [pRes, vRes, iRes, rRes] = await Promise.all([
    procIds.length ? s.from("processes").select("id, name").in("id", procIds) : Promise.resolve({ data: [], error: null }),
    o.vendor_id ? s.from("master_vendors").select("id, name").eq("id", o.vendor_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    itemIds.length ? s.from("items").select("id, name").in("id", itemIds) : Promise.resolve({ data: [], error: null }),
    // `*` so a database without 0922's qc_status still answers (every line then counts).
    dlines.length ? s.from("dc_receipt_lines").select("*").in("dc_line_id", dlines.map((l) => l.id)) : Promise.resolve({ data: [], error: null }),
  ]);
  if (rRes.error) throw new Error(`Could not read the earlier receipts: ${rRes.error.message}`);
  const pName = new Map(((pRes.data ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]));
  const iName = new Map(((iRes.data ?? []) as { id: string; name: string }[]).map((i) => [i.id, i.name]));
  const done = new Map<string, { used: number; recv: number }>();
  for (const r of (rRes.data ?? []) as { dc_line_id: string; input_used_qty: number | string; received_qty: number | string; qc_status?: string | null }[]) {
    if (r.qc_status === "failed") continue; // its used kg went back on the processor (0922)
    const t = done.get(r.dc_line_id) ?? { used: 0, recv: 0 };
    t.used += num(r.input_used_qty);
    t.recv += num(r.received_qty);
    done.set(r.dc_line_id, t);
  }
  const steps = chain.map((c) => ({ sno: c.sno, process_id: c.process_id, process_name: pName.get(c.process_id) ?? "—", loss_pct: num(c.loss_pct) }));
  return {
    dc_id: d.id,
    dc_code: d.code,
    order_id: o.id,
    order_code: o.code,
    vendor_name: ((vRes.data ?? null) as { name: string } | null)?.name ?? null,
    process_name: o.process_id ? (pName.get(o.process_id) ?? null) : null,
    chain_type: chainType,
    allowed_loss_pct: o.allowed_loss_pct == null || o.allowed_loss_pct === "" ? null : Number(o.allowed_loss_pct),
    steps,
    lines: dlines.map((l) => ({
      dc_line_id: l.id,
      process_order_line_id: l.process_order_line_id,
      item_id: l.item_id ?? "",
      item_name: (l.item_id && iName.get(l.item_id)) || l.description,
      lot_no: l.lot_no,
      sent_kg: num(l.sent_qty),
      used_so_far_kg: r3(done.get(l.id)?.used ?? 0),
      received_so_far_kg: r3(done.get(l.id)?.recv ?? 0),
      stages: (l.process_order_line_id && lineSteps.get(l.process_order_line_id)
        ? lineSteps.get(l.process_order_line_id)!.map((c) => ({ sno: c.sno, process_id: c.process_id, process_name: pName.get(c.process_id) ?? "—", loss_pct: num(c.loss_pct) }))
        : steps
      ).map((st): ReceiptStage => ({
        sno: st.sno,
        process_id: st.process_id,
        process_name: st.process_name,
        received_kg: 0,
        delivered_kg: 0,
        loss_pct_allowed: st.loss_pct,
      })),
      is_flat_knit: !!l.item_id && flatItems.has(l.item_id),
      sent_sizes: (l.process_order_line_id && sentSizes.get(l.process_order_line_id)) || [],
    })),
  };
}

/**
 * THE LINKED ROUTE (0922 `processing_route_hops`) — every processing hop of every lot this delivery sent,
 * in DC order: Dyeing at A, then the same lot (GRN 1's) on to Stenter at B. Derived through the lot; no
 * column links the deliveries. Empty before 0922 is applied, never an error the page has to handle.
 */
// created-by: exempt -- the hops of one document's lots, read on its own detail page; not a listing of records.
export async function listRouteHops(orderId: string): Promise<RouteHop[]> {
  const s = await createClient();
  const { data: dcs, error: dErr } = await s.from("delivery_challans").select("id").eq("process_order_id", orderId);
  if (dErr) throw new Error(`Could not read the DCs of this delivery: ${dErr.message}`);
  const dcIds = ((dcs ?? []) as { id: string }[]).map((d) => d.id);
  if (!dcIds.length) return [];
  const { data: mine, error } = await s.from("dc_line_items").select("lot_no").in("delivery_challan_id", dcIds).not("lot_no", "is", null);
  if (error) throw new Error(`Could not read the lots of this delivery: ${error.message}`);
  const lots = [...new Set(((mine ?? []) as { lot_no: string | null }[]).map((r) => (r.lot_no ?? "").trim().toUpperCase()).filter(Boolean))];
  if (!lots.length) return [];
  const { data, error: hErr } = await s
    .from("processing_route_hops")
    .select("lot_no, hop, order_id, order_code, vendor_name, process_name, sent_kg, received_kg, loss_kg")
    .in("lot_no", lots)
    .order("lot_no")
    .order("hop");
  if (hErr) {
    if (/processing_route_hops/.test(hErr.message)) return []; // 0922 not applied yet
    throw new Error(`Could not read the route: ${hErr.message}`);
  }
  return ((data ?? []) as { lot_no: string; hop: number; order_id: string; order_code: string | null; vendor_name: string | null; process_name: string | null; sent_kg: number | string; received_kg: number | string; loss_kg: number | string }[]).map((h) => ({
    lot_no: h.lot_no,
    hop: Number(h.hop),
    order_id: h.order_id,
    order_code: h.order_code,
    vendor_name: h.vendor_name,
    process_name: h.process_name ?? "—",
    sent_kg: r3(num(h.sent_kg)),
    received_kg: r3(num(h.received_kg)),
    loss_kg: r3(num(h.loss_kg)),
  }));
}

/**
 * PROCESSING ▸ PENDING QC (0922) — every processing GRN line of this unit still waiting on QC, oldest first.
 * RLS on dc_receipt_lines already keeps it to the current unit.
 */
export async function listProcessingPendingQcLines(): Promise<ProcessingPendingQcLine[]> {
  const s = await createClient();
  const { data, error } = await s
    .from("dc_receipt_lines")
    .select("id, receipt_id, dc_line_id, process_order_line_id, input_item_id, output_item_id, received_qty, input_used_qty, store_id, qc_status")
    .eq("qc_status", "pending");
  if (error) {
    if (/qc_status/.test(error.message)) return []; // 0922 not applied yet
    throw new Error(`Could not read the lines pending QC: ${error.message}`);
  }
  const rows = (data ?? []) as { id: string; receipt_id: string; dc_line_id: string; process_order_line_id: string | null; input_item_id: string | null; output_item_id: string | null; received_qty: number | string; input_used_qty: number | string; store_id: string | null }[];
  if (!rows.length) return [];
  const receiptIds = [...new Set(rows.map((r) => r.receipt_id))];
  const dcLineIds = [...new Set(rows.map((r) => r.dc_line_id))];
  const itemIds = [...new Set(rows.map((r) => r.output_item_id ?? r.input_item_id).filter((x): x is string => !!x))];
  const polIds = [...new Set(rows.map((r) => r.process_order_line_id).filter((x): x is string => !!x))];
  const [rRes, dRes, iRes, pRes] = await Promise.all([
    s.from("dc_receipts").select("id, code, receipt_date, process_order_id, created_at, created_by, dc:delivery_challans!delivery_challan_id(code)").in("id", receiptIds),
    s.from("dc_line_items").select("id, lot_no, description").in("id", dcLineIds),
    itemIds.length ? s.from("items").select("id, name").in("id", itemIds) : Promise.resolve({ data: [], error: null }),
    polIds.length ? s.from("process_order_lines").select("id, sales_order_id").in("id", polIds) : Promise.resolve({ data: [], error: null }),
  ]);
  if (rRes.error) throw new Error(`Could not read the receipts: ${rRes.error.message}`);
  const receipts = new Map(((rRes.data ?? []) as unknown as { id: string; code: string | null; receipt_date: string | null; process_order_id: string | null; created_at: string; created_by: string | null; dc: { code: string | null } | { code: string | null }[] | null }[]).map((r) => [r.id, r]));
  const orderIds = [...new Set([...receipts.values()].map((r) => r.process_order_id).filter((x): x is string => !!x))];
  const { data: orders, error: oErr } = orderIds.length
    ? await s.from("process_orders").select("id, code, vendor_id, process_id, process_type, sales_order_id").in("id", orderIds)
    : { data: [], error: null };
  if (oErr) throw new Error(`Could not read the deliveries: ${oErr.message}`);
  // Processing deliveries only — a general Job Work order (no process) and a knitting order are not this queue.
  const oMap = new Map(
    ((orders ?? []) as { id: string; code: string | null; vendor_id: string | null; process_id: string | null; process_type: string | null; sales_order_id: string | null }[])
      .filter((o) => o.process_id && o.process_type !== "knitting")
      .map((o) => [o.id, o]),
  );
  const vendorIds = [...new Set([...oMap.values()].map((o) => o.vendor_id).filter((x): x is string => !!x))];
  const procIds = [...new Set([...oMap.values()].map((o) => o.process_id).filter((x): x is string => !!x))];
  const polRe = new Map(((pRes.data ?? []) as { id: string; sales_order_id: string | null }[]).map((p) => [p.id, p.sales_order_id]));
  const reIds = [...new Set([...polRe.values(), ...[...oMap.values()].map((o) => o.sales_order_id)].filter((x): x is string => !!x))];
  const [vRes, prRes, soRes] = await Promise.all([
    vendorIds.length ? s.from("master_vendors").select("id, name").in("id", vendorIds) : Promise.resolve({ data: [], error: null }),
    procIds.length ? s.from("processes").select("id, name").in("id", procIds) : Promise.resolve({ data: [], error: null }),
    reIds.length ? s.from("sales_orders").select("id, order_number").in("id", reIds) : Promise.resolve({ data: [], error: null }),
  ]);
  const vName = new Map(((vRes.data ?? []) as { id: string; name: string }[]).map((v) => [v.id, v.name]));
  const pName = new Map(((prRes.data ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]));
  const reNo = new Map(((soRes.data ?? []) as { id: string; order_number: string | null }[]).map((x) => [x.id, x.order_number]));
  const iName = new Map(((iRes.data ?? []) as { id: string; name: string }[]).map((i) => [i.id, i.name]));
  const dl = new Map(((dRes.data ?? []) as { id: string; lot_no: string | null; description: string }[]).map((d) => [d.id, d]));
  const out = rows
    .filter((r) => {
      const rc = receipts.get(r.receipt_id);
      return !!rc?.process_order_id && oMap.has(rc.process_order_id);
    })
    .map((r) => {
      const rc = receipts.get(r.receipt_id)!;
      const o = oMap.get(rc.process_order_id!);
      const re = (r.process_order_line_id ? polRe.get(r.process_order_line_id) : null) ?? o?.sales_order_id ?? null;
      const itemId = r.output_item_id ?? r.input_item_id;
      return {
        id: r.id,
        receipt_id: r.receipt_id,
        receipt_code: rc.code,
        receipt_date: rc.receipt_date,
        dc_code: one(rc.dc)?.code ?? null,
        order_id: o?.id ?? null,
        order_code: o?.code ?? null,
        re_no: re ? (reNo.get(re) ?? null) : null,
        vendor_name: o?.vendor_id ? (vName.get(o.vendor_id) ?? null) : null,
        process_name: o?.process_id ? (pName.get(o.process_id) ?? null) : null,
        item_name: (itemId && iName.get(itemId)) || dl.get(r.dc_line_id)?.description || "—",
        lot_no: dl.get(r.dc_line_id)?.lot_no ?? null,
        received_kg: r3(num(r.received_qty)),
        used_kg: r3(num(r.input_used_qty)),
        store_id: r.store_id,
        created_at: rc.created_at,
        created_by: rc.created_by,
      };
    })
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  return withCreators(out);
}

