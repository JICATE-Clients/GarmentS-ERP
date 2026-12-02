import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

type Variant = "primary" | "outline" | "ghost" | "danger" | "subtle" | "approve" | "ai";
type Size = "sm" | "md" | "lg" | "icon";

/**
 * WEIGHT IS PART OF THE VARIANT, NOT A SHARED BASE (client 2026-09-07,
 * Archivo weight spec: "Primary button → 700", "Secondary button → 600").
 * `primary` and `danger` are the screen's decisive actions (Save, Delete) and
 * take the system's emphasis tier; `outline` is this app's actual secondary
 * button shape (see e.g. every Sheet's "Cancel") and takes the identification
 * tier one step down. `ghost`/`subtle` stay at the base `font-medium` below —
 * neither is "primary" or "secondary" in the spec's sense, both are low-
 * emphasis actions (a row's own icon button, a filter toggle), and bumping
 * them too would be the "excessive bold" the spec explicitly warns against.
 */
const PRIMARY =
  "bg-primary text-primary-foreground hover:bg-primary-hover shadow-sm font-bold";

/*
 * `ty-btn-*` are NEW LOOK markers (the topbar switch, app/globals.css): they
 * add sheen and press states, never the colour itself.
 *
 * `approve` IS GREEN IN BOTH LOOKS (2026-10-16). It used to borrow PRIMARY and
 * turn green only under New look — and inside the Raagam skin it never turned
 * green at all, because the skin repaints any `bg-primary` button with its
 * pastel-blue gradient. Green is reserved for success, and an Approve is the
 * one ordinary button that says so, so it no longer carries `bg-primary`.
 *
 * `danger` and `approve` fill with the `*-solid` tokens, not `bg-danger` /
 * `bg-success`: those are TEXT colours, and dark `--danger` under white text
 * is 2.77:1.
 */
const variants: Record<Variant, string> = {
  primary: `ty-btn-solid ty-btn-primary ${PRIMARY}`,
  approve:
    "ty-btn-solid ty-btn-approve bg-success-solid text-white hover:bg-success-solid-hover shadow-sm font-bold",
  outline:
    "ty-btn-outline border border-border bg-surface text-foreground hover:bg-surface-muted font-semibold",
  ghost: "ty-btn-ghost text-foreground hover:bg-surface-muted",
  danger:
    "ty-btn-solid ty-btn-danger bg-danger-solid text-white hover:bg-danger-solid-hover shadow-sm font-bold",
  subtle: "ty-btn-subtle bg-surface-muted text-foreground hover:bg-border",
  /* THE AI BUTTON (user 2026-12-01, artifact "Costing Fill-from Buttons", option E): the
     one control that hands work to the AI, while there is still work to hand it. A tinted
     teal → violet face, a gradient edge, a breathing halo and a twinkling first icon, all
     in `.ty-btn-ai` (app/globals.css). Same 36px / 8px shape as every button, and never
     FILLED, so Save stays the one filled step. Once the AI has done its job, the caller
     switches to `outline`, so the button settles instead of shouting at a finished sheet. */
  ai: "ty-btn-ai font-semibold",
};

// `@2xl/editor:h-8` joins `md`/`icon` to the compact density scale (see
// input.tsx and doc/ui/LAYOUT.md §Density). Its blast radius is narrower than it
// looks, and deliberately so: both editor surfaces put `@container/editor` on
// the CONTENT wrapper only (sheet.tsx:354, master-full-screen.tsx:249) while the
// footer is a sibling band outside it. So Save/Cancel keep their 36px target —
// they are the primary action and sit alone on a line, not beside a field —
// while a `size="md"` button rendered INSIDE the form drops to 32px and stops
// standing 4px proud of the inputs around it.
//
// `sm` (h-8) is already compact, which is why ChildGrid's `+ Add` / remove-row
// buttons never showed the problem.
//
// ONE SHAPE, TWO HEIGHTS (user 2026-10-06, the Pending/Updated/Draft box as the
// shape for the whole app). Every size takes `rounded-control` (8px, fixed —
// see app/globals.css) and the only heights are 36px and 32px. `lg` used to be
// a 44px / 8px CTA beside 36px / 6px everything else; it is now `md` without
// the editor compaction, so a standalone CTA keeps its 36px target and the 87
// call sites did not have to change. A height or radius in a call site's
// `className` is refused by `npm run check:button-shape` — the size is the
// button's, not the screen's.
const sizes: Record<Size, string> = {
  sm: "h-8 px-3 text-xs rounded-control gap-1.5",
  md: "h-9 @2xl/editor:h-8 px-4 text-sm rounded-control gap-2",
  lg: "h-9 px-4 text-sm rounded-control gap-2",
  icon: "h-9 w-9 @2xl/editor:h-8 @2xl/editor:w-8 rounded-control",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

/**
 * The button's class string, on its own.
 *
 * Extracted so a control that must be an `<a>` rather than a `<button>` can look
 * identical without restating the list — the same reason `lib/ui/sizes.ts` was
 * pulled out of `field.tsx`. `RowActions`'s `editHref` is the first caller: a
 * list rendered by a SERVER component cannot be handed an `onEdit` closure, so
 * its Edit control has to be a link, and a hand-copied class list is how the two
 * drift apart on the next focus-ring change.
 *
 * Nesting a `<button>` inside an `<a>` was the alternative and is not one: it is
 * invalid HTML and puts two stops in the Tab path for one control.
 */
export function buttonClasses({
  variant = "primary",
  size = "md",
  className,
}: { variant?: Variant; size?: Size; className?: string } = {}): string {
  return cn(
    "ty-button inline-flex items-center justify-center font-medium transition-colors",
    // Icons inside a button are sized and pinned by the button, never by
    // whatever the caller passed — an unconstrained svg stretches to fill
    // and reads as a distorted icon (client 2026-07-24 #6).
    "[&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
    // Focus: a plain 2px ring, no offset. `ring-offset-1` was leaving a 1px
    // gap in Tailwind's default offset colour — WHITE — so a focused button
    // read as 1px white + 2px indigo while a focused Input read as a solid
    // 2px indigo. Correct-looking on a white card, wrong on any tinted
    // surface, and broken outright once dark mode is wired (client
    // 2026-07-25). Matches input.tsx / select.tsx / combobox.tsx exactly.
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    "disabled:pointer-events-none disabled:opacity-50",
    variants[variant],
    sizes[size],
    className,
  );
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "primary", size = "md", ...props }, ref) => (
    <button ref={ref} className={buttonClasses({ variant, size, className })} {...props} />
  ),
);
Button.displayName = "Button";
