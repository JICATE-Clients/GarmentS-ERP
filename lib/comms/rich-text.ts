/**
 * THE MESSAGE BOX SHOWS FORMATTING LIVE (user 2026-11-16, artifact "Pulse Live
 * Formatting", option A): the composer is a Tiptap editor, so Bold makes the
 * text bold as it is typed instead of wrapping it in `**`.
 *
 * What is SENT is unchanged — the same plain-text markers lib/comms/format.ts
 * parses (`**b**` `_i_` `__u__` `~~s~~` `` `c` `` `[t](url)`, "- ", "1. ", "> ",
 * ``` fences). So every message already sent reads exactly as before, and
 * every reader draws a new one with the same renderer. This file is the one
 * place that turns the editor's document back into that text.
 *
 * Pure: it reads Tiptap's JSON, never the DOM, so it runs anywhere.
 */
import type { JSONContent } from "@tiptap/react";

type Mark = { type: string; attrs?: Record<string, unknown> };

/** Outermost first. A link wraps everything inside it; code sits innermost. */
const MARK_ORDER = ["link", "bold", "italic", "underline", "strike", "code"];
const MARKER: Record<string, string> = { bold: "**", italic: "_", underline: "__", strike: "~~", code: "`" };

function sortMarks(marks: Mark[] | undefined): Mark[] {
  return (marks ?? [])
    .filter((m) => MARK_ORDER.includes(m.type))
    .sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type));
}

function sameMark(a: Mark, b: Mark): boolean {
  return a.type === b.type && (a.type !== "link" || a.attrs?.href === b.attrs?.href);
}

function opener(m: Mark): string {
  return m.type === "link" ? "[" : MARKER[m.type];
}

function closer(m: Mark): string {
  return m.type === "link" ? `](${String(m.attrs?.href ?? "")})` : MARKER[m.type];
}

/**
 * A block's inline content → text with markers. Marks stay open across
 * neighbouring pieces that share them, so bold text with an italic word inside
 * reads `**a _b_ c**`, not `**a **_**b**_** c**`. Spaces at the edge of a
 * marked run move outside it — the reader needs `**word** `, never `**word **`.
 */
function inline(nodes: JSONContent[] | undefined): string {
  let out = "";
  let open: Mark[] = [];
  let pending = ""; // trailing spaces held until we know whether a mark closes

  const closeTo = (keep: number) => {
    for (let i = open.length - 1; i >= keep; i--) out += closer(open[i]);
    open = open.slice(0, keep);
  };

  for (const n of nodes ?? []) {
    if (n.type === "hardBreak") {
      closeTo(0);
      out += pending + "\n";
      pending = "";
      continue;
    }
    if (n.type !== "text" || !n.text) continue;
    const marks = sortMarks(n.marks as Mark[] | undefined);
    // A link whose text IS its address is sent bare; the reader links it again.
    const bareLink = marks.find((m) => m.type === "link" && m.attrs?.href === n.text);
    const want = bareLink ? marks.filter((m) => m !== bareLink) : marks;

    let keep = 0;
    while (keep < open.length && keep < want.length && sameMark(open[keep], want[keep])) keep++;
    if (keep < open.length) closeTo(keep);
    out += pending;
    pending = "";

    let text = n.text;
    if (want.length > keep && !want.some((m) => m.type === "code")) {
      const lead = /^\s*/.exec(text)![0];
      out += lead;
      text = text.slice(lead.length);
    }
    for (const m of want.slice(keep)) {
      out += opener(m);
      open.push(m);
    }
    if (open.length > 0 && !open.some((m) => m.type === "code")) {
      const trail = /\s*$/.exec(text)![0];
      pending = trail;
      text = text.slice(0, text.length - trail.length);
    }
    out += text;
  }
  closeTo(0);
  return out + pending;
}

function blockText(node: JSONContent): string[] {
  switch (node.type) {
    case "paragraph":
      return inline(node.content).split("\n");
    case "codeBlock":
      return ["```", ...(node.content ?? []).map((c) => c.text ?? "").join("").split("\n"), "```"];
    case "blockquote":
      return (node.content ?? []).flatMap(blockText).map((l) => `> ${l}`);
    case "bulletList":
    case "orderedList": {
      const start = Number(node.attrs?.start ?? 1);
      // The reader draws one level of list, so a nested list is flattened into it.
      return (node.content ?? []).flatMap((item, i) => {
        const lines = (item.content ?? []).flatMap(blockText);
        const mark = node.type === "bulletList" ? "- " : `${start + i}. `;
        const [first = "", ...rest] = lines;
        return [mark + first, ...rest.map((l) => (/^(- |\d{1,4}\. )/.test(l) ? l : `   ${l}`))];
      });
    }
    default:
      return node.content ? node.content.flatMap(blockText) : node.text ? [node.text] : [];
  }
}

/** The editor's document → the message text that is sent. */
export function docToMessage(doc: JSONContent): string {
  return (doc.content ?? []).flatMap(blockText).join("\n").replace(/\s+$/, "");
}

/** Plain text (a smart reply) → a document, one paragraph per line, no formatting read. */
export function textToDoc(text: string): JSONContent {
  return {
    type: "doc",
    content: text.split("\n").map((line) => (line ? { type: "paragraph", content: [{ type: "text", text: line }] } : { type: "paragraph" })),
  };
}
