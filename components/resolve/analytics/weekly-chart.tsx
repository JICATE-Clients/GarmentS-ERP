"use client";

import { useState } from "react";
import { HUE } from "./colour-cards";

const NEW = "#257de0";
const FIXED = "#e2611c";

/** A round gridline step that gives at most four lines above zero. */
function stepFor(max: number): number {
  for (let unit = 1; ; unit *= 10) {
    for (const n of [1, 2, 5]) if (n * unit * 4 >= max) return n * unit;
  }
}

/**
 * New vs fixed, by week. The pointed-at week is read out in the line ABOVE the
 * plot: the old floating tooltip covered the legend (user 2026-12-03).
 */
export function WeeklyChart({ weeks }: { weeks: { label: string; created: number; fixed: number }[] }) {
  const [at, setAt] = useState<number | null>(null);
  const created = weeks.reduce((n, w) => n + w.created, 0);
  const fixed = weeks.reduce((n, w) => n + w.fixed, 0);
  const empty = created + fixed === 0;
  const peak = Math.max(1, ...weeks.flatMap((w) => [w.created, w.fixed]));
  const step = stepFor(peak);
  const top = Math.ceil(peak / step) * step;
  const ticks = empty ? [0] : Array.from({ length: top / step + 1 }, (_, i) => i * step);
  const say = (w: (typeof weeks)[number]) => `Week of ${w.label}: ${w.created} new, ${w.fixed} fixed`;
  const held = at == null ? undefined : weeks[at];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[13px]">
        <span className="font-semibold tabular-nums">{held ? say(held) : `${created} new, ${fixed} fixed`}</span>
        <span className="flex gap-3.5 text-muted-foreground">
          {[
            { label: "New", fill: NEW },
            { label: "Fixed", fill: FIXED },
          ].map((s) => (
            <span key={s.label} className="flex items-center gap-1.5">
              <i className="size-2.5 rounded-[3px]" style={{ background: s.fill }} />
              {s.label}
            </span>
          ))}
        </span>
      </div>

      <div className="relative pl-7">
        <div aria-hidden className="absolute inset-x-0 top-2 h-40 text-[11px] text-muted-foreground tabular-nums">
          {ticks.map((t) => (
            <div key={t} className="absolute inset-x-0 flex h-0 items-center gap-2" style={{ bottom: `${(t / top) * 100}%` }}>
              <span className="w-5 text-right">{t}</span>
              <span className="h-px flex-1 bg-border" />
            </div>
          ))}
        </div>
        <div className="relative flex" onMouseLeave={() => setAt(null)}>
          {weeks.map((w, i) => (
            <button
              key={w.label}
              type="button"
              aria-label={say(w)}
              onMouseEnter={() => setAt(i)}
              onFocus={() => setAt(i)}
              onBlur={() => setAt(null)}
              onClick={() => setAt(i)}
              className="min-w-0 flex-1 rounded-lg pt-2 hover:bg-[#1d66cf]/15 focus-visible:bg-[#1d66cf]/15"
            >
              <span className="flex h-40 items-end justify-center gap-0.5">
                <i className="w-[34%] max-w-5 rounded-t-[4px]" style={{ height: `${(w.created / top) * 100}%`, background: NEW }} />
                <i className="w-[34%] max-w-5 rounded-t-[4px]" style={{ height: `${(w.fixed / top) * 100}%`, background: FIXED }} />
              </span>
              {/* Twelve dates do not fit across a phone: every second one, the latest always. */}
              <span
                className={`flex justify-center whitespace-nowrap py-1.5 text-[11px] tabular-nums ${
                  (weeks.length - 1 - i) % 2 ? "max-sm:invisible" : ""
                }`}
              >
                {w.label}
              </span>
            </button>
          ))}
        </div>
        {empty && (
          <p className="pointer-events-none absolute inset-x-0 top-16 flex justify-center pl-7">
            <span className="rounded-lg px-4 py-2.5 text-sm font-semibold text-white" style={{ background: HUE.blue }}>
              No repairs reported in this period
            </span>
          </p>
        )}
      </div>
    </div>
  );
}
