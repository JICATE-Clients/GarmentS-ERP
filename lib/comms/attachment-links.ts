import "server-only";
import { unstable_cache } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { COMM_BUCKET } from "./types";

/** A signed link pair for one attachment: the original and a 480 px thumbnail. */
export type SignedAttachmentLink = { path: string; url: string | null; thumb: string | null };

/**
 * THE SAME LINK EVERY TIME, SO THE BROWSER'S CACHE CAN WORK (2026-12-01, user: "we can
 * see one gray screen for the photo loading … load everything optimized").
 *
 * A browser caches a file by its exact URL. These links used to be signed afresh on every
 * page — a new token each time — so a photo opened a minute ago was a NEW address the next
 * time its chat opened, and every chat open downloaded every photo again. The one-year
 * `cache-control` the uploads carry (upload.ts) could never be used.
 *
 * Now each person's link to each file is signed once per REUSE window and handed back
 * unchanged for the rest of it, so re-opening a chat, switching back to it, or opening the
 * photo viewer draws from the browser's cache with no download at all.
 *
 *   LINK_TTL_S   3 h — how long a signed link works.
 *   REUSE_S      2 h — how long one signed link is handed out. A link is therefore always
 *                given out with at least 1 h of life left, longer than the client keeps it
 *                (LINK_FRESH_MS, 45 min).
 *
 * ## THE WINDOW IS IN THE KEY, NOT ONLY IN `revalidate`
 * `unstable_cache` is stale-while-revalidate: an entry past `revalidate` is still served
 * ONCE while it refreshes in the background. An entry left unread overnight would then
 * hand out a link that expired hours ago. Putting the window number in the key means an
 * entry is never read outside its own window, so a served link is never older than REUSE_S.
 *
 * ## STILL SIGNED AS THE CALLER — ACCESS IS NOT WIDENED
 * The cache key holds the caller's user id, and a miss is signed with the CALLER's client,
 * so storage's read policy decides as before: a path this person may not read yields no
 * link. A refusal is thrown out of the cached function, never cached, so someone added to
 * a channel later is not shut out for the rest of the window. The one change in exposure
 * is that a link this person was given works for up to 3 h instead of 10 min — the price
 * of a cache that can hit, and the same order as any signed-link scheme with caching.
 */
export const LINK_TTL_S = 3 * 60 * 60;
const REUSE_S = 2 * 60 * 60;
const THUMB = { width: 480, height: 480, resize: "contain" as const };

class NoLink extends Error {}

/** One file's pair, signed as the caller. Throws `NoLink` when the caller may not read it. */
async function signOne(s: SupabaseClient, path: string, thumbs: boolean): Promise<SignedAttachmentLink> {
  const bucket = s.storage.from(COMM_BUCKET);
  const [full, thumb] = await Promise.all([
    bucket.createSignedUrl(path, LINK_TTL_S),
    thumbs ? bucket.createSignedUrl(path, LINK_TTL_S, { transform: THUMB }) : Promise.resolve(null),
  ]);
  if (full.error || !full.data?.signedUrl) throw new NoLink(path);
  return { path, url: full.data.signedUrl, thumb: thumb && !thumb.error ? (thumb.data?.signedUrl ?? null) : null };
}

/**
 * Signed links for attachments — the original and, for an image, a 480 px thumbnail from
 * Supabase's image service. ONE implementation for the two callers: the `attachmentLinks`
 * server action (a thumbnail scrolling into view) and the message loader, which signs a
 * page's photos WITH the page so a photo starts downloading as soon as it is on screen.
 */
export async function signAttachmentLinks(
  s: SupabaseClient,
  paths: string[],
  { thumbs = true }: { thumbs?: boolean } = {},
): Promise<Map<string, SignedAttachmentLink>> {
  const out = new Map<string, SignedAttachmentLink>();
  const wanted = Array.from(new Set(paths));
  if (wanted.length === 0) return out;

  // Verified locally from the session's JWT — no network call (lib/auth/server.ts does the same).
  const { data: claims } = await s.auth.getClaims();
  const uid = typeof claims?.claims?.sub === "string" ? claims.claims.sub : null;
  const window = Math.floor(Date.now() / (REUSE_S * 1000));

  const pairs = await Promise.all(
    wanted.map(async (p) => {
      try {
        if (!uid) return await signOne(s, p, thumbs); // no session id: sign, never share a cache entry
        return await unstable_cache(() => signOne(s, p, thumbs), ["comm-link-v2", uid, p, thumbs ? "t" : "-", String(window)], {
          revalidate: REUSE_S,
        })();
      } catch {
        return { path: p, url: null, thumb: null };
      }
    }),
  );
  for (const l of pairs) out.set(l.path, l);
  return out;
}
