// PostgREST answers with at most 1,000 rows however many match, so a list that
// has to be complete is read a page at a time.

const PAGE = 1000;
/** Decades of calls. A stop, so that no table can keep a request reading for ever. */
const MAX_ROWS = 20_000;

/** Every row of a query. Order it down to a unique column, or a row can fall between two pages. */
export async function allRows<T, E>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: E | null }>): Promise<{ data: T[] | null; error: E | null }> {
  const rows: T[] = [];
  while (rows.length < MAX_ROWS) {
    const { data, error } = await page(rows.length, rows.length + PAGE - 1);
    if (error) return { data: null, error };
    rows.push(...(data ?? []));
    if ((data?.length ?? 0) < PAGE) break;
  }
  return { data: rows, error: null };
}
