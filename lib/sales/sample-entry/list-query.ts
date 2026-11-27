import type { SampleEntryListRow } from "./types";

/**
 * SAMPLE ENTRY'S LIST, ONE PAGE AT A TIME (user 2026-11-27: "if the page having
 * 10000 records it should load lightly, with loading"). The list used to read
 * every enquiry in one query — which the database silently stops at 1,000 rows
 * — and filter, count and page them in the browser. Now the URL says which page
 * the operator is on and what narrows it, the page component turns that into
 * ONE page of rows plus counts, and the browser holds only what is on screen.
 *
 * This file is the URL's vocabulary, shared by the page (server) and the screen
 * (client): no database code, so the screen can import it.
 */

/** The Filters panel's keys, as they appear in the URL (`?f_against=…`). */
export const SAMPLE_FILTER_KEYS = ["date", "against", "action", "billable", "createdDate", "createdBy"] as const;
export type SampleFilterKey = (typeof SAMPLE_FILTER_KEYS)[number];
export const FILTER_PARAM = (k: SampleFilterKey) => `f_${k}`;

export type SampleListStatus = "updated" | "draft";

export type SampleListQuery = {
  /** 1-based. */
  page: number;
  /** Rows per page — the operator's app-wide "Rows" choice, carried in `?size=`. */
  size: number;
  /** Enquiry No or customer — `?q=`. */
  q: string;
  /** The Updated / Draft box — `?status=`; Updated when absent, as the box opens. */
  status: SampleListStatus;
  filters: Partial<Record<SampleFilterKey, string>>;
};

export type SampleListPage = {
  rows: SampleEntryListRow[];
  /** Rows matching every filter AND the chosen status — what the pager counts. */
  total: number;
  /** Per status, with every OTHER filter applied — the figures on the box. */
  counts: Record<SampleListStatus, number>;
  /** The page actually returned (clamped when a filter left fewer pages). */
  page: number;
  size: number;
};

/** The sizes the "Rows" picker offers (lib/page-size.ts); anything else is refused. */
const SIZES = [10, 30, 50, 100];
export const SAMPLE_DEFAULT_SIZE = 30;

type Params = { [k: string]: string | string[] | undefined };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export function parseSampleListQuery(sp: Params): SampleListQuery {
  const page = Math.max(1, Math.floor(Number(one(sp.page))) || 1);
  const sizeN = Number(one(sp.size));
  const size = SIZES.includes(sizeN) ? sizeN : SAMPLE_DEFAULT_SIZE;
  const status: SampleListStatus = one(sp.status) === "draft" ? "draft" : "updated";
  const filters: SampleListQuery["filters"] = {};
  for (const k of SAMPLE_FILTER_KEYS) {
    const v = one(sp[FILTER_PARAM(k)]).trim();
    if (v) filters[k] = v.slice(0, 120);
  }
  return { page, size, q: one(sp.q).trim().slice(0, 80), status, filters };
}
