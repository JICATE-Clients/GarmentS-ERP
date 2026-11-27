import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { monthLabel, shiftMonth } from "@/lib/ai/month";

/** ‹ November 2026 › — the AI usage pages' month picker. No › on the current month. */
export function MonthSwitch({ month, href, isCurrent }: { month: string; href: string; isCurrent: boolean }) {
  const step = "inline-flex h-8 w-8 items-center justify-center rounded-control border bg-card text-muted-foreground hover:bg-muted hover:text-foreground";
  return (
    <div className="flex items-center gap-2">
      <Link className={step} href={`${href}?month=${shiftMonth(month, -1)}`} aria-label="Previous month">
        <ChevronLeft className="h-4 w-4" />
      </Link>
      <span className="min-w-[8.5rem] text-center text-sm font-semibold">{monthLabel(month)}</span>
      {isCurrent ? (
        <span className={`${step} pointer-events-none opacity-40`} aria-hidden>
          <ChevronRight className="h-4 w-4" />
        </span>
      ) : (
        <Link className={step} href={`${href}?month=${shiftMonth(month, 1)}`} aria-label="Next month">
          <ChevronRight className="h-4 w-4" />
        </Link>
      )}
    </div>
  );
}
