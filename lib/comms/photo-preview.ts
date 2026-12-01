import "server-only";
import { unstable_cache } from "next/cache";
import { createAdminClient } from "@/lib/supabase/server";
import { COMM_BUCKET } from "./types";

/**
 * A PHOTO ARRIVES WITH THE TEXT (2026-11-30, user: "when we open a chat the text appears —
 * the same, the file also needs to"). A photo is a separate download, so it can never be
 * on screen in the same instant as the words — unless a tiny version of it travels IN the
 * page, the way the words do. This makes that version: Supabase's image service shrinks the
 * photo to 24 px (a few hundred bytes), and it goes into the chat page as a data URI. The
 * thumbnail draws it, blurred, at once; the real photo fades in over it when it lands
 * (WhatsApp's approach).
 *
 * KEPT ACROSS REQUESTS by path, a week at a time: the bytes behind a storage key never
 * change (keys are generated per upload, never overwritten), so a preview made once serves
 * every later open from the cache — the first open of a photo is the only one that waits.
 *
 * Read with the service role, but ONLY for paths the caller already received through RLS
 * (the message loader passes the attachments of messages the caller may read), and the
 * result is a 24 px blur — nothing the caller could not already see.
 */
const PREVIEW_PX = 24;

const previewFor = unstable_cache(
  async (path: string): Promise<string | null> => {
    const admin = createAdminClient();
    const { data, error } = await admin.storage
      .from(COMM_BUCKET)
      .download(path, { transform: { width: PREVIEW_PX, height: PREVIEW_PX, resize: "contain", quality: 40 } });
    if (error || !data) return null;
    const bytes = Buffer.from(await data.arrayBuffer());
    // Anything bigger than a few KB is not a preview (the service passed the original back).
    if (bytes.length === 0 || bytes.length > 4096) return null;
    const type = data.type && data.type.startsWith("image/") ? data.type : "image/jpeg";
    return `data:${type};base64,${bytes.toString("base64")}`;
  },
  ["comm-photo-preview-v1"],
  { revalidate: 7 * 24 * 60 * 60 },
);

/**
 * Previews for a page's photos, waiting at most `budgetMs` so a photo seen for the first
 * time can never hold the chat up: whatever is ready by then goes into the page, the rest
 * is made in the background (the cache keeps it for the next open).
 */
export async function photoPreviews(paths: string[], budgetMs = 250): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unique = Array.from(new Set(paths));
  if (unique.length === 0) return out;
  const work = unique.map((p) =>
    previewFor(p)
      .then((uri) => {
        if (uri) out.set(p, uri);
      })
      .catch(() => {}),
  );
  await Promise.race([Promise.all(work), new Promise((r) => setTimeout(r, budgetMs))]);
  return new Map(out);
}
