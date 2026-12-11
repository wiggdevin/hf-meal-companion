/**
 * Batch prep (Phase 20 2a R8, D12): sets of two or three eligible recipes that use the same
 * perishables, to cook together. Pure.
 *
 * Perishable = an ingredient whose aisle (`aisleOf`) is produce, protein, dairy and eggs, or bakery.
 * A set's shared perishables are the ones every recipe in it uses. Sets rank by how many they share,
 * then fewer total minutes (an unknown time sorts last), then the server's order. A recipe sits in
 * one shown set at most; up to three sets are shown. Each set lists a prep order, longest total time
 * first. The planner's batch rules (`batchId`, reuse days) are not touched here.
 */
import { aisleOf, type Aisle } from "@/lib/foods/aisle";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { rankByHave, type HaveKeys } from "./cook-from-have";
import { focusNameKey } from "./focus";

export const BATCH_STORAGE_COPY = "Plans reuse a prepared batch for at most three days. Follow each recipe's storage instructions.";
export const BATCH_EMPTY_COPY = "No batch found for your current recipes.";
export const MAX_BATCH_SETS = 3;

const PERISHABLE: ReadonlySet<Aisle> = new Set(["produce", "protein", "dairy_eggs", "bakery"]);

export type PrepStep = { recipe: RecipeCandidate; activeMinutes: number | null };
export type BatchSet = { recipes: RecipeCandidate[]; shared: string[]; totalMinutes: number | null; prepOrder: PrepStep[] };

/** By the line's bundled food (its id, then its catalog name), else the line's own name. */
function isPerishable(line: RecipeCandidate["ingredients"][number]): boolean {
  const bundled = aisleOf({ name: line.catalogFoodName ?? "", bundledId: line.foodDbId ?? null });
  return PERISHABLE.has(bundled !== "other" ? bundled : aisleOf({ name: line.name }));
}

/**
 * A recipe's perishables, by food → the name as first written. A line's food is its bundled food id
 * when it has one ("carrots, diced" and "carrots" are one food), else its normalised name.
 */
export function perishables(recipe: Pick<RecipeCandidate, "ingredients">): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of recipe.ingredients) {
    const name = focusNameKey(line.name);
    const key = line.foodDbId ? `food:${line.foodDbId}` : name ? `name:${name}` : null;
    if (!key || out.has(key)) continue;
    if (isPerishable(line)) out.set(key, line.name);
  }
  return out;
}

const totalOf = (recipes: readonly RecipeCandidate[]) =>
  recipes.some((recipe) => recipe.totalMinutes === null) ? null
    : recipes.reduce((sum, recipe) => sum + (recipe.totalMinutes ?? 0), 0);

/** Longest total first (an unknown time last), then the server's order. */
function prepOrder(recipes: readonly RecipeCandidate[]): PrepStep[] {
  return recipes.map((recipe, order) => ({ recipe, order }))
    .sort((a, b) => (b.recipe.totalMinutes ?? -1) - (a.recipe.totalMinutes ?? -1) || a.order - b.order)
    .map(({ recipe }) => ({ recipe, activeMinutes: recipe.activeMinutes }));
}

export function batchSets(recipes: readonly RecipeCandidate[]): BatchSet[] {
  const eligible = recipes.filter((recipe) => recipe.eligibility.status === "eligible" && !recipe.ruleMark)
    .map((recipe, order) => ({ recipe, order, keys: perishables(recipe) }))
    .filter((row) => row.keys.size > 0);
  type Row = (typeof eligible)[number];
  const candidates: { members: Row[]; shared: string[]; total: number | null }[] = [];
  const consider = (members: Row[]) => {
    const [first, ...rest] = members;
    const shared = [...first.keys].filter(([key]) => rest.every((row) => row.keys.has(key))).map(([, name]) => name);
    if (shared.length > 0) candidates.push({ members, shared, total: totalOf(members.map((row) => row.recipe)) });
  };
  for (let i = 0; i < eligible.length; i++) {
    for (let j = i + 1; j < eligible.length; j++) {
      consider([eligible[i], eligible[j]]);
      for (let k = j + 1; k < eligible.length; k++) consider([eligible[i], eligible[j], eligible[k]]);
    }
  }
  const order = (members: Row[]) => members.map((row) => row.order);
  candidates.sort((a, b) => b.shared.length - a.shared.length
    || (a.total ?? Infinity) - (b.total ?? Infinity)
    || compareOrders(order(a.members), order(b.members)));
  const used = new Set<number>();
  const sets: BatchSet[] = [];
  for (const candidate of candidates) {
    if (sets.length === MAX_BATCH_SETS) break;
    if (candidate.members.some((row) => used.has(row.order))) continue;
    for (const row of candidate.members) used.add(row.order);
    const members = candidate.members.map((row) => row.recipe);
    sets.push({ recipes: members, shared: candidate.shared, totalMinutes: candidate.total, prepOrder: prepOrder(members) });
  }
  return sets;
}

function compareOrders(a: number[], b: number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

/** The required ingredients the set needs that are neither in the pantry nor on the list. */
export function batchMissing(set: Pick<BatchSet, "recipes">, have: HaveKeys): string[] {
  const seen = new Set<string>();
  const missing: string[] = [];
  for (const row of rankByHave(set.recipes, have)) {
    for (const name of row.missing) {
      const key = focusNameKey(name);
      if (!seen.has(key)) { seen.add(key); missing.push(name); }
    }
  }
  return missing;
}
