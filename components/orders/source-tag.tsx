import { cn } from "@/lib/utils";

/**
 * SAMPLE — marks a plan line the approved-sample fill wrote (0955, user 2026-12-02, v2 mock-up
 * https://claude.ai/artifact/PcMB74PKTzfb4v8apxk2vC). Accessories Plan and
 * Fabric Plan rails both draw it, so the approved-sample fill's work is visible
 * on the lines rather than only in a toast.
 *
 * INERT — a span, nothing focusable: it sits inside a rail entry, which is
 * itself a button (`renderListItem`'s contract).
 */
/* NO "TYPED" (user 2026-12-02, screenshot 4471: "that typed word no need, remove it").
   Hand-entered is the ordinary case, so saying it on every line was noise; only the
   exception — a line the approved-sample fill wrote — is marked. */
export function SourceTag({ sample, className }: { sample: boolean; className?: string }) {
  if (!sample) return null;
  return (
    <span
      title="Filled from the approved sample"
      className={cn(
        "inline-flex shrink-0 items-center rounded-[4px] bg-primary/10 px-1 text-[9px] font-semibold uppercase leading-[14px] tracking-wide text-primary",
        className,
      )}
    >
      Sample
    </span>
  );
}
