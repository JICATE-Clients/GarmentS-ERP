"use client";

import { useEffect, useRef } from "react";

/** How far a message must be pulled before letting go quotes it. */
export const SWIPE_REPLY_AT = 64;
const MAX_PULL = 96;

/**
 * SWIPE TO REPLY (user 2026-11-21, artifact "Swipe to reply in Pulse", A:
 * "whatsapp la swipe panni reply pannumola athu mari pulse layum venum").
 *
 * Touch only, and RIGHT only: a finger pulling a message to the right slides
 * it (with the ↩ coming in from the left edge); past SWIPE_REPLY_AT a short
 * buzz says it will count, and letting go calls `onReply`. Short of it, the
 * message springs back and nothing happens. A gesture that starts mostly
 * vertical is a scroll and is left alone; so is one that starts on something
 * that scrolls sideways itself (a strip of photos) or on a text box.
 *
 * Moves the DOM directly — a re-render per finger move would be a re-render of
 * the whole message 60 times a second. Spread `ref` on the row, `iconRef` on
 * the ↩ (drawn hidden, absolutely to the left of the row).
 */
export function useSwipeReply(enabled: boolean, onReply: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const iconRef = useRef<HTMLSpanElement>(null);
  const reply = useRef(onReply);
  useEffect(() => {
    reply.current = onReply;
  }, [onReply]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let x0 = 0;
    let y0 = 0;
    let dx = 0;
    let mode: null | "h" | "v" = null;
    let armed = false;

    const paint = (x: number, animate: boolean) => {
      el.style.transition = animate ? "transform 180ms ease-out" : "none";
      el.style.transform = x ? `translateX(${x}px)` : "";
      const icon = iconRef.current;
      if (icon) {
        const k = Math.min(1, x / SWIPE_REPLY_AT);
        icon.style.transition = animate ? "opacity 180ms, transform 180ms" : "none";
        icon.style.opacity = String(k);
        icon.style.transform = `scale(${0.6 + 0.4 * k})`;
      }
    };
    const scrollsSideways = (from: EventTarget | null) => {
      for (let n = from as HTMLElement | null; n && n !== el; n = n.parentElement) {
        if (n.matches("input, textarea, [contenteditable=true], [data-no-swipe]")) return true;
        if (n.scrollWidth > n.clientWidth + 1) {
          const ox = getComputedStyle(n).overflowX;
          if (ox === "auto" || ox === "scroll") return true;
        }
      }
      return false;
    };

    const onStart = (e: TouchEvent) => {
      mode = null;
      dx = 0;
      armed = false;
      if (e.touches.length !== 1 || scrollsSideways(e.target)) {
        mode = "v";
        return;
      }
      x0 = e.touches[0].clientX;
      y0 = e.touches[0].clientY;
    };
    const onMove = (e: TouchEvent) => {
      if (mode === "v" || e.touches.length !== 1) return;
      const ddx = e.touches[0].clientX - x0;
      const ddy = e.touches[0].clientY - y0;
      if (mode === null) {
        if (Math.abs(ddx) < 8 && Math.abs(ddy) < 8) return;
        mode = ddx > 0 && Math.abs(ddx) > Math.abs(ddy) * 1.2 ? "h" : "v";
        if (mode === "v") return;
      }
      // Past the mark it still follows, but stiffly — the pull has done its job.
      dx = ddx <= SWIPE_REPLY_AT ? Math.max(0, ddx) : Math.min(MAX_PULL, SWIPE_REPLY_AT + (ddx - SWIPE_REPLY_AT) * 0.35);
      paint(dx, false);
      if (!armed && dx >= SWIPE_REPLY_AT) {
        armed = true;
        try {
          navigator.vibrate?.(12);
        } catch {
          /* no vibration on this device */
        }
      } else if (armed && dx < SWIPE_REPLY_AT) armed = false;
    };
    const onEnd = () => {
      if (mode === "h") {
        paint(0, true);
        if (armed) reply.current();
      }
      mode = null;
      dx = 0;
      armed = false;
    };

    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: true });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
      el.style.transform = "";
    };
  }, [enabled]);

  return { ref, iconRef };
}
