/**
 * A sidebar section's OWN colour (user 2026-11-26 "apply", artifact
 * https://claude.ai/artifact/DEtnz3z6SEivv6bTX6rxvG, option A + 1 — Help &
 * Repairs only). A section with a tint keeps its icon on a light tile of that
 * colour, and the tile fills solid while the screen in view is inside it. A
 * section without one keeps the plain grey icon and the `--hue` lit tile.
 *
 * Full class strings, never built at runtime: Tailwind only generates what it
 * finds written out.
 */
export type NavTint = "blue" | "amber" | "violet" | "teal";

export const NAV_TINT: Record<NavTint, { soft: string; solid: string }> = {
  blue: {
    soft: "bg-blue-100 text-blue-700 dark:bg-blue-400/15 dark:text-blue-300",
    solid: "bg-blue-600 text-white dark:bg-blue-500",
  },
  amber: {
    soft: "bg-amber-100 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300",
    solid: "bg-amber-500 text-white dark:bg-amber-500",
  },
  violet: {
    soft: "bg-violet-100 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300",
    solid: "bg-violet-600 text-white dark:bg-violet-500",
  },
  teal: {
    soft: "bg-teal-100 text-teal-700 dark:bg-teal-400/15 dark:text-teal-300",
    solid: "bg-teal-600 text-white dark:bg-teal-500",
  },
};
