"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Printer } from "lucide-react";
import { BackLink } from "@/components/ui/back-link";
import { Button } from "@/components/ui/button";

/**
 * The PO print page's top row: the way back, and Print. Its own client island so the
 * sheet beneath stays a server component. Print is the browser's: `DocumentPrintStyles`
 * on the sheet puts only the PO on the paper, paginated, so Ctrl+P prints the same.
 */
export function PoPrintToolbar({
  backHref,
  backLabel,
  printable = true,
  autoPrint = false,
}: {
  backHref: string;
  backLabel: string;
  printable?: boolean;
  /** Open the print dialog on arrival and, once it closes (printed or cancelled), go back to `backHref`
   *  — the Processing Delivery's "Delivery Now → print the DC → back to the queue" (client 2026-11-21:
   *  no clicking Back several times out of a finished screen). Only when printable. */
  autoPrint?: boolean;
}) {
  const router = useRouter();
  useEffect(() => {
    if (!autoPrint || !printable) return;
    const done = () => router.push(backHref);
    window.addEventListener("afterprint", done, { once: true });
    // Let the sheet paint first, so the dialog prints the finished page.
    const t = window.setTimeout(() => window.print(), 300);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("afterprint", done);
    };
  }, [autoPrint, printable, backHref, router]);
  return (
    <div className="mb-3 flex items-center justify-between gap-2 print:hidden">
      <BackLink target={{ href: backHref, label: backLabel }} />
      {/* No Print until approved — the page says why instead (spec point 8). */}
      {printable ? (
        <Button variant="primary" size="md" onClick={() => window.print()}>
          <Printer aria-hidden className="size-4" />
          Print
        </Button>
      ) : null}
    </div>
  );
}
