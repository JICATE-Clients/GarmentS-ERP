import { NextResponse } from "next/server";

/**
 * The phone's Share sheet POSTs files here (app/manifest.ts `share_target`).
 * Normally the service worker answers first (app/sw.ts) and this never runs.
 * It runs only when no worker is controlling the page yet — a fresh install,
 * or the worker was cleared — and then the files are gone with the request:
 * the server never keeps a shared file. Say so instead of a 405.
 */
export function POST(request: Request) {
  return NextResponse.redirect(new URL("/comms/share?failed=1", request.url), 303);
}

export function GET(request: Request) {
  return NextResponse.redirect(new URL("/comms/share", request.url), 303);
}
