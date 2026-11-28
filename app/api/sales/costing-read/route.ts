import { NextResponse, type NextRequest } from "next/server";
import { readStyleTechPack, readUploadedTechPack } from "@/lib/sales/costing-read/service";

/**
 * POST /api/sales/costing-read  { styleId, storagePath, uploaded? } — read a tech pack
 * (doc/sample/ai-costing-implementation-plan.md, Part A). `uploaded: true` = a file the
 * screen uploaded for the AI alone (`techpack/<style>/…`, 2026-11-28); otherwise one of
 * the style's own files.
 *
 * A route rather than a server action, as the buyer-PO reader's is: actions queue
 * behind one another and a read can take most of a minute, so the costing screen
 * stays usable meanwhile. `readStyleTechPack` checks `sales:edit` and reads through
 * the session client.
 */

export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  let body: { styleId?: unknown; storagePath?: unknown; uploaded?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ refused: "Send { styleId, storagePath }." }, { status: 400 });
  }
  if (typeof body.styleId !== "string" || typeof body.storagePath !== "string" || !body.styleId || !body.storagePath) {
    return NextResponse.json({ refused: "Send { styleId, storagePath }." }, { status: 400 });
  }
  const out =
    body.uploaded === true ? await readUploadedTechPack(body.styleId, body.storagePath) : await readStyleTechPack(body.styleId, body.storagePath);
  if (!out.ok) return NextResponse.json({ refused: out.error }, { status: out.status });
  return NextResponse.json({ pack: out.pack, fileName: out.fileName });
}
