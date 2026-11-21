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

type ShareFileData = { files: File[]; title?: string };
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

export type ShareResult = { ok: true } | { ok: false; again: true } | { ok: false; again?: false; error?: string };

const ready = new Map<string, File>();

/**
 * Share one attachment. `signedUrl` is the server action that signs a download
 * link (attachmentDownloadUrl). A cancelled share sheet is `{ ok: false }`
 * with no error — the operator changed their mind, nothing went wrong.
 */
export async function shareAttachment(
  a: Pick<CommAttachment, "id" | "storage_path" | "file_name" | "mime_type">,
  signedUrl: (path: string, name: string) => Promise<{ ok: true; url: string } | { ok: false; error: string }>,
): Promise<ShareResult> {
  const n = navigator as ShareNavigator;
  if (!n.share || !n.canShare) return { ok: false, error: "Sharing is not available in this browser. Download the file instead." };

  let file = ready.get(a.id);
  if (!file) {
    const r = await signedUrl(a.storage_path, a.file_name);
    if (!r.ok) return { ok: false, error: r.error };
    try {
      const res = await fetch(r.url);
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      file = new File([blob], a.file_name || "attachment", { type: a.mime_type || blob.type || "application/octet-stream" });
    } catch {
      return { ok: false, error: "The file could not be fetched to share. Check the connection and try again." };
    }
  }
  if (!n.canShare({ files: [file] })) {
    return { ok: false, error: "This kind of file cannot be shared from this browser. Download it instead." };
  }
  try {
    await n.share({ files: [file], title: a.file_name });
    ready.delete(a.id);
    return { ok: true };
  } catch (e) {
    const name = e instanceof DOMException ? e.name : "";
    if (name === "AbortError") {
      ready.delete(a.id);
      return { ok: false };
    }
    if (name === "NotAllowedError") {
      ready.set(a.id, file);
      return { ok: false, again: true };
    }
    return { ok: false, error: "The file could not be shared." };
  }
}
