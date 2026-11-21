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
 * (iPhone Safari is strict). So a share the browser refuses as "not allowed"
 * keeps the fetched file here and asks for one more tap, which then shares
 * at once from memory.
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
      const r = await signedUrl(a.storage_path, a.file_name);
      if (!r.ok) return { ok: false, error: r.error };
      try {
        const res = await fetch(r.url);
        if (!res.ok) throw new Error(String(res.status));
        const blob = await res.blob();
        files.push(new File([blob], a.file_name || "attachment", { type: a.mime_type || blob.type || "application/octet-stream" }));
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
