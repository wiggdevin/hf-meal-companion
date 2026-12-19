/** True if any item is recorded partial, falling back to `partialRefs` for legacy rows (null if unreadable). */
export function rowNutritionPartial(row: Record<string, unknown>, partialRefs: ReadonlySet<string> | null): boolean | null {
  const items = Array.isArray(row.items) ? (row.items as { food_ref_id?: unknown; nutrition_partial?: unknown }[]) : [];
  if (items.some((item) => item.nutrition_partial === true)) return true;
  const unrecorded = items.filter((item) => typeof item.nutrition_partial !== "boolean");
  if (unrecorded.length === 0) return false;
  return partialRefs === null ? null : unrecorded.some((item) => typeof item.food_ref_id === "string" && partialRefs.has(item.food_ref_id));
}
