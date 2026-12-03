"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/**
 * `?draft=<po import id>` → `onDraft(id)`, then the param is stripped — the
 * buyer-PO sibling of `useOpenIntent` (`?open=`) and `useCreateIntent`
 * (`?new=1`), and built the same way so the three behave alike: fire once per
 * arrival, then `router.replace` so a refresh does not fire it again.
 *
 * Used by Order Entry to open a NEW order pre-filled from a reviewed buyer PO
 * (doc/order/digitalisation-plan.md §2). It opens a form; it saves nothing.
 */
export function useDraftIntent(onDraft: (id: string) => void) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const fire = useEffectEvent(onDraft);

  /* THE URL FIRST, THEN THE ORDER. Next drops a server action still in flight when a navigation
     starts, so opening the order before this `replace` lost its sample list for good. */
  const held = useRef<string | null>(null);

  useEffect(() => {
    const id = params.get("draft");
    if (!id) {
      if (held.current) fire(held.current);
      held.current = null;
      return;
    }
    held.current = id;
    const next = new URLSearchParams(params.toString());
    next.delete("draft");
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [params, pathname, router]);
}

/**
 * Runs `run` once, after the render that mounts it. Order Entry's sample fill lives below that
 * screen's early return, where no hook may go, and must see the PO's rows already in state.
 */
export function RunOnce({ run }: { run: () => void }) {
  const done = useRef(false);
  const fire = useEffectEvent(run);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    fire();
  }, []);
  return null;
}
