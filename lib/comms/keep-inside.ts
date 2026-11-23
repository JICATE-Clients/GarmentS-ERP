/**
 * Slide a floating bar sideways until it sits wholly inside the box that
 * clips it (user 2026-11-21: on a phone the quick-reaction bar ran off the
 * right edge — 😢, 🙏 and ＋ were cut by the message list).
 *
 * Used as a callback ref, so it needs no hook and works on a bar that only
 * mounts while open. It measures against the nearest scrolling ancestor (the
 * message list, whose scrollbar is the edge that cut it) and the viewport,
 * whichever is tighter, and shifts with `transform` — Tailwind's translate
 * utilities write the separate `translate` property, so a `-translate-y-1/2`
 * on the same bar keeps working.
 */
export function keepInside(el: HTMLElement | null, gap = 4): void {
  if (!el) return;
  el.style.transform = "";
  const r = el.getBoundingClientRect();
  let left = gap;
  let right = window.innerWidth - gap;
  for (let p = el.parentElement; p; p = p.parentElement) {
    const ox = getComputedStyle(p).overflowX;
    if (ox === "visible") continue;
    const b = p.getBoundingClientRect();
    left = Math.max(left, b.left + p.clientLeft + gap);
    right = Math.min(right, b.left + p.clientLeft + p.clientWidth - gap);
    break;
  }
  let dx = 0;
  if (r.right > right) dx = right - r.right;
  if (r.left + dx < left) dx = left - r.left;
  if (dx) el.style.transform = `translateX(${Math.round(dx)}px)`;
}
