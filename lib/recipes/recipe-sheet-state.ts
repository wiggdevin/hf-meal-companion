import type { CatalogRow } from "@/lib/catalog-client";
import type { DbFood } from "@/lib/food-db";
import type { NutrientCode } from "@/lib/nutrients/codes";
import type { RecipeItemInput } from "@/lib/recipes/nutrients";
import type { AdoptedBundledFood } from "@/lib/foods/adopt-client";
import type { RecipeInput } from "@/lib/recipes-client";

export const ADD_FAILED_COPY = "Can't add this one right now";
export type ItemSnapshot = Partial<Record<NutrientCode, number | null>>;
export type RecipeDraft = RecipeItemInput & { name: string; per100g?: ItemSnapshot | null };
export type SheetState = { items: RecipeDraft[]; notice: string | null };
export type IngredientPick =
  | { source: "bundled" | "offline"; bundledId: string | null; offPlan?: readonly string[] }
  | { source: "catalog"; catalogFoodId: number; revisionId: number | null; description: string; offPlan?: readonly string[] };
export type PickOutcome = { ok: true; item: Omit<RecipeDraft, "seq"> } | { ok: false; notice: string };
export type PickDeps = {
  adopt: (bundledId: string) => Promise<AdoptedBundledFood | null>;
  resolveRef: (catalogFoodId: number) => Promise<string | null>;
  food: (bundledId: string) => DbFood | undefined;
};

export function offPlanCopy(flags: readonly string[]): string {
  const list = flags.length < 2 ? flags[0] ?? "" : `${flags.slice(0, -1).join(", ")} and ${flags.at(-1)}`;
  return `Not on their plan (${list})`;
}

export function pickFromCatalogRow(row: CatalogRow): IngredientPick {
  const offPlan = row.prefStatus === "avoid" && !row.offPlan.includes("avoid") ? [...row.offPlan, "avoid"] : row.offPlan;
  if (row.offline || row.catalogFoodId === null) return { source: "offline", bundledId: row.offlineFoodId ?? null, offPlan };
  return { source: "catalog", catalogFoodId: row.catalogFoodId, revisionId: row.revisionId ?? null, description: row.description, offPlan };
}

export async function resolvePick(pick: IngredientPick, deps: PickDeps): Promise<PickOutcome> {
  if (pick.offPlan?.length) return { ok: false, notice: offPlanCopy(pick.offPlan) };
  if (pick.source !== "catalog") {
    const food = pick.bundledId ? deps.food(pick.bundledId) : undefined;
    const adopted = food ? await deps.adopt(food.id) : null;
    if (!food || !adopted) return { ok: false, notice: ADD_FAILED_COPY };
    return { ok: true, item: { foodRefId: adopted.foodRefId, name: food.name, qty: 1, unit: "g", grams: 100,
      state: "cooked", foodRevisionId: null, per100g: adopted.per100g } };
  }
  const foodRefId = await deps.resolveRef(pick.catalogFoodId);
  if (!foodRefId) return { ok: false, notice: ADD_FAILED_COPY };
  return { ok: true, item: { foodRefId, name: pick.description, qty: 1, unit: "g", grams: 100,
    state: "cooked", foodRevisionId: pick.revisionId } };
}

export const nextSeq = (items: readonly { seq: number }[]) => items.reduce((m, i) => Math.max(m, i.seq), 0) + 1;
export const applyPick = (state: SheetState, outcome: PickOutcome): SheetState =>
  outcome.ok ? { items: [...state.items, { ...outcome.item, seq: nextSeq(state.items) }], notice: null }
    : { ...state, notice: outcome.notice };
export const addIngredient = async (state: SheetState, pick: IngredientPick, deps: PickDeps): Promise<SheetState> =>
  applyPick(state, await resolvePick(pick, deps));
export async function addIngredientInto(
  update: (apply: (prev: SheetState) => SheetState) => void, pick: IngredientPick, deps: PickDeps,
): Promise<void> {
  const outcome = await resolvePick(pick, deps);
  update((prev) => applyPick(prev, outcome));
}
export const canSave = (items: readonly RecipeDraft[], saving: boolean, name: string) =>
  !saving && items.length > 0 && name.trim().length > 0;
export const recipeSaveInput = (args: {
  items: RecipeDraft[]; name: string; servings: number; yieldGrams: number | null; id?: string; baseRev?: number;
}): RecipeInput => ({
  id: args.id, baseRev: args.baseRev, name: args.name.trim(),
  servings: args.servings, yieldGrams: args.yieldGrams, items: args.items,
});
