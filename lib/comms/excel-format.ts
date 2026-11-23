/**
 * A SPREADSHEET CELL AS EXCEL WOULD PRINT IT (user 2026-11-23, artifact "Pulse
 * Excel Viewer", option A). exceljs' `cell.text` ignores the cell's number
 * format: a date came out as "Fri Sep 25 2026 05:30:00 GMT+0530 (India Standard
 * Time)", 12.5% as 0.125, 1,234.57 as 1234.5678.
 *
 * Display only. Nothing here touches the file.
 *
 * DATES ARE READ WITH THE UTC GETTERS, deliberately: exceljs stores the sheet's
 * wall-clock date in the Date's UTC fields, so a local getter (and therefore
 * lib/format's fmtDate) would move a date by a day on a phone west of Greenwich.
 *
 * A format this cannot read (fractions, scientific, conditional sections) falls
 * back to the plain number, never to a guess.
 */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MS_PER_DAY = 86_400_000;
/** Excel's serial number for 1970-01-01. */
const UNIX_EPOCH_SERIAL = 25569;

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** Split on `;` outside quotes, escapes and brackets. */
function sections(fmt: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  let bracket = false;
  for (let i = 0; i < fmt.length; i++) {
    const ch = fmt[i];
    if (ch === "\\" && !quoted) {
      cur += ch + (fmt[++i] ?? "");
      continue;
    }
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === "[") bracket = true;
    else if (!quoted && ch === "]") bracket = false;
    if (ch === ";" && !quoted && !bracket) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** The format with every literal blanked, leaving only the codes that mean something. */
function codesOnly(section: string): string {
  return section
    .replace(/\\./g, "")
    .replace(/"[^"]*"/g, "")
    .replace(/_./g, "")
    .replace(/\*./g, "")
    .replace(/\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, "");
}

function isDateSection(section: string): boolean {
  const c = codesOnly(section).replace(/general/gi, "");
  if (!/[dmyhs]/i.test(c)) return false;
  // `ss.00` is a time; any other 0, # or ? is a number with a letter in it.
  return !/[0#?]/.test(c.replace(/s\.0+/gi, "s"));
}

/** A quoted, escaped, padded or bracketed literal at `i`, or null. */
function literalAt(s: string, i: number): { text: string; next: number } | null {
  const ch = s[i];
  if (ch === "\\") return { text: s[i + 1] ?? "", next: i + 2 };
  if (ch === "_") return { text: " ", next: i + 2 };
  if (ch === "*") return { text: "", next: i + 2 };
  if (ch === '"') {
    const end = s.indexOf('"', i + 1);
    const stop = end < 0 ? s.length : end;
    return { text: s.slice(i + 1, stop), next: stop + 1 };
  }
  if (ch === "[") {
    const end = s.indexOf("]", i);
    const stop = end < 0 ? s.length : end;
    const inner = s.slice(i + 1, stop);
    // [$₹-4009] is a currency symbol; [Red] and [$-409] print nothing.
    const money = /^\$([^-]*)/.exec(inner);
    return { text: money ? money[1] : "", next: stop + 1 };
  }
  return null;
}

function formatDate(date: Date, section: string): string {
  // Excel rounds to the second; a stored 05:59:59.999 prints as 06:00:00.
  const d = new Date(Math.round(date.getTime() / 1000) * 1000);
  const serialMs = d.getTime() + UNIX_EPOCH_SERIAL * MS_PER_DAY;
  const twelve = /a\/p|am\/pm/i.test(codesOnly(section));

  type Tok = { code: string } | { text: string };
  const toks: Tok[] = [];
  for (let i = 0; i < section.length; ) {
    const elapsed = /^\[(h+|m+|s+)\]/i.exec(section.slice(i));
    if (elapsed) {
      toks.push({ code: `[${elapsed[1].toLowerCase()}]` });
      i += elapsed[0].length;
      continue;
    }
    const lit = literalAt(section, i);
    if (lit) {
      toks.push({ text: lit.text });
      i = lit.next;
      continue;
    }
    const rest = section.slice(i);
    const ampm = /^(am\/pm|a\/p)/i.exec(rest);
    if (ampm) {
      toks.push({ code: ampm[1].toLowerCase() });
      i += ampm[0].length;
      continue;
    }
    const frac = /^\.0+/.exec(rest);
    if (frac) {
      // Rounded to the second above, so the fraction is always zero.
      toks.push({ text: `.${"0".repeat(frac[0].length - 1)}` });
      i += frac[0].length;
      continue;
    }
    const run = /^(y+|m+|d+|h+|s+)/i.exec(rest);
    if (run) {
      toks.push({ code: run[1].toLowerCase() });
      i += run[0].length;
      continue;
    }
    toks.push({ text: section[i] });
    i++;
  }

  const codeAt = (from: number, step: 1 | -1): string | null => {
    for (let j = from + step; j >= 0 && j < toks.length; j += step) {
      const t = toks[j];
      if ("code" in t && !/^(am\/pm|a\/p)$/.test(t.code)) return t.code;
    }
    return null;
  };

  const h24 = d.getUTCHours();
  return toks
    .map((t, i) => {
      if ("text" in t) return t.text;
      const c = t.code;
      if (c.startsWith("[")) {
        const unit = c[1] === "h" ? 3_600_000 : c[1] === "m" ? 60_000 : 1000;
        return pad(Math.floor(serialMs / unit), c.length - 2);
      }
      if (c === "am/pm") return h24 < 12 ? "AM" : "PM";
      if (c === "a/p") return h24 < 12 ? "A" : "P";
      if (c[0] === "y") return c.length <= 2 ? pad(d.getUTCFullYear() % 100) : String(d.getUTCFullYear());
      if (c[0] === "d") {
        if (c.length === 1) return String(d.getUTCDate());
        if (c.length === 2) return pad(d.getUTCDate());
        const day = DAYS[d.getUTCDay()];
        return c.length === 3 ? day.slice(0, 3) : day;
      }
      if (c[0] === "h") {
        const h = twelve ? h24 % 12 || 12 : h24;
        return c.length === 1 ? String(h) : pad(h);
      }
      if (c[0] === "s") return c.length === 1 ? String(d.getUTCSeconds()) : pad(d.getUTCSeconds());
      // `m` is minutes straight after an hour or straight before a second.
      if (c.length <= 2) {
        const before = codeAt(i, -1);
        const after = codeAt(i, 1);
        if (before?.replace(/[[\]]/g, "")[0] === "h" || after?.replace(/[[\]]/g, "")[0] === "s") {
          return c.length === 1 ? String(d.getUTCMinutes()) : pad(d.getUTCMinutes());
        }
        return c.length === 1 ? String(d.getUTCMonth() + 1) : pad(d.getUTCMonth() + 1);
      }
      const month = MONTHS[d.getUTCMonth()];
      return c.length === 3 ? month.slice(0, 3) : c.length === 5 ? month[0] : month;
    })
    .join("")
    .trim();
}

/** Excel's General: up to 11 significant digits, so 0.30000000000000004 reads 0.3. */
function general(n: number): string {
  return String(Number(n.toPrecision(11)));
}

/** Half-up at `places`, on the 15 digits Excel itself keeps (1.005 → 1.01). */
function fixed(abs: number, places: number): string {
  const p = String(Number(abs.toPrecision(15)));
  if (p.includes("e")) return abs.toFixed(places);
  return Number(`${Math.round(Number(`${p}e${places}`))}e-${places}`).toFixed(places);
}

/** One number section, or null when it uses a code this does not read. */
function formatNumber(abs: number, section: string): string | null {
  const c = codesOnly(section);
  if (/e[+-]/i.test(c) || c.includes("/")) return null;

  // Walk once: literals in place, the digit placeholders gathered into one slot.
  const parts: string[] = [];
  let slot = -1;
  let mask = "";
  let percents = 0;
  for (let i = 0; i < section.length; ) {
    const lit = literalAt(section, i);
    if (lit) {
      parts.push(lit.text);
      i = lit.next;
      continue;
    }
    const ch = section[i];
    if ("0#?,.".includes(ch)) {
      if (slot < 0) {
        slot = parts.length;
        parts.push("");
      }
      mask += ch;
    } else if (ch === "%") {
      percents++;
      parts.push("%");
    } else if (ch !== "@") parts.push(ch);
    i++;
  }
  if (slot < 0) return parts.join("").trim();

  const dot = mask.indexOf(".");
  let intMask = dot < 0 ? mask : mask.slice(0, dot);
  const decMask = dot < 0 ? "" : mask.slice(dot + 1).replace(/,/g, "");
  // Commas at the end of the integer part divide by a thousand each.
  const scale = /,+$/.exec(intMask)?.[0].length ?? 0;
  intMask = intMask.slice(0, intMask.length - scale);
  const grouped = intMask.includes(",");
  const minInt = (intMask.match(/0/g) ?? []).length;

  const value = (abs * 100 ** percents) / 1000 ** scale;
  const [rawInt, rawDec = ""] = fixed(value, decMask.length).split(".");
  let int = rawInt.replace(/^0+/, "").padStart(minInt, "0");
  if (grouped) int = int.replace(/\B(?=(\d{3})+$)/g, ",");
  const lastRequired = decMask.lastIndexOf("0");
  let dec = rawDec;
  while (dec.length > lastRequired + 1 && dec.endsWith("0")) dec = dec.slice(0, -1);

  parts[slot] = dec ? `${int}.${dec}` : decMask.startsWith("0") || (dot >= 0 && !decMask) ? `${int}.` : int;
  return parts.join("").trim();
}

/** A date with no usable format: DD/MM/YYYY, the app's own, with the time only if it has one. */
function plainDate(d: Date): string {
  const hasTime = d.getTime() % MS_PER_DAY !== 0;
  return formatDate(d, hasTime ? "dd/mm/yyyy hh:mm" : "dd/mm/yyyy");
}

export function formatExcelValue(value: number | Date, numFmt?: string | null): string {
  const fmt = (numFmt ?? "").trim();
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    const first = sections(fmt)[0];
    // Built-in format 14 is "the machine's short date", and exceljs spells it
    // American. On this app's machines that is DD/MM/YYYY.
    if (!fmt || /^m+-d+-y+$/i.test(fmt) || !isDateSection(first)) return plainDate(value);
    return formatDate(value, first);
  }

  if (!fmt || /^general$/i.test(fmt)) return general(value);
  const secs = sections(fmt);
  // A conditional section ([>=1000]…) chooses by a rule this does not evaluate.
  if (secs.some((s) => /\[(<|>|=)/.test(s))) return general(value);
  if (isDateSection(secs[0])) {
    return formatDate(new Date(Math.round((value - UNIX_EPOCH_SERIAL) * MS_PER_DAY)), secs[0]);
  }

  const abs = Math.abs(value);
  const section = value > 0 || secs.length < 2 ? secs[0] : value < 0 ? secs[1] : (secs[2] ?? secs[0]);
  if (/general/i.test(section)) return general(value);
  const body = formatNumber(abs, section);
  if (body === null) return general(value);
  // With its own negative section the format draws the sign itself.
  const needsMinus = value < 0 && secs.length < 2 && /[1-9]/.test(body);
  return needsMinus ? `-${body}` : body;
}

type CellLike = { value: unknown; numFmt?: string | null; text: string };

/** What the viewer prints for one exceljs cell. */
export function excelCellText(cell: CellLike): string {
  const v = cell.value;
  const raw = v && typeof v === "object" && !(v instanceof Date) && "result" in v ? (v as { result: unknown }).result : v;
  if (raw instanceof Date || typeof raw === "number") return formatExcelValue(raw, cell.numFmt);
  // A formula that errored holds { error: "#N/A" }.
  if (raw && typeof raw === "object" && "error" in raw) return String((raw as { error: unknown }).error);
  if (typeof raw === "string") return raw;
  return cell.text ?? "";
}
