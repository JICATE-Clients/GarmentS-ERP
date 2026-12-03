import { Suspense } from "react";
import Link from "next/link";
import { requireUser } from "@/lib/auth/server";
import { getCaps } from "@/lib/dashboard/service";
import { addDays, nowTime, today } from "@/lib/calendar";
import { fmtDate } from "@/lib/format";
import { boardApprovals } from "@/lib/dashboard/home/board";
import { PERIODS } from "@/lib/dashboard/home/types";
import { DeniedBanner } from "@/components/dashboard/hero";
import { HomeCardSkeleton, HomeTilesSkeleton } from "@/components/dashboard/skeletons";
import { LiveSync } from "@/components/dashboard/home/live-sync";
import { Banner, HomeSections } from "@/components/dashboard/home/board-ui";
import { PeriodSelect } from "@/components/dashboard/home/period-select";
import { PhoneFullHome, PhoneHome } from "@/components/dashboard/phone-home";
import { BoardTiles, boardCards } from "./sections/home-board";

/**
 * Raagam ERP — Home. Serves "/" (the (dashboard) route group adds no URL segment; it
 * exists so `loading.tsx` applies to this page alone).
 *
 * ## The desktop dashboard (user 2026-12-03, "implement it")
 *
 * https://claude.ai/artifact/X9eKovXUfxyfwFrdkpEZHn, drawn from the user's own design: a
 * banner, four figures, then sections of uneven size in the HR dashboard's shape. One dashboard for
 * everyone: it replaced the 2026-11-20 MD / Merchandiser / Purchase / Stores views.
 *
 * ## Live and streamed
 *
 * `LiveSync` refreshes the page when a table a card reads changes, and re-reads every minute
 * as a net. Each card awaits its own data inside its own `<Suspense>`, so a slow read stalls
 * one card; the shared reads underneath are `cache()`d per request.
 *
 * The phone keeps its own Home (`PhoneHome`, 2026-11-04 / 11-13), untouched.
 */

function greeting(): string {
  const h = Number(nowTime().slice(0, 2));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

async function ApprovalsLink() {
  const n = await boardApprovals();
  if (!n) return null;
  return (
    <Link href="/approvals" className="font-semibold text-primary underline">
      {n} approval{n === 1 ? "" : "s"} waiting
    </Link>
  );
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{
    /** The tiles' date range, in days. */
    days?: string;
    denied?: string;
    /** `home` on a phone = the full old Home, opened from the Favourites "Home" tile (2026-11-13). */
    view?: string;
  }>;
}) {
  const [user, sp, caps] = await Promise.all([requireUser(), searchParams, getCaps()]);
  const period = PERIODS.find((d) => String(d) === sp.days) ?? 30;
  const t = today();
  const cards = boardCards(caps);
  const firstName = user.fullName?.split(" ")[0] ?? "there";

  return (
    <>
      {/* THE PHONE: Favourites with Home inside it (user 2026-11-13). Unchanged. */}
      {sp.view === "home" ? <PhoneFullHome user={user} caps={caps} denied={sp.denied} /> : <PhoneHome user={user} denied={sp.denied} />}

      {/* THE DESKTOP DASHBOARD — from md up only. */}
      <div data-dash="home" className="mx-auto hidden w-full max-w-[1440px] flex-col gap-5 @container md:flex">
        {sp.denied && <DeniedBanner module={sp.denied} />}

        <Banner
          title={`${greeting()}, ${firstName} 👋`}
          line={
            <>
              <span>Here is what is happening in your orders today.</span>
              <Suspense fallback={null}>
                <ApprovalsLink />
              </Suspense>
              <LiveSync userId={user.id} />
            </>
          }
        >
          <PeriodSelect value={period} options={PERIODS.map((d) => ({ days: d, dates: `${fmtDate(addDays(t, 1 - d))} – ${fmtDate(t)}` }))} />
        </Banner>

        <Suspense fallback={<HomeTilesSkeleton />}>
          <BoardTiles period={period} />
        </Suspense>

        <HomeSections card={(k) => <Suspense fallback={<HomeCardSkeleton />}>{cards[k]}</Suspense>} />
      </div>
    </>
  );
}
