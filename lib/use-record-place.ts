"use client";

import { usePathname } from "next/navigation";
import { useOpenIntent } from "@/lib/use-open-intent";
import { useTabResume } from "@/lib/workspace-tabs";

/**
 * THE OPEN RECORD SURVIVES LEAVING THE SCREEN (user 2026-12-01, artifact "Keep
 * My Place Audit", option A: "what page to go, same page as show in changing
 * the tab and other module"). Twenty Orders and Sample screens held their open
 * record in local state only, so switching tab or module and coming back landed
 * on the list.
 *
 * One call does both halves the tab needs, so a screen cannot wire one and
 * forget the other:
 *
 * - `openId` — the record on screen now, or null on the list. Reported to the
 *   tab (`useTabResume`), which comes back with `?open=<id>`.
 * - `onOpen` — reopens that id (`useOpenIntent`, which strips the parameter).
 *   An id the screen no longer holds does nothing: the list stays.
 *
 * Call it ABOVE every early return (AGENTS.md "Hooks above every early return").
 *
 * NOT for a screen whose SERVER page reads `?open=` and keeps it in the address
 * (T&A Hub, Approval, Plan Approval …): `useOpenIntent` would strip the very
 * parameter the page renders from. Those call `useTabResume` alone.
 */
export function useRecordPlace(openId: string | null, onOpen: (id: string) => void): void {
  const path = usePathname();
  useOpenIntent(onOpen);
  useTabResume(path, openId ? `?open=${openId}` : null);
}
