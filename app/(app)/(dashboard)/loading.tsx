import { HomeSections } from "@/components/dashboard/home/board-ui";
import { HomeCardSkeleton, HomeTilesSkeleton } from "@/components/dashboard/skeletons";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Scoped to the (dashboard) route group on purpose.
 *
 * `loading.tsx` wraps nested routes too, so placing this one level up at
 * `app/(app)/loading.tsx` would flash a dashboard skeleton on the way to
 * /finance/payables and every other screen in the group. The route group gives
 * it a blast radius of exactly one page.
 *
 * Mirrors page.tsx (2026-12-03): banner, four figures, the uneven sections.
 */
export default function DashboardLoading() {
  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 @container">
      <Skeleton className="h-[132px] rounded-2xl" />
      <HomeTilesSkeleton />
      <HomeSections card={() => <HomeCardSkeleton />} />
    </div>
  );
}
