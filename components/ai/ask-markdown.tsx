import { Fragment, type ReactNode } from "react";

/**
 * Ask GarmentS — renders the assistant's answer (GarmentS-only, 2026-12-03).
 *
 * The model answers in light markdown: paragraphs, "- " bullets, "1." lists,
 * **bold**, `code`, "#" headings and pipe tables. Until this file the answer was
 * printed as raw text, so every bullet showed its "- " (user screenshot 4477).
 *
 * Deliberately tiny and dependency-free: no HTML is ever parsed or injected — the
 * text only ever becomes React text nodes, so an answer quoting a record that
 * contains "<script>" stays inert. It also renders a half-streamed answer safely:
 * an unclosed "**" or a table still arriving just shows as text until it closes.
 */

function inline(text: string): ReactNode[] {
  // **bold** and `code`; anything else is plain text.
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={i} className="font-semibold text-foreground">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return <code key={i} className="rounded bg-surface-muted px-1 font-mono text-[0.85em]">{part.slice(1, -1)}</code>;
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}

const BULLET = /^\s*[-*•]\s+/;
const NUMBERED = /^\s*\d+[.)]\s+/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const HEADING = /^\s*#{1,6}\s+/;

const cells = (row: string) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
/** A figure — right-aligned in a table, as numbers are everywhere else in the app. */
const isFigure = (s: string) => /^[-+]?[\d,]+(\.\d+)?\s*%?$/.test(s.replace(/^(USD|EUR|GBP|INR|₹|\$|€|£)\s*/i, ""));

export function AskMarkdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (TABLE_ROW.test(line)) {
      const rows: string[] = [];
      while (i < lines.length && (TABLE_ROW.test(lines[i]) || TABLE_RULE.test(lines[i]))) rows.push(lines[i++]);
      const hasHead = rows.length > 1 && TABLE_RULE.test(rows[1]);
      const head = hasHead ? cells(rows[0]) : null;
      const body = rows.filter((r, k) => !TABLE_RULE.test(r) && !(hasHead && k === 0)).map(cells);
      blocks.push(
        <div key={blocks.length} className="overflow-x-auto rounded-control border border-border">
          <table className="w-full border-collapse text-xs">
            {head && (
              <thead>
                <tr>
                  {head.map((h, k) => (
                    <th key={k} className="border-b border-border bg-surface-muted px-2 py-1.5 text-left font-semibold">
                      {inline(h)}
                    </th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody>
              {body.map((r, k) => (
                <tr key={k} className="border-b border-border last:border-0">
                  {r.map((c, m) => (
                    <td key={m} className={`px-2 py-1.5 align-top ${isFigure(c) ? "text-right tabular-nums" : ""}`}>
                      {inline(c)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (BULLET.test(line) || NUMBERED.test(line)) {
      const ordered = NUMBERED.test(line);
      const re = ordered ? NUMBERED : BULLET;
      const items: string[] = [];
      while (i < lines.length && re.test(lines[i])) {
        let item = lines[i++].replace(re, "");
        // A wrapped continuation line (indented, not a new item) belongs to this item.
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !BULLET.test(lines[i]) && !NUMBERED.test(lines[i])) {
          item += " " + lines[i++].trim();
        }
        items.push(item);
      }
      const List = ordered ? "ol" : "ul";
      blocks.push(
        <List key={blocks.length} className={`space-y-1.5 pl-5 ${ordered ? "list-decimal" : "list-disc"} marker:text-muted-foreground`}>
          {items.map((it, k) => (
            <li key={k} className="pl-0.5">{inline(it)}</li>
          ))}
        </List>,
      );
      continue;
    }
    if (HEADING.test(line)) {
      blocks.push(<p key={blocks.length} className="font-semibold">{inline(line.replace(HEADING, ""))}</p>);
      i++;
      continue;
    }
    // A paragraph: consecutive plain lines.
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !TABLE_ROW.test(lines[i]) &&
      !BULLET.test(lines[i]) &&
      !NUMBERED.test(lines[i]) &&
      !HEADING.test(lines[i])
    ) {
      para.push(lines[i++].trim());
    }
    blocks.push(<p key={blocks.length}>{inline(para.join(" "))}</p>);
  }
  return <div className="space-y-2.5 break-words leading-relaxed">{blocks}</div>;
}
