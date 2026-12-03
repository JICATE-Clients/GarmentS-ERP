import { Skeleton } from "@/components/ui/skeleton";

/**
 * Home's loading shapes, shared by `loading.tsx` and the page's `<Suspense>` fallbacks. Each
 * is its real section's size, so nothing jumps when the content lands.
 */

export function HomeTilesSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-4 @min-[56rem]:grid-cols-4">
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-[100px] rounded-2xl" />
      ))}
    </div>
  );
}

export function HomeCardSkeleton() {
  return <Skeleton className="min-h-[288px] rounded-2xl" />;
}
