import type { Action } from "@/lib/auth/types";
import type { ScreenBlock } from "./service";

/**
 * PER-PERSON SCREEN BLOCKS, PACKED FOR THE WIRE (2026-11-19, "Users page
 * still loading").
 *
 * The Users page hands every person's blocks to the browser, because the
 * list's "Changes for this person" column and both editors read them there.
 * Sent as objects that was 10,390 × `{ module, screen, action }` — 1.2 MB of
 * the same few hundred screen paths repeated, ten times the rest of the page,
 * and seconds of download and parsing on a phone.
 *
 * So each distinct `module|screen` is sent ONCE, in `screens`, and a person's
 * blocks become one string of `<index><action letter>` tokens. `unpackBlocks`
 * gives back exactly the `ScreenBlock[]` the screens already read — nothing
 * downstream changes, which is the point: a save still replaces the whole set,
 * so the editor must hold every block it was given, never a lazy subset.
 */

export interface PackedBlocks {
  /** Each distinct "module|screen", once. */
  screens: string[];
  /** email → tokens like "12v 12e 40d" (index into `screens` + action letter). */
  byEmail: Record<string, string>;
}

const LETTER: Record<string, string> = { view: "v", create: "c", edit: "e", delete: "d", approve: "a", export: "x" };
const ACTION: Record<string, Action> = Object.fromEntries(
  Object.entries(LETTER).map(([a, l]) => [l, a as Action]),
);

export function packBlocks(users: readonly { email: string; blocks: readonly ScreenBlock[] }[]): PackedBlocks {
  const index = new Map<string, number>();
  const screens: string[] = [];
  const byEmail: Record<string, string> = {};
  for (const u of users) {
    if (u.blocks.length === 0) continue;
    const tokens: string[] = [];
    for (const b of u.blocks) {
      const key = `${b.module}|${b.screen}`;
      let i = index.get(key);
      if (i === undefined) {
        i = screens.length;
        screens.push(key);
        index.set(key, i);
      }
      // An action with no letter (a future one) travels spelled out, after a "~".
      tokens.push(`${i}${LETTER[b.action] ?? `~${b.action}`}`);
    }
    byEmail[u.email] = tokens.join(" ");
  }
  return { screens, byEmail };
}

export function unpackBlocks(packed: PackedBlocks, email: string): ScreenBlock[] {
  const s = packed.byEmail[email];
  if (!s) return [];
  const out: ScreenBlock[] = [];
  for (const tok of s.split(" ")) {
    const m = /^(\d+)(?:~(.+)|(.))$/.exec(tok);
    if (!m) continue;
    const key = packed.screens[Number(m[1])];
    if (key === undefined) continue;
    const bar = key.indexOf("|");
    const action = m[2] ? (m[2] as Action) : ACTION[m[3]];
    if (!action) continue;
    out.push({ module: key.slice(0, bar), screen: key.slice(bar + 1), action });
  }
  return out;
}
