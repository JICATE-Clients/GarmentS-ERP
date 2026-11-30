/**
 * PHOTOS ARE SHRUNK BEFORE THEY ARE UPLOADED (2026-11-30, storage check).
 *
 * Pulse photos were stored as the phone took them — 1.5 MB on average, 371 of
 * them, 466 MB in one week, with the plan's file storage on course to fill in
 * days. A chat photo is looked at on a screen, so it is resized to at most
 * SHRINK_MAX_EDGE on its long side and re-encoded as WebP (JPEG where the
 * browser cannot write WebP): a 1.5 MB phone photo becomes ~150–300 KB and
 * still reads sharply on a laptop.
 *
 * WHAT IS LEFT ALONE, deliberately:
 *   - anything that is not a JPEG / PNG / WebP still image (an animated GIF
 *     would lose its animation; a PDF or video is not a picture);
 *   - a picture already under SHRINK_MIN_BYTES — re-encoding it gains nothing;
 *   - a result that is not clearly smaller (≥ 90 % of the original);
 *   - a PNG the browser could only re-encode as JPEG — JPEG has no
 *     transparency, so a logo or a cut-out would grow a black background.
 * And callers keep it away from a file sent as a DOCUMENT: there the
 * operator chose the file itself (a drawing, a tech-pack scan), as WhatsApp's
 * "Document" sends originals.
 *
 * NEVER A REASON NOT TO SEND. Any failure — no canvas, an image the browser
 * cannot decode, a HEIC it does not know — answers the original file, so the
 * upload goes ahead exactly as it did before this existed.
 */

export const SHRINK_MAX_EDGE = 1600;
export const SHRINK_QUALITY = 0.8;
export const SHRINK_MIN_BYTES = 300 * 1024;

const SHRINKABLE = new Set(["image/jpeg", "image/png", "image/webp"]);

/** Is this file worth trying to shrink at all? Pure: tested by check:shrink-image. */
export function shouldShrink(type: string, size: number): boolean {
  return SHRINKABLE.has(type.toLowerCase()) && size > SHRINK_MIN_BYTES;
}

/** The long side capped at `max`, the aspect ratio kept, never enlarged. */
export function fitWithin(width: number, height: number, max = SHRINK_MAX_EDGE): { width: number; height: number } {
  const long = Math.max(width, height);
  if (!(long > max)) return { width, height };
  const k = max / long;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/** "IMG_2041.JPG" → "IMG_2041.webp": the extension follows the new type. */
export function renamedFor(name: string, type: "image/webp" | "image/jpeg"): string {
  const ext = type === "image/webp" ? "webp" : "jpg";
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name || "Photo";
  return `${stem}.${ext}`;
}

/** Keep the new file only if it is clearly smaller and type-safe for the source. */
export function keepShrunk(sourceType: string, sourceSize: number, outType: string, outSize: number): boolean {
  if (outType !== "image/webp" && outType !== "image/jpeg") return false;
  if (outType === "image/jpeg" && sourceType.toLowerCase() === "image/png") return false;
  return outSize > 0 && outSize < sourceSize * 0.9;
}

function encode(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** The photo, shrunk when that is worth it and safe — otherwise the same file. */
export async function shrinkImage(file: File): Promise<File> {
  if (typeof window === "undefined" || typeof document === "undefined") return file;
  if (!shouldShrink(file.type, file.size)) return file;
  try {
    // "from-image": a phone photo's EXIF rotation is applied, so a portrait
    // shot stays upright after the metadata is dropped by re-encoding.
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const { width, height } = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      return file;
    }
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    // A browser that cannot write WebP silently answers PNG; that is not kept.
    let blob = await encode(canvas, "image/webp", SHRINK_QUALITY);
    if (!blob || blob.type !== "image/webp") blob = await encode(canvas, "image/jpeg", SHRINK_QUALITY);
    if (!blob || !keepShrunk(file.type, file.size, blob.type, blob.size)) return file;
    const type = blob.type as "image/webp" | "image/jpeg";
    return new File([blob], renamedFor(file.name, type), { type, lastModified: file.lastModified });
  } catch {
    return file;
  }
}
