/** Local-first recipes client backed by IndexedDB mirror and outbox. */
import { accountHandle, type AccountHandle } from "@/lib/device/account";
import { withAccount } from "@/lib/device/account-supabase";
import { getRevision } from "@/lib/db/catalog-cache";
import { computeRecipeNutrients, recipeNutritionStatus, type Per100gByRef, type RecipeItemInput, type RecipeNutrition } from "@/lib/recipes/nutrients";
import type { NutrientCode } from "@/lib/nutrients/codes";
import { allRows, getRow, type QueuePrecondition } from "@/lib/sync/idb";
import { enqueueWithRow } from "@/lib/sync/outbox";
import { browserClient } from "@/lib/supabase/client";
export type RecipeInput = {
  id?: string; name: string; servings: number; yieldGrams?: number | null;
  items: RecipeItemInput[]; baseRev?: number; opId?: string;
};
export type RecipeRow = {
  id: string; name: string; servings: number; yield_grams: number | null; rev: number;
  items: Record<string, unknown>[]; nutrients_per_serving: Record<string, number | null>;
  deleted_at?: string | null; food_ref_id?: string;
};
export async function provisionalNutrients(
  items: RecipeItemInput[], servings: number, yieldGrams?: number | null, h: AccountHandle = accountHandle(),
): Promise<RecipeNutrition> {
  const per100g: Per100gByRef = {};
  // Keyed by line: two lines of one food can hold different revisions.
  const lines = items.map((item, i) => ({ ...item, foodRefId: String(i) }));
  for (const [i, item] of items.entries()) {
    const cached = item.foodRevisionId == null ? undefined : await getRevision(item.foodRevisionId, h);
    per100g[i] = (item.per100g ?? cached?.per_100g ?? {}) as Record<NutrientCode, number | null>;
  }
  return computeRecipeNutrients(lines, per100g, servings, yieldGrams ?? undefined);
}
export function recipeServingNutrition(row: Pick<RecipeRow, "nutrients_per_serving">):
  { kcal: number | null; coverage: number; nutritionComplete: boolean } {
  const stored = row.nutrients_per_serving ?? {};
  const kcal = typeof stored.energy_kcal === "number" && Number.isFinite(stored.energy_kcal) ? stored.energy_kcal : null;
  return { kcal, ...recipeNutritionStatus(stored) };
}
export function partialRecipeRefIds(rows: readonly Partial<RecipeRow>[]): Set<string> {
  const out = new Set<string>();
  for (const row of rows) {
    if (typeof row.food_ref_id === "string" && !recipeNutritionStatus(row.nutrients_per_serving).nutritionComplete) {
      out.add(row.food_ref_id);
    }
  }
  return out;
}
export async function loadPartialRecipeRefIds(h: AccountHandle = accountHandle()): Promise<Set<string> | null> {
  try { return partialRecipeRefIds((await allRows(h, "recipes")) as unknown as Partial<RecipeRow>[]); }
  catch { return null; }
}
export async function saveRecipe(
  input: RecipeInput, opts: { account?: AccountHandle; precondition?: QueuePrecondition } = {},
): Promise<{ recipeId: string; rev: number }> {
  const h = opts.account ?? accountHandle();
  const recipeId = input.id ?? crypto.randomUUID();
  const rev = (input.baseRev ?? 0) + 1;
  const payload = {
    id: recipeId, name: input.name, servings: input.servings, yield_grams: input.yieldGrams ?? null,
    items: input.items.map((item) => ({
      seq: item.seq, food_ref_id: item.foodRefId, qty: item.qty, unit: item.unit,
      grams: item.grams, state: item.state, food_revision_id: item.foodRevisionId ?? null,
    })),
  };
  const { perServing, coverage } = await provisionalNutrients(input.items, input.servings, input.yieldGrams, h);
  const existing = (await getRow(h, "recipes", recipeId)) as RecipeRow | undefined;
  await enqueueWithRow(h, {
    ...existing, ...payload, rev, deleted_at: null,
    nutrients_per_serving: { ...perServing, coverage }, updated_at: new Date().toISOString(),
  }, {
    op_id: input.opId ?? crypto.randomUUID(), entity: "recipes", entity_id: recipeId,
    kind: input.baseRev === undefined ? "create" : "update",
    base_rev: input.baseRev ?? null, payload, client_ts: new Date().toISOString(),
  }, Date.now(), opts.precondition);
  return { recipeId, rev };
}
export async function listRecipes(): Promise<RecipeRow[]> {
  return ((await allRows(accountHandle(), "recipes")) as unknown as RecipeRow[])
    .filter((row) => !row.deleted_at)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
export async function deleteRecipe(recipe: RecipeRow): Promise<void> {
  const h = accountHandle();
  const existing = (await getRow(h, "recipes", recipe.id)) as RecipeRow | undefined;
  if (!existing || existing.deleted_at) throw new Error("This recipe has already been removed.");
  if (existing.rev !== recipe.rev) throw new Error("This recipe changed. Reopen it before removing.");
  const at = new Date().toISOString();
  await enqueueWithRow(h, { ...existing, deleted_at: at, rev: existing.rev + 1 }, {
    op_id: crypto.randomUUID(), entity: "recipes", entity_id: recipe.id,
    kind: "delete", base_rev: existing.rev, payload: {}, client_ts: at,
  });
}
export async function recipeFoodRefId(recipeId: string): Promise<string | null> {
  const h = accountHandle();
  const row = (await getRow(h, "recipes", recipeId)) as RecipeRow | undefined;
  if (typeof row?.food_ref_id === "string") return row.food_ref_id;
  try {
    const { data, error } = await withAccount(h, (owner) => browserClient().rpc("get_or_create_food_ref", {
      p_user_id: owner, p_kind: "user", p_catalog_food_id: null, p_user_food_id: recipeId,
    }));
    return error || typeof data !== "string" ? null : data;
  } catch { return null; }
}
