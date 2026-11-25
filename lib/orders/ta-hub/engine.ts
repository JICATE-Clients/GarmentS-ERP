/**
 * The T&A Hub's arithmetic — pure, client-safe, vectored by
 * `scripts/check-ta-hub.mts`.
 *
 * Two questions, and nothing else:
 *
 * 1. **Projection.** A milestone marked Delayed carries a revised date. The
 *    milestones AFTER it in the same chain cannot keep their planned dates, so
 *    each one is pushed by the same number of WORKING days the chain is now
 *    late (user 2026-11-25: "Delayed asks for a revised date + reason; later
 *    milestones shift"). The planned date is never rewritten — `expected` is a
 *    reading, `planned` is the plan. A done-early step does not pull later
 *    steps forward: the floor does not start sewing early because a PO went
 *    out a day ahead.
 *
 * 2. **Capacity.** Each unit's daily sewing capacity is Σ `pcs_per_day` of its
 *    active sewing lines (0938). Every open order's sewing window spreads its
 *    quantity evenly over the window's working days; a day loaded past the
 *    unit's capacity is OVERBOOKED, and every order sewing on that day is
 *    flagged. A unit with no figures never alerts — "not set" is said, not
 *    guessed.
 *
 * Working days are the house rule (`lib/ta/schedule.ts`): Sunday off, plus
 * the holiday set the caller passes.
 */
import { addWorkingDays, isRefusal, isWorkingDay, subtractWorkingDays } from "@/lib/ta/schedule";
import { addDays } from "@/lib/calendar";

export type HubSource = "office" | "order" | "approval" | "fabric" | "trim";

export const HUB_SOURCES: readonly HubSource[] = ["office", "order", "approval", "fabric", "trim"];

export const HUB_SOURCE_LABEL: Record<HubSource, string> = {
  office: "Office",
  order: "Order & production",
  approval: "Buyer approvals",
  fabric: "Fabric",
  trim: "Trims",
};

export type DelayReason = "internal_staff" | "buyer_delay" | "material_supplier" | "capacity";

export const DELAY_REASONS: readonly DelayReason[] = ["internal_staff", "buyer_delay", "material_supplier", "capacity"];

export const DELAY_REASON_LABEL: Record<DelayReason, string> = {
  internal_staff: "Staff / internal",
  buyer_delay: "Buyer",
  material_supplier: "Material supplier",
  capacity: "Line capacity",
};

export type HubState = "done" | "done_late" | "delayed" | "overdue" | "due_today" | "upcoming" | "pending" | "bypassed";

export const HUB_STATE_LABEL: Record<HubState, string> = {
  done: "Done",
  done_late: "Done late",
  delayed: "Delayed",
  overdue: "Overdue",
  due_today: "Due today",
  upcoming: "Upcoming",
  pending: "Pending",
  bypassed: "Not needed",
};

/** How far ahead "upcoming" looks — the TA Worklist's own horizon. */
export const UPCOMING_DAYS = 7;

/** Bounded walks: two milestones of one order are never years apart. */
const MAX_WALK = 800;

/** Working days from `a` to `b` (0 when b ≤ a). */
export function workingDaysAfter(a: string, b: string, holidays?: ReadonlySet<string>): number {
  if (!a || !b || b <= a) return 0;
  let n = 0;
  let cur = a;
  for (let i = 0; cur < b && i < MAX_WALK; i++) {
    cur = addDays(cur, 1);
    if (isWorkingDay(cur, holidays)) n++;
  }
  return n;
}

/** One milestone of a chain, as much as the projection needs. */
export interface ChainItem {
  /** The PLANNED completion date. */
  planned: string | null;
  actual: string | null;
  revised: string | null;
  /** Not needed on this order — skipped, carries the shift through untouched. */
  bypassed?: boolean;
}

export interface Projected {
  expected: string | null;
  /** Working days this item is behind its plan (never negative). */
  slip: number;
}

/**
 * Walk a chain in EXECUTION order and say when each step will now finish.
 *
 * - Done → its actual date. The chain's slip becomes how late it finished.
 * - Revised → the revised date. The slip becomes revised − planned.
 * - Open and already past → today (a step not done cannot finish yesterday);
 *   the slip becomes today − planned.
 * - Otherwise → planned + the slip carried from upstream.
 *
 * The slip is RESET by each step, never summed: a step that recovered (done on
 * time after an upstream delay) brings the chain back to plan.
 */
export function projectChain(items: readonly ChainItem[], today: string, holidays?: ReadonlySet<string>): Projected[] {
  let slip = 0;
  return items.map((it) => {
    if (it.bypassed) return { expected: null, slip: 0 };
    if (it.actual) {
      slip = it.planned ? workingDaysAfter(it.planned, it.actual, holidays) : slip;
      return { expected: it.actual, slip };
    }
    if (it.revised) {
      slip = it.planned ? workingDaysAfter(it.planned, it.revised, holidays) : slip;
      const expected = it.revised < today ? today : it.revised;
      if (it.planned && expected !== it.revised) slip = workingDaysAfter(it.planned, expected, holidays);
      return { expected, slip };
    }
    if (!it.planned) return { expected: null, slip };
    let expected = it.planned;
    if (slip > 0) {
      const pushed = addWorkingDays(it.planned, slip, holidays);
      if (!isRefusal(pushed)) expected = pushed;
    }
    if (expected < today) {
      expected = today;
      slip = workingDaysAfter(it.planned, today, holidays);
    }
    return { expected, slip: it.planned ? workingDaysAfter(it.planned, expected, holidays) : slip };
  });
}

/** What the row's status pill says. */
export function hubState(
  it: { planned: string | null; actual: string | null; revised: string | null; bypassed?: boolean },
  today: string,
): HubState {
  if (it.bypassed) return "bypassed";
  if (it.actual) return it.planned && it.actual > it.planned ? "done_late" : "done";
  const due = it.revised ?? it.planned;
  if (!due) return "pending";
  if (due < today) return "overdue";
  if (it.revised) return "delayed";
  if (due === today) return "due_today";
  if (due <= addDays(today, UPCOMING_DAYS)) return "upcoming";
  return "pending";
}

// ---------------------------------------------------------------------------
// Capacity
// ---------------------------------------------------------------------------

export interface CapacityLine {
  unitId: string | null;
  pcsPerDay: number | null;
}

export interface CapacityOrder {
  key: string;
  unitId: string | null;
  qty: number;
  /** First and last working day of the sewing window (inclusive). */
  start: string;
  end: string;
}

export interface CapacityFlag {
  /** Worst day's load as % of the unit's capacity (rounded). */
  peakPct: number;
  /** Overbooked working days inside this order's window, oldest first. */
  days: string[];
  /** The unit's daily capacity the figure was judged against. */
  capacity: number;
}

export interface CapacityResult {
  /** Per order key — present only for an order sewing on an overbooked day. */
  flags: Map<string, CapacityFlag>;
  /** Per unit: its daily capacity, or null when no line carries a figure. */
  capacityByUnit: Map<string, number | null>;
}

const unitKey = (u: string | null) => u ?? "";

/** The working days of [start, end], bounded. */
export function workingDaysIn(start: string, end: string, holidays?: ReadonlySet<string>): string[] {
  const out: string[] = [];
  if (!start || !end || end < start) return out;
  let cur = start;
  for (let i = 0; cur <= end && i < MAX_WALK; i++) {
    if (isWorkingDay(cur, holidays)) out.push(cur);
    cur = addDays(cur, 1);
  }
  return out;
}

export function capacityLoad(
  lines: readonly CapacityLine[],
  orders: readonly CapacityOrder[],
  holidays?: ReadonlySet<string>,
): CapacityResult {
  const capacityByUnit = new Map<string, number | null>();
  for (const l of lines) {
    const k = unitKey(l.unitId);
    const pcs = l.pcsPerDay != null && Number.isFinite(l.pcsPerDay) && l.pcsPerDay > 0 ? l.pcsPerDay : 0;
    capacityByUnit.set(k, (capacityByUnit.get(k) ?? 0) + pcs);
  }
  for (const [k, v] of capacityByUnit) if (!v) capacityByUnit.set(k, null);

  // Load per unit per day.
  const load = new Map<string, Map<string, number>>();
  const daysOf = new Map<string, string[]>();
  for (const o of orders) {
    if (!(o.qty > 0)) continue;
    const days = workingDaysIn(o.start, o.end, holidays);
    if (!days.length) continue;
    daysOf.set(o.key, days);
    const perDay = o.qty / days.length;
    const k = unitKey(o.unitId);
    let m = load.get(k);
    if (!m) load.set(k, (m = new Map()));
    for (const d of days) m.set(d, (m.get(d) ?? 0) + perDay);
  }

  const flags = new Map<string, CapacityFlag>();
  for (const o of orders) {
    const days = daysOf.get(o.key);
    if (!days) continue;
    const k = unitKey(o.unitId);
    const cap = capacityByUnit.get(k);
    if (!cap) continue; // not set → never alerts
    const m = load.get(k)!;
    let peak = 0;
    const over: string[] = [];
    for (const d of days) {
      const l = m.get(d) ?? 0;
      if (l > peak) peak = l;
      if (l > cap + 1e-9) over.push(d);
    }
    if (over.length) flags.set(o.key, { peakPct: Math.round((peak / cap) * 100), days: over, capacity: cap });
  }
  return { flags, capacityByUnit };
}

/** The sewing window's first working day, from its last day and its length. */
export function windowStart(end: string, days: number | null, holidays?: ReadonlySet<string>): string {
  if (days == null || !Number.isFinite(days) || days <= 1) return end;
  const s = subtractWorkingDays(end, Math.round(days) - 1, holidays);
  return isRefusal(s) ? end : s;
}
