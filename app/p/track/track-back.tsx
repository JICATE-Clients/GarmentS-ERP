"use client";

import { useRouter } from "next/navigation";

/**
 * "← Back" for the PUBLIC tracking pages. They sit outside `app/(app)`, so no
 * `PageHeader` / `BackLink` reaches them, and they are reached two ways: from
 * Resolve Hub ▸ Track Concern (signed in) or from a pasted link (nobody signed
 * in). So it goes back through HISTORY when there is any, and otherwise to `/`
 * — which lands a signed-in operator in the app and anyone else on the login.
 * Drawn exactly like `BackLink` (primary text, no box, h-9 line), pinned to
 * the page's top-left corner — not the card's edge (user 2026-11-25).
 */
export function TrackBack() {
  const router = useRouter();
  return (
    <button
      type="button"
      aria-label="Back"
      title="Back"
      className="absolute left-4 top-4 inline-flex h-9 shrink-0 items-center gap-1 rounded-control px-1 text-sm font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onClick={() => {
        if (window.history.length > 1) router.back();
        else router.push("/");
      }}
    >
      ← Back
    </button>
  );
}
