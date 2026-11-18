"use client";

import Link from "next/link";
import { CheckCheck, ChevronRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { AlertItem } from "@/lib/dashboard/types";
import { toneSoft, toneText } from "./tone";
import { Icon } from "./icon";
import { TILE, tileTint } from "./tile";
import { CardFooter } from "./card-footer";
import { CardTitle } from "./card-title";

/**
 * NEEDS YOU — COUNTS AS TILES, NOT SENTENCES (user 2026-11-02, plan
 * https://claude.ai/artifact/31p9opsvkqVgRLg3c5zrwy: "visual rather than text").
 *
 * Each alert was a sentence ("41 pre-production milestone(s) overdue") over a line of RE
 * numbers cut off by "…", so the figure to act on was buried in text. Now each alert is a
 * tile: the number large, a two-word label, the same icon and tone; the RE / PO numbers
 * that used to be clipped show in full on hover. Click opens the list it counts.
 *
 * No approvals here (user 2026-11-02, screenshot 144354: "remove it") — the strip that
 * held them was taken out and the section no longer loads them; the queue is My Approvals.
 */
export function NeedsYouCard({
  alerts,
}: {
  alerts: AlertItem[];
}) {
  // The badge counts the ITEMS waiting, the figure the rows add up to.
  const total = alerts.reduce((n, a) => n + (a.count ?? 0), 0);

  return (
    // A RED GROUND WHILE ANYTHING WAITS (bento plan A, user 2026-11-18): this is the one card
    // that asks for work, so it is the one that looks different. All clear → a plain tile.
    <Card className={cn(TILE, "flex min-w-0 flex-col gap-2.5 overflow-hidden px-4 pb-3.5 pt-3", alerts.length > 0 && tileTint.danger)}>
      <div className="flex items-center justify-between gap-2">
        <CardTitle title="What waits on me?" subtitle="Click a row to open its list" icon="bell" tone="danger" />
        {total > 0 && (
          <span className="shrink-0 rounded-full bg-surface px-2 text-[11px] font-bold tabular-nums text-danger">
            {total} items
          </span>
        )}
      </div>

      {alerts.length === 0 ? (
        <AllClear title="Nothing needs attention" />
      ) : (
        // ROWS, NOT RINGS (bento plan A, user 2026-11-18). A ring's label was cut to
        // "Pre-productio…" and its arc was a share nobody acts on; a row says the whole label
        // and puts the number where the eye ends — the right edge. Biggest pile first.
        <ul className="grid min-h-0 flex-1 content-start gap-1.5 overflow-y-auto">
          {[...alerts]
            .sort((x, y) => (y.count ?? 0) - (x.count ?? 0))
            .map((a) => (
              <AlertRow key={a.key} a={a} />
            ))}
        </ul>
      )}

      {alerts.length > 0 && (
        <CardFooter
          facts={[
            { label: "Urgent", value: String(alerts.filter((a) => a.tone === "danger").reduce((n, a) => n + (a.count ?? 0), 0)), tone: "danger" },
            { label: "Watch", value: String(alerts.filter((a) => a.tone !== "danger").reduce((n, a) => n + (a.count ?? 0), 0)), tone: "warning" },
          ]}
        />
      )}
    </Card>
  );
}

function AllClear({ title }: { title: string }) {
  return (
    <p className="flex items-center gap-2.5 py-1 text-[13px] text-muted-foreground">
      <span className="grid size-7 place-items-center rounded-lg bg-success-soft text-success">
        <CheckCheck className="size-4" />
      </span>
      {title}
    </p>
  );
}

/** One alert: its icon, the whole label, the count at the right. The RE / PO numbers on hover. */
function AlertRow({ a }: { a: AlertItem }) {
  const num = a.count != null ? `${a.count}${a.countPlus ? "+" : ""}` : "•";
  const inner = (
    <>
      <span className={cn("grid size-7 shrink-0 place-items-center rounded-[9px]", toneSoft[a.tone])} aria-hidden>
        <Icon name={a.icon} className="size-[15px]" />
      </span>
      <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-foreground">{a.label ?? a.title}</span>
      <span className={cn("shrink-0 text-[17px] font-bold leading-none tabular-nums", toneText[a.tone])}>{num}</span>
      {a.href && <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
    </>
  );
  const cls = "flex w-full items-center gap-2.5 rounded-[12px] bg-surface px-2.5 py-1.5";
  return (
    <li className="min-w-0">
      <Tooltip label={a.body} touch className="flex w-full">
        {a.href ? (
          <Link
            href={a.href}
            aria-label={`${a.title}. ${a.body}`}
            className={cn(cls, "transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
          >
            {inner}
          </Link>
        ) : (
          <div aria-label={`${a.title}. ${a.body}`} className={cls}>
            {inner}
          </div>
        )}
      </Tooltip>
    </li>
  );
}
