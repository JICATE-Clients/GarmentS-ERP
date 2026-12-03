/**
 * GarmentS-only AI features — the one switch (AGENTS.md, "AI features are
 * GarmentS-only"). Every new AI screen, button, action and cron checks this
 * before doing anything, so the code is inert wherever `AI_FEATURES` is not
 * set to "on" — including Raagam, should any of it ever be copied back.
 *
 * Server-side only: read it in a server component or server action and pass
 * the answer down as a prop. It is deliberately not a `NEXT_PUBLIC_` variable,
 * so the browser bundle never decides on its own.
 */
export function aiFeaturesEnabled(): boolean {
  // Case- and space-tolerant: "ON" in .env.local hid the ✨ Ask button on 2026-12-03.
  return process.env.AI_FEATURES?.trim().toLowerCase() === "on";
}
