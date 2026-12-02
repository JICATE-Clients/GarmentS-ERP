import { cn } from "@/lib/utils";

/**
 * SAMPLE / TYPED — who wrote a plan line (0955, user 2026-12-02, v2 mock-up
 * https://claude.ai/artifact/PcMB74PKTzfb4v8apxk2vC). Accessories Plan and
 * Fabric Plan rails both draw it, so the approved-sample fill's work is visible
 * on the lines rather than only in a toast.
 *
 * INERT — a span, nothing focusable: it sits inside a rail entry, which is
 * itself a button (`renderListItem`'s contract).
 */
export function SourceTag({ sample, className }: { sample: boolean; className?: string }) {
  return (
    <span
      title={sample ? "Filled from the approved sample" : "Entered by hand"}
      className={cn(
        "inline-flex shrink-0 items-center rounded-[4px] px-1 text-[9px] font-semibold uppercase leading-[14px] tracking-wide",
        sample ? "bg-primary/10 text-primary" : "bg-surface-muted text-muted-foreground",
        className,
      )}
    >
      {sample ? "Sample" : "Typed"}
    </span>
  );
}
