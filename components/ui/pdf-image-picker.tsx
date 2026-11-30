"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Crop, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import { createClient } from "@/lib/supabase/client";
import { openPdfUrl, renderPdfPage, type PdfDocument } from "@/lib/pdf/pdfjs";
import { cn } from "@/lib/utils";

/**
 * PICK THE GARMENT PICTURE OUT OF THE BUYER'S TECH PACK (client 2026-11-30:
 * "select or click on the garment drawing/photo from inside the uploaded Tech
 * Pack PDF to set it as the Primary Sample Image for that style").
 *
 * The operator chooses a page from the strip, then drags a box round the
 * drawing — or takes the whole page. What is saved is a JPEG of that box,
 * drawn from the PDF again at print density, not a screenshot of the preview.
 *
 * ## A BOX, NOT THE PDF'S OWN IMAGE OBJECTS
 *
 * A PLM tech pack's flat sketch is usually VECTOR line work, not an embedded
 * photo, so "list the images inside the PDF" finds nothing on exactly the page
 * the merchandiser wants — or finds the buyer's logo. Cropping the rendered
 * page works for a drawing, a photo and a scanned sheet alike.
 *
 * Pages past `MAX_PAGES` are not offered: a tech pack's drawing is near the
 * front, and drawing 200 thumbnails would hold the tab.
 */
const MAX_PAGES = 60;
/** The page as shown, in CSS px; the picture saved is drawn at `SAVE_WIDTH`. */
const VIEW_WIDTH = 760;
const SAVE_WIDTH = 1400;

type Box = { x: number; y: number; w: number; h: number }; // fractions of the page, 0..1

export function PdfImagePicker({
  bucket,
  path,
  fileName,
  onClose,
  onPick,
}: {
  bucket: string;
  path: string;
  fileName: string;
  onClose: () => void;
  /** The picture to save. Resolve to close the sheet; throw to show the error here. */
  onPick: (picture: Blob, pageNo: number) => Promise<void>;
}) {
  const [doc, setDoc] = useState<PdfDocument | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [view, setView] = useState<{ page: number; url: string } | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [busy, setBusy] = useState(false);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const frame = useRef<HTMLDivElement>(null);

  // Open the PDF once.
  useEffect(() => {
    let cancelled = false;
    let opened: PdfDocument | null = null;
    void (async () => {
      try {
        const { data, error: signErr } = await createClient().storage.from(bucket).createSignedUrl(path, 600);
        if (signErr || !data?.signedUrl) throw new Error(signErr?.message ?? "Could not open the file.");
        opened = await openPdfUrl(data.signedUrl);
        if (cancelled) void opened.loadingTask.destroy();
        else setDoc(opened);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not open the PDF.");
      }
    })();
    return () => {
      cancelled = true;
      if (opened) void opened.loadingTask.destroy();
    };
  }, [bucket, path]);

  // The page strip, drawn one page at a time so the first ones appear at once.
  useEffect(() => {
    if (!doc) return;
    let cancelled = false;
    void (async () => {
      const n = Math.min(doc.numPages, MAX_PAGES);
      const out: string[] = [];
      for (let i = 1; i <= n && !cancelled; i++) {
        try {
          out.push((await renderPdfPage(doc, i, 96, 1.5)).toDataURL("image/jpeg", 0.7));
        } catch {
          out.push("");
        }
        if (!cancelled) setThumbs([...out]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [doc]);

  // The page being looked at.
  useEffect(() => {
    if (!doc) return;
    let cancelled = false;
    const density = Math.min(typeof window === "undefined" ? 1 : window.devicePixelRatio || 1, 2);
    renderPdfPage(doc, page, VIEW_WIDTH, density).then(
      (c) => !cancelled && setView({ page, url: c.toDataURL("image/jpeg", 0.85) }),
      () => !cancelled && setError("Could not draw that page."),
    );
    return () => {
      cancelled = true;
    };
  }, [doc, page]);

  function goTo(n: number) {
    setPage(n);
    setBox(null);
  }

  /** Pointer position as fractions of the page picture, clamped to it. */
  function at(e: PointerEvent): { x: number; y: number } {
    const r = frame.current!.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    };
  }

  async function confirm() {
    if (!doc) return;
    setBusy(true);
    setError(null);
    try {
      const full = await renderPdfPage(doc, page, SAVE_WIDTH, 1);
      // A box smaller than ~2% of the page is a click, not a selection: take the page.
      const b = box && box.w > 0.02 && box.h > 0.02 ? box : { x: 0, y: 0, w: 1, h: 1 };
      const sx = Math.round(b.x * full.width);
      const sy = Math.round(b.y * full.height);
      const sw = Math.max(1, Math.round(b.w * full.width));
      const sh = Math.max(1, Math.round(b.h * full.height));
      const out = document.createElement("canvas");
      out.width = sw;
      out.height = sh;
      out.getContext("2d")!.drawImage(full, sx, sy, sw, sh, 0, 0, sw, sh);
      const blob = await new Promise<Blob | null>((res) => out.toBlob(res, "image/jpeg", 0.9));
      if (!blob) throw new Error("Could not make the picture.");
      await onPick(blob, page);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the picture.");
      setBusy(false);
    }
  }

  const n = doc ? Math.min(doc.numPages, MAX_PAGES) : 0;
  const shown = view && view.page === page ? view.url : null;
  const hasBox = !!box && box.w > 0.02 && box.h > 0.02;

  return (
    <Sheet
      open
      onClose={onClose}
      title="Pick the sample image"
      size="md"
      alignToPane
      fullScreen={false}
      footer={
        <div className="flex w-full items-center gap-3">
          <p className="mr-auto text-xs text-muted-foreground">
            {hasBox ? "The box is what will be saved." : "Drag a box round the garment, or use the whole page."}
          </p>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={confirm} disabled={!shown || busy}>
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Crop className="size-4" aria-hidden />}
            {hasBox ? "Use selection" : "Use whole page"}
          </Button>
        </div>
      }
    >
      <p className="mb-2 text-xs text-muted-foreground">
        {fileName}
        {doc && doc.numPages > MAX_PAGES ? ` · first ${MAX_PAGES} of ${doc.numPages} pages` : ""}
      </p>
      {error ? <p className="mb-2 text-sm text-danger">{error}</p> : null}
      <div className="flex min-h-[24rem] gap-3">
        {/* The page strip. Buttons off the Tab path: there are no fields here,
            and the strip is a mouse surface like the box itself. */}
        <div className="flex w-24 flex-none flex-col gap-2 overflow-y-auto pr-1" style={{ maxHeight: "70vh" }}>
          {Array.from({ length: n }, (_, i) => i + 1).map((p) => (
            <button
              key={p}
              type="button"
              tabIndex={-1}
              onClick={() => goTo(p)}
              aria-label={`Page ${p}`}
              aria-current={p === page || undefined}
              className={cn(
                "rounded border bg-white p-0.5 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                p === page ? "border-primary ring-2 ring-primary/40" : "border-border hover:border-primary/60",
              )}
            >
              {thumbs[p - 1] ? (
                // eslint-disable-next-line @next/next/no-img-element -- a page drawn in the browser, not an asset
                <img src={thumbs[p - 1]} alt="" className="w-full" />
              ) : (
                <span className="block aspect-[3/4] w-full animate-pulse bg-surface-muted" />
              )}
              <span className="text-[11px] tabular-nums text-muted-foreground">{p}</span>
            </button>
          ))}
        </div>

        <div className="flex min-w-0 flex-1 items-start justify-center overflow-auto rounded border border-border bg-surface-muted p-3" style={{ maxHeight: "70vh" }}>
          {shown ? (
            <div
              ref={frame}
              className="relative cursor-crosshair touch-none select-none overflow-hidden bg-white shadow-sm"
              style={{ width: VIEW_WIDTH, maxWidth: "100%" }}
              onPointerDown={(e) => {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                const p = at(e);
                drag.current = p;
                setBox({ x: p.x, y: p.y, w: 0, h: 0 });
              }}
              onPointerMove={(e) => {
                const from = drag.current;
                if (!from) return;
                const p = at(e);
                setBox({ x: Math.min(from.x, p.x), y: Math.min(from.y, p.y), w: Math.abs(p.x - from.x), h: Math.abs(p.y - from.y) });
              }}
              onPointerUp={() => {
                drag.current = null;
                setBox((b) => (b && b.w > 0.02 && b.h > 0.02 ? b : null));
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- a page drawn in the browser, not an asset */}
              <img src={shown} alt={`Page ${page}`} draggable={false} className="block w-full" />
              {box && (box.w > 0 || box.h > 0) ? (
                <div
                  aria-hidden
                  className="pointer-events-none absolute border-2 border-primary shadow-[0_0_0_9999px_rgba(15,23,42,0.35)]"
                  style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
                />
              ) : null}
            </div>
          ) : (
            <div className="flex h-64 items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              {doc ? "Drawing the page…" : "Opening the PDF…"}
            </div>
          )}
        </div>
      </div>
    </Sheet>
  );
}
