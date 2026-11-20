import "server-only";
import { createClient } from "@/lib/supabase/server";
import { withCreators } from "@/lib/created-by";
import { isInactive } from "@/lib/masters/inactive";
import { today as localToday } from "@/lib/calendar";
import { currentFabricBom, isFabricSheetRefusal } from "@/lib/orders/fabric-requirement/service";
import { SHADE_LABEL, lineKeyOf, netOf, type SubProcessOption, type KnitConfirmedRate, type PricingMode, type ProcessConfirmedRate, type RateConfirmation, type ShadeConfirmedRate, type ShadeGroup, type Validity } from "./rate-confirmation-types";

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));
const num = (v: unknown) => (v == null || v === "" ? 0 : Number(v));

type Raw = {
  id: string;
  code: string | null;
  vendor_id: string;
  pricing_mode: PricingMode;
  validity: Validity;
  sales_order_id: string | null;
  valid_until: string | null;
  confirmed_on: string;
  remarks: string | null;
  created_at: string;
  created_by: string | null;
  revision_of?: string | null;
  rev_no?: number | null;
  vendor: { name: string | null } | { name: string | null }[] | null;
  so: { order_number: string | null } | { order_number: string | null }[] | null;
  lines:
    | {
        id: string;
        sno: number;
        category_id: string | null;
        shade_group: ShadeGroup | null;
        process_id: string | null;
        sub_category_id?: string | null;
        basic_rate: number | string;
        gst_rate_pct: number | string;
        category: { name: string | null } | { name: string | null }[] | null;
        process: { name: string | null } | { name: string | null }[] | null;
        sub?: { sub_category: string | null } | { sub_category: string | null }[] | null;
      }[]
    | null;
};

/**
 * Every rate confirmation, newest first by entry (AGENTS.md "Listings in ENTRY order" — the
 * register reads as it was entered). Each line carries the vendor's PREVIOUS confirmed Net Rate
 * for the same category (spec §4.1 "Previous Confirmed Net Rate"): the latest earlier
 * confirmation — by Confirmed On, then entry — that priced it.
 */
export async function listRateConfirmations(): Promise<RateConfirmation[]> {
  const s = await createClient();
  const embeds =
    "vendor:master_vendors!vendor_id(name), so:sales_orders!sales_order_id(order_number), " +
    "lines:process_rate_confirmation_lines(id, sno, category_id, shade_group, process_id, sub_category_id, basic_rate, gst_rate_pct, " +
    "category:categories!category_id(name), process:processes!process_id(name), sub:process_sub_categories!sub_category_id(sub_category))";
  const base = "id, code, vendor_id, pricing_mode, validity, sales_order_id, valid_until, confirmed_on, remarks, created_at, created_by, ";
  // PHASE 5's columns (revision_of, rev_no). Read WITH them; a database that does not have them yet
  // (42703 undefined_column) is read without, every card an original — the list keeps working.
  const read = (cols: string) => s.from("process_rate_confirmations").select(cols).order("created_at", { ascending: false });
  let res = await read(base + "revision_of, rev_no, " + embeds);
  if (res.error?.code === "42703") res = await read(base + embeds);
  const { data, error } = res;
  if (error) throw new Error(`Could not read the rate confirmations: ${error.message}`);
  const raw = (data ?? []) as unknown as Raw[];

  // The SENT DCs standing on each card (Phase 5, R2). An ENRICHMENT: if the read fails the cards
  // show unlocked here, and the database's lock trigger still refuses the change on Save.
  const usage = new Map<string, string[]>();
  {
    const { data: u, error: uErr } = await s.rpc("rate_confirmation_usage_all");
    if (!uErr) for (const r of (u ?? []) as { confirmation_id: string; dc_codes: string[] | null }[]) usage.set(r.confirmation_id, (r.dc_codes ?? []).filter(Boolean));
  }

  // A revision's "previous rate" is the card it REVISES — same root, rev_no − 1 (the root itself at
  // rev 1) — not "the latest earlier card" walked below, so a rise against the replaced card shows.
  const byRootRev = new Map<string, Raw>();
  for (const c of raw) byRootRev.set(`${c.revision_of ?? c.id}#${c.rev_no ?? 0}`, c);

  // Oldest first, to walk "what was confirmed before this one".
  const chrono = [...raw].sort((a, b) =>
    a.confirmed_on === b.confirmed_on ? (a.created_at < b.created_at ? -1 : 1) : a.confirmed_on < b.confirmed_on ? -1 : 1,
  );
  const prevNet = new Map<string, number | null>(); // line id → previous net
  const lastNet = new Map<string, number>(); // vendor#mode#category → latest net so far
  for (const c of chrono) {
    for (const l of c.lines ?? []) {
      const key = lineKeyOf(l);
      if (!key) continue;
      const k = `${c.vendor_id}#${c.pricing_mode}#${key}`;
      prevNet.set(l.id, lastNet.get(k) ?? null);
      lastNet.set(k, netOf(num(l.basic_rate), num(l.gst_rate_pct)));
    }
  }

  const today = localToday(); // the business day, not UTC's
  const codeOf = new Map(raw.map((c) => [c.id, c.code]));
  const rows: RateConfirmation[] = raw.map((c) => {
    const revNo = c.rev_no ?? 0;
    const revised = revNo > 0 && c.revision_of ? byRootRev.get(`${c.revision_of}#${revNo - 1}`) ?? null : null;
    const revisedNet = new Map<string, number>();
    for (const l of revised?.lines ?? []) revisedNet.set(lineKeyOf(l), netOf(num(l.basic_rate), num(l.gst_rate_pct)));
    const lines = (c.lines ?? [])
      .sort((a, b) => a.sno - b.sno)
      .map((l) => {
        const subName = one(l.sub)?.sub_category ?? null;
        const main = one(l.category)?.name ?? (l.shade_group ? SHADE_LABEL[l.shade_group] : null) ?? one(l.process)?.name ?? "—";
        return {
        id: l.id,
        category_id: l.category_id,
        category_name: one(l.category)?.name ?? null,
        shade_group: l.shade_group,
        process_id: l.process_id,
        process_name: one(l.process)?.name ?? null,
        sub_category_id: l.sub_category_id ?? null,
        sub_name: subName,
        key_label: subName ? `${main} [${subName}]` : main,
        basic_rate: num(l.basic_rate),
        gst_rate_pct: num(l.gst_rate_pct),
        previous_net: revised ? (revisedNet.get(lineKeyOf(l)) ?? null) : (prevNet.get(l.id) ?? null),
        };
      });
    const valid = c.validity !== "until_date" || (!!c.valid_until && c.valid_until >= today);
    return {
      id: c.id,
      code: c.code,
      vendor_id: c.vendor_id,
      vendor_name: one(c.vendor)?.name ?? null,
      pricing_mode: c.pricing_mode,
      validity: c.validity,
      sales_order_id: c.sales_order_id,
      re_no: one(c.so)?.order_number ?? null,
      valid_until: c.valid_until,
      confirmed_on: c.confirmed_on,
      remarks: c.remarks,
      created_at: c.created_at,
      created_by: c.created_by,
      lines,
      in_force: valid && c.confirmed_on <= today,
      revision_of: c.revision_of ?? null,
      rev_no: revNo,
      revision_of_code: c.revision_of ? (codeOf.get(c.revision_of) ?? null) : null,
      used_on: usage.get(c.id) ?? [],
    };
  });
  return withCreators(rows);
}

/** The FABRIC-class categories a knitting rate is priced by; inactive ones carry the flag (AGENTS.md "Disabled rows"). */
export async function listFabricCategories(): Promise<{ id: string; name: string; inactive: boolean }[]> {
  const s = await createClient();
  const { data: cls, error: cErr } = await s.from("config_lookups").select("id").eq("code", "FABRIC").limit(1).maybeSingle();
  if (cErr) throw new Error(`Could not read the item classes: ${cErr.message}`);
  if (!cls) return [];
  const { data, error } = await s.from("categories").select("id, name, inactive").eq("item_class_id", cls.id).order("name");
  if (error) throw new Error(`Could not read the fabric categories: ${error.message}`);
  return ((data ?? []) as { id: string; name: string; inactive: boolean | null }[]).map((c) => ({ id: c.id, name: c.name, inactive: isInactive(c) }));
}

/**
 * The processes a PROCESS-WISE rate prices (spec §6.1: compacting, stentering, printing …): the
 * active FABRIC processes that are not knitting or dyeing — those two have their own modes. The
 * master has no flag that separates an operation from a purchase, so the two "… PURCHASE" rows
 * (bought cloth, not a job) are left out by name until an `is_finishing` flag exists (plan, Phase 4).
 */
export async function listFinishingProcesses(): Promise<{ id: string; name: string; inactive: boolean }[]> {
  const s = await createClient();
  const { data, error } = await s
    .from("processes")
    .select("id, name, inactive")
    .eq("for_fabric", true)
    .eq("is_knitting", false)
    .eq("is_dyeing", false)
    .order("name");
  if (error) throw new Error(`Could not read the processes: ${error.message}`);
  return ((data ?? []) as { id: string; name: string; inactive: boolean | null }[])
    .filter((p) => !/PURCHASE$/i.test(p.name.trim()))
    .map((p) => ({ id: p.id, name: p.name, inactive: isInactive(p) }));
}

/**
 * EVERY SUB-PROCESS (0915) — DYEING ▸ WITH BIOWASH, WASHING ▸ BIOWASH — for the rate card's pickers.
 * A shade (dyeing) card offers the dyeing ones; a process card offers each process's own.
 */
export async function listSubProcesses(): Promise<SubProcessOption[]> {
  const s = await createClient();
  const { data, error } = await s
    .from("process_sub_categories")
    .select("id, process_id, sub_category, sno, process:processes!process_id(is_dyeing)")
    .order("sno");
  if (error) throw new Error(`Could not read the sub-processes: ${error.message}`);
  type R = { id: string; process_id: string; sub_category: string; process: { is_dyeing: boolean | null } | { is_dyeing: boolean | null }[] | null };
  return ((data ?? []) as unknown as R[]).map((r) => ({ id: r.id, process_id: r.process_id, name: r.sub_category, is_dyeing: !!one(r.process)?.is_dyeing }));
}

/**
 * The vendors each mode offers. A vendor is a knitter / dyer / processor by the processes on its
 * master (`master_vendor_processes`). Where NO vendor is linked to that kind of process yet — true
 * of dyers and finishers on 2026-11-17 — the mode offers every approved vendor and the screen says
 * why, rather than an empty list that blocks the rate card altogether.
 */
export async function listRateVendors(): Promise<{
  all: { id: string; name: string }[];
  byMode: Record<PricingMode, string[]>;
}> {
  const s = await createClient();
  const [vRes, lRes] = await Promise.all([
    s.from("master_vendors").select("id, name, status").order("name"),
    s.from("master_vendor_processes").select("vendor_id, process:processes!process_id(is_knitting, is_dyeing, for_fabric)"),
  ]);
  if (vRes.error) throw new Error(`Could not read the vendors: ${vRes.error.message}`);
  if (lRes.error) throw new Error(`Could not read the vendors' processes: ${lRes.error.message}`);
  const all = ((vRes.data ?? []) as { id: string; name: string; status: string | null }[])
    .filter((v) => v.status === "Approved")
    .map((v) => ({ id: v.id, name: v.name }));
  const byMode: Record<PricingMode, Set<string>> = { category: new Set(), shade: new Set(), process: new Set() };
  type L = { vendor_id: string; process: { is_knitting: boolean; is_dyeing: boolean; for_fabric: boolean } | { is_knitting: boolean; is_dyeing: boolean; for_fabric: boolean }[] | null };
  for (const l of (lRes.data ?? []) as unknown as L[]) {
    const p = one(l.process);
    if (!p) continue;
    if (p.is_knitting) byMode.category.add(l.vendor_id);
    else if (p.is_dyeing) byMode.shade.add(l.vendor_id);
    else if (p.for_fabric) byMode.process.add(l.vendor_id);
  }
  const ok = new Set(all.map((v) => v.id));
  return {
    all,
    byMode: {
      category: [...byMode.category].filter((id) => ok.has(id)),
      shade: [...byMode.shade].filter((id) => ok.has(id)),
      process: [...byMode.process].filter((id) => ok.has(id)),
    },
  };
}

/**
 * THE RE'S PLANNED COLOURS (0861, user 2026-11-17: "use planned color, fetch from there") — the
 * colour names on its CURRENT Fabric BOM (`currentFabricBom`, the one rule every per-order report
 * uses), each once, in the plan's own spelling. Empty when the RE has no Fabric BOM yet.
 */
export async function getPlannedColours(salesOrderId: string): Promise<string[]> {
  if (!salesOrderId) return [];
  const cur = await currentFabricBom(salesOrderId);
  if (isFabricSheetRefusal(cur)) return [];
  const s = await createClient();
  const { data, error } = await s.from("order_fabric_bom_lines").select("color_name, sno").eq("bom_id", cur.bom.id).order("sno");
  if (error) throw new Error(`Could not read the planned colours: ${error.message}`);
  const seen = new Set<string>();
  for (const r of (data ?? []) as { color_name: string | null }[]) {
    const c = r.color_name?.trim();
    if (c) seen.add(c.toUpperCase());
  }
  return [...seen];
}

/** A processor's Process-wise rates in force today (0862 `process_confirmed_rates`). */
export async function getProcessConfirmedRates(vendorId: string): Promise<ProcessConfirmedRate[]> {
  if (!vendorId) return [];
  const s = await createClient();
  const { data, error } = await s.rpc("process_confirmed_rates", { p_vendor_id: vendorId });
  if (error) throw new Error(`Could not read the processor's confirmed rates: ${error.message}`);
  return ((data ?? []) as { process_id: string; sub_category_id?: string | null; sales_order_id: string | null; basic_rate: number | string; gst_rate_pct: number | string; code: string | null }[]).map(
    (r) => ({ process_id: r.process_id, sub_category_id: r.sub_category_id ?? null, sales_order_id: r.sales_order_id, basic_rate: num(r.basic_rate), gst_rate_pct: num(r.gst_rate_pct), code: r.code }),
  );
}

/** The RE's approved budget rate for one process (0862 `process_budget_rate`) — null = none to compare.
 *  `subId` (0915) picks the budget line of that sub-process; null keeps the plain-process reading. */
export async function getProcessBudgetRate(salesOrderId: string, processId: string, itemId: string | null, subId: string | null = null): Promise<number | null> {
  const s = await createClient();
  const { data, error } = await s.rpc("process_budget_rate", { p_sales_order_id: salesOrderId, p_process_id: processId, p_item_id: itemId, p_sub: subId });
  if (error) throw new Error(`Could not read the budget rate: ${error.message}`);
  return data == null ? null : Number(data);
}

/** A dyer's shade-group rates in force today (0860 `dyeing_confirmed_rates`). */
export async function getDyeingConfirmedRates(vendorId: string): Promise<ShadeConfirmedRate[]> {
  if (!vendorId) return [];
  const s = await createClient();
  const { data, error } = await s.rpc("dyeing_confirmed_rates", { p_vendor_id: vendorId });
  if (error) throw new Error(`Could not read the dyer's confirmed rates: ${error.message}`);
  return ((data ?? []) as { shade_group: ShadeGroup; sub_category_id?: string | null; sales_order_id: string | null; basic_rate: number | string; gst_rate_pct: number | string; code: string | null }[]).map(
    (r) => ({ shade_group: r.shade_group, sub_category_id: r.sub_category_id ?? null, sales_order_id: r.sales_order_id, basic_rate: num(r.basic_rate), gst_rate_pct: num(r.gst_rate_pct), code: r.code }),
  );
}

/** A knitter's category rates in force today (0859 `knitting_confirmed_rates`). */
export async function getKnitConfirmedRates(vendorId: string): Promise<KnitConfirmedRate[]> {
  if (!vendorId) return [];
  const s = await createClient();
  const { data, error } = await s.rpc("knitting_confirmed_rates", { p_vendor_id: vendorId });
  if (error) throw new Error(`Could not read the knitter's confirmed rates: ${error.message}`);
  return ((data ?? []) as { category_id: string; sales_order_id: string | null; basic_rate: number | string; gst_rate_pct: number | string; code: string | null }[]).map(
    (r) => ({ category_id: r.category_id, sales_order_id: r.sales_order_id, basic_rate: num(r.basic_rate), gst_rate_pct: num(r.gst_rate_pct), code: r.code }),
  );
}
