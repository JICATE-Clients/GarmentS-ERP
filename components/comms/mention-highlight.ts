import { Extension } from "@tiptap/react";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { memberMentionSpans, type CommMember } from "@/lib/comms/types";

/**
 * BLUE @MENTIONS WHILE TYPING (user 2026-12-01, artifact "Blue Mentions":
 * "type pannum bothe … mention pandravanga name aa slack mari blue clr la
 * kaattanum"). A sent mention has been Slack's blue since 2026-11-28
 * (message-body.tsx); in the box it was ordinary text until Send.
 *
 * A DECORATION, NOT A NODE. The document still holds the plain "@Name" text, so
 * `docToMessage`, drafts, the picked map and `withMemberMentions` are untouched
 * — nothing about what is SENT changes. What is painted is exactly what the
 * send will turn into a mention: a name picked from the @ list (`labels`), or
 * any `@Name` of a member, pasted or typed (`memberMentionSpans`, the send's
 * own patterns). A name that matches nobody stays plain.
 */
export type MentionSource = {
  members: CommMember[];
  meId: string;
  /** The "@Name" labels picked from the list (the composer's `picked` keys). */
  labels: string[];
};

/** Sent as a transaction's meta when the members or the picks change. */
export const mentionHighlightKey = new PluginKey("pulseMentionHighlight");

// The sent chip's colours (--mention-* in globals.css). Inline, not the chip's
// inline-block: a caret beside an inline-block in a contenteditable misplaces.
const BLUE = "rounded-[3px] bg-[var(--mention-bg,#e8f5fa)] text-[var(--mention-fg,#1264a3)]";

/** A textblock's text with one character per position (a hard break is one). */
export function blockText(node: { textBetween: (from: number, to: number, sep?: string, leaf?: string) => string; content: { size: number } }): string {
  return node.textBetween(0, node.content.size, undefined, "￼");
}

/** The ranges of `text` that are mentions: picked labels first, then members' names. */
export function mentionSpans(text: string, src: MentionSource): { from: number; to: number }[] {
  if (!text.includes("@")) return [];
  const spans: { from: number; to: number }[] = [];
  const free = (from: number, to: number) => !spans.some((s) => from < s.to && to > s.from);
  // Longest label first, as the send replaces them ("@ANBU SELVAN" before "@ANBU").
  for (const label of [...src.labels].filter((l) => l.startsWith("@")).sort((a, b) => b.length - a.length)) {
    for (let i = text.indexOf(label); i >= 0; i = text.indexOf(label, i + label.length)) {
      if (free(i, i + label.length)) spans.push({ from: i, to: i + label.length });
    }
  }
  for (const s of memberMentionSpans(text, src.members, src.meId)) {
    if (free(s.from, s.to)) spans.push(s);
  }
  return spans;
}

const NAME = "pulseMentionHighlight";
const NOBODY: MentionSource = { members: [], meId: "", labels: [] };
type Holder = { storage: unknown };
const stored = (ed: Holder) => (ed.storage as Record<string, { source: MentionSource } | undefined>)[NAME];

/** Who the box may mention right now (kept in the extension's storage, not a
 *  React ref: the plugin reads it while the editor draws). */
export function mentionSource(ed: Holder): MentionSource {
  return stored(ed)?.source ?? NOBODY;
}
export function setMentionSource(ed: Holder, source: MentionSource): void {
  const s = stored(ed);
  if (s) s.source = source;
}

/** The editor extension. */
export const MentionHighlight = Extension.create<Record<string, never>, { source: MentionSource }>({
  name: NAME,
  addStorage() {
    return { source: NOBODY };
  },
  addProseMirrorPlugins() {
    const storage = this.storage;
    return [
      new Plugin({
        key: mentionHighlightKey,
        props: {
          // Recomputed per view update: a message is a few short blocks.
          decorations(state) {
            const found: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              if (!node.isTextblock) return true;
              for (const s of mentionSpans(blockText(node), storage.source)) {
                found.push(Decoration.inline(pos + 1 + s.from, pos + 1 + s.to, { class: BLUE }));
              }
              return false;
            });
            return found.length ? DecorationSet.create(state.doc, found) : DecorationSet.empty;
          },
        },
      }),
    ];
  },
});
