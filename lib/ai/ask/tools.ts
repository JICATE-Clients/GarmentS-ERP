import "server-only";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import * as z from "zod/v4";
import {
  countOrders,
  findOrders,
  freeCapacity,
  getOrder,
  lateTaSteps,
  LookupError,
  ORDER_STATUSES,
  pendingApprovals,
  piecesByMonth,
  searchPurchaseOrders,
  stockOnHand,
  unitCapacity,
  type Db,
} from "./lookups";

/**
 * Ask GarmentS — the ten tools the model may call, each a thin wrapper over one
 * lookup in `./lookups.ts`. Built PER REQUEST around the caller's session client
 * (`buildAskTools(db)`), so a tool cannot reach anything that user could not open
 * themselves. Read-only; there is no tool that writes, and adding one is a design
 * change for the user, not a tool definition.
 *
 * Tool ORDER and DESCRIPTIONS are part of the cached prompt prefix: keep them
 * constant (no dates, no user data) or every chat pays full price again.
 *
 * Every tool returns JSON text. A failed lookup returns `{"error": …}` — the system
 * prompt tells the model that an error is not "nothing found".
 */

export type ToolTrace = { name: string; input: unknown; ok: boolean; note: string };

async function run<T>(
  trace: ToolTrace[],
  name: string,
  input: unknown,
  fn: () => Promise<T>,
  note: (r: T) => string,
): Promise<string> {
  try {
    const result = await fn();
    trace.push({ name, input, ok: true, note: note(result) });
    return JSON.stringify(result);
  } catch (e) {
    const msg = e instanceof LookupError ? e.message : e instanceof Error ? e.message : String(e);
    trace.push({ name, input, ok: false, note: msg.slice(0, 200) });
    return JSON.stringify({ error: `Lookup failed — ${msg}` });
  }
}

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const unitsArg = z
  .array(z.string().min(1).max(40))
  .max(10)
  .optional()
  .describe("Unit codes or names, e.g. [\"U2\"] or [\"Unit 2\"]; omit for every unit this user is allocated to");
const statusArg = z.enum(ORDER_STATUSES).optional().describe("Order status");

export function buildAskTools(db: Db, trace: ToolTrace[]) {
  return [
    betaZodTool({
      name: "find_orders",
      description:
        "Find garment orders. Matches the words against the RE No (e.g. U2/RE/26-27/2101), the buyer's PO No and the customer name. " +
        "Optional: units, status, delivery_from / delivery_to (YYYY-MM-DD). Returns the total that match and up to `limit` of them " +
        "(earliest delivery first), each with RE No, customer, unit, status, dates, pieces and value. A draft has no RE No yet.",
      inputSchema: z.object({
        units: unitsArg,
        query: z.string().max(60).optional().describe("RE No, buyer PO No or customer name (part of it is fine)"),
        status: statusArg,
        delivery_from: dateStr.optional(),
        delivery_to: dateStr.optional(),
        limit: z.number().int().min(1).max(25).optional(),
      }),
      run: (input) => run(trace, "find_orders", input, () => findOrders(db, input), (r) => `${r.shown} of ${r.total} order(s)`),
    }),
    betaZodTool({
      name: "get_order",
      description:
        "Full detail of ONE garment order by its RE No (or the buyer's PO No): header, unit, status, every style with its pieces, " +
        "the total pieces, and the T&A milestones with target / actual dates and days late. Use find_orders first if the RE No is not known.",
      inputSchema: z.object({ re_no: z.string().min(1).max(60).describe("The RE No, e.g. U2/RE/26-27/2101, or the buyer's PO No") }),
      run: (input) => run(trace, "get_order", input, () => getOrder(db, input), (r) => (r ? `${r.re_no ?? r.buyer_po}` : "not found")),
    }),
    betaZodTool({
      name: "count_orders",
      description:
        "How many garment orders, with their total pieces, split by unit and by status. Optional: units, status, delivery_from / delivery_to. " +
        "Use this for 'how many orders' questions instead of counting find_orders results.",
      inputSchema: z.object({ units: unitsArg, status: statusArg, delivery_from: dateStr.optional(), delivery_to: dateStr.optional() }),
      run: (input) => run(trace, "count_orders", input, () => countOrders(db, input), (r) => `${r.total} order(s)`),
    }),
    betaZodTool({
      name: "pieces_by_month",
      description:
        "Pieces due by delivery month, summed over every order (drafts and cancelled orders are not due), with the order count and a split by unit. " +
        "Optional: units, from_month (YYYY-MM, default this month) and months (default 6).",
      inputSchema: z.object({
        units: unitsArg,
        from_month: z.string().regex(/^\d{4}-\d{2}$/, "YYYY-MM").optional(),
        months: z.number().int().min(1).max(24).optional(),
      }),
      run: (input) => run(trace, "pieces_by_month", input, () => piecesByMonth(db, input), (r) => `${r.months.length} month(s)`),
    }),
    betaZodTool({
      name: "free_capacity",
      description:
        "Free sewing capacity per unit over a period, in PIECES: pieces per day x working days in the period (holidays excluded) " +
        "minus the pieces of orders due in it. Default period: today to the end of this month. Use its figures; do not compute them.",
      inputSchema: z.object({ units: unitsArg, from: dateStr.optional(), to: dateStr.optional() }),
      run: (input) => run(trace, "free_capacity", input, () => freeCapacity(db, input), (r) => `${r.units.length} unit(s)`),
    }),
    betaZodTool({
      name: "late_ta_steps",
      description:
        "T&A (time and action) steps past their target date with no actual date, across all live orders: the total, how many orders, " +
        "a count per unit, and the steps most late first (up to `limit`, max 50) with RE No, customer, activity and days late.",
      inputSchema: z.object({ units: unitsArg, limit: z.number().int().min(1).max(50).optional() }),
      run: (input) => run(trace, "late_ta_steps", input, () => lateTaSteps(db, input), (r) => `${r.total_steps} step(s) on ${r.orders} order(s)`),
    }),
    betaZodTool({
      name: "pending_approvals",
      description:
        "The documents waiting for THIS user's approval right now (their own approval queue): workflow, step, how long it has waited, and whether it is past its deadline.",
      inputSchema: z.object({ limit: z.number().int().min(1).max(25).optional() }),
      run: (input) => run(trace, "pending_approvals", input, () => pendingApprovals(db, input), (r) => `${r.items.length} waiting`),
    }),
    betaZodTool({
      name: "search_purchase_orders",
      description:
        "Search purchase orders by PO No, reference or vendor name. Optional: status (as stored, e.g. draft, approved), " +
        "late_only (expected date passed and not closed). Returns PO No, vendor, dates, status, net value in INR, and a late flag.",
      inputSchema: z.object({
        query: z.string().max(60).optional(),
        status: z.string().max(30).optional(),
        late_only: z.boolean().optional(),
        limit: z.number().int().min(1).max(25).optional(),
      }),
      run: (input) => run(trace, "search_purchase_orders", input, () => searchPurchaseOrders(db, input), (r) => `${r.purchase_orders.length} PO(s)`),
    }),
    betaZodTool({
      name: "stock_on_hand",
      description:
        "Current stock of items whose name or code matches the words, totalled and split by store. Quantities are in each item's stock unit.",
      inputSchema: z.object({
        item_query: z.string().min(1).max(60).describe("Item name or code, e.g. '40s cotton' or a material code"),
        limit: z.number().int().min(1).max(25).optional(),
      }),
      run: (input) => run(trace, "stock_on_hand", input, () => stockOnHand(db, input), (r) => `${r.items.length} item(s)`),
    }),
    betaZodTool({
      name: "unit_capacity",
      description:
        "Capacity of the production units in PIECES per day and working days a week (the latest active entry). " +
        "Give a quantity to get working_days_needed per unit — use that figure, do not compute it. For what is still free, use free_capacity.",
      inputSchema: z.object({
        unit: z.string().max(60).optional().describe("Unit name or code; omit for every unit"),
        quantity: z.number().int().positive().max(100_000_000).optional(),
      }),
      run: (input) => run(trace, "unit_capacity", input, () => unitCapacity(db, input), (r) => (r.available ? `${r.units.length} unit(s)` : "not set up")),
    }),
  ];
}

export const ASK_TOOL_NAMES = [
  "find_orders",
  "get_order",
  "count_orders",
  "pieces_by_month",
  "free_capacity",
  "late_ta_steps",
  "pending_approvals",
  "search_purchase_orders",
  "stock_on_hand",
  "unit_capacity",
] as const;
