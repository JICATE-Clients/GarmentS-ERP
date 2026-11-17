import { NextResponse, type NextRequest } from "next/server";
import { sweepAttendancePending } from "@/lib/hr/attendance-pending-sweep";
import { runJob } from "@/lib/jobs/run";

/**
 * GET /api/cron/attendance-pending — the morning tick that tells each staff
 * member about yesterday's PENDING attendance day (0852). The
 * deciding is in `sweepAttendancePending`; this is a doorbell.
 *
 * Authenticated exactly as `/api/cron/work-flow` is, and for its reasons:
 * `proxy.ts` stands down for `/api/cron/`, so the secret is checked HERE, and
 * with no `CRON_SECRET` set the route refuses everything rather than falling
 * open.
 *
 *   Authorization: Bearer <CRON_SECRET>       (what Vercel Cron sends)
 *   ?key=<CRON_SECRET>                        (for a hand-run check)
 */

/** Never prerendered, never cached — it mutates. */
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: "CRON_SECRET is not set on this deployment, so the attendance-pending sweep is refused" },
      { status: 503 },
    );
  }

  const bearer = request.headers.get("authorization");
  const key = request.nextUrl.searchParams.get("key");
  if (bearer !== `Bearer ${secret}` && key !== secret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await runJob("attendance-pending", "cron", sweepAttendancePending);
  // 200 even on error, with the error in the body — see approval-sla's route.
  return NextResponse.json({ ok: !result.error, ...result });
}
