/**
 * READ EVERY ROW, NOT THE FIRST THOUSAND (2026-11-14).
 *
 * PostgREST answers any one select — and any set-returning `.rpc()` — with at
 * most 1,000 rows, and says nothing when it stops there: the result looks
 * complete. Per-person screen blocks (0840) passed that on day two (one person
 * unticked down to Pulse = 1,306 rows), so the Users page read a fraction of
 * them, showed the rest as ticked again ("resets to all selected"), and the
 * next Save — which replaces the whole set — deleted the ones it never read.
 *
 * `page(from, to)` builds one request with `.range(from, to)` on a STABLE
 * order (order by the key), or two pages can overlap and skip rows.
 *
 * PAGES AFTER THE FIRST ARE READ IN PARALLEL (2026-11-19). One page at a time
 * is one ~260 ms round trip per thousand rows, and `user_screen_blocks` reached
 * 10,390 rows — eleven serial trips, ~3 s of the Users page standing still. A
 * small table still costs exactly one request; a large one costs one, then one
 * per BATCH pages. A page past the end comes back empty (or as PGRST103,
 * "range not satisfiable"), which is read as the end, never as an error.
 */
const PAGE = 1000;
const BATCH = 8;

type Err = { message: string; code?: string };
type Page<T> = PromiseLike<{ data: T[] | null; error: Err | null }>;

const pastEnd = (e: Err) => e.code === "PGRST103" || /range not satisfiable/i.test(e.message);

export async function fetchAll<T>(
  page: (from: number, to: number) => Page<T>,
): Promise<{ data: T[]; error: null } | { data: null; error: Err }> {
  const first = await page(0, PAGE - 1);
  if (first.error) return { data: null, error: first.error };
  const out: T[] = [...(first.data ?? [])];
  if (out.length < PAGE) return { data: out, error: null };

  for (let start = 1; ; start += BATCH) {
    const results = await Promise.all(
      Array.from({ length: BATCH }, (_, i) => {
        const from = (start + i) * PAGE;
        return page(from, from + PAGE - 1);
      }),
    );
    // Pages arrive in order; stop at the first short (or past-the-end) one.
    for (const { data, error } of results) {
      if (error && !pastEnd(error)) return { data: null, error };
      const rows = error ? [] : (data ?? []);
      out.push(...rows);
      if (rows.length < PAGE) return { data: out, error: null };
    }
  }
}
