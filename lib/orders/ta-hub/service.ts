import "server-only";
import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";
import { today as tirupurToday } from "@/lib/calendar";
import { fetchAll } from "@/lib/supabase/fetch-all";
import { holidaySet } from "@/lib/ta/schedule";
import { taSpanEnd } from "@/lib/orders/ta/order-ladder";
import { currentAmendmentsBySalesOrder } from "@/lib/orders/amendments/current";
import { staffNames } from "@/lib/orders/staff-names";
import { withCreators } from "@/lib/created-by";
import { WORK_FLOW_MILESTONES } from "@/lib/orders/work-flow/types";
import { summariseByClass } from "@/lib/orders/trim-ta/engine";
import {
  capacityLoad,
  hubState,
  projectChain,
  windowStart,
  workingDaysAfter,
  type CapacityOrder,
  type ChainItem,
  type DelayReason,
  type HubSource,
} from "./engine";
import type { HubList, HubListRow, HubMilestone, HubOrder } from "./types";

/**
 * The T&A Hub's reads (client 2026-11-25: "merge the three T&A places into
 * one"). Nothing here is a second copy of a tracker — every row comes from
 * the table or engine that already owns it:
 *
 *   office    order_work_flow_milestones (0607)          — trigger-stamped
 *   order     garment_order_amendment_ta_activities (0481) — the ladder
 *   approval  garment_order_amendment_ta_approvals (0537) — buyer approvals
 *   fabric    getFabricTa → its grouped ladder (steps 6–11, document-derived)
 *   trim      getTrimTa → summariseByClass (steps 12–17, document-derived)
 *
 * plus `order_ta_delays` (0938) for revised dates, and `production_lines.
 * pcs_per_day` (0938) for capacity. A FAILED READ IS AN ERROR, NOT AN EMPTY
 * HUB — except the two 0938 objects, which are optional until the migration
 * is applied, and SAY so in `notes` when missing.
 *
 * Load time is round trips (~260 ms each): every read that does not depend on
 * another runs in the same `Promise.all`.
 */

type SB = Awaited<ReturnType<typeof createClient>>;
type Row = Record<string, unknown>;

const SEW = "SEW";
const CHUNK = 150;

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

function fail(what: string, error: { message: string } | null): void {
  if (error) throw new Error(`${what} could not be read: ${error.message}. This is an error, not an empty T&A.`);
}

/** A 0938 object that is not in this database yet. */
function missing(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "42703" ||
    error.code === "PGRST205" ||
    error.code === "PGRST204" ||
    /does not exist|could not find/i.test(error.message ?? "")
  );
}

/** `.in()` over many ids, in URL-safe chunks, side by side. */
async function inChunks(
  ids: readonly string[],
  q: (chunk: string[]) => PromiseLike<{ data: unknown[] | null; error: { message: string; code?: string } | null }>,
): Promise<{ data: Row[]; error: { message: string; code?: string } | null }> {
  if (!ids.length) return { data: [], error: null };
  const parts: string[][] = [];
  for (let i = 0; i < ids.length; i += CHUNK) parts.push(ids.slice(i, i + CHUNK));
  const res = await Promise.all(parts.map((p) => q(p)));
  const out: Row[] = [];
  for (const r of res) {
    if (r.error) return { data: [], error: r.error };
    out.push(...((r.data ?? []) as Row[]));
  }
  return { data: out, error: null };
}

function groupBy(rows: Row[], key: string): Map<string, Row[]> {
  const m = new Map<string, Row[]>();
  for (const r of rows) {
    const k = str(r[key]);
    if (!k) continue;
    const list = m.get(k);
    if (list) list.push(r);
    else m.set(k, [r]);
  }
  return m;
}

// ---------------------------------------------------------------------------
// Shared reads
// ---------------------------------------------------------------------------

async function readHolidays(sb: SB, notes: string[]): Promise<Set<string>> {
  const res = await fetchAll<Row>((a, b) =>
    sb.from("holidays").select("id, holiday_date, end_date").order("id").range(a, b),
  );
  if (res.error) {
    notes.push(`The holiday list could not be read (${res.error.message}), so only Sundays are skipped.`);
    return new Set();
  }
  return holidaySet(res.data.map((r) => ({ holiday_date: str(r.holiday_date), end_date: str(r.end_date) })));
}

type DelayRow = { revised: string; reason: DelayReason; note: string | null };
type Delays = Map<string, DelayRow>;
const delayKey = (so: string, source: HubSource, key: string) => `${so}|${source}|${key}`;

async function readDelays(sb: SB, soIds: readonly string[], notes: string[]): Promise<Delays> {
  const res = await inChunks(soIds, (c) =>
    sb.from("order_ta_delays").select("sales_order_id, source, milestone_key, revised_date, reason, note").in("sales_order_id", c),
  );
  const out: Delays = new Map();
  if (res.error) {
    if (missing(res.error)) {
      notes.push("Revised dates are not stored yet — migration 0938 (T&A Hub) has not been applied.");
      return out;
    }
    fail("Delays", res.error);
  }
  for (const r of res.data) {
    out.set(delayKey(String(r.sales_order_id), r.source as HubSource, String(r.milestone_key)), {
      revised: String(r.revised_date),
      reason: r.reason as DelayReason,
      note: str(r.note),
    });
  }
  return out;
}

const LADDER_SELECT =
  "id, row_uid, amendment_id, sno, days_required, target_date, actual_date, status, notes, assigned_staff_id, " +
  "activity:ta_activities!activity_id(short_name, name, anchor_activity_id)";

const APPROVAL_SELECT =
  "id, row_uid, amendment_id, target_date, actual_sent_date, actual_received_date, status, " +
  "approval:ta_approvals!approval_id(short_name, name)";

const OFFICE_SELECT = "sales_order_id, code, sn, target_date, actual_date, status, remarks";

// ---------------------------------------------------------------------------
// Row builders — one per source, all returning HubMilestone[]
// ---------------------------------------------------------------------------

type Ctx = { today: string; holidays: Set<string>; delays: Delays; owners: Map<string, string> };

function delayOf(ctx: Ctx, so: string, source: HubSource, key: string) {
  return ctx.delays.get(delayKey(so, source, key)) ?? null;
}

function milestone(
  base: Omit<HubMilestone, "expected" | "state" | "revised" | "reason" | "note" | "capacity">,
  d: DelayRow | null,
  expected: string | null,
  ctx: Ctx,
  bypassed = false,
): HubMilestone {
  const revised = base.actual ? null : (d?.revised ?? null);
  return {
    ...base,
    revised,
    reason: d?.reason ?? null,
    note: d?.note ?? null,
    expected,
    state: hubState({ planned: base.planned, actual: base.actual, revised, bypassed }, ctx.today),
    capacity: null,
  };
}

/** The order ladder: chain rows projected in execution order; side rows alone. */
function ladderMilestones(
  rows: Row[],
  so: string,
  ctx: Ctx,
): { milestones: HubMilestone[]; sew: { end: string; days: number | null } | null; start: string | null } {
  const sorted = [...rows].sort((a, b) => num(a.sno) - num(b.sno));
  const items = sorted.map((r) => {
    const act = one(r.activity as Row | Row[] | null);
    const days = r.days_required == null ? null : num(r.days_required);
    const start = str(r.target_date);
    const planned = start ? (taSpanEnd(start, days, ctx.holidays) ?? start) : null;
    const done = str(r.status) === "done";
    const actual = str(r.actual_date) ?? (done ? planned : null);
    const key = String(r.row_uid);
    const d = delayOf(ctx, so, "order", key);
    return { r, act, days, start, planned, actual, key, d, side: !!str(act?.anchor_activity_id) };
  });

  const chain = items.filter((x) => !x.side);
  const projected = projectChain(
    chain.map<ChainItem>((x) => ({ planned: x.planned, actual: x.actual, revised: x.actual ? null : (x.d?.revised ?? null) })),
    ctx.today,
    ctx.holidays,
  );
  const expectedByKey = new Map<string, string | null>();
  chain.forEach((x, i) => expectedByKey.set(x.key, projected[i].expected));

  let sew: { end: string; days: number | null } | null = null;
  const milestones = items.map((x) => {
    const expected = x.side
      ? projectChain([{ planned: x.planned, actual: x.actual, revised: x.d?.revised ?? null }], ctx.today, ctx.holidays)[0].expected
      : (expectedByKey.get(x.key) ?? null);
    const short = str(x.act?.short_name);
    if (short === SEW && !x.actual && expected) sew = { end: expected, days: x.days };
    return milestone(
      {
        source: "order",
        key: x.key,
        rowId: String(x.r.id),
        label: str(x.act?.name) ?? short ?? "Activity",
        detail: x.days != null ? `${x.days} working day${x.days === 1 ? "" : "s"}${x.start ? ` · starts ${x.start}` : ""}` : null,
        planned: x.planned,
        actual: x.actual,
        owner: ctx.owners.get(str(x.r.assigned_staff_id) ?? "") ?? null,
        href: null,
        canComplete: true,
      },
      x.d,
      expected,
      ctx,
    );
  });
  const starts = items.map((x) => x.start).filter((s): s is string => !!s).sort();
  return { milestones, sew, start: starts[0] ?? null };
}

function approvalMilestones(rows: Row[], so: string, ctx: Ctx): HubMilestone[] {
  return rows
    .map((r) => {
      const ap = one(r.approval as Row | Row[] | null);
      const planned = str(r.target_date);
      const actual = str(r.status) === "approved" ? (str(r.actual_received_date) ?? planned) : null;
      const key = String(r.row_uid);
      const d = delayOf(ctx, so, "approval", key);
      const expected = projectChain([{ planned, actual, revised: d?.revised ?? null }], ctx.today, ctx.holidays)[0].expected;
      const sent = str(r.actual_sent_date);
      return milestone(
        {
          source: "approval",
          key,
          rowId: String(r.id),
          label: str(ap?.name) ?? str(ap?.short_name) ?? "Approval",
          detail: str(r.status) === "rework" ? "Sent back for rework" : sent ? `Sent ${sent}` : "Not sent yet",
          planned,
          actual,
          owner: null,
          href: "/orders/ta-followup",
          canComplete: false,
        },
        d,
        expected,
        ctx,
      );
    })
    .sort((a, b) => (a.planned ?? "9").localeCompare(b.planned ?? "9"));
}

function officeMilestones(rows: Row[], so: string, ctx: Ctx): HubMilestone[] {
  const byCode = new Map(rows.map((r) => [String(r.code), r]));
  const defs = WORK_FLOW_MILESTONES.filter((d) => byCode.has(d.code));
  const items = defs.map((def) => {
    const r = byCode.get(def.code)!;
    const planned = str(r.target_date);
    const actual = str(r.status) === "done" ? (str(r.actual_date) ?? planned) : null;
    return { def, r, planned, actual, d: delayOf(ctx, so, "office", def.code) };
  });
  const proj = projectChain(
    items.map((x) => ({ planned: x.planned, actual: x.actual, revised: x.d?.revised ?? null })),
    ctx.today,
    ctx.holidays,
  );
  return items.map((x, i) =>
    milestone(
      {
        source: "office",
        key: x.def.code,
        rowId: null,
        label: x.def.label,
        detail: x.def.doneWhen,
        planned: x.planned,
        actual: x.actual,
        owner: null,
        href: x.def.href,
        canComplete: false,
      },
      x.d,
      proj[i].expected,
      ctx,
    ),
  );
}

// ---------------------------------------------------------------------------
// Capacity — every open order in the given units, projected the same way
// ---------------------------------------------------------------------------

type CapacityRead = {
  flags: ReturnType<typeof capacityLoad>["flags"];
  capacityByUnit: Map<string, number | null>;
  lines: HubList["lines"];
};

async function readCapacity(
  sb: SB,
  unitIds: readonly string[],
  ctx: Omit<Ctx, "delays" | "owners">,
  notes: string[],
  known?: { soIds: string[]; unitBySo: Map<string, string | null>; docBySo: Map<string, string>; ladderByDoc: Map<string, Row[]>; qtyByDoc: Map<string, Row[]>; delays: Delays },
): Promise<CapacityRead> {
  const empty: CapacityRead = { flags: new Map(), capacityByUnit: new Map(), lines: [] };
  const units = [...new Set(unitIds.filter(Boolean))];
  if (!units.length) return empty;

  const linesRes = await sb
    .from("production_lines")
    .select("id, code, name, location_id, pcs_per_day, location:locations!location_id(name)")
    .eq("line_type", "sewing")
    .eq("is_active", true)
    .in("location_id", units)
    .order("code");
  if (linesRes.error) {
    if (missing(linesRes.error)) {
      notes.push("Line capacity is not stored yet — migration 0938 (T&A Hub) has not been applied, so no capacity check runs.");
      return empty;
    }
    fail("Production lines", linesRes.error);
  }
  const lineRows = (linesRes.data ?? []) as Row[];
  const lines = lineRows.map((l) => ({
    id: String(l.id),
    code: String(l.code),
    name: String(l.name),
    unit: str(one(l.location as Row | Row[] | null)?.name),
    pcsPerDay: l.pcs_per_day == null ? null : num(l.pcs_per_day),
  }));
  const capLines = lineRows.map((l) => ({ unitId: str(l.location_id), pcsPerDay: l.pcs_per_day == null ? null : num(l.pcs_per_day) }));
  if (!capLines.some((l) => l.pcsPerDay)) {
    return { flags: new Map(), capacityByUnit: new Map(units.map((u) => [u, null])), lines };
  }

  // Every open order of these units — what the floor is already carrying.
  let data = known;
  if (!data) {
    const soRes = await fetchAll<Row>((a, b) =>
      sb.from("sales_orders").select("id, location_id").in("location_id", units).order("id").range(a, b),
    );
    fail("Orders of the unit", soRes.error);
    const soIds = soRes.data!.map((r) => String(r.id));
    const unitBySo = new Map(soRes.data!.map((r) => [String(r.id), str(r.location_id)]));
    const current = await currentAmendmentsBySalesOrder(sb, soIds);
    const docBySo = new Map<string, string>();
    for (const [so, a] of current) if (!a.isDraft) docBySo.set(so, a.id);
    const docIds = [...docBySo.values()];
    const [ladder, qtys, delays] = await Promise.all([
      inChunks(docIds, (c) => sb.from("garment_order_amendment_ta_activities").select(LADDER_SELECT).in("amendment_id", c)),
      inChunks(docIds, (c) => sb.from("garment_order_amendment_quantities").select("amendment_id, po_qty").in("amendment_id", c)),
      readDelays(sb, [...docBySo.keys()], []),
    ]);
    fail("T&A ladders", ladder.error);
    fail("Order quantities", qtys.error);
    data = {
      soIds: [...docBySo.keys()],
      unitBySo,
      docBySo,
      ladderByDoc: groupBy(ladder.data, "amendment_id"),
      qtyByDoc: groupBy(qtys.data, "amendment_id"),
      delays,
    };
  }

  const orders: CapacityOrder[] = [];
  for (const so of data.soIds) {
    const unit = data.unitBySo.get(so) ?? null;
    if (!unit || !units.includes(unit)) continue;
    const doc = data.docBySo.get(so);
    if (!doc) continue;
    const { sew } = ladderMilestones(data.ladderByDoc.get(doc) ?? [], so, { ...ctx, delays: data.delays, owners: new Map() });
    if (!sew) continue;
    const qty = (data.qtyByDoc.get(doc) ?? []).reduce((s, q) => s + num(q.po_qty), 0);
    orders.push({ key: so, unitId: unit, qty, start: windowStart(sew.end, sew.days, ctx.holidays), end: sew.end });
  }
  const res = capacityLoad(capLines, orders, ctx.holidays);
  return { flags: res.flags, capacityByUnit: res.capacityByUnit, lines };
}

// ---------------------------------------------------------------------------
// One order
// ---------------------------------------------------------------------------

export async function loadTaHubOrder(amendmentId: string): Promise<HubOrder> {
  const sb = await createClient();
  const today = tirupurToday();
  const notes: string[] = [];

  // Round 1 — the document, permissions, holidays.
  const [canView, canEdit, headRes, holidays] = await Promise.all([
    can("orders", "view"),
    can("orders", "edit"),
    sb
      .from("garment_order_amendments")
      .select("id, code, sales_order_id, delivery_date, is_draft, customer:customers!customer_id(name)")
      .eq("id", amendmentId)
      .maybeSingle(),
    readHolidays(sb, notes),
  ]);
  if (!canView) throw new Error("You do not have permission to view order T&A.");
  fail("The order", headRes.error);
  const head = headRes.data as Row | null;
  if (!head) throw new Error("That order no longer exists.");
  const so = str(head.sales_order_id);
  if (!so) throw new Error("This order has no RE Number yet, so it has no T&A.");

  // Round 2 — everything keyed by the document or the order, side by side.
  const [soRes, qtyRes, styleRes, ladderRes, apprRes, officeRes, delays, bomRes, stylePrRes] = await Promise.all([
    sb.from("sales_orders").select("id, order_number, location_id, location:locations!location_id(name)").eq("id", so).maybeSingle(),
    sb.from("garment_order_amendment_quantities").select("po_qty, delivery_date, earlier_shipment_date").eq("amendment_id", amendmentId),
    sb.from("garment_order_amendment_styles").select("sno, style_ref_no, style_description").eq("amendment_id", amendmentId).order("sno"),
    sb.from("garment_order_amendment_ta_activities").select(LADDER_SELECT).eq("amendment_id", amendmentId),
    sb.from("garment_order_amendment_ta_approvals").select(APPROVAL_SELECT).eq("amendment_id", amendmentId),
    sb.from("order_work_flow_milestones").select(OFFICE_SELECT).eq("sales_order_id", so),
    readDelays(sb, [so], notes),
    sb.from("order_fabric_boms").select("id").eq("garment_order_id", amendmentId),
    sb
      .from("garment_order_amendment_style_processes")
      .select("sno, process:processes!process_id(name)")
      .eq("amendment_id", amendmentId)
      .order("sno"),
  ]);
  fail("The RE", soRes.error);
  fail("Order quantities", qtyRes.error);
  fail("Order styles", styleRes.error);
  fail("T&A ladder", ladderRes.error);
  fail("Buyer approvals", apprRes.error);
  fail("Work Flow milestones", officeRes.error);
  fail("Fabric BOMs", bomRes.error);
  fail("Garment processes", stylePrRes.error);

  const soRow = (soRes.data ?? {}) as Row;
  const unitId = str(soRow.location_id);
  const ladderRows = (ladderRes.data ?? []) as unknown as Row[];
  const bomIds = ((bomRes.data ?? []) as Row[]).map((b) => String(b.id));

  // Round 3 — the derived trackers, the fabric route, owners and capacity.
  const ctxBase = { today, holidays };
  const [fabric, trim, fabricPr, owners, cap] = await Promise.all([
    import("@/lib/orders/fabric-ta/service").then((m) => m.getFabricTa({ salesOrderId: so })).catch((e: unknown) => {
      notes.push(`Fabric T&A could not be read: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }),
    import("@/lib/orders/trim-ta/service").then((m) => m.getTrimTa({ salesOrderId: so })).catch((e: unknown) => {
      notes.push(`Trim T&A could not be read: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }),
    bomIds.length
      ? sb.from("order_fabric_bom_processes").select("bom_id, sno, process:processes!process_id(name)").in("bom_id", bomIds).order("sno")
      : Promise.resolve({ data: [] as Row[], error: null }),
    staffNames(ladderRows.map((r) => str(r.assigned_staff_id))),
    readCapacity(sb, unitId ? [unitId] : [], ctxBase, notes),
  ]);
  fail("Fabric process route", fabricPr.error);

  const ctx: Ctx = { today, holidays, delays, owners };

  const office = officeMilestones((officeRes.data ?? []) as Row[], so, ctx);
  const ladder = ladderMilestones(ladderRows, so, ctx);
  const approvals = approvalMilestones((apprRes.data ?? []) as unknown as Row[], so, ctx);

  // SEW carries the capacity flag.
  const flag = cap.flags.get(so) ?? null;
  if (flag) {
    for (const m of ladder.milestones) {
      const row = ladderRows.find((r) => String(r.row_uid) === m.key);
      if (str(one(row?.activity as Row | Row[] | null)?.short_name) === SEW && !m.actual) m.capacity = flag;
    }
  }

  // Fabric 6–11 — the tab's own grouped ladder, projected as one chain.
  const fabricRows: HubMilestone[] = [];
  const fOrder = fabric?.orders.find((o) => o.salesOrderId === so) ?? null;
  if (fOrder) {
    const items = fOrder.ladder.map((l) => {
      const d = delayOf(ctx, so, "fabric", l.code);
      const actual = l.status === "COMPLETED" ? l.actualDate : null;
      return { l, d, actual, bypassed: l.status === "BYPASSED" };
    });
    const proj = projectChain(
      items.map((x) => ({ planned: x.l.target, actual: x.actual, revised: x.d?.revised ?? null, bypassed: x.bypassed })),
      today,
      holidays,
    );
    items.forEach((x, i) =>
      fabricRows.push(
        milestone(
          {
            source: "fabric",
            key: x.l.code,
            rowId: null,
            label: `${x.l.number}. ${x.l.label}`,
            detail: x.l.total
              ? `${x.l.done} of ${x.l.total} in${x.l.waitingOn.length ? ` · waiting on ${x.l.waitingOn.slice(0, 3).join(", ")}${x.l.waitingOn.length > 3 ? "…" : ""}` : ""}`
              : (x.l.targetNote ?? null),
            planned: x.l.target,
            actual: x.actual,
            owner: null,
            href: "/orders/fabric-bom",
            canComplete: false,
          },
          x.d,
          proj[i].expected,
          ctx,
          x.bypassed,
        ),
      ),
    );
  } else if (fabric) {
    notes.push("Fabric T&A starts once the order has a recorded Fabric BOM.");
  }

  // Trims 12–17 — class-wise, each class its own chain.
  const trimRows: HubMilestone[] = [];
  const tOrder = trim?.orders.find((o) => o.salesOrderId === so) ?? null;
  if (tOrder) {
    const byClass = summariseByClass(tOrder.materials);
    for (const cls of ["SEWING", "PACKING"] as const) {
      const steps = byClass[cls];
      const items = steps.map((s) => {
        const d = delayOf(ctx, so, "trim", s.code);
        const actual = s.status === "COMPLETED" ? s.actualDate : null;
        return { s, d, actual, bypassed: s.status === "BYPASSED" };
      });
      const proj = projectChain(
        items.map((x) => ({ planned: x.s.target, actual: x.actual, revised: x.d?.revised ?? null, bypassed: x.bypassed })),
        today,
        holidays,
      );
      items.forEach((x, i) =>
        trimRows.push(
          milestone(
            {
              source: "trim",
              key: x.s.code,
              rowId: null,
              label: `${x.s.number}. ${x.s.label}`,
              detail: x.s.totalCount
                ? `${x.s.doneCount} of ${x.s.totalCount} items${x.s.openItems.length ? ` · open: ${x.s.openItems.slice(0, 3).join(", ")}${x.s.openItems.length > 3 ? "…" : ""}` : ""}`
                : null,
              planned: x.s.target,
              actual: x.actual,
              owner: null,
              href: "/orders/material-bom",
              canComplete: false,
            },
            x.d,
            proj[i].expected,
            ctx,
            x.bypassed,
          ),
        ),
      );
    }
  } else if (trim) {
    notes.push("Trim T&A starts once the order has a recorded Material BOM.");
  }

  // Header.
  const qtyRows = (qtyRes.data ?? []) as Row[];
  const orderQty = qtyRows.length ? qtyRows.reduce((s, q) => s + num(q.po_qty), 0) : null;
  const earlier = qtyRows.map((q) => str(q.earlier_shipment_date)).filter((d): d is string => !!d).sort()[0] ?? null;
  const lineDelivery = qtyRows.map((q) => str(q.delivery_date)).filter((d): d is string => !!d).sort()[0] ?? null;
  const deliveryDate = lineDelivery ?? str(head.delivery_date);
  const anchor = earlier ?? deliveryDate;
  const route: string[] = [];
  const pushRoute = (n: string | null) => {
    if (n && !route.includes(n)) route.push(n);
  };
  for (const p of (fabricPr.data ?? []) as Row[]) pushRoute(str(one(p.process as Row | Row[] | null)?.name));
  for (const p of (stylePrRes.data ?? []) as Row[]) pushRoute(str(one(p.process as Row | Row[] | null)?.name));
  if (ladderRows.length) {
    pushRoute("SEWING");
    pushRoute("PACKING");
  }

  return {
    head: {
      salesOrderId: so,
      amendmentId,
      reNo: str(soRow.order_number),
      amendmentCode: str(head.code),
      buyer: str(one(head.customer as Row | Row[] | null)?.name),
      styles: ((styleRes.data ?? []) as Row[])
        .map((s) => [str(s.style_ref_no), str(s.style_description)].filter(Boolean).join(" · "))
        .filter(Boolean),
      orderQty,
      deliveryDate,
      anchorNote: earlier ? "earliest shipment" : deliveryDate ? "delivery" : null,
      startDate: ladder.start,
      leadDays: ladder.start && anchor ? workingDaysAfter(ladder.start, anchor, holidays) : null,
      route,
      unitName: str(one(soRow.location as Row | Row[] | null)?.name),
      unitCapacity: unitId ? (cap.capacityByUnit.get(unitId) ?? null) : null,
    },
    milestones: [...office, ...ladder.milestones, ...approvals, ...fabricRows, ...trimRows],
    notes: [...new Set(notes)],
    canEdit,
    today,
  };
}

// ---------------------------------------------------------------------------
// Every open order
// ---------------------------------------------------------------------------

export async function listTaHub(): Promise<HubList> {
  const sb = await createClient();
  const today = tirupurToday();
  const notes: string[] = [];

  const [canEditLines, docsRes, holidays] = await Promise.all([
    can("production", "edit"),
    fetchAll<Row>((a, b) =>
      sb.from("garment_order_amendments").select("id, sales_order_id").not("sales_order_id", "is", null).order("id").range(a, b),
    ),
    readHolidays(sb, notes),
  ]);
  fail("Order documents", docsRes.error);
  const allSo = [...new Set(docsRes.data!.map((r) => String(r.sales_order_id)))];
  const empty: HubList = { rows: [], today, tiles: { dueToday: 0, overdue: 0, delayed: 0, capacity: 0 }, lines: [], canEditLines, notes };
  if (!allSo.length) return empty;

  const [current, soRes] = await Promise.all([
    currentAmendmentsBySalesOrder(sb, allSo),
    inChunks(allSo, (c) => sb.from("sales_orders").select("id, order_number, location_id, status, created_at").in("id", c)),
  ]);
  fail("Orders", soRes.error);
  const soById = new Map(soRes.data.map((r) => [String(r.id), r]));
  const CLOSED = new Set(["shipped", "delivered", "closed", "cancelled"]);
  const live = [...current.entries()].filter(([so, a]) => {
    const s = soById.get(so);
    return !a.isDraft && s && !CLOSED.has(String(s.status ?? ""));
  });
  if (!live.length) return empty;
  const soIds = live.map(([so]) => so);
  const docIds = live.map(([, a]) => a.id);

  const [heads, qtys, styles, ladder, appr, office, delays] = await Promise.all([
    inChunks(docIds, (c) =>
      sb
        .from("garment_order_amendments")
        .select("id, delivery_date, created_at, created_by, customer:customers!customer_id(name)")
        .in("id", c),
    ),
    inChunks(docIds, (c) =>
      sb.from("garment_order_amendment_quantities").select("amendment_id, po_qty, delivery_date").in("amendment_id", c),
    ),
    inChunks(docIds, (c) => sb.from("garment_order_amendment_styles").select("amendment_id, sno, style_ref_no").in("amendment_id", c)),
    inChunks(docIds, (c) => sb.from("garment_order_amendment_ta_activities").select(LADDER_SELECT).in("amendment_id", c)),
    inChunks(docIds, (c) => sb.from("garment_order_amendment_ta_approvals").select(APPROVAL_SELECT).in("amendment_id", c)),
    inChunks(soIds, (c) => sb.from("order_work_flow_milestones").select(OFFICE_SELECT).in("sales_order_id", c)),
    readDelays(sb, soIds, notes),
  ]);
  fail("Order headers", heads.error);
  fail("Order quantities", qtys.error);
  fail("Order styles", styles.error);
  fail("T&A ladders", ladder.error);
  fail("Buyer approvals", appr.error);
  fail("Work Flow milestones", office.error);

  const headById = new Map(heads.data.map((r) => [String(r.id), r]));
  const qtyByDoc = groupBy(qtys.data, "amendment_id");
  const styleByDoc = groupBy(styles.data, "amendment_id");
  const ladderByDoc = groupBy(ladder.data, "amendment_id");
  const apprByDoc = groupBy(appr.data, "amendment_id");
  const officeBySo = groupBy(office.data, "sales_order_id");
  const unitBySo = new Map(soIds.map((so) => [so, str(soById.get(so)?.location_id)]));
  const docBySo = new Map(live.map(([so, a]) => [so, a.id]));

  const cap = await readCapacity(
    sb,
    [...new Set([...unitBySo.values()].filter((u): u is string => !!u))],
    { today, holidays },
    notes,
    { soIds, unitBySo, docBySo, ladderByDoc, qtyByDoc, delays },
  );

  const ctx: Ctx = { today, holidays, delays, owners: new Map() };
  const tiles = { dueToday: 0, overdue: 0, delayed: 0, capacity: 0 };

  const rows: HubListRow[] = live.map(([so, a]) => {
    const head = headById.get(a.id) ?? {};
    const soRow = soById.get(so) ?? {};
    const ms = [
      ...officeMilestones(officeBySo.get(so) ?? [], so, ctx),
      ...ladderMilestones(ladderByDoc.get(a.id) ?? [], so, ctx).milestones,
      ...approvalMilestones(apprByDoc.get(a.id) ?? [], so, ctx),
    ];
    const overdue = ms.filter((m) => m.state === "overdue").length;
    const dueToday = ms.filter((m) => m.state === "due_today").length;
    const delayed = ms.filter((m) => m.state === "delayed").length;
    const open = ms
      .filter((m) => !m.actual && m.state !== "bypassed" && m.expected)
      .sort((x, y) => (x.expected ?? "").localeCompare(y.expected ?? ""));
    const qtyRows = qtyByDoc.get(a.id) ?? [];
    const lineDates = qtyRows.map((q) => str(q.delivery_date)).filter((d): d is string => !!d).sort();
    const flag = cap.flags.get(so) ?? null;
    if (overdue) tiles.overdue++;
    if (dueToday) tiles.dueToday++;
    if (delayed) tiles.delayed++;
    if (flag) tiles.capacity++;
    return {
      salesOrderId: so,
      amendmentId: a.id,
      reNo: str(soRow.order_number),
      buyer: str(one(head.customer as Row | Row[] | null)?.name),
      styles: (styleByDoc.get(a.id) ?? [])
        .sort((x, y) => num(x.sno) - num(y.sno))
        .map((s) => str(s.style_ref_no))
        .filter(Boolean)
        .join(", "),
      orderQty: qtyRows.length ? qtyRows.reduce((s, q) => s + num(q.po_qty), 0) : null,
      deliveryDate: lineDates[0] ?? str(head.delivery_date),
      next: open[0] ? { label: open[0].label, date: open[0].expected! } : null,
      overdue,
      dueToday,
      delayed,
      capacityPct: flag ? flag.peakPct : null,
      created_at: str(head.created_at) ?? str(soRow.created_at),
      created_by: str(head.created_by),
    };
  });

  // Listings in ENTRY order (STANDING): oldest RE first.
  rows.sort((x, y) => (x.created_at ?? "").localeCompare(y.created_at ?? ""));
  return { rows: await withCreators(rows), today, tiles, lines: cap.lines, canEditLines, notes };
}
