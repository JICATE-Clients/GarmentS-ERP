import { NextResponse, type NextRequest } from "next/server";
import { can } from "@/lib/auth/server";
import { getAmendmentDocument } from "@/lib/orders/amendments/service";
import type { OrderDocumentLoad } from "@/lib/orders/amendments/order-document";

/**
 * GET /api/orders/<amendment id>/document — one garment order, whole, for the
 * Garment Order editor to open (2026-11-25). The list no longer carries every
 * order's child grids (`order-document.ts`), so opening a row reads it here.
 *
 * A GET route for the reason `../work-flow/route.ts` gives: a server action is
 * queued behind every other one, a route handler is not — opening an order
 * must never wait behind an autosave still in flight.
 *
 * The permission check rides beside the read (the reads are RLS-scoped, so
 * starting them before the answer leaks nothing; a refusal discards them).
 * `no-store`: this is a working document, never a cached one.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const allowedP = can("orders", "view");
  allowedP.catch(() => {});
  let body: OrderDocumentLoad;
  try {
    const [allowed, doc] = await Promise.all([allowedP, getAmendmentDocument(orderId)]);
    body = !allowed
      ? { ok: false, error: "Forbidden" }
      : doc
        ? { ok: true, doc }
        : { ok: false, error: "This garment order no longer exists, or you cannot see it." };
  } catch (e) {
    body = (await allowedP.catch(() => false))
      ? { ok: false, error: e instanceof Error ? e.message : String(e) }
      : { ok: false, error: "Forbidden" };
  }
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
