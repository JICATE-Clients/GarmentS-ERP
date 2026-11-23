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

export type ShareResult = { ok: true } | { ok: false; again: true } | { ok: false; again?: false; error?: string };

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

function pumpPrepare() {
  while (preparing < PREPARE_AT_ONCE && queue.length > 0) {
    const { a, link } = queue.shift()!;
    preparing++;
    void (async () => {
      try {
        const url = await link(a.storage_path);
        if (!url) return;
        const res = await fetch(url);
        if (res.ok) keepPrepared(a.id, toFile(await res.blob(), a));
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
      const held = prepared.get(a.id);
      if (held) {
        files.push(held);
        continue;
      }
      const r = await signedUrl(a.storage_path, a.file_name);
      if (!r.ok) return { ok: false, error: r.error };
      try {
        const res = await fetch(r.url);
        if (!res.ok) throw new Error(String(res.status));
        files.push(toFile(await res.blob(), a));
      } catch {
        return { ok: false, error: "The file could not be fetched to share. Check the connection and try again." };
      }
    }
  }
  if (files.length === 0 && !text) return { ok: false, error: "There is nothing in this message to share." };
  if (files.length > 0 && !n.canShare?.({ files })) {
    return { ok: false, error: "This kind of file cannot be shared from this browser. Download it instead." };
  }
  const data: ShareFileData = files.length > 0 ? { files, title } : { text };
  if (files.length > 0 && text) data.text = text;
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
    if (name === "NotAllowedError") {
      ready.set(key, files);
      return { ok: false, again: true };
    }
    return { ok: false, error: "It could not be shared. Try again, or download it instead." };
  }
}
