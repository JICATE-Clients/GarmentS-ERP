"use client";

import { useState } from "react";
import { GlassRing as Ring, type GlassRingCentre } from "@/components/orders/budget-breakdown-chart";
import { cn } from "@/lib/utils";

/**
 * THE BUDGET'S GLASS RING ON HOME (user 2026-12-03), with its list. For shares of a total only:
 * the weekly chart was tried as rings and refused the same day ("unmeaning"), so it stays bars.
 */
export function GlassRing({ centre, rows }: { centre: GlassRingCentre; rows: { label: string; color: string; count: number }[] }) {
  const [hover, setHover] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const active = hover ?? pinned;
  const pick = (k: string) => setPinned((p) => (p === k ? null : k));
  const focus = rows.find((r) => r.label === active);
  const total = rows.reduce((n, r) => n + r.count, 0);

  return (
    <div className="flex flex-1 flex-wrap content-center items-center justify-center gap-x-5 gap-y-3 border-t border-border">
      <Ring
        className="size-[9.5rem]"
        slices={rows.filter((r) => r.count > 0).map((r) => ({ key: r.label, amount: r.count, color: r.color }))}
        base={total}
        active={focus?.count ? active : null}
        onHover={setHover}
        onPick={pick}
        centre={focus ? { label: "Share", value: `${Math.round((focus.count / total) * 100)}%`, sub: `${focus.count} of ${total}`, color: focus.color } : centre}
      />
      <ul className="min-w-0 flex-[1_1_9rem] text-[14px]">
        {rows.map((r) => (
          <li
            key={r.label}
            className={cn("flex h-9 cursor-pointer items-center gap-2.5 transition-opacity", active && active !== r.label && "opacity-40")}
            onPointerEnter={(e) => e.pointerType === "mouse" && setHover(r.label)}
            onPointerLeave={() => setHover(null)}
            onClick={() => pick(r.label)}
          >
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: r.color, boxShadow: `0 0 8px ${r.color}` }} aria-hidden />
            <span className="flex-1">{r.label}</span>
            <span className="font-semibold tabular-nums">{r.count}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
