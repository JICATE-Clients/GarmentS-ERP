"use client";

/**
 * PDF.JS, LOADED ONCE FOR THE WHOLE APP.
 *
 * Pulse's file viewer was its first reader (lib/comms/file-preview.ts). The
 * tech-pack thumbnail and the "pick an image from the PDF" sheet are its second
 * and third (client 2026-11-30), so the loader moved here and Pulse imports it.
 * One loader means one worker URL and one version pairing.
 *
 * The worker is a copy of node_modules/pdfjs-dist/build/pdf.worker.min.mjs in
 * public/vendor, NAMED BY VERSION so an upgrade that forgets to copy it fails
 * loudly (404) instead of pairing a new library with an old worker. To upgrade:
 * install the new pdfjs-dist, then copy its worker to
 * public/vendor/pdf.worker-<version>.min.mjs.
 */

type PdfJs = typeof import("pdfjs-dist");
export type PdfDocument = Awaited<ReturnType<PdfJs["getDocument"]>["promise"]>;

let pdfjs: Promise<PdfJs> | null = null;

export function loadPdfJs(): Promise<PdfJs> {
  pdfjs ??= import("pdfjs-dist").then((m) => {
    m.GlobalWorkerOptions.workerSrc = `/vendor/pdf.worker-${m.version}.min.mjs`;
    return m;
  });
  return pdfjs;
}

/** Open a PDF from bytes. pdf.js takes ownership of the buffer, so it gets a copy. */
export async function openPdfBytes(data: ArrayBuffer): Promise<PdfDocument> {
  const m = await loadPdfJs();
  return m.getDocument({ data: new Uint8Array(data.slice(0)) }).promise;
}

/** Open a PDF from a (signed) URL. */
export async function openPdfUrl(url: string): Promise<PdfDocument> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`http-${res.status}`);
  return openPdfBytes(await res.arrayBuffer());
}

/**
 * Draw one page (1-based) onto a new canvas `cssWidth` CSS pixels wide.
 * `density` multiplies the backing store (devicePixelRatio for the screen, more
 * for an image that will be saved). The canvas is capped at 4096px a side,
 * which is what phones will still allocate.
 */
export async function renderPdfPage(doc: PdfDocument, pageNo: number, cssWidth: number, density = 1): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(pageNo);
  const base = page.getViewport({ scale: 1 });
  let scale = (cssWidth / base.width) * density;
  const longest = Math.max(base.width, base.height) * scale;
  if (longest > 4096) scale *= 4096 / longest;
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  // pdf.js paints the paper white by default, so a saved JPEG is never black
  // behind the drawing.
  await page.render({ canvas, viewport }).promise;
  return canvas;
}
