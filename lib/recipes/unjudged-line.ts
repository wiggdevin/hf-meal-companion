import type { CatalogRecipe } from "@/lib/recipe-catalog/types";

/**
 * A snapshot line whose identity is not one of the pinned revision's own ingredient lines. A
 * missing or empty snapshot names nothing the check can tie to the plan, so it counts as
 * unjudged too (round 4 BLOCK 2): the recipe is then unknown, never a pass.
 */
export function hasUnjudgedLine(recipe: Pick<CatalogRecipe, "ingredients">, snapshot: readonly unknown[] | undefined): boolean {
  if (!Array.isArray(snapshot) || snapshot.length === 0) return true;
  const ingredients = Array.isArray(recipe?.ingredients) ? recipe.ingredients : [];
  // Round 5: every identity field, JSON-encoded (no delimiter collision). A field of the wrong type
  // makes the line unreadable, never a null that could match a pinned line's real null.
  const id = (value: unknown) => value === null || value === undefined ? null
    : typeof value === "string" || typeof value === "number" ? value : Symbol.for("unreadable");
  const keyOf = (refId: unknown, dbId: unknown, revisionId: unknown, name: unknown): string | null => {
    const parts = [id(refId), id(dbId), id(revisionId)];
    if (parts.some((part) => typeof part === "symbol") || typeof name !== "string" || !name.trim()) return null;
    return JSON.stringify([...parts, name.trim().toLowerCase()]);
  };
  const known = new Set(ingredients.map((item) => keyOf(item?.foodRefId, item?.foodDbId,
    item?.catalogFoodRevisionId, item?.name)).filter((key): key is string => key !== null));
  return snapshot.some((line) => {
    if (!line || typeof line !== "object") return true;
    const row = line as { foodRefId?: unknown; foodDbId?: unknown; foodRevisionId?: unknown; name?: unknown };
    const key = keyOf(row.foodRefId, row.foodDbId, row.foodRevisionId, row.name);
    return key === null || !known.has(key);
  });
}
