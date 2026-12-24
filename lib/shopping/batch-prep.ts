import { aisleOf, type Aisle } from "@/lib/foods/aisle";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import type { HaveKeys } from "./cook-from-have";
import { focusNameKey } from "./focus";
import { isPlainTapWater, purchaseLineName } from "./purchase-form";

export const BATCH_STORAGE_COPY = "Plans reuse a prepared batch for at most three days. Follow each recipe's storage instructions.";
export const BATCH_EMPTY_COPY = "No batch found for your current recipes.";
export const MAX_BATCH_SETS = 3;
export type PrepStep = { recipe: RecipeCandidate; activeMinutes: number | null };
export type BatchSet = { recipes: RecipeCandidate[]; shared: string[]; totalMinutes: number | null; prepOrder: PrepStep[] };

const PERISHABLE: ReadonlySet<Aisle> = new Set(["produce", "protein", "dairy_eggs", "bakery"]);
type Line = Pick<RecipeCandidate["ingredients"][number], "name" | "foodDbId" | "foodRefId">;

const isPerishable = (line: RecipeCandidate["ingredients"][number]) => {
  const bundled = aisleOf({ name: line.catalogFoodName ?? "", bundledId: line.foodDbId ?? null });
  return PERISHABLE.has(bundled !== "other" ? bundled : aisleOf({ name: line.name }));
};
const lineKeys = (line: Line) => {
  const name = focusNameKey(line.name);
  return [line.foodDbId && `food:${line.foodDbId}`, line.foodRefId && `ref:${line.foodRefId}`, name && `name:${name}`]
    .filter((k): k is string => Boolean(k));
};
export const foodKey = (line: Line): string | null => lineKeys(line)[0] ?? null;
export function perishables(recipe: Pick<RecipeCandidate, "ingredients">): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of recipe.ingredients) {
    const key = foodKey(line);
    if (key && !out.has(key) && isPerishable(line)) out.set(key, line.name);
  }
  return out;
}
const totalOf = (recipes: readonly RecipeCandidate[]) =>
  recipes.some((r) => r.totalMinutes === null) ? null : recipes.reduce((s, r) => s + (r.totalMinutes ?? 0), 0);
const prepOrder = (recipes: readonly RecipeCandidate[]): PrepStep[] =>
  recipes.map((recipe, order) => ({ recipe, order }))
    .sort((a, b) => (b.recipe.totalMinutes ?? -1) - (a.recipe.totalMinutes ?? -1) || a.order - b.order)
    .map(({ recipe }) => ({ recipe, activeMinutes: recipe.activeMinutes }));
const compareOrders = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
};

export function batchSets(recipes: readonly RecipeCandidate[]): BatchSet[] {
  const eligible = recipes.filter((r) => r.eligibility.status === "eligible" && !r.ruleMark)
    .map((recipe, order) => ({ recipe, order, keys: perishables(recipe) })).filter((r) => r.keys.size > 0);
  type Row = (typeof eligible)[number];
  const candidates: { members: Row[]; shared: string[]; total: number | null }[] = [];
  const consider = (members: Row[]) => {
    const [first, ...rest] = members;
    const shared = [...first.keys].filter(([k]) => rest.every((r) => r.keys.has(k))).map(([, name]) => name);
    if (shared.length) candidates.push({ members, shared, total: totalOf(members.map((r) => r.recipe)) });
  };
  for (let i = 0; i < eligible.length; i++) for (let j = i + 1; j < eligible.length; j++) {
    consider([eligible[i], eligible[j]]);
    for (let k = j + 1; k < eligible.length; k++) consider([eligible[i], eligible[j], eligible[k]]);
  }
  candidates.sort((a, b) => b.shared.length - a.shared.length || (a.total ?? Infinity) - (b.total ?? Infinity)
    || compareOrders(a.members.map((r) => r.order), b.members.map((r) => r.order)));
  return candidates.slice(0, MAX_BATCH_SETS).map((c) => {
    const recipes = c.members.map((r) => r.recipe);
    return { recipes, shared: c.shared, totalMinutes: c.total, prepOrder: prepOrder(recipes) };
  });
}

export function batchMissing(set: Pick<BatchSet, "recipes">, have: HaveKeys): string[] {
  const seen = new Set<string>();
  const missing: string[] = [];
  for (const recipe of set.recipes) {
    if (recipe.eligibility.status !== "eligible" || recipe.ruleMark) continue;
    for (const line of recipe.ingredients) {
      const key = foodKey(line), name = purchaseLineName(line), buyKey = `name:${focusNameKey(name)}`;
      if (!line.required || isPlainTapWater(line.name) || !key || seen.has(key) || seen.has(buyKey)) continue;
      seen.add(key).add(buyKey);
      if (![buyKey, ...lineKeys(line)].some((k) => have.has(k))) missing.push(name);
    }
  }
  return missing;
}
