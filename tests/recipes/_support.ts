import type { SupabaseClient } from "@supabase/supabase-js";
import type { CatalogRecipe, RecipeCandidate, RecipeIngredient, RecipeNutrient } from "@/lib/recipe-catalog/types";
import type { AdaptedLine } from "@/lib/recipes/adapt";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import { ingredient, recipe } from "./fixture";

export const ELIGIBLE = { status: "eligible" as const, reasons: [] };
export const known = (value: number, sourceRevisionId = 1): RecipeNutrient => ({ value, status: "known", sourceRevisionId });
export const unknownN = (sourceRevisionId: number | null = 1): RecipeNutrient =>
  ({ value: null, status: "unknown", sourceRevisionId });
export const macroLine = (
  seq: number, name: string, grams: number, [p, c, f]: [number, number, number],
  extra: Partial<RecipeIngredient> = {},
): RecipeIngredient => ingredient({
  seq, name, grams, quantity: grams, foodRefId: null, catalogFoodRevisionId: null,
  nutrition: { kcal: known(p * 4 + c * 4 + f * 9), protein: known(p), carbs: known(c), fat: known(f) }, ...extra,
});
export const cand = (over: Partial<CatalogRecipe> = {}, eligibility: RecipeCandidate["eligibility"] = ELIGIBLE):
RecipeCandidate => ({ ...recipe(over), eligibility });
export const lineFor = (i: CatalogRecipe["ingredients"][number]) =>
  ({ seq: i.seq, name: i.name, foodRefId: i.foodRefId, foodDbId: i.foodDbId ?? null, foodRevisionId: i.catalogFoodRevisionId });
export const snapLine = (seq: number, name: string, qty: number, unit = "g", foodDbId: string | null = null): AdaptedLine => ({
  seq, name, foodRefId: null, foodDbId, foodRevisionId: null, quantity: qty, unit, grams: qty, purchaseGrams: qty, state: "raw",
});
export const acceptedSel = (over: Partial<AcceptedRecipeSelection> = {}): AcceptedRecipeSelection => ({
  id: "selection", localDate: "2026-10-01", slotId: "meal-3", recipeId: "stew", recipeRevisionId: "stew-v1",
  recipeName: "Stew", servingFraction: 1, ingredientSnapshot: [snapLine(1, "beans", 150), snapLine(2, "salt", 3)],
  nutritionSnapshot: {}, exactFitAvailable: true, approximateFitAvailable: true, evidenceIssues: [], planRevision: 1, ...over,
});
export const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
export async function postJson<T extends { params: Promise<{ id: string }> }>(
  handler: (req: Request, ctx: T) => Promise<Response>, url: string, body: unknown, id = "r1",
) {
  const req = new Request(url, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  const res = await handler(req, { params: Promise.resolve({ id }) } as T);
  return { status: res.status, body: await res.json() };
}
type QA = { data: unknown; error?: unknown };
export const stubClient = (
  answer: (t: string) => QA = () => ({ data: [], error: null }),
  rpc?: (...args: unknown[]) => unknown,
  maybe?: (t: string) => QA,
): SupabaseClient => ({
  ...(rpc ? { rpc } : {}),
  from: (t: string) => {
    const res = { error: null, ...answer(t) };
    const q: Record<string, unknown> = {
      then: (ok: (v: typeof res) => unknown) => Promise.resolve(res).then(ok),
      maybeSingle: async () => (maybe ? { error: null, ...maybe(t) } : { data: null, error: res.error }),
    };
    for (const m of ["select", "eq", "is", "in", "or", "gte", "lte", "order", "limit", "range"]) q[m] = () => q;
    return q;
  },
}) as unknown as SupabaseClient;
