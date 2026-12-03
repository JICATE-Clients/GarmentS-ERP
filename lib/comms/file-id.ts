/**
 * A FILE'S OWN ID (user 2026-12-03, artifact "Pulse file upload — now vs new":
 * "apply this to the app"). It is read from the file's CONTENTS, so the same file
 * has the same id whatever it is called, and it is the first half of the key the
 * file is stored under (`attachmentPath`) — so "is this file already in the chat?"
 * is answered by the attachment rows, with no new column. The second half stays
 * random: two people, or one person on purpose, may still store the same file.
 *
 * Files sent before this have a random first half and are never matched.
 */
export async function fileId(file: Blob): Promise<string | null> {
  try {
    // A 20 MB file (the limit) takes a fraction of a second.
    const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
    const h = Array.from(sum.slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(12, 15)}-`;
  } catch {
    return null; // No secure context, or an unreadable file: sent without the check.
  }
}

/** The id part of a new storage key: the file's id, then a random tail. */
export function fileKey(id: string | null): string {
  const random = crypto.randomUUID();
  return id ? id + random.slice(id.length) : random;
}

/** The same file's id, read back from where it is stored (a copy keeps it). */
export function storedFileId(path: string): string | null {
  return path.match(/\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-)/i)?.[1] ?? null;
}
