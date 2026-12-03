"use client";

import { useOptimistic, useTransition, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { ToggleGroup } from "@/components/ui/segmented";
import type { PeriodDays } from "@/lib/dashboard/home/types";

/** The app's quiet switch in glass: its track and idle words take the banner's colours. */
const ON_BANNER = { "--surface-muted": "rgb(255 255 255 / 0.18)", "--muted-foreground": "#ffffff", "--surface": "#ffffff", "--foreground": "#07466f" } as CSSProperties;

/** How many days the figures cover. In the URL, so a live refresh keeps it. */
export function PeriodSelect({ value, options }: { value: PeriodDays; options: { days: PeriodDays; dates: string }[] }) {
  const router = useRouter();
  const [, start] = useTransition();
  // The chosen word lights at once; the figures follow when the server answers.
  const [shown, setShown] = useOptimistic(value);
  return (
    <div style={ON_BANNER} className="flex flex-col items-center gap-2">
      <p className="text-[14px] font-medium leading-5 tabular-nums text-white">{options.find((o) => o.days === shown)?.dates}</p>
      <ToggleGroup
        quiet
        label="Days shown"
        className="bg-none! [&_button]:bg-none! [&_button[aria-pressed=false]]:hover:text-white!"
        value={String(shown)}
        onChange={(v) =>
          start(() => {
            setShown(Number(v) as PeriodDays);
            router.replace(`/?days=${v}`, { scroll: false });
          })
        }
        options={options.map((o) => ({ value: String(o.days), label: `${o.days} days` }))}
      />
    </div>
  );
}
