"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { openPdfUrl, renderPdfPage } from "@/lib/pdf/pdfjs";

/**
 * PAGE 1 OF A PRIVATE-BUCKET PDF, AS A PICTURE (client 2026-11-30, Sample Entry
 * tech pack: "the upload renders a live page preview inside the container, so
 * merchandisers don't have to open an external PDF viewer").
 *
 * A JPEG data URL drawn once per file and kept for the session — the carousel
 * remounts its tile on every page turn, and a style row re-renders on every
 * keystroke; neither may fetch or draw the PDF again. Above `PDF_THUMB_MAX_BYTES`
 * nothing is drawn (the caller keeps its file chip): a 40 MB tech pack read
 * whole to paint a 150px tile is a phone held for seconds.
 *
 * The path is paired with its picture, as `useSignedUrl` pairs its URL, so a
 * tile never shows the previous file's page while the new one is drawn.
 */
export const PDF_THUMB_MAX_BYTES = 12 * 1024 * 1024;

const cache = new Map<string, Promise<string>>();

function pageOne(bucket: string, path: string, width: number): Promise<string> {
  const key = `${bucket}/${path}@${width}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const p = (async () => {
    const { data, error } = await createClient().storage.from(bucket).createSignedUrl(path, 600);
    if (error || !data?.signedUrl) throw new Error(error?.message ?? "no-link");
    const doc = await openPdfUrl(data.signedUrl);
    try {
      const canvas = await renderPdfPage(doc, 1, width, 2);
      return canvas.toDataURL("image/jpeg", 0.82);
    } finally {
      void doc.loadingTask.destroy();
    }
  })();
  cache.set(key, p);
  // A failure is not remembered — the next mount may succeed (a signature race, a blip).
  p.catch(() => cache.delete(key));
  // Keep the last forty pictures only.
  while (cache.size > 40) cache.delete(cache.keys().next().value as string);
  return p;
}

export function usePdfThumbnail(bucket: string, path: string | null, opts: { width?: number; sizeBytes?: number | null } = {}) {
  const width = opts.width ?? 240;
  const tooBig = (opts.sizeBytes ?? 0) > PDF_THUMB_MAX_BYTES;
  const want = path && !tooBig ? path : null;
  const [drawn, setDrawn] = useState<{ path: string; url: string | null } | null>(null);

  useEffect(() => {
    if (!want) return;
    let cancelled = false;
    pageOne(bucket, want, width).then(
      (url) => !cancelled && setDrawn({ path: want, url }),
      () => !cancelled && setDrawn({ path: want, url: null }),
    );
    return () => {
      cancelled = true;
    };
  }, [bucket, want, width]);

  const mine = drawn && drawn.path === want ? drawn : null;
  return {
    /** The page as a data URL; null while drawing, on failure, or when skipped. */
    url: mine?.url ?? null,
    /** Still drawing — the caller shows a quiet placeholder, not the chip. */
    loading: !!want && !mine,
  };
}
