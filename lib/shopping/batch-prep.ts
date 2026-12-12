/**
 * Batch prep (Phase 20 2a R8, D12): sets of two or three eligible recipes that use the same
 * perishables, to cook together. Pure.
 *
 * Perishable = an ingredient whose aisle (`aisleOf`) is produce, protein, dairy and eggs, or bakery.
 * A set's shared perishables are the ones every recipe in it uses. Sets rank by how many they share,
 * then fewer total minutes (an unknown time sorts last), then the server's order, and the first
 * three are shown (D12 as written: a recipe may sit in more than one shown set). A triple shares no
 * more than any pair inside it and takes longer, so with known times it shows only after its pairs.
 * Each set lists a prep order, longest total time first. One food key (`foodKey`) serves sharing
 * and Add missing's de-duplication; a line is had when the list or pantry holds any of its keys.
 * The planner's batch rules (`batchId`, reuse days) are not touched here.
 */
import { aisleOf, type Aisle } from "@/lib/foods/aisle";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import type { HaveKeys } from "./cook-from-have";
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

type Line = Pick<RecipeCandidate["ingredients"][number], "name" | "foodDbId" | "foodRefId">;

/**
 * A line's one food key: its bundled food id ("carrots, diced" and "carrots" are one food), else its
 * food ref, else its normalised name; null for a line with no name.
 */
export function foodKey(line: Line): string | null {
  if (line.foodDbId) return `food:${line.foodDbId}`;
  if (line.foodRefId) return `ref:${line.foodRefId}`;
  const name = focusNameKey(line.name);
  return name ? `name:${name}` : null;
}

/** Every key the list or pantry may hold the line under (`haveKeys`: food id, ref, name). */
function lineKeys(line: Line): string[] {
  const name = focusNameKey(line.name);
  return [line.foodDbId ? `food:${line.foodDbId}` : null, line.foodRefId ? `ref:${line.foodRefId}` : null,
    name ? `name:${name}` : null].filter((key): key is string => key !== null);
}

/** A recipe's perishables, by `foodKey` → the name as first written. */
export function perishables(recipe: Pick<RecipeCandidate, "ingredients">): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of recipe.ingredients) {
    const key = foodKey(line);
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
  return candidates.slice(0, MAX_BATCH_SETS).map((candidate) => {
    const members = candidate.members.map((row) => row.recipe);
    return { recipes: members, shared: candidate.shared, totalMinutes: candidate.total, prepOrder: prepOrder(members) };
  });
}

function compareOrders(a: number[], b: number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

/**
 * The required ingredients the set needs that are neither in the pantry nor on the list, once per
 * `foodKey` (the name as first written).
 */
export function batchMissing(set: Pick<BatchSet, "recipes">, have: HaveKeys): string[] {
  const seen = new Set<string>();
  const missing: string[] = [];
  for (const recipe of set.recipes) {
    if (recipe.eligibility.status !== "eligible" || recipe.ruleMark) continue;
    for (const line of recipe.ingredients) {
      const key = foodKey(line);
      if (!line.required || !key || seen.has(key)) continue;
      seen.add(key);
      if (!lineKeys(line).some((k) => have.has(k))) missing.push(line.name);
    }
  }
  return missing;
}
