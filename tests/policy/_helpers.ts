import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { vi } from "vitest";
import type { FoodFacetJudgments } from "@/lib/foods/facets";
import type { Facet } from "@/lib/foods/facet-vocabulary";
import { deriveItem, type UniverseItem } from "@/lib/foods/universe/derive";
import { UNIVERSE } from "@/lib/foods/universe/manifest";
import { EMPTY_PROFILE, evaluatePolicy, type ConstraintProfile, type PolicyEvidence } from "@/lib/policy/constraints";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import type { CatalogRecipe, RecipeIngredient } from "@/lib/recipe-catalog/types";

export const COMPLETE_LABEL = "Water, rice flour, sunflower oil, salt.";
export const policyEv = (over: Partial<PolicyEvidence> = {}): PolicyEvidence => ({
  foodRefId: null, allergenTags: null, category: null, onEatsList: false, onAvoidList: false, ...over,
});
export const evWithFlags = (foodName: string, flags: PolicyPreferenceFlag[], extra: Partial<PolicyEvidence> = {}) =>
  evaluatePolicy(EMPTY_PROFILE, policyEv({
    foodRefId: "f1", allergenTags: [], category: [], onEatsList: true, foodName, preferenceFlags: flags, ...extra,
  })).verdict;
export const judged = (facets: readonly Facet[], p: number, judgedAt = "2026-10-05T00:00:00Z"): FoodFacetJudgments =>
  Object.fromEntries(facets.map((f) => [f, { p, rubricVersion: 1, judgedAt }]));
export function universeItem(id: string): UniverseItem {
  const entry = UNIVERSE.find((e) => e.id === id);
  const item = entry ? deriveItem(entry) : null;
  if (!item) throw new Error(`universe has no ${id}`);
  return item;
}
export const recipeLine = (seq: number, name: string): RecipeIngredient => ({
  seq, name, foodRefId: `ref-${seq}`, catalogFoodRevisionId: 100 + seq, foodDbId: null, quantity: 100,
  unit: "g", grams: 100, state: "cooked", required: true, purchaseGrams: null,
  purchaseConversionStatus: "unknown", nutrition: {}, allergenEvidence: {},
});
export const singleRecipe = (ingredients: RecipeIngredient[]): CatalogRecipe => ({
  sourceKind: "shared", recipeId: "r", revisionId: "r:1", publicationState: "published", withdrawalReason: null,
  name: "Test plate", cuisine: "American", dishTags: [], activeMinutes: 5, totalMinutes: 5, effort: "none",
  servings: 1, yieldGrams: null, yieldStatus: "unknown", minServingFraction: 0.5, maxServingFraction: 2,
  ingredients, steps: [{ seq: 1, text: "Plate it." }], nutritionPerServing: {},
  source: { author: "Meal Companion", sourceUrl: null, rightsKind: "original",
    rightsRecord: "Original.", sourceRevision: "t", kitchenTested: false },
});
export function sourceFiles(dir: string, exts = /\.(ts|tsx)$/): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name.startsWith(".")) return [];
    const full = path.join(dir, name);
    return statSync(full).isDirectory()
      ? sourceFiles(full, exts)
      : exts.test(name) && !/\.test\./.test(name) ? [full] : [];
  });
}
export const readSource = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");
export const avoiding = (...a: string[]): ConstraintProfile => ({ ...EMPTY_PROFILE, avoid_allergens: a });
export type MockWrite = { table: string; op: "upsert" | "delete"; value: unknown; filters?: [string, unknown][] };
export function mockDb(opts: {
  tables?: Record<string, unknown[]>; defaultRows?: unknown[];
  readError?: (t: string) => { message: string } | null; upsertError?: { message: string } | null;
} = {}) {
  const writes: MockWrite[] = [], rows: Record<string, unknown>[] = [];
  const upsert = vi.fn(async (val: unknown) => {
    if (opts.upsertError) return { error: opts.upsertError };
    rows.push(...(Array.isArray(val) ? val : [val]) as Record<string, unknown>[]);
    return { error: null };
  });
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    const chain: Record<string, unknown> = {};
    Object.assign(chain, {
      select: () => chain, order: () => chain, range: () => chain, is: () => chain,
      in: (c: string, v: unknown) => { filters.push([c, v]); return chain; },
      eq: (c: string, v: unknown) => { filters.push([c, v]); return chain; },
      upsert: async (v: unknown) => { writes.push({ table, op: "upsert", value: v }); return upsert(v); },
      delete: () => { writes.push({ table, op: "delete", value: null, filters }); return chain; },
      then: (res: (v: { data: unknown; error: { message: string } | null }) => unknown) => {
        const error = opts.readError?.(table) ?? null;
        return Promise.resolve({ data: error ? null : (opts.tables?.[table] ?? opts.defaultRows ?? []), error }).then(res);
      },
    });
    return chain;
  };
  return { client: { from } as never, writes, rows, upsert };
}
