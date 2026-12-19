/** Compatibility fallback when `user_foods.unit`/`per_unit` columns are not yet migrated. */
const MISSING = /column (?:\S+\.)?(?:per_)?unit does not exist|Could not find the '(?:per_)?unit' column/;

export const isMissingPerUnitColumn = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "message" in error && MISSING.test(String((error as { message: unknown }).message));

export async function withPerUnitFallback<T>(withColumns: () => PromiseLike<T>, without: () => PromiseLike<T>): Promise<T> {
  try { return await withColumns(); } catch (error) {
    if (!isMissingPerUnitColumn(error)) throw error;
    return without();
  }
}

export function withoutPerUnit<T extends Record<string, unknown>>(row: T): Omit<T, "unit" | "per_unit"> {
  const { unit: _unit, per_unit: _perUnit, ...rest } = row;
  void _unit; void _perUnit;
  return rest;
}
