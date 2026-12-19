import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { focusNameKey, pantryActiveOn } from "./focus";
import type { PantryItem, ShoppingLine } from "./types";

export type HaveKeys = ReadonlySet<string>;
export type HaveRanked = { recipe: RecipeCandidate; had: number; required: number; missing: string[] };
const nameKey = (name: string) => `name:${focusNameKey(name)}`;
const refKey = (ref: string) => `ref:${ref}`;

export function haveKeys(input: {
  lines: readonly Pick<ShoppingLine, "name" | "identity" | "checked">[];
  pantry: readonly Pick<PantryItem, "name" | "identity" | "confirmedGrams" | "confirmedAt">[];
  today: string; zone?: string | null;
}): HaveKeys {
  const keys = new Set<string>();
  const add = (name: string, id: { foodRefId: string | null; foodDbId?: string | null } | null | undefined) => {
    if (focusNameKey(name)) keys.add(nameKey(name));
    if (id?.foodRefId) keys.add(refKey(id.foodRefId));
    if (id?.foodDbId) keys.add(`food:${id.foodDbId}`);
  };
  for (const l of input.lines) if (!l.checked) add(l.name, l.identity);
  for (const item of input.pantry) {
    if (item.confirmedGrams !== null && item.confirmedGrams > 0 && pantryActiveOn(item, input.today, input.zone)) add(item.name, item.identity);
  }
  return keys;
}

export function rankByHave(recipes: readonly RecipeCandidate[], have: HaveKeys): HaveRanked[] {
  const ranked = recipes.flatMap((recipe, order) => {
    if (recipe.eligibility.status !== "eligible" || recipe.ruleMark) return [];
    const seen = new Set<string>();
    const missing: string[] = [];
    let had = 0;
    for (const ing of recipe.ingredients) {
      const k = ing.required ? focusNameKey(ing.name) : "";
      if (!k || seen.has(k)) continue;
      seen.add(k);
      if (have.has(nameKey(ing.name)) || (ing.foodRefId !== null && have.has(refKey(ing.foodRefId)))) had++;
      else missing.push(ing.name);
    }
    return seen.size ? [{ recipe, had, required: seen.size, missing, order }] : [];
  });
  ranked.sort((a, b) => b.had / b.required - a.had / a.required || a.missing.length - b.missing.length || a.order - b.order);
  return ranked.map(({ order: _o, ...row }) => { void _o; return row; });
}

export const haveCopy = (row: Pick<HaveRanked, "had" | "required" | "missing">) =>
  `${row.had} of ${row.required} in pantry or on list${row.missing.length ? ` · Missing ${row.missing.length}` : ""}`;
