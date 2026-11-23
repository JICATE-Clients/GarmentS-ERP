"use client";

import Link from "next/link";
import { LENSES, LENS_COOKIE, LENS_LABEL, type Lens } from "@/lib/dashboard/home/lens";
import { SEG_IDLE, SEG_ITEM, SEG_LIT, SEG_TRACK } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";

/**
 * Which view Home reads in. Links, so the server renders the chosen view directly; the
 * click also writes a cookie so the choice holds on the next visit (a year — it is a
 * preference, not a session). It changes the ORDER of what is shown, never what the
 * person may read: every card still reads through their own session.
 */
export function LensSwitch({ lens }: { lens: Lens }) {
  return (
    <nav aria-label="Dashboard view" className={SEG_TRACK}>
      {LENSES.map((l) => (
        <Link
          key={l}
          href={`/?lens=${l}`}
          aria-current={l === lens ? "page" : undefined}
          className={cn(SEG_ITEM, l === lens ? SEG_LIT : SEG_IDLE)}
          onClick={() => {
            document.cookie = `${LENS_COOKIE}=${l}; path=/; max-age=31536000; samesite=lax`;
          }}
        >
          {LENS_LABEL[l]}
        </Link>
      ))}
    </nav>
  );
}
