"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

/**
 * HOME IS LIVE (user 2026-11-20: "build it in realtime"). Any insert, update or delete
 * on a table a Home card reads schedules ONE debounced `router.refresh()` — a PO
 * approved, a GRN posted, an order booked shows up on every open dashboard within a
 * couple of seconds, without a reload.
 *
 * Realtime only delivers a table that is in the `supabase_realtime` publication, and
 * RLS is applied per subscriber, so this can never show a row the viewer may not read.
 * The business tables join the publication in migration 0913; until that is applied
 * the channel subscribes and simply receives nothing for them. `notifications` is
 * already published, so anything that notifies THIS person (an approval landing on
 * them) refreshes Home today.
 *
 * Three nets under it, because a socket is not a guarantee: a one-minute re-read while
 * the tab is visible (what `AutoRefresh` did, folded in here), a refresh on returning to
 * the tab, and a refresh on reconnect — which heals whatever was missed while a laptop
 * slept. ONE CHANNEL PER MOUNT (`useId`): supabase-js hands back the same object for a
 * repeated name, and `.on()` on a subscribed channel throws (the bell's 2026-10-01
 * lesson, also in `use-live-refresh.ts`).
 */

const TABLES = [
  "purchase_orders",
  "po_line_items",
  "grns",
  "grn_line_items",
  "approval_runs",
  "sales_orders",
  "garment_order_amendments",
  "order_work_flow_milestones",
  "stock_ledger",
  "order_budgets",
  "receivables",
  "payables",
] as const;

const DEBOUNCE_MS = 1500;
const EVERY_MS = 60_000;

export function LiveSync({ userId }: { userId: string | null }) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const instance = useId().replace(/[^A-Za-z0-9]/g, "");
  const [live, setLive] = useState(false);
  const [at, setAt] = useState<string | null>(null);
  const routerRef = useRef(router);
  useEffect(() => {
    routerRef.current = router;
  }, [router]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = Date.now();
    const stamp = () => setAt(new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }));
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        // Never re-render under a caret: the swap keeps the value, but it is still a jolt.
        const a = document.activeElement;
        if (a instanceof HTMLElement && a.matches("input, select, textarea")) return;
        last = Date.now();
        routerRef.current.refresh();
        stamp();
      }, DEBOUNCE_MS);
    };

    let ch = supabase.channel(`home-live:${instance}`);
    for (const table of TABLES) ch = ch.on("postgres_changes", { event: "*", schema: "public", table }, refresh);
    if (userId) ch = ch.on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` }, refresh);
    let wasLive = false;
    ch.subscribe((s) => {
      if (s === "SUBSCRIBED") {
        setLive(true);
        if (wasLive) refresh(); // a reconnect: catch up on what the gap missed
        wasLive = true;
      } else if (s === "CHANNEL_ERROR" || s === "TIMED_OUT" || s === "CLOSED") {
        setLive(false);
      }
    });

    const tick = window.setInterval(() => {
      if (document.visibilityState === "visible" && Date.now() - last >= EVERY_MS - 1000) refresh();
    }, EVERY_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      window.clearInterval(tick);
      document.removeEventListener("visibilitychange", onVisible);
      void supabase.removeChannel(ch);
    };
  }, [supabase, instance, userId]);

  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
      <span className={cn("size-2 rounded-full", live ? "animate-pulse bg-success" : "bg-muted-foreground/40")} aria-hidden />
      {live ? "Live" : "Connecting"}
      {at && <span className="tabular-nums">· {at}</span>}
    </span>
  );
}
