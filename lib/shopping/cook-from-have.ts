/**
 * Phase 20 1b R2 (spec D7): rank recipes by how much of them the person already has. Pure.
 *
 * Have = every open line on the current list ∪ every pantry row with a confirmed amount above 0
 * inside its 14-day box today. An ingredient is had when its name (normalised as the focus keys
 * are) or its food ref matches one of those. Counts only: the app never claims the amounts cover
 * a recipe. A held item's bundled food id is kept too (`food:`), which batch prep matches on.
 */
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { focusNameKey, pantryActiveOn } from "./focus";
import type { PantryItem, ShoppingLine } from "./types";

export type HaveKeys = ReadonlySet<string>;

const nameKey = (name: string) => `name:${focusNameKey(name)}`;
const refKey = (ref: string) => `ref:${ref}`;

export function haveKeys(input: {
  lines: readonly Pick<ShoppingLine, "name" | "identity" | "checked">[];
  pantry: readonly Pick<PantryItem, "name" | "identity" | "confirmedGrams" | "confirmedAt">[];
  today: string; zone?: string | null;
}): HaveKeys {
  const keys = new Set<string>();
  const add = (name: string, identity: { foodRefId: string | null; foodDbId?: string | null } | null | undefined) => {
    if (focusNameKey(name)) keys.add(nameKey(name));
    if (identity?.foodRefId) keys.add(refKey(identity.foodRefId));
    if (identity?.foodDbId) keys.add(`food:${identity.foodDbId}`);
  };
  for (const line of input.lines) if (!line.checked) add(line.name, line.identity);
  for (const item of input.pantry) {
    if (item.confirmedGrams === null || !(item.confirmedGrams > 0)) continue;
    if (!pantryActiveOn(item, input.today, input.zone)) continue;
    add(item.name, item.identity);
  }
  return keys;
}

export type HaveRanked = { recipe: RecipeCandidate; had: number; required: number; missing: string[] };

/** Eligible recipes only, by share had (desc), then fewer missing, then the server's order. */
export function rankByHave(recipes: readonly RecipeCandidate[], have: HaveKeys): HaveRanked[] {
  const ranked = recipes.flatMap((recipe, order) => {
    if (recipe.eligibility.status !== "eligible" || recipe.ruleMark) return [];
    const seen = new Set<string>();
    let had = 0;
    const missing: string[] = [];
    for (const ingredient of recipe.ingredients) {
      if (!ingredient.required) continue;
      const key = focusNameKey(ingredient.name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const isHad = have.has(nameKey(ingredient.name))
        || (ingredient.foodRefId !== null && have.has(refKey(ingredient.foodRefId)));
      if (isHad) had++; else missing.push(ingredient.name);
    }
    const required = seen.size;
    return required ? [{ recipe, had, required, missing, order }] : [];
  });
  ranked.sort((a, b) => b.had / b.required - a.had / a.required
    || a.missing.length - b.missing.length || a.order - b.order);
  return ranked.map(({ order: _order, ...row }) => row);
}

/** The card's words: "x of y in pantry or on list", and "Missing N" when any are missing. */
export function haveCopy(row: Pick<HaveRanked, "had" | "required" | "missing">): string {
  const base = `${row.had} of ${row.required} in pantry or on list`;
  return row.missing.length ? `${base} · Missing ${row.missing.length}` : base;
}
