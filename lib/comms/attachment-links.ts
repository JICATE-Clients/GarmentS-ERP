import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { COMM_BUCKET } from "./types";

/** A signed link pair for one attachment: the original and a 480 px thumbnail. */
export type SignedAttachmentLink = { path: string; url: string | null; thumb: string | null };

/** How long a signed link lives. The client treats one older than LINK_FRESH_MS as gone. */
export const LINK_TTL_S = 600;

/**
 * Short-lived links (10 min) for attachments — the original and, for an image, a 480 px
 * thumbnail from Supabase's image service. Signed with the CALLER's client: a path they may
 * not read yields no link. ONE implementation for the two callers — the `attachmentLinks`
 * server action (a thumbnail scrolling into view) and the message loader, which signs a
 * page's photos WITH the page (2026-11-30, user: "the file first shows loading, then only it
 * loads") so a photo can start downloading as soon as it is on screen.
 */
export async function signAttachmentLinks(
  s: SupabaseClient,
  paths: string[],
  { thumbs = true }: { thumbs?: boolean } = {},
): Promise<Map<string, SignedAttachmentLink>> {
  const out = new Map<string, SignedAttachmentLink>();
  const wanted = Array.from(new Set(paths));
  if (wanted.length === 0) return out;
  const { data, error } = await s.storage.from(COMM_BUCKET).createSignedUrls(wanted, LINK_TTL_S);
  if (error) return out;
  const full = new Map((data ?? []).map((d) => [d.path ?? "", d.error ? null : d.signedUrl]));
  const thumbUrls = thumbs
    ? await Promise.all(
        wanted.map(async (p) => {
          if (!full.get(p)) return null;
          const t = await s.storage
            .from(COMM_BUCKET)
            .createSignedUrl(p, LINK_TTL_S, { transform: { width: 480, height: 480, resize: "contain" } });
          return t.error ? null : (t.data?.signedUrl ?? null);
        }),
      )
    : wanted.map(() => null);
  wanted.forEach((p, i) => out.set(p, { path: p, url: full.get(p) ?? null, thumb: thumbUrls[i] }));
  return out;
}
