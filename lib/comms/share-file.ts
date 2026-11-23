import { useSyncExternalStore } from "react";
import type { CommAttachment } from "@/lib/comms/types";

/**
 * SHARE A PULSE FILE TO ANOTHER APP (user 2026-11-21: "Raagam la irunthu other
 * apps kku share images, pdf share pandra option venum"). The phone's own share
 * sheet — WhatsApp, Gmail, Drive … — through the Web Share API, with the FILE
 * itself, not a link: a signed link expires in a minute and the other app's
 * people cannot sign in to Raagam anyway.
 *
 * The share sheet needs a fresh tap, and fetching the file can outlast it
 * (iPhone Safari is strict). So files up to 2 MB are PREPARED as they come into
 * view (user 2026-11-23, artifact "Pulse: Share once more", option A) and the
 * tap shares them with nothing awaited in between. A larger file can still be
 * refused as "not allowed": it is kept here and the screen turns the Share icon
 * green, with no sentence, so the next tap shares at once from memory.
 */

type ShareFileData = { files?: File[]; title?: string; text?: string };
type ShareNavigator = Navigator & {
  canShare?: (data: ShareFileData) => boolean;
  share?: (data: ShareFileData) => Promise<void>;
  userActivation?: { isActive: boolean };
};

let supported: boolean | null = null;
function canShareFiles(): boolean {
  if (supported !== null) return supported;
  try {
    const n = navigator as ShareNavigator;
    supported =
      typeof n.share === "function" &&
      typeof n.canShare === "function" &&
      n.canShare({ files: [new File(["x"], "x.pdf", { type: "application/pdf" })] });
  } catch {
    supported = false;
  }
  return supported;
}
const noSubscribe = () => () => {};

/** True where this browser can hand a file to another app. False on the server. */
export function useCanShareFiles(): boolean {
  return useSyncExternalStore(noSubscribe, canShareFiles, () => false);
}

function canShareAnything(): boolean {
  try {
    return typeof (navigator as ShareNavigator).share === "function";
  } catch {
    return false;
  }
}
/** True where the phone's share sheet exists at all (text works even where files do not). */
export function useCanShare(): boolean {
  return useSyncExternalStore(noSubscribe, canShareAnything, () => false);
}

export type ShareResult =
  | { ok: true }
  | { ok: false; again: true }
  | { ok: false; again?: false; error?: string; notice?: string };

const ready = new Map<string, File[]>();
type ShareableFile = Pick<CommAttachment, "id" | "storage_path" | "file_name" | "mime_type">;
type SignUrl = (path: string, name: string) => Promise<{ ok: true; url: string } | { ok: false; error: string }>;

const PREPARE_MAX_BYTES = 2 * 1024 * 1024;
/** Prepared files held in memory at most; the oldest go first. */
const PREPARED_BUDGET_BYTES = 20 * 1024 * 1024;
const PREPARE_AT_ONCE = 2;

const prepared = new Map<string, File>();
const queued = new Set<string>();
const queue: { a: ShareableFile; link: (path: string) => Promise<string | null> }[] = [];
let preparing = 0;

function toFile(blob: Blob, a: ShareableFile): File {
  return new File([blob], a.file_name || "attachment", { type: a.mime_type || blob.type || "application/octet-stream" });
}

function keepPrepared(id: string, file: File) {
  prepared.set(id, file);
  let total = 0;
  for (const f of prepared.values()) total += f.size;
  for (const [oldId, f] of prepared) {
    if (total <= PREPARED_BUDGET_BYTES || oldId === id) break;
    prepared.delete(oldId);
    total -= f.size;
  }
}

/** Above this a sheet is converted on the tap, so scrolling a chat never stalls on one. */
const CONVERT_EARLY_MAX_BYTES = 512 * 1024;
/** Files that cannot become a PDF, and why: they are not tried twice. */
const notPdf = new Map<string, string>();

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Old .xls / .doc are not here: nothing in the browser can read them. */
function pdfKind(f: File): "excel" | "word" | null {
  const type = f.type.toLowerCase();
  if (type === XLSX || (type !== "application/pdf" && /\.xlsx$/i.test(f.name))) return "excel";
  if (type === DOCX || (type !== "application/pdf" && /\.docx$/i.test(f.name))) return "word";
  return null;
}

async function asPdf(id: string, f: File, kind: "excel" | "word"): Promise<File> {
  const { filePdf, NotPdfable } = await import("./share-pdf");
  try {
    const pdf = await filePdf(f, kind);
    keepPrepared(id, pdf);
    return pdf;
  } catch (e) {
    notPdf.set(id, e instanceof NotPdfable ? e.message : "It could not be read");
    return f;
  }
}

function pumpPrepare() {
  while (preparing < PREPARE_AT_ONCE && queue.length > 0) {
    const { a, link } = queue.shift()!;
    preparing++;
    void (async () => {
      try {
        const url = await link(a.storage_path);
        if (!url) return;
        const res = await fetch(url);
        if (!res.ok) return;
        const file = toFile(await res.blob(), a);
        keepPrepared(a.id, file);
        const kind = pdfKind(file);
        if (kind && file.size <= CONVERT_EARLY_MAX_BYTES) await asPdf(a.id, file, kind);
      } catch {
        // Nothing to report: the tap still fetches the file itself.
      } finally {
        queued.delete(a.id);
        preparing--;
        pumpPrepare();
      }
    })();
  }
}

/**
 * Fetch a message's small files ahead of the tap. Skipped under the phone's
 * Data Saver, and where this browser cannot share a file at all. `link` must be
 * the BATCHED link reader: server actions run one at a time, so a call per file
 * here would hold up sending a message.
 */
export function prepareForShare(
  list: (ShareableFile & { size_bytes: number })[],
  link: (path: string) => Promise<string | null>,
) {
  if (!canShareFiles()) return;
  if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
  for (const a of list) {
    if (a.size_bytes > PREPARE_MAX_BYTES || prepared.has(a.id) || queued.has(a.id)) continue;
    queued.add(a.id);
    queue.push({ a, link });
  }
  pumpPrepare();
}

/**
 * Share one attachment. `signedUrl` is the server action that signs a download
 * link (attachmentDownloadUrl). A cancelled share sheet is `{ ok: false }`
 * with no error — the operator changed their mind, nothing went wrong.
 */
export function shareAttachment(a: ShareableFile, signedUrl: SignUrl): Promise<ShareResult> {
  return shareFiles(a.id, [a], "", a.file_name, signedUrl);
}

/**
 * SHARE A WHOLE MESSAGE (user 2026-11-21, WhatsApp's long-press ⋮ ▸ Share):
 * every photo and file it carries, with its text as the caption. A message
 * with no files shares its text alone. Same rules as one attachment: the
 * fetched files are kept for one more tap if the browser refuses the first.
 */
export function shareMessage(
  m: { id: string; attachments: ShareableFile[] },
  text: string,
  signedUrl: SignUrl,
): Promise<ShareResult> {
  return shareFiles(`msg:${m.id}`, m.attachments, text.trim(), m.attachments[0]?.file_name ?? "Pulse message", signedUrl);
}

async function shareFiles(key: string, list: ShareableFile[], text: string, title: string, signedUrl: SignUrl): Promise<ShareResult> {
  const n = navigator as ShareNavigator;
  if (!n.share) return { ok: false, error: "Sharing is not available in this browser. Download the file instead." };

  let files = ready.get(key);
  if (!files) {
    files = [];
    for (const a of list) {
      // A prepared file costs no await, which is what keeps the tap valid.
      let file = prepared.get(a.id);
      if (!file) {
        const r = await signedUrl(a.storage_path, a.file_name);
        if (!r.ok) return { ok: false, error: r.error };
        try {
          const res = await fetch(r.url);
          if (!res.ok) throw new Error(String(res.status));
          file = toFile(await res.blob(), a);
        } catch {
          return { ok: false, error: "The file could not be fetched to share. Check the connection and try again." };
        }
      }
      const kind = notPdf.has(a.id) ? null : pdfKind(file);
      files.push(kind ? await asPdf(a.id, file, kind) : file);
    }
  }
  if (files.length === 0 && !text) return { ok: false, error: "There is nothing in this message to share." };
  if (files.length > 0 && !n.canShare?.({ files })) {
    return { ok: false, error: "This kind of file cannot be shared from this browser. Download it instead." };
  }
  const data: ShareFileData = files.length > 0 ? { files, title } : { text };
  if (files.length > 0 && text) data.text = text;
  // Read BEFORE share(), which uses the tap up. A refusal while the tap was
  // still valid is a refusal of the FILE TYPE, and no further tap can change it.
  const tapValid = n.userActivation?.isActive ?? ready.has(key);
  try {
    await n.share(data);
    ready.delete(key);
    return { ok: true };
  } catch (e) {
    const name = e instanceof DOMException ? e.name : "";
    if (name === "AbortError") {
      ready.delete(key);
      return { ok: false };
    }
    if (name === "NotAllowedError" && tapValid && files.length > 0) {
      ready.delete(key);
      await saveFiles(files);
      const why = list.map((a) => notPdf.get(a.id)).find(Boolean);
      return {
        ok: false,
        notice: why
          ? `${why}, so it could not be sent as a PDF and was downloaded. Attach it from your Downloads.`
          : files.length === 1
            ? "This browser cannot send this file type to other apps, so it was downloaded. Attach it from your Downloads."
            : "This browser cannot send these file types to other apps, so they were downloaded. Attach them from your Downloads.",
      };
    }
    if (name === "NotAllowedError") {
      ready.set(key, files);
      return { ok: false, again: true };
    }
    return { ok: false, error: "It could not be shared. Try again, or download it instead." };
  }
}

/**
 * CHROME WILL NOT SHARE OFFICE FILES (user 2026-11-23, screenshot 095428).
 * Chrome 157 answers NotAllowedError for .xlsx .xls .docx .doc .pptx and .zip
 * even from a fresh tap, while canShare() says true for them, so the type cannot
 * be known ahead of the tap. The file is already in memory: save it from there.
 */
async function saveFiles(files: File[]) {
  for (const f of files) {
    const url = URL.createObjectURL(f);
    const link = document.createElement("a");
    link.href = url;
    link.download = f.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    await new Promise((done) => setTimeout(done, 400));
  }
}
