/**
 * `user_foods.unit` and `user_foods.per_unit` (E2E-1) arrive with migration 20270110120000. A
 * build can reach production before that migration does, and PostgREST then refuses any read or
 * write that names them: "column user_foods.unit does not exist" (42703) on a select or an embed,
 * "Could not find the 'per_unit' column" (PGRST204) on a write. Every caller that names them asks
 * once with them and, on exactly that refusal, once without, so food sync keeps working for every
 * account in that window. The check runs per call: nothing remembers the columns as absent, so the
 * first call after the migration uses them.
 */
const MISSING = /column (?:\S+\.)?(?:per_)?unit does not exist|Could not find the '(?:per_)?unit' column/;

/** True when the error is PostgREST refusing `unit` or `per_unit` as unknown columns. */
export function isMissingPerUnitColumn(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("message" in error)) return false;
  return MISSING.test(String((error as { message: unknown }).message));
}

/** A read that names the two columns, retried once without them when the database lacks them. */
export async function withPerUnitFallback<T>(
  withColumns: () => PromiseLike<T>, without: () => PromiseLike<T>,
): Promise<T> {
  try {
    return await withColumns();
  } catch (error) {
    if (!isMissingPerUnitColumn(error)) throw error;
    return without();
  }
}

/** The row without the two columns, for the one retry of a write the database refused. */
export function withoutPerUnit<T extends Record<string, unknown>>(row: T): Omit<T, "unit" | "per_unit"> {
  const { unit: _unit, per_unit: _perUnit, ...rest } = row;
  void _unit; void _perUnit;
  return rest;
}
