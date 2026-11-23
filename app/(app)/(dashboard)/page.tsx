import { Suspense } from "react";
import { cookies } from "next/headers";
import { requireUser } from "@/lib/auth/server";
import { getCaps } from "@/lib/dashboard/service";
import { nowTime, today } from "@/lib/calendar";
import { fmtDate } from "@/lib/format";
import { LENS_CARDS, LENS_COOKIE, LENS_SCOPE, WIDE_CARDS, defaultLens, parseLens, type CardKey } from "@/lib/dashboard/home/lens";
import { DeniedBanner } from "@/components/dashboard/hero";
import { ChartRowSkeleton, KpiRowSkeleton } from "@/components/dashboard/skeletons";
import { PreviewHost } from "@/components/dashboard/home/preview";
import { LiveSync } from "@/components/dashboard/home/live-sync";
import { LensSwitch } from "@/components/dashboard/home/lens-switch";
import { PhoneFullHome, PhoneHome } from "@/components/dashboard/phone-home";
import { cn } from "@/lib/utils";
import { HomeCardFor, KpiSection, NeedsSection } from "./sections/home-cards";

/**
 * Raagam ERP — Home. Serves "/" (the (dashboard) route group adds no URL segment; it
 * exists so `loading.tsx` applies to this page alone).
 *
 * ## The desktop dashboard: one page, four views (plan v3, 2026-11-20)
 *
 * https://claude.ai/artifact/PgX7kg5HJTRyDJhCTqSsiu — the reference "ERP Dashboard" layout
 * (KPI row, trend beside a status card, overview cards, tasks, suppliers) made to act on:
 * a "Needs you" strip first, every tile opening its rows in a side panel, and the cards
 * ordered for the person reading — MD, Merchandiser, Purchase or Stores
 * (`lib/dashboard/home/lens.ts`). It REPLACES the 2026-11-18 bento layout (user, "build
 * it"); the bento ground and tile style are kept.
 *
 * ## Live
 *
 * `LiveSync` refreshes the page when a table a card reads changes (Supabase Realtime,
 * debounced), and re-reads every minute as a net. Every card is a server component; the
 * client islands are the live dot, the view switch and the preview panel.
 *
 * ## Streaming
 *
 * Each card awaits its own data inside its own `<Suspense>`, so a slow read stalls one
 * card. The shared reads underneath (orders, POs, stock) are `cache()`d per request in
 * `lib/dashboard/home/service.ts`, so twelve cards do not mean twelve order reads.
 *
 * The phone keeps its own Home (`PhoneHome`, 2026-11-04 / 11-13), untouched.
 */

const COLS = 3;

/** Each card's column span, the LAST card stretched to close its row so no row ends in a hole. */
function spans(cards: CardKey[]): number[] {
  const out = cards.map((c) => (WIDE_CARDS.has(c) ? 2 : 1));
  const rest = out.reduce((n, s) => n + s, 0) % COLS;
  if (rest) out[out.length - 1] += COLS - rest;
  return out;
}

const SPAN = ["", "xl:col-span-1", "xl:col-span-2 lg:col-span-2", "xl:col-span-3 lg:col-span-2"];

function greeting(): string {
  const h = Number(nowTime().slice(0, 2));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{
    lens?: string;
    denied?: string;
    /** `home` on a phone = the full old Home, opened from the Favourites "Home" tile (2026-11-13). */
    view?: string;
  }>;
}) {
  const [user, sp, caps, jar] = await Promise.all([requireUser(), searchParams, getCaps(), cookies()]);
  const lens = parseLens(sp.lens) ?? parseLens(jar.get(LENS_COOKIE)?.value) ?? defaultLens(caps);
  const cards = LENS_CARDS[lens];
  const span = spans(cards);
  const firstName = user.fullName?.split(" ")[0] ?? "there";

  return (
    <>
      {/* THE PHONE: Favourites with Home inside it (user 2026-11-13). Unchanged. */}
      {sp.view === "home" ? <PhoneFullHome user={user} caps={caps} denied={sp.denied} /> : <PhoneHome user={user} denied={sp.denied} />}

      {/* THE DESKTOP DASHBOARD — from md up only. */}
      <PreviewHost>
        <div data-dash="bento" className="mx-auto hidden w-full max-w-[1440px] flex-col gap-3 rounded-[24px] bg-[var(--dash-canvas)] p-3 md:flex">
          <h1 className="sr-only">Home dashboard</h1>
          {sp.denied && <DeniedBanner module={sp.denied} />}

          <header className="flex flex-wrap items-center justify-between gap-3 px-1 pt-1">
            <div className="min-w-0">
              <p className="text-lg font-semibold leading-tight text-heading">
                {greeting()}, {firstName}
              </p>
              <p className="text-xs text-muted-foreground">
                {LENS_SCOPE[lens]} · {fmtDate(today())}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <LiveSync userId={user.id} />
              <LensSwitch lens={lens} />
            </div>
          </header>

          <Suspense fallback={<div className="h-14 animate-pulse rounded-[14px] bg-surface/60" />}>
            <NeedsSection lens={lens} />
          </Suspense>

          <Suspense fallback={<KpiRowSkeleton />}>
            <KpiSection lens={lens} caps={caps} />
          </Suspense>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 xl:grid-cols-3">
            {cards.map((c, i) => (
              <div key={c} className={cn("min-w-0 [&>*]:h-full", SPAN[span[i]])}>
                <Suspense fallback={<ChartRowSkeleton />}>
                  <HomeCardFor card={c} lens={lens} caps={caps} />
                </Suspense>
              </div>
            ))}
          </div>
        </div>
      </PreviewHost>
    </>
  );
}
