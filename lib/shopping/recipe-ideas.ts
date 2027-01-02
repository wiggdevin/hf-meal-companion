import type { RecipeCandidate, RecipeIngredient } from "@/lib/recipe-catalog/types";
import { quickRotation } from "@/lib/recipes-hub/quick-rotation";
import { avoidedLine, type LocalAvoids } from "@/lib/recipes/local-avoid";
import { isPlainTapWater } from "@/lib/shopping/purchase-form";
import { familyKey, isShopFood, weekKey, type PlannedPart } from "@/lib/shopping/week/foods";
import { quickMeals } from "@/lib/shopping/week/quick-meals";

export const MAX_RECIPE_IDEAS = 3;

export type SimpleRecipeIdea = {
  id: string;
  name: string;
  minutes: number | null;
  /** Safe, non-tap-water, non-avoided ingredients of this idea. */
  ingredients: string[];
  /** Ingredients not already on the active shopping list. */
  missing: string[];
  /** Full catalog recipe when this idea came from the recipe catalog (enables direct meal-slot replacement). */
  recipe?: RecipeCandidate;
};

function dedupeSafe(names: readonly string[], avoids: LocalAvoids, listed: readonly string[]): {
  ingredients: string[];
  missing: string[];
} {
  const seen = new Set<string>();
  const ingredients: string[] = [];
  const missing: string[] = [];
  for (const raw of names) {
    const name = raw.trim();
    if (!name || isPlainTapWater(name)) continue;
    if (avoidedLine([{ name }], avoids) !== undefined) continue;
    const key = weekKey(name) || name.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    ingredients.push(name);
    if (!listed.some((held) => isShopFood(held, name))) missing.push(name);
  }
  return { ingredients, missing };
}

function catalogIngredients(rows: readonly RecipeIngredient[]): string[] {
  return [...rows].sort((a, b) => a.seq - b.seq).map((r) => r.name);
}

/** At most 3 safe, rule-cleared quick catalog recipes, rotated by date, with missing list items. */
export function simpleCatalogIdeas(
  recipes: readonly RecipeCandidate[],
  date: string,
  checked: (recipe: RecipeCandidate) => boolean,
  avoids: LocalAvoids,
  listed: readonly string[],
  max = MAX_RECIPE_IDEAS,
): SimpleRecipeIdea[] {
  const safe = quickRotation(recipes, date, checked);
  const out: SimpleRecipeIdea[] = [];
  for (const recipe of safe) {
    if (out.length >= max) break;
    if (avoidedLine(recipe.ingredients, avoids) !== undefined) continue;
    const { ingredients, missing } = dedupeSafe(catalogIngredients(recipe.ingredients), avoids, listed);
    if (!ingredients.length) continue;
    out.push({ id: recipe.recipeId, name: recipe.name, minutes: recipe.totalMinutes, ingredients, missing, recipe });
  }
  return out;
}

/** Fallback: at most 3 safe ideas from already-cleared planned meals when no catalog recipe fits. */
export function simpleMealIdeas(
  cleared: readonly PlannedPart[],
  avoids: LocalAvoids,
  listed: readonly string[],
  max = MAX_RECIPE_IDEAS,
): SimpleRecipeIdea[] {
  const byMeal = new Map<string, PlannedPart[]>();
  for (const part of cleared) {
    const group = byMeal.get(part.mealKey) ?? [];
    group.push(part);
    byMeal.set(part.mealKey, group);
  }
  const seenTitles = new Set<string>();
  const out: SimpleRecipeIdea[] = [];
  for (const idea of quickMeals(cleared)) {
    if (out.length >= max) break;
    const dish = idea.afterPreparing();
    const titleKey = dish.title.toLocaleLowerCase();
    if (seenTitles.has(titleKey)) continue;
    const parts = byMeal.get(idea.mealKey) ?? [];
    if (!parts.length) continue;
    const hasAvoided = parts.some((p) => avoids.families.has(familyKey(p.name))
      || avoidedLine([{ name: p.name, foodDbId: p.identity?.foodDbId ?? null, foodRefId: p.identity?.foodRefId ?? null }], avoids) !== undefined);
    if (hasAvoided) continue;
    const { ingredients, missing } = dedupeSafe(parts.map((p) => p.name), avoids, listed);
    if (!ingredients.length) continue;
    seenTitles.add(titleKey);
    out.push({ id: idea.mealKey, name: dish.title, minutes: dish.minutes, ingredients, missing });
  }
  return out;
}
