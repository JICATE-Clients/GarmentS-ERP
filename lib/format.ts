/** Shared display formatters. */

export function fmtMoney(
  value: number | null | undefined,
  currency: string | null = "INR",
): string {
  if (value == null) return "—";
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: currency || "INR",
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${currency ?? ""} ${value.toLocaleString("en-IN")}`.trim();
  }
}

/**
 * THE SYMBOL A CURRENCY CODE IS WRITTEN WITH: USD → $, EUR → €, GBP → £,
 * INR → ₹ (client 2026-11-25: a price box must say which money it holds).
 *
 * The narrow symbol from `Intl`, so every ISO code in the currency master has
 * an answer without a table to keep in step with it. A code `Intl` has no
 * symbol for comes back as the code itself ("AED"), which is still an answer.
 *
 * BLANK IS "" AND NEVER ₹. `fmtMoney` defaults to INR because most money in
 * this app is rupees. On a document whose currency has not been chosen yet,
 * though, a ₹ would state a fact nobody entered, which is the same kind of
 * lie as a Gross Value of 0.00 for an untouched rate.
 */
export function currencySymbol(code: string | null | undefined): string {
  const c = (code ?? "").trim().toUpperCase();
  if (!c) return "";
  try {
    const part = new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: c,
      currencyDisplay: "narrowSymbol",
    })
      .formatToParts(0)
      .find((p) => p.type === "currency");
    return part?.value ?? c;
  } catch {
    return c;
  }
}

export function fmtNumber(value: number | null | undefined): string {
  if (value == null) return "—";
  return value.toLocaleString("en-IN");
}

/**
 * A FIGURE TO A FIXED NUMBER OF DECIMALS, Indian grouping — "5,00,304.00",
 * "37.01". `fmtNumber` prints whatever the value holds, so one column of
 * amounts read "5,00,304" beside "2,13,518.22" and a share read "37.005%"
 * (approval page, 2026-09-30). Use this where figures sit in a column.
 */
export function fmtFixed(value: number | null | undefined, decimals = 2): string {
  if (value == null) return "—";
  return value.toLocaleString("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

// ============================================================================
// Dates — DD/MM/YYYY everywhere (client 2026-07-29).
//
// Built by hand rather than via `toLocaleDateString`. Two reasons:
//
// 1. A locale is a REQUEST, not a guarantee. "en-IN" happens to render
//    DD/MM/YYYY today, but the output depends on the ICU data the runtime
//    ships — and it differed between the Node server render and the browser
//    hydration. A fixed business format should not be negotiated with a
//    locale database.
// 2. Timezone. A Postgres `date` column arrives as the plain string
//    "2026-07-29". `new Date("2026-07-29")` parses that as UTC midnight, so
//    `getDate()` west of UTC returns the 28th — the date silently shifts by a
//    day. Formatting the string directly cannot drift, because no instant is
//    involved. Only genuine timestamps (`timestamptz`, audit trails) go
//    through `Date`, where local-time conversion is what you actually want.
// ============================================================================

/** A bare `date` column: "2026-07-29", no time and therefore no timezone. */
const ISO_DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

const pad2 = (n: number) => String(n).padStart(2, "0");

/** DD/MM/YYYY, e.g. "29/07/2026". */
export function fmtDate(value: string | null | undefined): string {
  if (!value) return "—";
  const dateOnly = ISO_DATE_ONLY.exec(value.trim());
  if (dateOnly) return `${dateOnly[3]}/${dateOnly[2]}/${dateOnly[1]}`;
  const d = new Date(value);
  if (isNaN(d.getTime())) return "—";
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/**
 * A stored time of day ("HH:MM" or "HH:MM:SS", 24-hour, as Postgres `time`
 * columns hand it over) in the app's 12-hour form, e.g. "1:05 pm" — the same
 * clock `fmtDateTime` prints (user 2026-10-01: "not railway format").
 */
export function fmtTime(value: string | null | undefined): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(value?.trim() ?? "");
  if (!m) return "—";
  const H = Number(m[1]);
  if (H > 23) return "—";
  return `${H % 12 || 12}:${m[2]} ${H >= 12 ? "pm" : "am"}`;
}

/**
 * Date + time, e.g. "29/07/2026, 3:45 pm" — for audit trails / timestamps.
 *
 * The clock stays 12-hour with am/pm, which is what the screens showed before
 * and what the client reads. Only the DATE half changed. Switching to 24-hour
 * is a one-line change here and nowhere else.
 */
/**
 * The clock time of a TIMESTAMP — "4:50 pm". `fmtTime` reads a bare "HH:MM"
 * (a shift start, a time column) and answers "—" to an ISO timestamp, which is
 * how every line of the Help & Repairs chat read "· —" (user 2026-11-26).
 */
export function fmtClock(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
}

export function fmtDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (isNaN(d.getTime())) return "—";
  const time = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}, ${time}`;
}

/**
 * Date + time to the MILLISECOND, 24-hour — "29/07/2026 15:45:07.123". For an
 * audit log whose order matters to the millisecond (HR fine events, 0629:
 * "Timestamp: Precision to the millisecond"). Everything else uses
 * `fmtDateTime`; a clock this precise is noise on an ordinary list.
 */
export function fmtDateTimeMs(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (isNaN(d.getTime())) return "—";
  const ms = String(d.getMilliseconds()).padStart(3, "0");
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}.${ms}`;
}
