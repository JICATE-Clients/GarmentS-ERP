import { openPdfBytes, renderPdfPage } from "@/lib/pdf/pdfjs";

/**
 * THE GARMENT, CUT OUT OF THE TECH PACK (user 2026-12-03). The reader says where it is
 * drawn (`TechPack.picture`); the browser draws that page from the operator's own file and
 * cuts the box. Null when there is no garment, or the box makes no sense — a wrong picture
 * on the buyer's quotation is worse than none, and "Pick from the tech pack" is beside it.
 */
const PAGE_WIDTH = 1600;
/** Breathing room round the reader's box, in % of the page: its edge is a few px out. */
const PAD = 1;

export async function cutGarment(file: File, picture: readonly number[]): Promise<Blob | null> {
  const [page, left, top, right, bottom] = picture;
  if (picture.length !== 5 || !picture.every(Number.isFinite) || right - left < 5 || bottom - top < 5) return null;
  let source: HTMLCanvasElement | ImageBitmap;
  if (file.type === "application/pdf") {
    const doc = await openPdfBytes(await file.arrayBuffer());
    try {
      if (page < 1 || page > doc.numPages) return null;
      source = await renderPdfPage(doc, Math.round(page), PAGE_WIDTH);
    } finally {
      void doc.loadingTask.destroy();
    }
  } else source = await createImageBitmap(file);

  const at = (pct: number, full: number) => Math.round((Math.min(100, Math.max(0, pct)) / 100) * full);
  const x = at(left - PAD, source.width);
  const y = at(top - PAD, source.height);
  const out = document.createElement("canvas");
  out.width = at(right + PAD, source.width) - x;
  out.height = at(bottom + PAD, source.height) - y;
  const ctx = out.getContext("2d")!;
  // A transparent PNG would otherwise save with a black background.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(source, x, y, out.width, out.height, 0, 0, out.width, out.height);
  return new Promise((res) => out.toBlob(res, "image/jpeg", 0.9));
}
