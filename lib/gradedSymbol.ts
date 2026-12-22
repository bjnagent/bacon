// calls.graded_symbol is a new column, and the code ships before the migration
// runs. Until it exists every read and write of it has to fall back, not fail.

interface DbError { code?: string; message?: string }
interface Result<T> { data: T | null; error: DbError | null }

/** Postgres says 42703 for an unknown column; PostgREST says PGRST204 when it is in a write. */
export const lacksGradedSymbol = (error: DbError | null | undefined): boolean =>
  !!error && (error.code === "42703" || error.code === "PGRST204" || /graded_symbol/.test(error.message ?? "")) && !/permission/i.test(error.message ?? "");

/** Run a query with the column, then without it if the database doesn't have it yet. */
export async function withGradedSymbol<T>(run: (hasColumn: boolean) => PromiseLike<Result<T>>): Promise<Result<T> & { hasColumn: boolean }> {
  const first = await run(true);
  if (!lacksGradedSymbol(first.error)) return { ...first, hasColumn: true };
  return { ...(await run(false)), hasColumn: false };
}
