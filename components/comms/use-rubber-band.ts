"use client";

import { useEffect, useRef, type RefObject } from "react";

/**
 * WHATSAPP'S END-OF-CHAT BOUNCE (user 2026-11-24, artifact "Chat bounce at the
 * last message"). On an iPhone, dragging past the last message in WhatsApp
 * lifts the messages a little and springs them back: a light jump that says
 * "nothing more below". Pulse stopped dead there instead.
 *
 * Why it is done by hand, not by the browser: app/globals.css sets
 * `overscroll-behavior: none` on every scroller in the app shell on phones,
 * because an iPhone drag past a list's end used to drag the WHOLE app and open
 * a blank strip under the message box. Undoing that for the chat list would
 * bring the strip back. So the native bounce stays off, and this moves only the
 * messages: a transform on `band`, the list's inner wrapper. The page, the
 * header and the message box never move.
 *
 * - Bottom: a drag UP while already at the newest message.
 * - Top: a drag DOWN at the oldest message, ONLY when nothing older remains
 *   (`top`). While older pages remain, reaching the top loads them instead.
 * - A sideways drag is left alone: that is swipe-to-reply (0876).
 * - Touch screens only; a mouse wheel has no end-of-list drag.
 * - The pull is damped on iOS's own curve (it gives less the further it goes),
 *   and the release springs back with a slight overshoot: the "jump".
 *   Reduced motion: it still moves with the finger, and snaps back without the
 *   spring.
 * - THE SIGNAL (user 2026-11-24: "at the end, show a signal that there is no
 *   message"). WhatsApp only bounces; Pulse also says it. The gap the pull opens
 *   shows a small pill, "No more messages" below the newest or "Start of the
 *   chat" above the oldest, fading in with the pull and out with the spring.
 *   The pills live OUTSIDE the scroller (`hints`), so they never add to its
 *   scroll height. They are aria-hidden: a picture of the bounce, not news.
 */
export function useRubberBand(
  scroller: RefObject<HTMLElement | null>,
  band: RefObject<HTMLElement | null>,
  { top, hints }: { top: boolean; hints?: { bottom: RefObject<HTMLElement | null>; top: RefObject<HTMLElement | null> } },
) {
  // Read at touch time, so the listeners are bound once and see the latest value.
  const topRef = useRef(top);
  useEffect(() => {
    topRef.current = top;
  }, [top]);

  useEffect(() => {
    const el = scroller.current;
    const b = band.current;
    if (!el || !b) return;
    if (!window.matchMedia("(pointer: coarse)").matches) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let startX = 0;
    let startY = 0;
    let decided = false;
    // 1 = pulling past the bottom, -1 = past the top, 0 = not ours.
    let edge: 1 | -1 | 0 = 0;

    const atBottom = () => el.scrollHeight - el.scrollTop - el.clientHeight < 2;
    const atTop = () => el.scrollTop <= 0;
    // iOS's own rubber-band curve: the pull gives less the further it goes and
    // can never reach the list's height. On a ~600px chat list a 100px drag
    // lifts ~50px and 200px ~93px, which is what WhatsApp shows in the user's
    // screen recording (2026-11-24: messages lift ~6–8% of the screen).
    const damp = (d: number) => {
      const h = el.clientHeight || 600;
      return h * (1 - 1 / ((d * 0.55) / h + 1));
    };

    // The pill for the edge being pulled, shown in step with the lift: fully
    // there by ~36px, so a short tug already reads as "that's the end".
    const hintFor = (e: 1 | -1) => (e === 1 ? hints?.bottom.current : hints?.top.current) ?? null;
    function showHint(e: 1 | -1, lift: number) {
      const h = hintFor(e);
      if (!h) return;
      h.style.transition = "none";
      h.style.opacity = String(Math.min(1, lift / 36));
      h.style.transform = `scale(${0.9 + 0.1 * Math.min(1, lift / 36)})`;
    }
    function hideHints() {
      for (const h of [hints?.bottom.current, hints?.top.current]) {
        if (!h) continue;
        h.style.transition = reduce ? "none" : "opacity 260ms ease-out, transform 260ms ease-out";
        h.style.opacity = "0";
        h.style.transform = "scale(.9)";
      }
    }

    function settle() {
      b!.style.transition = reduce ? "none" : "transform 480ms cubic-bezier(.2,.85,.3,1.15)";
      b!.style.transform = "";
      hideHints();
    }
    function clear() {
      b!.style.transition = "";
      b!.style.willChange = "";
    }

    function onStart(e: TouchEvent) {
      if (e.touches.length !== 1) {
        edge = 0;
        return;
      }
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      decided = false;
      edge = 0;
    }

    function onMove(e: TouchEvent) {
      if (e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (!decided) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        decided = true;
        if (Math.abs(dx) > Math.abs(dy)) return; // sideways: swipe-to-reply's
        if (dy < 0 && atBottom()) edge = 1;
        else if (dy > 0 && topRef.current && atTop()) edge = -1;
        if (!edge) return;
        b!.style.transition = "none";
        b!.style.willChange = "transform";
      }
      if (!edge) return;
      // The finger turned back: the list scrolls natively again.
      const pull = edge === 1 ? Math.max(0, -dy) : Math.max(0, dy);
      const lift = pull > 0 ? damp(pull) : 0;
      b!.style.transform = lift > 0 ? `translateY(${(edge === 1 ? -1 : 1) * lift}px)` : "";
      showHint(edge, lift);
    }

    function onEnd() {
      if (!edge) return;
      edge = 0;
      settle();
    }

    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: true });
    el.addEventListener("touchend", onEnd, { passive: true });
    el.addEventListener("touchcancel", onEnd, { passive: true });
    b.addEventListener("transitionend", clear);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
      b.removeEventListener("transitionend", clear);
      b.style.transform = "";
      clear();
      for (const h of [hints?.bottom.current, hints?.top.current]) if (h) h.style.opacity = "0";
    };
  }, [scroller, band, hints]);
}
