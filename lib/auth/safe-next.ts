/**
 * WHERE A SIGN-IN LINK MAY SEND SOMEONE AFTERWARDS: a page of THIS app, nothing else.
 *
 * `next` arrives in a URL anyone can write. Without this, a link of ours carrying
 * `next=https://evil.example` (or `//evil.example`, which a browser reads as another
 * site) would sign a person in and hand them to a look-alike page. One path, one rule,
 * read by `/auth/callback` and `/auth/confirm` alike.
 */
export function safeNext(next: string | null | undefined, fallback = "/start"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  return next;
}
