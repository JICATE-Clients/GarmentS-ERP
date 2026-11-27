/**
 * The Currency master's codes as the cost sheet's "show in" pick offers them:
 * trimmed, upper-cased, three letters, each once. ONE rule for the two ways
 * the list arrives — `listQuoteCurrencies` (the server action) and the
 * currencies a page already loaded with its form data (2026-11-25: passing
 * those saves the sheet a round trip on every open).
 */
export function quoteCurrencyCodes(rows: readonly { code: string | null }[]): string[] {
  const codes = rows.map((r) => (r.code ?? "").trim().toUpperCase()).filter((c) => /^[A-Z]{3}$/.test(c));
  return [...new Set(codes)].sort();
}
