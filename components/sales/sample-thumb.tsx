"use client";

import { Shirt } from "lucide-react";
import { useSignedUrl } from "@/components/ui/sketch-thumbnail";

/**
 * THE SAMPLE'S PICTURE IN A LIST ROW (client 2026-11-30, Sample Costing listing:
 * "the primary sample image … displays directly as a visual thumbnail preview in
 * the first column"). The style's cover from `sample-docs` — the ★ picture, a
 * picture cut from the tech pack, or the first sketch — signed in the browser
 * so the list's server render waits on nothing extra.
 *
 * A style with no picture keeps the square, faint, so the column lines up and
 * the row reads "no picture yet" rather than "broken".
 */
export function SampleThumb({
  path,
  label,
  bucket = "sample-docs",
}: {
  path: string | null | undefined;
  label?: string | null;
  /** Where `path` lives. Copy from's cards pass "garment-order-docs" when the
   *  picture is the ORDER's own style file rather than the sample's (2026-12-02). */
  bucket?: "sample-docs" | "garment-order-docs";
}) {
  const { url, broken, onBroken } = useSignedUrl(bucket, path ?? null);
  return (
    <span className="flex size-10 flex-none items-center justify-center overflow-hidden rounded-md border border-border bg-surface-muted">
      {url && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element -- a signed URL from a private bucket
        <img src={url} alt={label ? `${label} picture` : ""} onError={onBroken} className="size-full object-cover" loading="lazy" />
      ) : (
        <Shirt aria-hidden className="size-4 text-muted-foreground/50" />
      )}
    </span>
  );
}
