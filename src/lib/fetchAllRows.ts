/**
 * Every row of a query, not the first thousand.
 *
 * The API caps a read at 1,000 rows (server/src/data/routes.ts) and says
 * nothing when it does. A clinic with 1,200 patients saw 1,000 in the list, in
 * every picker and in the duplicate scan, with no sign that a fifth of the
 * charts were missing — and a search for one of them found nothing.
 *
 * `page(from, to)` builds and runs one request for rows `from..to`
 * (inclusive, as `.range()` takes them). The query must be ordered by
 * something unique, `id` last, or rows can repeat or vanish across pages.
 * A failed page fails the whole read: half a list presented as the list is the
 * mistake this exists to end, so the caller gets an error and no rows.
 */
export interface PageResult<T> {
  data: T[] | null;
  error: { message: string } | null;
}

export interface AllRows<T> {
  data: T[] | null;
  error: { message: string } | null;
  /** True when `maxRows` stopped the read before the end. */
  truncated: boolean;
}

export const PAGE_SIZE = 1000;

export async function fetchAllRows<T>(
  page: (from: number, to: number) => PromiseLike<PageResult<T>>,
  options: { pageSize?: number; maxRows?: number } = {},
): Promise<AllRows<T>> {
  const pageSize = Math.max(1, Math.floor(options.pageSize ?? PAGE_SIZE));
  const maxRows = options.maxRows ?? 50_000;
  const rows: T[] = [];

  for (let from = 0; from < maxRows; from += pageSize) {
    let result: PageResult<T>;
    try {
      result = await page(from, from + pageSize - 1);
    } catch (err) {
      return { data: null, error: { message: err instanceof Error ? err.message : String(err) }, truncated: false };
    }
    if (result.error) return { data: null, error: result.error, truncated: false };
    const batch = result.data ?? [];
    rows.push(...batch);
    // A short page is the end. A full one may not be: ask again.
    if (batch.length < pageSize) return { data: rows, error: null, truncated: false };
  }

  return { data: rows, error: null, truncated: true };
}
