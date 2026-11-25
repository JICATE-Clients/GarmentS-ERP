"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";
import { getCurrentLocationId } from "@/lib/auth/location";
import { writeAudit } from "@/lib/audit";
import { issueProcessOrder } from "@/lib/stores/process-actions";
import { saveProcessDc } from "@/lib/stores/process-dc-actions";
import { getProcessingCandidates, getProcessingStock, listProcessingProcesses, listProcessingReIds } from "./processing-service";
import { compoundedLoss, type ProcessingCandidate, type ProcessingDeliveryInput, type ProcessingStock } from "./processing-types";
import type { ShadeGroup } from "./rate-confirmation-types";

type Fail = { ok: false; error: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** The DC's transport facts (redesign phases 1–2, 0925) — CAPITALS except the phone. */
type Transport = { vehicle_no: string | null; transporter: string | null; lr_no: string | null; driver_phone: string | null };
const NO_TRANSPORT: Transport = { vehicle_no: null, transporter: null, lr_no: null, driver_phone: null };
const caps = (v: string | null | undefined) => (v?.trim() ? v.trim().toUpperCase() : null);
function transportOf(i: { vehicle_no: string | null; transporter?: string | null; lr_no?: string | null; driver_phone?: string | null }): Transport {
  return { vehicle_no: caps(i.vehicle_no), transporter: caps(i.transporter), lr_no: caps(i.lr_no), driver_phone: i.driver_phone?.trim() || null };
}
/** Rolls: a whole number of zero or more, else none. */
const rollsOf = (v: number | null | undefined) => (v != null && Number.isInteger(v) && v >= 0 ? v : null);

function revalidateProcessing(id?: string) {
  revalidatePath("/process/processing-delivery");
  revalidatePath("/process/processing-receipts");
  revalidatePath("/process/processing-analysis");
  revalidatePath("/purchase/dc");
  if (id) {
    revalidatePath(`/stores/process-orders/${id}`);
    revalidatePath(`/process/processing-delivery/${id}`);
    revalidatePath(`/process/processing-analysis/${id}`);
  }
}

/** The screen's read for picked REs + process: what each RE needs processed, and the stock it may draw. */
export async function loadProcessingCandidates(
  reIds: string[],
  processId: string,
  /** A draft being changed (0869): its own lines are not counted as "on other deliveries". */
  exceptOrderId: string | null = null,
  /** The sub-process (0874) — null = the plain process. */
  subCategoryId: string | null = null,
): Promise<{ ok: true; candidates: ProcessingCandidate[]; stock: ProcessingStock[]; notes: string[] } | Fail> {
  if (!(await can("stores", "view"))) return { ok: false, error: "Forbidden" };
  if (!UUID.test(processId)) return { ok: false, error: "Pick the process first" };
  const procs = await listProcessingProcesses();
  const proc = procs.find((p) => p.id === processId);
  if (!proc) return { ok: false, error: "That process is not a fabric process" };
  const sub = subCategoryId && UUID.test(subCategoryId) ? subCategoryId : null;
  if (sub && !proc.sub_categories.some((x) => x.id === sub)) return { ok: false, error: `That sub-process is not one of ${proc.name}'s` };
  const candidates: ProcessingCandidate[] = [];
  const notes: string[] = [];
  for (const re of reIds.filter((x) => UUID.test(x))) {
    const res = await getProcessingCandidates(re, processId, exceptOrderId && UUID.test(exceptOrderId) ? exceptOrderId : null, sub);
    if (res.ok) candidates.push(...res.candidates);
    else notes.push(res.error);
  }
  const stock = await getProcessingStock(reIds, [...new Set(candidates.map((c) => c.item_id))], proc.input_stage_ids);
  return { ok: true, candidates, stock, notes };
}

/**
 * EVERY FABRIC OF THE PICKED REs, WITH ITS BOM ROUTE (user 2026-11-20, screenshot 4284: Process is a column of
 * the lines, not a header field). Each candidate's `bom_route` pre-fills its Process cell; the stock is the
 * REs' at any stage one of those processes takes as input (each line is then held to its own first step on save).
 */
export async function loadAllProcessingCandidates(
  reIds: string[],
  exceptOrderId: string | null = null,
): Promise<{ ok: true; candidates: ProcessingCandidate[]; stock: ProcessingStock[]; notes: string[]; knitOnly: Record<string, number> } | Fail> {
  if (!(await can("stores", "view"))) return { ok: false, error: "Forbidden" };
  const procs = await listProcessingProcesses();
  const candidates: ProcessingCandidate[] = [];
  const notes: string[] = [];
  /** Per RE: fabrics whose route here is knitting only — they go on a Knitting Order (2026-11-25). */
  const knitOnly: Record<string, number> = {};
  for (const re of reIds.filter((x) => UUID.test(x))) {
    const res = await getProcessingCandidates(re, null, exceptOrderId && UUID.test(exceptOrderId) ? exceptOrderId : null, null);
    if (res.ok) {
      candidates.push(...res.candidates.filter((c) => (c.bom_route ?? []).some((s) => procs.some((p) => p.id === s.process_id))));
      if (res.knit_only) knitOnly[re] = res.knit_only;
    } else notes.push(res.error);
  }
  const routed = new Set(candidates.flatMap((c) => (c.bom_route ?? []).map((s) => s.process_id)));
  const stages = [...new Set(procs.filter((p) => routed.has(p.id)).flatMap((p) => p.input_stage_ids))];
  const stock = await getProcessingStock(reIds, [...new Set(candidates.map((c) => c.item_id))], stages);
  return { ok: true, candidates, stock, notes, knitOnly };
}


/** The RE Nos whose current Fabric BOM routes fabric through this process + sub-process (0874). */
export async function loadProcessingReIds(processId: string, subCategoryId: string | null): Promise<{ ok: true; ids: string[] } | Fail> {
  if (!(await can("stores", "view"))) return { ok: false, error: "Forbidden" };
  if (!UUID.test(processId)) return { ok: true, ids: [] };
  try {
    return { ok: true, ids: await listProcessingReIds(processId, subCategoryId && UUID.test(subCategoryId) ? subCategoryId : null) };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/**
 * Save a Processing Delivery — and with `deliverNow`, issue it and dispatch its DC in the same click
 * (spec §2.2 "Delivery Now"). Three steps, each its own transaction; a step that fails stops the rest and
 * says what went through:
 *   1. the order (a `process_orders` row: primary process, chain, lines per RE) — always saved first;
 *   2. ISSUE — over the RE budget it goes to the MD instead (0863), and the DC waits for the approval;
 *   3. the DC — lines drawn LOT BY LOT, oldest first, from the RE's stock at the stages the process takes.
 * STOCK ON HOLD (spec §6) is checked here on the server, not only on the button: a line asking more than
 * the RE holds at the allowed stages is refused with its shortfall.
 */
export async function saveProcessingDelivery(
  input: ProcessingDeliveryInput,
  deliverNow: boolean,
): Promise<{ ok: true; id: string; code: string | null; sentToMd?: boolean; dcId?: string; dcError?: string } | Fail> {
  const editing = !!input.draft_id;
  if (editing ? !(await can("stores", "edit")) : !(await can("stores", "create")))
    return { ok: false, error: editing ? "You do not have permission to change a processing delivery" : "You do not have permission to raise a processing delivery" };
  if (editing && !UUID.test(input.draft_id!)) return { ok: false, error: "Delivery not found" };
  if (!UUID.test(input.vendor_id)) return { ok: false, error: "Pick the processor" };
  let lines = input.lines.filter((l) => l.dispatch_kg > 0);
  if (!lines.length) return { ok: false, error: "Enter a Dispatch Weight on at least one line" };
  /* PROCESS IS A COLUMN OF THE LINES (user 2026-11-20, screenshot 4284: no Process / Process Chain in the
     header). Every line names its own steps; the DELIVERY's process is the first line's first step, and it
     is a Multiple Process delivery as soon as any line has two steps or two lines take different routes. */
  const stepsOfLine = (l: (typeof lines)[number]) => (l.step_rates ?? []).filter((x) => UUID.test(x.process_id));
  const noStep = lines.find((l) => !stepsOfLine(l).length);
  if (noStep) return { ok: false, error: `${noStep.description}: pick its process` };
  {
    const first = stepsOfLine(lines[0])[0];
    const routeKey = (l: (typeof lines)[number]) => stepsOfLine(l).map((x) => `${x.process_id}|${x.sub_category_id ?? ""}`).join(">");
    const multi = lines.some((l) => stepsOfLine(l).length > 1) || new Set(lines.map(routeKey)).size > 1;
    input = { ...input, process_id: first.process_id, sub_category_id: first.sub_category_id ?? null, chain_type: multi ? "multiple" : "single" };
  }
  const procs = await listProcessingProcesses();
  const proc = procs.find((p) => p.id === input.process_id);
  if (!proc) return { ok: false, error: "That process is not a fabric process" };
  // SUB PROCESS (0874) — optional (user D2); when named it must be one of the process's own.
  const subId = input.sub_category_id && UUID.test(input.sub_category_id) ? input.sub_category_id : null;
  if (subId && !proc.sub_categories.some((x) => x.id === subId)) return { ok: false, error: `That sub-process is not one of ${proc.name}'s` };
  /* EACH LINE ITS OWN STEPS (0927, user 2026-11-20: Process Steps is a column of the fabric table, "each
     line its own steps"). A chain line's `step_rates` ARE its route — sno 1..n in order, each a process
     (and optionally one of its own sub-processes), a Basic Rate and the step's loss %; the line's rate is
     their sum (the 0921 trigger re-sums it too). The order's chain is DERIVED here as the union of the lines'
     steps in first-appearance order — never taken from the client. A single-process line carries none. */
  const procById = new Map(procs.map((p) => [p.id, p]));
  let chain: { process_id: string; sub_category_id: string | null; loss_pct: number; basic_rate: number | null; rate_auto: boolean }[] = [];
  if (input.chain_type === "multiple") {
    for (const l of lines) {
      const own = (l.step_rates ?? []).filter((x) => UUID.test(x.process_id));
      if (!own.length) return { ok: false, error: `${l.description}: pick its process steps` };
      for (const x of own) {
        const p = procById.get(x.process_id);
        if (!p) return { ok: false, error: `${l.description}: a step is not a fabric process` };
        if (x.sub_category_id && !p.sub_categories.some((sc) => sc.id === x.sub_category_id)) return { ok: false, error: `${l.description}: a step names a sub-process of a different process` };
        if (!Number.isFinite(x.basic_rate) || x.basic_rate < 0) return { ok: false, error: `${l.description}: a step's Basic Rate must be zero or more` };
        const loss = x.loss_pct ?? 0;
        if (!Number.isFinite(loss) || loss < 0 || loss >= 100) return { ok: false, error: `${l.description}: a step's Loss % must be 0 to 99` };
      }
    }
    lines = lines.map((l) => {
      const step_rates = (l.step_rates ?? [])
        .filter((x) => UUID.test(x.process_id))
        .map((x, i) => ({
          sno: i + 1,
          process_id: x.process_id,
          sub_category_id: x.sub_category_id && UUID.test(x.sub_category_id) ? x.sub_category_id : null,
          basic_rate: r3(x.basic_rate),
          rate_auto: !!x.rate_auto,
          loss_pct: Math.round((x.loss_pct ?? 0) * 100) / 100,
        }));
      return { ...l, step_rates, rate: r3(step_rates.reduce((t, x) => t + x.basic_rate, 0)) };
    });
    const seen = new Set<string>();
    for (const l of lines)
      for (const x of l.step_rates ?? []) {
        const k = `${x.process_id}|${x.sub_category_id ?? ""}`;
        if (seen.has(k)) continue;
        seen.add(k);
        chain.push({ process_id: x.process_id, sub_category_id: x.sub_category_id, loss_pct: x.loss_pct ?? 0, basic_rate: null, rate_auto: true });
      }
  } else {
    chain = [];
    lines = lines.map((l) => ({ ...l, step_rates: undefined }));
  }
  // A line with a DYEING step (whatever the delivery's first process) needs its colour and shade.
  const dyesLine = (l: (typeof lines)[number]) =>
    (l.step_rates?.length ? l.step_rates.map((x) => x.process_id) : [proc.id]).some((pid) => procs.find((p) => p.id === pid)?.kind === "dyeing");
  {
    /* NO SHADE GROUP ASKED (user 2026-11-25: "no need, remove it"). The group is no longer a column: a
       colour dyed before keeps its last group (it prices the dyeing step from the card), a new colour's
       dyeing rate is typed. So the group is stored when known and never required. */
    const bad = lines.find((l) => dyesLine(l) && (!l.color_name?.trim() || !l.shade_no?.trim()));
    if (bad) return { ok: false, error: `${bad.description}: a dyeing line needs its Target Colour and Shade No` };
  }
  /* FLAT KNIT (redesign phase 3, 0926) — a collar or cuff goes out in PIECES and kg, size by size. The
     line's kg IS the sum of its sizes and its pieces the sum of theirs; a flat-knit line without pieces is
     refused (as the knitting GRN refuses one, 0923). Kg stays the stock unit; pieces are recorded. */
  {
    const s0 = await createClient();
    const { data: flat } = await s0
      .from("items")
      .select("id, fs:config_lookups!fabric_structure_id(code)")
      .in("id", [...new Set(lines.map((l) => l.item_id))]);
    const flatIds = new Set(
      ((flat ?? []) as unknown as { id: string; fs: { code: string | null } | { code: string | null }[] | null }[])
        .filter((i) => ((Array.isArray(i.fs) ? i.fs[0] : i.fs)?.code ?? "").toLowerCase() === "flat_knit")
        .map((i) => i.id),
    );
    for (const l of lines) {
      const sizes = (l.sizes ?? []).filter((z) => (z.pieces ?? 0) > 0 || (z.net_kg ?? 0) > 0);
      if (sizes.some((z) => !UUID.test(z.size_id) || !Number.isInteger(z.pieces) || z.pieces <= 0 || !(z.net_kg > 0))) {
        return { ok: false, error: `${l.description}: every size needs whole pieces and its weight (kg)` };
      }
      if (new Set(sizes.map((z) => z.size_id)).size !== sizes.length) return { ok: false, error: `${l.description}: a size is entered twice` };
      if (sizes.length) {
        const kg = r3(sizes.reduce((t, z) => t + z.net_kg, 0));
        if (Math.abs(kg - r3(l.dispatch_kg)) > 0.001) return { ok: false, error: `${l.description}: the sizes add up to ${kg} kg, not the line's ${r3(l.dispatch_kg)} kg` };
      }
      const pieces = sizes.length ? sizes.reduce((t, z) => t + z.pieces, 0) : l.pieces != null && Number.isInteger(l.pieces) && l.pieces > 0 ? l.pieces : null;
      if (flatIds.has(l.item_id) && !pieces) return { ok: false, error: `${l.description}: a flat-knit line is sent in pieces as well as kg — enter the pieces` };
      l.sizes = sizes.map((z) => ({ size_id: z.size_id, pieces: z.pieces, net_kg: r3(z.net_kg) }));
      l.pieces = pieces;
    }
  }
  const location = await getCurrentLocationId();
  if (!location) return { ok: false, error: "Pick your working unit in the top bar first" };

  // STOCK ON HOLD — per RE · fabric, at the stages each line's FIRST step takes (a line's own route).
  const firstStages = [
    ...new Set(
      lines.flatMap((l) => procs.find((p) => p.id === (l.step_rates?.[0]?.process_id ?? proc.id))?.input_stage_ids ?? proc.input_stage_ids),
    ),
  ];
  const reIds = [...new Set(lines.map((l) => l.re_id))];
  const stock = await getProcessingStock(reIds, [...new Set(lines.map((l) => l.item_id))], firstStages);
  const avail = new Map<string, number>();
  for (const b of stock) avail.set(`${b.re_id}#${b.item_id}`, r3((avail.get(`${b.re_id}#${b.item_id}`) ?? 0) + b.qty));
  const asked = new Map<string, number>();
  for (const l of lines) asked.set(`${l.re_id}#${l.item_id}`, r3((asked.get(`${l.re_id}#${l.item_id}`) ?? 0) + l.dispatch_kg));
  for (const [k, kg] of asked) {
    const have = avail.get(k) ?? 0;
    if (kg > have + 0.0005) {
      const l = lines.find((x) => `${x.re_id}#${x.item_id}` === k)!;
      return { ok: false, error: `Stock On Hold — ${l.description}: ${r3(kg)} kg asked, ${r3(have)} kg in stock at the right stage (short ${r3(kg - have)} kg). Post the earlier stage's receipt first.` };
    }
  }

  const s = await createClient();
  const { data: kgUom } = await s.from("uoms").select("id").ilike("code", "kg").order("is_active", { ascending: false }).limit(1).maybeSingle();
  const steps = chain.map((c) => c.loss_pct || 0).filter((x) => x > 0);
  const allowed = input.allowed_loss_pct ?? (steps.length ? compoundedLoss(steps) : null);
  const total = lines.reduce((t, l) => t + l.dispatch_kg * l.rate, 0);

  // A SAVED DRAFT IS REWRITTEN IN PLACE (0869) — header, lines and chain in one transaction, the MD's
  // previous answer cleared — then Delivery Now runs the same path as a saved delivery's own button.
  if (editing) {
    const { data: cur } = await s.from("process_orders").select("id, code, process_id").eq("id", input.draft_id!).maybeSingle();
    const was = cur as { id: string; code: string | null; process_id: string | null } | null;
    if (!was) return { ok: false, error: "Delivery not found" };
    if (was.process_id !== proc.id) return { ok: false, error: "A saved delivery keeps its process — cancel it and raise a new one for another process" };
    const { error: rErr } = await s.rpc("processing_draft_replace", {
      p_order_id: was.id,
      p_header: {
        vendor_id: input.vendor_id,
        chain_type: input.chain_type,
        sub_category_id: subId,
        sales_order_id: reIds[0] ?? null,
        order_date: input.dc_date || null,
        expected_date: input.expected_return_date || null,
        allowed_loss_pct: allowed,
        gst_rate_pct: input.gst_rate_pct,
        notes: input.notes ?? null,
      },
      p_lines: lines.map((l) => ({
        item_id: l.item_id,
        description: l.description,
        dispatch_kg: r3(l.dispatch_kg),
        rate: l.rate,
        color_name: l.color_name ?? null,
        shade_group: l.shade_group ?? null,
        shade_no: l.shade_no?.trim().toUpperCase() || null,
        re_id: l.re_id,
        program_kg: l.program_kg,
        target_gsm: l.target_gsm,
        target_dia: l.target_dia ?? null,
        // 0921: the RPC writes a chain line's step rates after the line (the trigger re-sums its rate).
        step_rates: l.step_rates ?? null,
        rolls: rollsOf(l.rolls),
        pieces: l.pieces ?? null,
        sizes: l.sizes?.length ? l.sizes : null,
      })),
      p_chain: chain.map((c) => ({ process_id: c.process_id, sub_category_id: c.sub_category_id, loss_pct: c.loss_pct || 0, basic_rate: c.basic_rate, rate_auto: c.rate_auto })),
    });
    if (rErr) return { ok: false, error: rErr.message };
    // 0932: the over-budget reason the MD will read (the draft RPC does not carry it).
    {
      const { error: brErr } = await s
        .from("process_orders")
        .update({ budget_reason: input.budget_reason?.trim() ? input.budget_reason.trim().toUpperCase().slice(0, 300) : null })
        .eq("id", was.id);
      if (brErr) return { ok: false, error: brErr.message };
    }
    await writeAudit({ action: "processing_delivery.updated", entityType: "process_order", entityId: was.id, metadata: { process: proc.name, lines: lines.length } });
    revalidateProcessing(was.id);
    if (!deliverNow) return { ok: true, id: was.id, code: was.code };
    const sent = await deliverProcessingOrder(was.id, input.dc_date, transportOf(input));
    if (!sent.ok) return { ok: true, id: was.id, code: was.code, dcError: `Saved, but not dispatched: ${sent.error}` };
    if (sent.sentToMd) return { ok: true, id: was.id, code: was.code, sentToMd: true };
    return { ok: true, id: was.id, code: was.code, dcId: sent.dcId };
  }
  const { data: order, error: oErr } = await s
    .from("process_orders")
    .insert({
      vendor_id: input.vendor_id,
      location_id: location,
      process_type: proc.kind,
      process_id: proc.id,
      sub_category_id: subId,
      chain_type: input.chain_type,
      sales_order_id: reIds[0] ?? null,
      order_date: input.dc_date || null,
      expected_date: input.expected_return_date || null,
      allowed_loss_pct: allowed,
      gst_rate_pct: input.gst_rate_pct,
      notes: input.notes?.trim() ? input.notes.trim().toUpperCase() : null,
      budget_reason: input.budget_reason?.trim() ? input.budget_reason.trim().toUpperCase().slice(0, 300) : null,
      status: "draft",
      total_amount: Math.round(total * 100) / 100,
    })
    .select("id, code")
    .single();
  if (oErr || !order) return { ok: false, error: oErr?.message ?? "The delivery could not be saved" };
  const orderId = order.id as string;

  const { data: saved, error: lErr } = await s
    .from("process_order_lines")
    .insert(
      lines.map((l, i) => ({
        process_order_id: orderId,
        item_id: l.item_id,
        description: l.description.toUpperCase(),
        sent_qty: r3(l.dispatch_kg),
        received_qty: 0,
        uom_id: (kgUom as { id: string } | null)?.id ?? null,
        rate: l.rate,
        amount: Math.round(l.dispatch_kg * l.rate * 100) / 100,
        sort_order: i,
        process_id: proc.id,
        color_name: dyesLine(l) ? l.color_name?.trim().toUpperCase() || null : null,
        shade_group: dyesLine(l) ? l.shade_group : null,
        shade_no: dyesLine(l) ? l.shade_no?.trim().toUpperCase() || null : null,
        sales_order_id: l.re_id,
        program_kg: l.program_kg,
        target_gsm: l.target_gsm,
        target_dia: l.target_dia?.trim() ? l.target_dia.trim().toUpperCase() : null,
        rolls: rollsOf(l.rolls),
        pieces: l.pieces ?? null,
      })),
    )
    .select("id, sort_order");
  if (lErr) {
    await s.from("process_orders").delete().eq("id", orderId);
    return { ok: false, error: lErr.message };
  }
  // 0926: each flat-knit line's sizes (pieces + kg).
  {
    const savedIds = new Map(((saved ?? []) as { id: string; sort_order: number }[]).map((x) => [x.sort_order, x.id]));
    const sizeRows = lines.flatMap((l, i) => (l.sizes ?? []).map((z, k) => ({ line_id: savedIds.get(i)!, size_id: z.size_id, pieces: z.pieces, net_kg: z.net_kg, sort_order: k })));
    if (sizeRows.length) {
      const { error: zErr } = await s.from("process_order_line_sizes").insert(sizeRows);
      if (zErr) {
        await s.from("process_orders").delete().eq("id", orderId);
        return { ok: false, error: zErr.message };
      }
    }
  }
  if (chain.length) {
    const { error: cErr } = await s
      .from("process_order_chain_steps")
      .insert(chain.map((c, i) => ({ process_order_id: orderId, sno: i + 1, process_id: c.process_id, sub_category_id: c.sub_category_id, loss_pct: c.loss_pct || 0, basic_rate: c.basic_rate, rate_auto: c.rate_auto })));
    if (cErr) {
      await s.from("process_orders").delete().eq("id", orderId);
      return { ok: false, error: cErr.message };
    }
    // 0921: each line's step rates — the order is still a draft, so the Σ trigger accepts them.
    const savedIds = new Map(((saved ?? []) as { id: string; sort_order: number }[]).map((x) => [x.sort_order, x.id]));
    const stepRows = lines.flatMap((l, i) =>
      (l.step_rates ?? []).map((sr) => ({ line_id: savedIds.get(i)!, sno: sr.sno, process_id: sr.process_id, sub_category_id: sr.sub_category_id, basic_rate: sr.basic_rate, rate_auto: sr.rate_auto, loss_pct: sr.loss_pct ?? 0 })),
    );
    if (stepRows.length) {
      const { error: sErr } = await s.from("process_order_line_step_rates").insert(stepRows);
      if (sErr) {
        await s.from("process_orders").delete().eq("id", orderId);
        return { ok: false, error: sErr.message };
      }
    }
  }
  await writeAudit({ action: "processing_delivery.created", entityType: "process_order", entityId: orderId, metadata: { process: proc.name, lines: lines.length } });
  revalidateProcessing(orderId);
  if (!deliverNow) return { ok: true, id: orderId, code: order.code as string | null };

  // 2. ISSUE — the MD first when a Net Rate is over the RE budget (0863).
  const issued = await issueProcessOrder(orderId);
  if (!issued.ok) return { ok: true, id: orderId, code: order.code as string | null, dcError: `Saved, but not issued: ${issued.error}` };
  if (issued.sentToMd) return { ok: true, id: orderId, code: order.code as string | null, sentToMd: true };

  // 3. THE DC — each line drawn lot by lot from the RE's stock at the right stage, oldest first.
  const lineId = new Map(((saved ?? []) as { id: string; sort_order: number }[]).map((x) => [x.sort_order, x.id]));
  const dc = await dispatchFromStock(
    orderId,
    lines.map((l, i) => ({
      id: lineId.get(i)!,
      re_id: l.re_id,
      item_id: l.item_id,
      description: l.description.toUpperCase(),
      kg: l.dispatch_kg,
      dia: l.target_dia,
      stages: procs.find((p) => p.id === (l.step_rates?.[0]?.process_id ?? proc.id))?.input_stage_ids ?? proc.input_stage_ids,
    })),
    stock,
    { dc_date: input.dc_date, expected_return_date: input.expected_return_date, ...transportOf(input) },
  );
  revalidateProcessing(orderId);
  if (!dc.ok) return { ok: true, id: orderId, code: order.code as string | null, dcError: `Saved and issued, but the DC was not dispatched: ${dc.error}` };
  return { ok: true, id: orderId, code: order.code as string | null, dcId: dc.id };
}

/**
 * THE DC OF A PROCESSING DELIVERY — one place, used by Delivery Now on a new delivery and on a saved one:
 * each order line drawn LOT BY LOT from the RE's stock at the stages the process takes, oldest first
 * (`stock` is already filtered and sorted), one DC line per store · bin · lot piece; dispatched at once.
 */
async function dispatchFromStock(
  orderId: string,
  /** `stages` — the fabric stages the line's FIRST step takes (its own route); empty = any. */
  lines: { id: string; re_id: string; item_id: string; description: string; kg: number; dia: string | null; stages?: string[] }[],
  stock: ProcessingStock[],
  head: { dc_date: string; expected_return_date: string | null } & Transport,
): Promise<{ ok: true; id: string } | Fail> {
  const pool = stock.map((b) => ({ ...b, left: b.qty }));
  const dcLines: {
    process_order_line_id: string;
    item_id: string;
    description: string;
    sent_qty: number;
    from_store_id: string;
    bin_id: string | null;
    lot_no: string | null;
    finishing_dia: string | null;
    knitting_dia: string | null;
  }[] = [];
  for (const l of lines) {
    let want = r3(l.kg);
    /* 0890 — STOCK BY DIA. Each DC line carries the dia of the stock piece it draws, so that dia's
       balance nets out. The line's dia (the plan's, shown as Target Dia) is drawn FIRST; other dias
       and undiaed stock follow in FIFO order, exactly as before, so a line is never refused for it. */
    const dia = l.dia?.trim().toUpperCase() || null;
    const order = dia ? [...pool.filter((b) => b.finishing_dia === dia), ...pool.filter((b) => b.finishing_dia !== dia)] : pool;
    for (const b of order) {
      if (want <= 0.0005) break;
      if (b.re_id !== l.re_id || b.item_id !== l.item_id || b.left <= 0.0005) continue;
      // A line draws only stock at a stage its first step takes (unstaged stock always qualifies).
      if (l.stages?.length && b.stage_id != null && !l.stages.includes(b.stage_id)) continue;
      const take = r3(Math.min(b.left, want));
      dcLines.push({
        process_order_line_id: l.id,
        item_id: l.item_id,
        description: l.description,
        sent_qty: take,
        from_store_id: b.store_id,
        bin_id: b.bin_id,
        lot_no: b.lot_no,
        finishing_dia: b.finishing_dia,
        knitting_dia: b.knitting_dia,
      });
      b.left = r3(b.left - take);
      want = r3(want - take);
    }
    if (want > 0.0005) return { ok: false, error: `Stock On Hold — ${l.description}: short ${r3(want)} kg at the right stage` };
  }
  if (!dcLines.length) return { ok: false, error: "Nothing to send" };
  const dc = await saveProcessDc(
    null,
    { process_order_id: orderId, dc_date: head.dc_date, expected_return_date: head.expected_return_date, vehicle_no: head.vehicle_no, transporter: head.transporter, lr_no: head.lr_no, driver_phone: head.driver_phone, eway_bill_no: null, lines: dcLines },
    true,
  );
  if (dc.ok) await writeAudit({ action: "processing_delivery.dispatched", entityType: "process_order", entityId: orderId, metadata: { dc_id: dc.id } });
  return dc;
}

/**
 * DELIVERY NOW ON A SAVED DELIVERY (user 2026-11-17, "next step"): a draft — or one the MD has just
 * approved — is issued (the MD first when over budget, 0863) and its DC dispatched from the RE's stock at
 * the right stage, exactly as Delivery Now on a new one. Refused once a DC has gone out on it.
 */
export async function deliverProcessingOrder(
  orderId: string,
  dcDate: string,
  /** Printed on the DC — passed by an edited draft's Delivery Now; the delivery page's button has none to give. */
  transport: Transport | null = null,
): Promise<{ ok: true; sentToMd?: boolean; dcId?: string } | Fail> {
  if (!(await can("stores", "edit"))) return { ok: false, error: "You do not have permission to send a processing delivery" };
  if (!UUID.test(orderId)) return { ok: false, error: "Delivery not found" };
  const s = await createClient();
  const { data, error } = await s
    .from("process_orders")
    .select("id, code, status, process_id, sales_order_id, expected_date, chain:process_order_chain_steps(sno, process_id), lines:process_order_lines(id, item_id, description, sent_qty, sales_order_id, sort_order, target_dia)")
    .eq("id", orderId)
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  type O = {
    id: string; code: string | null; status: string; process_id: string | null; sales_order_id: string | null; expected_date: string | null;
    chain: { sno: number; process_id: string }[] | null;
    lines: { id: string; item_id: string | null; description: string | null; sent_qty: number | string; sales_order_id: string | null; sort_order: number; target_dia: string | null }[] | null;
  };
  const o = data as unknown as O | null;
  if (!o || !o.process_id) return { ok: false, error: "That is not a processing delivery" };
  const { count: sentDcs } = await s
    .from("delivery_challans")
    .select("id", { count: "exact", head: true })
    .eq("process_order_id", orderId)
    .not("status", "in", "(draft,cancelled)");
  if ((sentDcs ?? 0) > 0) return { ok: false, error: `${o.code ?? "This delivery"} has already gone out` };

  if (o.status === "draft") {
    const issued = await issueProcessOrder(orderId);
    if (!issued.ok) return { ok: false, error: issued.error };
    if (issued.sentToMd) {
      revalidateProcessing(orderId);
      return { ok: true, sentToMd: true };
    }
  } else if (o.status !== "issued") {
    return { ok: false, error: `${o.code ?? "This delivery"} is ${o.status} — nothing to send` };
  }

  const procs = await listProcessingProcesses();
  const firstId = (o.chain ?? []).sort((a, b) => a.sno - b.sno)[0]?.process_id ?? o.process_id;
  const first = procs.find((p) => p.id === firstId) ?? procs.find((p) => p.id === o.process_id);
  const lines = (o.lines ?? [])
    .filter((l) => l.item_id && Number(l.sent_qty) > 0)
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((l) => ({ id: l.id, re_id: (l.sales_order_id ?? o.sales_order_id)!, item_id: l.item_id!, description: (l.description ?? "").toUpperCase(), kg: Number(l.sent_qty), dia: l.target_dia, stages: first?.input_stage_ids ?? [] }));
  if (lines.some((l) => !l.re_id)) return { ok: false, error: "A line names no RE — its stock cannot be found" };
  // 0927: a line's own route — its step 1 decides the stage it draws from.
  {
    const { data: s1 } = await s.from("process_order_line_step_rates").select("line_id, process_id").eq("sno", 1).in("line_id", lines.map((l) => l.id));
    const firstOf = new Map(((s1 ?? []) as { line_id: string; process_id: string }[]).map((r) => [r.line_id, r.process_id]));
    for (const l of lines) {
      const p = procs.find((x) => x.id === firstOf.get(l.id));
      if (p) l.stages = p.input_stage_ids;
    }
  }
  const stock = await getProcessingStock([...new Set(lines.map((l) => l.re_id))], [...new Set(lines.map((l) => l.item_id))], [...new Set(lines.flatMap((l) => l.stages))]);
  const dc = await dispatchFromStock(orderId, lines, stock, { dc_date: dcDate, expected_return_date: o.expected_date, ...(transport ?? NO_TRANSPORT) });
  revalidateProcessing(orderId);
  if (!dc.ok) return { ok: false, error: `Issued, but the DC was not dispatched: ${dc.error}` };
  return { ok: true, dcId: dc.id };
}

/**
 * CLOSE A PROCESSING DELIVERY (0866): what is still at the processor is written off with a reason, its
 * DCs and the order close. Same right as sending (`stores:edit`). Returns the kg written off.
 */
export async function closeProcessingOrder(orderId: string, reason: string): Promise<{ ok: true; writtenOff: number } | Fail> {
  if (!(await can("stores", "edit"))) return { ok: false, error: "You do not have permission to close a processing delivery" };
  const s = await createClient();
  const { data, error } = await s.rpc("processing_order_close", { p_order_id: orderId, p_reason: reason.trim() || null });
  if (error) return { ok: false, error: error.message };
  const kg = Number(data ?? 0);
  await writeAudit({ action: "processing_delivery.closed", entityType: "process_order", entityId: orderId, metadata: { written_off_kg: kg, reason: reason.trim() || null } });
  revalidateProcessing(orderId);
  return { ok: true, writtenOff: kg };
}

/**
 * DELETE A PROCESSING DELIVERY (user 2026-11-18, PROC-0009; STRICT LIFO 2026-11-19, 0873).
 * Stage 3 of the reverse-delete chain. `processing_delivery_delete` refuses while a Processing GRN
 * stands on the delivery ("Processing GRN … is linked — delete the GRN first"), or while it is closed
 * or with the MD; otherwise it UNDOES every sent DC — greige back to the bin it left, at the stage it
 * left at — and deletes the delivery, in one transaction. Its sentences are shown as they come.
 */
export async function deleteProcessingDelivery(id: string): Promise<{ ok: true; code: string | null } | Fail> {
  if (!(await can("stores", "delete"))) return { ok: false, error: "You do not have permission to delete a processing delivery" };
  if (!UUID.test(id)) return { ok: false, error: "Processing delivery not found" };
  const s = await createClient();
  const { data: code, error } = await s.rpc("processing_delivery_delete", { p_order_id: id });
  if (error) {
    if (error.code === "23503") return { ok: false, error: "Another document points at this delivery (a bill or material issue) — it cannot be deleted" };
    return { ok: false, error: error.message };
  }
  await writeAudit({ action: "processing_delivery.deleted", entityType: "process_order", entityId: id, metadata: { code } });
  revalidateProcessing(id);
  revalidatePath("/process/processing-receipts");
  revalidatePath("/purchase/dc");
  return { ok: true, code: (code as string | null) ?? null };
}

/**
 * DELETE A PROCESSING FABRIC RECEIPT (GRN) — stage 4, the newest link (0873). `processing_receipt_delete`
 * reverses process_receipt_post: the finished fabric leaves its bin, the input used is back at the
 * processor, the DC line's balance and the delivery line's received qty are given back, and the draft
 * bill goes. Refused once that fabric has been issued onward (cutting, another DC), the bill has left
 * draft, or the delivery is closed.
 */
export async function deleteProcessingReceipt(id: string): Promise<{ ok: true; code: string | null } | Fail> {
  if (!(await can("stores", "delete"))) return { ok: false, error: "You do not have permission to delete a processing GRN" };
  if (!UUID.test(id)) return { ok: false, error: "Processing GRN not found" };
  const s = await createClient();
  const { data: row } = await s.from("dc_receipts").select("process_order_id").eq("id", id).maybeSingle();
  const { data: code, error } = await s.rpc("processing_receipt_delete", { p_receipt_id: id });
  if (error) return { ok: false, error: error.message };
  await writeAudit({ action: "processing_receipt.deleted", entityType: "dc_receipt", entityId: id, metadata: { code } });
  const orderId = (row as { process_order_id: string } | null)?.process_order_id;
  if (orderId) revalidateProcessing(orderId);
  revalidatePath("/process/processing-receipts");
  revalidatePath("/finance/payables");
  return { ok: true, code: (code as string | null) ?? null };
}

/**
 * SHADE GROUP, REMEMBERED PER COLOUR (user 2026-11-17, "continue to build next step"): the shade group last
 * saved on a dyeing line for each colour (0861 `process_order_lines.color_name / shade_group`), newest
 * first. A new dyeing line for that colour starts with it — editable; a colour never dyed before stays
 * blank, never guessed. Keys are the colour in capitals.
 */
export async function loadShadeMemory(): Promise<Record<string, ShadeGroup>> {
  if (!(await can("stores", "view"))) return {};
  const s = await createClient();
  const { data, error } = await s
    .from("process_order_lines")
    .select("color_name, shade_group, created_at")
    .not("shade_group", "is", null)
    .not("color_name", "is", null)
    .order("created_at", { ascending: false })
    .limit(2000);
  if (error) return {};
  const out: Record<string, ShadeGroup> = {};
  for (const r of (data ?? []) as { color_name: string; shade_group: ShadeGroup }[]) {
    const k = r.color_name.trim().toUpperCase();
    if (k && !out[k]) out[k] = r.shade_group;
  }
  return out;
}

/** The dyeing line's budget figure: the RE's approved dyeing rate for that colour (0863) — null = none. */
/**
 * AN UNAPPROVED BUDGET'S RATE (0928, user 2026-11-20, screenshot 4286: "every order has a budget, why No
 * Budget"). When an RE's budget is still Draft (or was Rejected), the approved readers rightly return
 * nothing; this names the rate that budget carries, and its status, so the line reads "Draft budget ₹11"
 * instead of "No Budget". The MD check is unchanged — such a line still goes to the MD.
 */
export async function loadBudgetHint(
  salesOrderId: string,
  processId: string,
  itemId: string | null,
  subId: string | null,
  colour: string | null,
): Promise<{ rate: number; status: string; code: string | null } | null> {
  if (!(await can("stores", "view")) || !UUID.test(salesOrderId) || !UUID.test(processId)) return null;
  const s = await createClient();
  const { data, error } = await s.rpc("processing_budget_hint", {
    p_sales_order_id: salesOrderId,
    p_process_id: processId,
    p_item_id: itemId && UUID.test(itemId) ? itemId : null,
    p_sub: subId && UUID.test(subId) ? subId : null,
    p_color_name: colour?.trim() || null,
  });
  if (error || !data) return null;
  const d = data as { rate: number | string | null; status: string | null; code: string | null };
  return d.rate == null ? null : { rate: Number(d.rate), status: d.status ?? "draft", code: d.code ?? null };
}

export async function loadDyeingBudgetRate(salesOrderId: string, colour: string, itemId: string | null, subId: string | null = null): Promise<number | null> {
  if (!(await can("stores", "view")) || !UUID.test(salesOrderId) || !colour.trim()) return null;
  const s = await createClient();
  // 0915: `p_sub` picks the budget line of the delivery's sub-process (DYEING [WITH BIOWASH]).
  const { data, error } = await s.rpc("dyeing_budget_rate", {
    p_sales_order_id: salesOrderId,
    p_color_name: colour,
    p_item_id: itemId && UUID.test(itemId) ? itemId : null,
    p_sub: subId && UUID.test(subId) ? subId : null,
  });
  if (error || data == null) return null;
  return Number(data);
}
