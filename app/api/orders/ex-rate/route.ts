import { NextResponse } from "next/server";
import { getInrRate } from "@/lib/ai/fx";
import { can } from "@/lib/auth/server";
import { getQuoteExchangeRate } from "@/lib/sales/sample-costing/service";

/**
 * GET /api/orders/ex-rate?currency=USD — the rate Order Entry ▸ Prices fills in.
 * The company's own Quotes / Orders rate when the master has one, else today's live rate.
 * A route and not a server action: Next drops an action still in flight when the URL changes,
 * which is what opening an order from a link does.
 */
export async function GET(req: Request) {
  if (!(await can("orders", "view"))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const currency = (new URL(req.url).searchParams.get("currency") ?? "").trim().toUpperCase();
  const own = await getQuoteExchangeRate(currency, null).catch(() => null);
  const rate = own?.rate ?? (await getInrRate(currency))?.rate ?? null;
  return NextResponse.json({ rate: rate && Math.round(rate * 100) / 100 });
}
