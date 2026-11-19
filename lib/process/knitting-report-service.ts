import "server-only";
import { createClient } from "@/lib/supabase/server";
import { today } from "@/lib/calendar";
import type { KnittingOrderStatus } from "@/lib/production/knitting-types";
import type { KnitReportGroupType, KnitReportLine, KnitReportOrderType } from "./knitting-report-types";

/**
 * KNITTING REPORTS — the one read (see knitting-report-types.ts for the grain and the sources).
 *
 * A FAILED QUERY IS AN ERROR, NOT AN EMPTY LIST: every read throws on `error`, because an empty
 * report reads as "nothing pending" — a real and unremarkable answer — and gets believed.
 * Six round trips, five of them in parallel after the orders are known.
 */

const num = (v: unknown): number => (v == null || v === "" ? 0 : Number(v));
const numN = (v: unknown): number | null => (v == null || v === "" ? null : Number(v));
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** DC statuses that mean the yarn has left (same list as knitting-service's SENT_DC). */
const SENT_DC = ["issued", "dispatched", "partially_returned", "received", "closed"];
/** Orders that can still owe fabric. */
const LIVE: KnittingOrderStatus[] = ["issued", "in_process", "partially_received"];

type Sb = Awaited<ReturnType<typeof createClient>>;

/** `.in()` over a long id list overflows the URL — read it 150 at a time. */
async function inChunks<T>(ids: string[], read: (chunk: string[]) => PromiseLike<{ data: unknown; error: { message: string } | null }>, what: string): Promise<T[]> {
  const uniq = [...new Set(ids)];
  if (!uniq.length) return [];
  const chunks: string[][] = [];
  for (let i = 0; i < uniq.length; i += 150) chunks.push(uniq.slice(i, i + 150));
  const results = await Promise.all(chunks.map(read));
  const out: T[] = [];
  for (const res of results) {
    if (res.error) throw new Error(`Knitting reports — could not read ${what}: ${res.error.message}`);
    out.push(...((res.data ?? []) as T[]));
  }
  return out;
}

/** Each RE's party from its LATEST garment order — Order Entry keeps the buyer there, not on sales_orders. */
async function garmentOrderParty(s: Sb, reIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const rows = await inChunks<{ sales_order_id: string | null; created_at: string; customer: unknown }>(
    reIds,
    (c) => s.from("garment_order_amendments").select("sales_order_id, created_at, customer:customers!customer_id(name)").in("sales_order_id", c),
    "the orders' buyers",
  );
  rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
  for (const g of rows) {
    if (!g.sales_order_id || out.has(g.sales_order_id)) continue;
    const name = one(g.customer as { name: string | null } | null)?.name;
    if (name) out.set(g.sales_order_id, name);
  }
  return out;
}

/** Full names for user ids (approved / cancelled / created by) — through creator_names(), never a profiles embed. */
async function userNames(s: Sb, ids: (string | null)[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids.filter((x): x is string => !!x && /^[0-9a-f-]{36}$/i.test(x)))];
  if (!uniq.length) return new Map();
  const { data, error } = await s.rpc("creator_names", { ids: uniq });
  if (error) throw new Error(`Knitting reports — could not read user names: ${error.message}`);
  return new Map(((data ?? []) as { id: string; full_name: string | null }[]).filter((p) => p.full_name).map((p) => [p.id, p.full_name as string]));
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export async function getKnittingReportLines(): Promise<KnitReportLine[]> {
  const s = await createClient();
  const { data, error } = await s
    .from("process_orders")
    .select(
      "id, code, status, order_date, expected_date, created_by, approved_by, cancelled_at, cancelled_by, cancel_reason, iwo_id, " +
        "iwo:internal_work_orders!iwo_id(code, is_sample), vendor:master_vendors!vendor_id(name), " +
        "so:sales_orders!sales_order_id(id, order_number, buyer:buyers!buyer_id(name)), " +
        "fabrics:process_order_knit_fabrics(id, sno, knit_dia, finished_dia, loop_length, programmed_kg, " +
        "so:sales_orders!sales_order_id(id, order_number, buyer:buyers!buyer_id(name)), " +
        "fabric:items!fabric_item_id(name, category:categories!category_id(name)), gauge:config_lookups!gauge_id(name), " +
        "yarns:process_order_knit_yarns(id, process_order_line_id, by_vendor, required_kg))",
    )
    .eq("process_type", "knitting")
    // LISTED IN ENTRY ORDER (user 2026-09-22).
    .order("created_at", { ascending: true });
  if (error) throw new Error(`Knitting reports — could not read the knitting orders: ${error.message}`);

  type So = { id: string; order_number: string | null; buyer: unknown } | null;
  type Yarn = { id: string; process_order_line_id: string | null; by_vendor: boolean | null; required_kg: number | null };
  type Fabric = {
    id: string; sno: number | null; knit_dia: string | null; finished_dia: string | null; loop_length: number | null; programmed_kg: number;
    so: unknown; fabric: unknown; gauge: unknown; yarns: Yarn[] | null;
  };
  type Ko = {
    id: string; code: string | null; status: KnittingOrderStatus; order_date: string | null; expected_date: string | null;
    created_by: string | null; approved_by: string | null; cancelled_at: string | null; cancelled_by: string | null; cancel_reason: string | null;
    iwo_id: string | null; iwo: unknown; vendor: unknown; so: unknown; fabrics: Fabric[] | null;
  };
  const kos = (data ?? []) as unknown as Ko[];
  const koIds = kos.map((k) => k.id);
  const lineIds = kos.flatMap((k) => (k.fabrics ?? []).flatMap((f) => (f.yarns ?? []).map((y) => y.process_order_line_id))).filter((x): x is string => !!x);
  const reIds = kos.flatMap((k) => [one(k.so as So)?.id, ...(k.fabrics ?? []).map((f) => one(f.so as So)?.id)]).filter((x): x is string => !!x);

  type DcLine = { process_order_line_id: string; item_id: string; sent_qty: number; delivery_challan_id: string; dc: unknown };
  type RecvYarn = { knit_yarn_id: string | null; kind: string; qty_kg: number };
  type Receipt = { code: string | null; receipt_date: string | null; process_order_id: string; fabrics: { knit_fabric_id: string | null; net_kg: number; qc_status: string | null }[] | null };
  const [dcLines, recvYarns, receipts, party, names] = await Promise.all([
    inChunks<DcLine>(
      lineIds,
      (c) =>
        s
          .from("dc_line_items")
          .select("process_order_line_id, item_id, sent_qty, delivery_challan_id, dc:delivery_challans!inner(code, status)")
          .in("process_order_line_id", c)
          .in("dc.status", SENT_DC),
      "the yarn DCs",
    ),
    inChunks<RecvYarn>(koIds, (c) => s.from("knitting_receipt_yarns").select("knit_yarn_id, kind, qty_kg").in("process_order_id", c), "the yarn used and returned"),
    inChunks<Receipt>(
      koIds,
      (c) =>
        s
          .from("knitting_receipts")
          .select("code, receipt_date, process_order_id, fabrics:knitting_receipt_fabrics!receipt_id(knit_fabric_id, net_kg, qc_status)")
          .in("process_order_id", c)
          .eq("kind", "fabric"),
      "the fabric receipts",
    ),
    garmentOrderParty(s, reIds),
    userNames(s, kos.flatMap((k) => [k.created_by, k.approved_by, k.cancelled_by])),
  ]);

  // THE YARN RATE IS THE LEDGER'S: process_dc_dispatch writes each DC line out at its lot's rate, so the
  // value of what left is already recorded — no rate master to guess from. Keyed by DC + item.
  const dcIds = [...new Set(dcLines.map((l) => l.delivery_challan_id))];
  const ledger = await inChunks<{ reference_id: string; item_id: string; quantity: number; value: number | null }>(
    dcIds,
    (c) => s.from("stock_ledger").select("reference_id, item_id, quantity, value").eq("reference_type", "delivery_challan").eq("movement_type", "transfer_out").in("reference_id", c),
    "the yarn rates",
  );
  const rateAcc = new Map<string, { q: number; v: number }>();
  for (const l of ledger) {
    if (l.value == null) continue;
    const k = `${l.reference_id}|${l.item_id}`;
    const t = rateAcc.get(k) ?? { q: 0, v: 0 };
    t.q += num(l.quantity);
    t.v += num(l.value);
    rateAcc.set(k, t);
  }
  const rateOf = (dc: string, item: string) => {
    const t = rateAcc.get(`${dc}|${item}`);
    return t && t.q > 0 ? t.v / t.q : null;
  };

  // Per order line: kg sent, kg sent with a known rate and its value, and the DC numbers.
  const sentByLine = new Map<string, { kg: number; ratedKg: number; value: number; dcs: Set<string> }>();
  for (const l of dcLines) {
    const t = sentByLine.get(l.process_order_line_id) ?? { kg: 0, ratedKg: 0, value: 0, dcs: new Set<string>() };
    const kg = num(l.sent_qty);
    t.kg += kg;
    const rate = rateOf(l.delivery_challan_id, l.item_id);
    if (rate != null) {
      t.ratedKg += kg;
      t.value += kg * rate;
    }
    const code = one(l.dc as { code: string | null } | null)?.code;
    if (code) t.dcs.add(code);
    sentByLine.set(l.process_order_line_id, t);
  }
  const backByYarn = new Map<string, Record<string, number>>();
  for (const y of recvYarns) {
    if (!y.knit_yarn_id) continue;
    const t = backByYarn.get(y.knit_yarn_id) ?? {};
    t[y.kind] = (t[y.kind] ?? 0) + num(y.qty_kg);
    backByYarn.set(y.knit_yarn_id, t);
  }
  const fabricByLine = new Map<string, { kg: number; grns: Set<string>; last: string | null }>();
  for (const rc of receipts) {
    for (const f of rc.fabrics ?? []) {
      // 0882: failed-QC fabric went back to the knitter — never received (passed + pending count).
      if (!f.knit_fabric_id || f.qc_status === "failed") continue;
      const t = fabricByLine.get(f.knit_fabric_id) ?? { kg: 0, grns: new Set<string>(), last: null };
      t.kg += num(f.net_kg);
      if (rc.code) t.grns.add(rc.code);
      if (rc.receipt_date && (!t.last || rc.receipt_date > t.last)) t.last = rc.receipt_date;
      fabricByLine.set(f.knit_fabric_id, t);
    }
  }

  const now = today();
  const out: KnitReportLine[] = [];
  for (const k of kos) {
    const headerSo = one(k.so as So);
    const iwo = one(k.iwo as { code: string | null; is_sample: boolean | null } | null);
    const fabrics = [...(k.fabrics ?? [])].sort((a, b) => num(a.sno) - num(b.sno));
    const anyRe = !!headerSo || fabrics.some((f) => !!one(f.so as So));
    // Same words as the Knitting Orders list's Group / Order Type facets.
    const orderType: KnitReportOrderType | null = anyRe ? "re" : k.iwo_id ? (iwo?.is_sample ? "sample" : "iwo") : null;
    const group: KnitReportGroupType = orderType === "re" ? "bulk" : orderType === "sample" ? "sample" : "general";
    /* ONE YARN LINE PER FABRIC (0895): the dias of a fabric share an order line — its sent kg and
       value are split over their rows by required kg, so each dia line carries its share, not all. */
    const reqOfLine = new Map<string, number>();
    for (const f of fabrics) for (const y of f.yarns ?? []) if (y.process_order_line_id && !y.by_vendor) reqOfLine.set(y.process_order_line_id, (reqOfLine.get(y.process_order_line_id) ?? 0) + num(y.required_kg));
    for (const f of fabrics) {
      const so = one(f.so as So) ?? headerSo;
      const item = one(f.fabric as { name: string | null; category: unknown } | null);
      let sent = 0, ratedKg = 0, value = 0, used = 0, returned = 0, moved = 0, off = 0;
      const ydcs = new Set<string>();
      for (const y of f.yarns ?? []) {
        // BY VENDOR (0857): the knitter's own yarn was never ours — nothing issued, nothing to value.
        if (y.by_vendor) continue;
        const sl = y.process_order_line_id ? sentByLine.get(y.process_order_line_id) : undefined;
        if (sl) {
          const lineReq = reqOfLine.get(y.process_order_line_id as string) ?? 0;
          const share = lineReq > 0 ? num(y.required_kg) / lineReq : 1;
          sent += sl.kg * share;
          ratedKg += sl.ratedKg * share;
          value += sl.value * share;
          sl.dcs.forEach((d) => ydcs.add(d));
        }
        const b = backByYarn.get(y.id) ?? {};
        used += b.used ?? 0;
        returned += b.returned ?? 0;
        moved += b.transferred ?? 0;
        off += b.written_off ?? 0;
      }
      const fab = fabricByLine.get(f.id);
      const received = r3(fab?.kg ?? 0);
      // Yarn moved at the knitter onto another KO (0833) is that order's issue now, not this one's.
      const issued = r3(Math.max(0, sent - moved));
      const programmed = r3(num(f.programmed_kg));
      const owes = LIVE.includes(k.status) && programmed - received > 0.0005;
      out.push({
        id: f.id,
        ko_id: k.id,
        ko_no: k.code,
        ko_date: k.order_date,
        expected_date: k.expected_date,
        status: k.status,
        knitter: one(k.vendor as { name: string | null } | null)?.name ?? null,
        created_by: k.created_by,
        created_by_name: k.created_by ? (names.get(k.created_by) ?? null) : null,
        approved_by_name: k.approved_by ? (names.get(k.approved_by) ?? null) : null,
        group_type: group,
        order_type: orderType,
        re_no: so?.order_number ?? null,
        iwo_code: iwo?.code ?? null,
        buyer: so ? (party.get(so.id) ?? one(so.buyer as { name: string | null } | null)?.name ?? null) : null,
        fabric: item?.name ?? null,
        category: one(item?.category as { name: string | null } | null)?.name ?? null,
        finished_dia: f.finished_dia,
        knit_dia: f.knit_dia,
        gauge: one(f.gauge as { name: string | null } | null)?.name ?? null,
        loop_length: numN(f.loop_length),
        programmed_kg: programmed,
        yarn_issued_kg: issued,
        yarn_used_kg: r3(used),
        yarn_returned_kg: r3(returned),
        yarn_written_off_kg: r3(off),
        // WHAT IS PHYSICALLY THERE, not the spec's Issued − (Fabric + Returned): that formula counts the
        // knitting loss as yarn still lying at the knitter. Used yarn is gone into fabric (and its loss),
        // so the balance is issued − used − returned − written off — the same rule as listYarnAtKnitter.
        yarn_at_knitter_kg: r3(Math.max(0, issued - used - returned - off)),
        yarn_rate: ratedKg > 0 ? Math.round((value / ratedKg) * 100) / 100 : null,
        fabric_received_kg: received,
        ydc_nos: [...ydcs].sort(),
        grn_nos: [...(fab?.grns ?? [])].sort(),
        last_receipt_date: fab?.last ?? null,
        days_overdue: owes && k.expected_date && k.expected_date < now ? daysBetween(k.expected_date, now) : 0,
        cancelled_at: k.cancelled_at,
        cancel_reason: k.cancel_reason,
        cancelled_by_name: k.cancelled_by ? (names.get(k.cancelled_by) ?? null) : null,
      });
    }
  }
  return out;
}
