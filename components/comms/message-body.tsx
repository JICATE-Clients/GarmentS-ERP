import type { ReactNode } from "react";
import { fmtDate, fmtTime } from "@/lib/format";
import { parseBlocks, parseInline, type Inline } from "@/lib/comms/format";
import { bodyPieces, linkPieces } from "@/lib/comms/types";
import { cn } from "@/lib/utils";
import { nameCase } from "@/lib/comms/name-case";
import { RecordChip } from "./record-chip";

/**
 * A message's text with its `<@uuid>` mentions drawn as @Name chips and its
 * `<rec:kind:uuid>` links drawn as record chips (resolved for the viewer —
 * see record-chip.tsx).
 *
 * Names come from the conversation's own member list (`names`), never from the
 * token — the body stores the id so a rename never rewrites history. An id the
 * map does not know (a member since removed, a token typed by hand) renders as
 * "@someone": a raw uuid printed at the operator is the failure `creatorName()`
 * exists to prevent (AGENTS.md "Created Date / Created User").
 *
 * FORMATTING (user 2026-10-29): bold, italic, underline, strike, code, links,
 * lists, quotes and code blocks, parsed by lib/comms/format.ts into a tree and
 * drawn as React elements — still NO HTML from the message, so nothing a
 * colleague types can inject markup into anyone else's screen. http(s) URLs
 * become links (`linkPieces`, which refuses every other scheme), opened in a
 * new tab with no opener and no referrer, so a link cannot reach back into
 * the ERP tab.
 */
export function MessageBody({
  body,
  names,
  meId,
  className,
  recordLinks = true,
  trailer,
}: {
  body: string | null;
  names: Map<string, string | null>;
  meId: string;
  className?: string;
  /** False when the whole message is already a link (Saved, Search). */
  recordLinks?: boolean;
  /**
   * Drawn at the END of the last paragraph — a chat bubble's time, floated
   * right, so a short message keeps its time on the same line as WhatsApp does
   * ("3471  2:00 PM ✓✓"). After any other last block it gets a line of its own.
   */
  trailer?: ReactNode;
}) {
  const ctx: Ctx = { names, meId, recordLinks, links: true };
  const blocks = parseBlocks(body);
  const lastIsText = blocks.length > 0 && !["code", "quote", "ul", "ol"].includes(blocks[blocks.length - 1].kind);
  return (
    <div className={cn("space-y-1 break-words text-[15px] leading-[21px] text-foreground max-md:text-[16px] max-md:leading-6", className)}>
      {blocks.map((b, i) => {
        switch (b.kind) {
          case "code":
            return (
              <pre key={i} className="overflow-x-auto whitespace-pre rounded-md border border-border bg-surface-muted px-3 py-2 font-mono text-xs">
                {b.text}
              </pre>
            );
          case "quote":
            return (
              <blockquote key={i} className="whitespace-pre-wrap border-l-2 border-border pl-3 text-muted-foreground">
                {inline(parseInline(b.text), ctx)}
              </blockquote>
            );
          case "ul":
            return (
              <ul key={i} className="list-disc space-y-0.5 pl-5">
                {b.items.map((it, j) => (
                  <li key={j} className="whitespace-pre-wrap">{inline(parseInline(it), ctx)}</li>
                ))}
              </ul>
            );
          case "ol":
            return (
              <ol key={i} start={b.start} className="list-decimal space-y-0.5 pl-6">
                {b.items.map((it, j) => (
                  <li key={j} className="whitespace-pre-wrap">{inline(parseInline(it), ctx)}</li>
                ))}
              </ol>
            );
          default:
            // A <div>, not a <p>: the trailer (a channel row's ☺ · ↩ · ⌄) opens
            // the quick-reaction bar, the emoji picker and the ⌄ menu INSIDE
            // this block, and each of those is a <div> — illegal inside a <p>,
            // so React reported a hydration error on every open (2026-11-19).
            return (
              <div key={i} className="whitespace-pre-wrap">
                {inline(parseInline(b.text), ctx)}
                {i === blocks.length - 1 && trailer}
              </div>
            );
        }
      })}
      {trailer && !lastIsText && <div className="flow-root">{trailer}</div>}
    </div>
  );
}

type Ctx = { names: Map<string, string | null>; meId: string; recordLinks: boolean; links: boolean };

function inline(nodes: Inline[], ctx: Ctx): ReactNode[] {
  return nodes.map((n, i) => {
    switch (n.t) {
      case "code":
        return (
          <code key={i} className="rounded bg-surface-muted px-1 py-0.5 font-mono text-[0.85em] text-danger">
            {n.text}
          </code>
        );
      case "b":
        return <strong key={i} className="font-semibold">{inline(n.children, ctx)}</strong>;
      case "i":
        return <em key={i}>{inline(n.children, ctx)}</em>;
      case "u":
        return <u key={i} className="underline-offset-2">{inline(n.children, ctx)}</u>;
      case "s":
        return <s key={i}>{inline(n.children, ctx)}</s>;
      case "link":
        // A MENTION PASTED FROM SLACK (user 2026-11-28, artifact "Pulse Mixed
        // Mentions"): Slack copies "@NOOR" as a link to that person's Slack
        // profile, and Pulse kept it as a dark underlined link. Drawn in the
        // mention band instead — it never alerted anyone, so it is not made a
        // Pulse mention; it only stops looking like a different thing.
        if (isSlackMention(n)) {
          return (
            <span key={i} className={MENTION_CHIP}>
              {labelText(n.label).trim()}
            </span>
          );
        }
        // `links` is false only INSIDE a link's own label, where a second <a>
        // would be invalid HTML.
        return ctx.links ? (
          <a
            key={i}
            href={n.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            title={n.url}
            className="text-primary underline underline-offset-2 hover:text-primary-hover"
          >
            {inline(n.label, { ...ctx, links: false })}
          </a>
        ) : (
          <span key={i} className="text-primary">{inline(n.label, ctx)}</span>
        );
      default:
        return <span key={i}>{tokens(n.text, ctx)}</span>;
    }
  });
}

/** A link's visible words, whatever formatting is inside it. */
function labelText(nodes: Inline[]): string {
  return nodes.map((n) => ("text" in n ? n.text : "children" in n ? labelText(n.children) : labelText(n.label))).join("");
}

/** "@Name" linked to a Slack page: a mention copied out of Slack. */
function isSlackMention(n: { label: Inline[]; url: string }): boolean {
  if (!/^\s*@\S/.test(labelText(n.label))) return false;
  try {
    const host = new URL(n.url).hostname.toLowerCase();
    return host === "slack.com" || host.endsWith(".slack.com");
  } catch {
    return false;
  }
}

/**
 * SLACK'S MENTION (user 2026-11-28, artifact "Pulse Mention Look", option A:
 * "mention panna bold aa theriya kudathu"): the weight of the text around it,
 * Slack's blue on a pale band with 3px corners and a 2px pad. Fixed colours
 * (--mention-* in globals.css), not the theme's. `inline-block` is what keeps
 * an author's Bold or Underline from reaching it (artifact "Pulse Mixed
 * Mentions"): a text decoration cannot be undone by a child, only stopped at an
 * inline-block; `font-normal` undoes the bold.
 */
const MENTION_BAND = "inline-block rounded-[3px] px-0.5 font-normal no-underline";
// Slack's own colours as each token's fallback: the band stays blue (and yellow
// for you) even where a stylesheet without the --mention-* tokens is served.
const MENTION_CHIP = `${MENTION_BAND} bg-[var(--mention-bg,#e8f5fa)] text-[var(--mention-fg,#1264a3)]`;
const MENTION_ME = `${MENTION_BAND} bg-[var(--mention-me-bg,#fdf3c7)] text-[var(--mention-me-fg,#1d1c1d)]`;

/** Plain text → mention chips, record chips and bare http(s) links. */
function tokens(text: string, ctx: Ctx): ReactNode[] {
  return bodyPieces(text).map((p, i) =>
    "text" in p ? (
      <span key={i}>
        {linkPieces(p.text).map((l, j) =>
          "url" in l && ctx.links ? (
            <a
              key={j}
              href={l.url}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="break-all text-primary underline underline-offset-2 hover:text-primary-hover"
            >
              {l.url}
            </a>
          ) : (
            <span key={j}>{"url" in l ? l.url : l.text}</span>
          ),
        )}
      </span>
    ) : "record" in p ? (
      <RecordChip key={i} kind={p.record.kind} id={p.record.id} link={ctx.recordLinks} />
    ) : (
      // SMALL CHIPS (user 2026-11-06, screenshot 114031 and the "smaller
      // @mention chips" artifact): 12px medium on a round pill, the name in
      // Title Case — display only, the stored name and the token are untouched.
      <span
        key={i}
        // A mention of YOU on Slack's yellow (MENTION_BAND, above).
        className={p.mention === ctx.meId ? MENTION_ME : MENTION_CHIP}
      >
        @{nameCase(ctx.names.get(p.mention) ?? "someone")}
      </span>
    ),
  );
}

/** "3:05 pm" — the app's clock (lib/format.ts), from a timestamp. */
export function clockTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  return fmtTime(`${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`);
}

/**
 * When a message was last edited, for the tooltip on "(edited)" / "Edited"
 * (user 2026-11-16, artifact "Edited Time Tooltip"): only the date and time, no
 * "Edited" word — "Today at 9:41 AM", "Yesterday at 5:12 PM", else
 * "14/11/2026 at 6:32 PM" (DD/MM/YYYY, never "Nov 14th").
 */
export function editedTimeLabel(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const day = new Date();
  let when = fmtDate(iso);
  if (dayKey(iso) === dayKey(day.toISOString())) when = "Today";
  else {
    day.setDate(day.getDate() - 1);
    if (dayKey(iso) === dayKey(day.toISOString())) when = "Yesterday";
  }
  return `${when} at ${clockTime(iso)}`;
}

/** Calendar-day key in the viewer's time zone, for day separators. */
export function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Two-letter initials for an avatar disc. */
export function initials(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return ((parts[0][0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] ?? "" : "")).toUpperCase();
}
