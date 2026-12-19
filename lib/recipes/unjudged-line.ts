import type { CatalogRecipe } from "@/lib/recipe-catalog/types";

/** True when a snapshot is missing/empty or holds any line not matching a pinned ingredient identity. */
export function hasUnjudgedLine(recipe: Pick<CatalogRecipe, "ingredients">, snapshot: readonly unknown[] | undefined): boolean {
  if (!Array.isArray(snapshot) || !snapshot.length) return true;
  const id = (v: unknown) => v == null ? null : typeof v === "string" || typeof v === "number" ? v : Symbol.for("bad");
  const keyOf = (refId: unknown, dbId: unknown, revId: unknown, name: unknown): string | null => {
    const parts = [id(refId), id(dbId), id(revId)];
    if (parts.some((p) => typeof p === "symbol") || typeof name !== "string" || !name.trim()) return null;
    return JSON.stringify([...parts, name.trim().toLowerCase()]);
  };
  const known = new Set((Array.isArray(recipe?.ingredients) ? recipe.ingredients : [])
    .map((i) => keyOf(i?.foodRefId, i?.foodDbId, i?.catalogFoodRevisionId, i?.name))
    .filter((k): k is string => k !== null));
  return snapshot.some((line) => {
    if (!line || typeof line !== "object") return true;
    const r = line as { foodRefId?: unknown; foodDbId?: unknown; foodRevisionId?: unknown; name?: unknown };
    const k = keyOf(r.foodRefId, r.foodDbId, r.foodRevisionId, r.name);
    return k === null || !known.has(k);
  });
}
