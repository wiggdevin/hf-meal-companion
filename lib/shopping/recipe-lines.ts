/** A recipe as rows of the shopping list: each food once, with how much. Pure. */
import type { RecipeIngredient } from "@/lib/recipe-catalog/types";
import { RECIPE_SLOT } from "@/lib/shopping/labels";
import { withoutAmount } from "@/lib/shopping/quick-add";
import type { ShoppingLine, ShoppingSource } from "@/lib/shopping/types";
import { foodRecord, isShopFood, listNote, noteOf, unitOf, weekFoods, weekKey, type HomeStock, type PlannedPart, type WeekFood } from "@/lib/shopping/week/foods";

export type RecipeItem = Pick<RecipeIngredient, "seq" | "name" | "quantity" | "unit" | "grams" | "state" | "purchaseGrams" | "purchaseConversionStatus">
  & Partial<Pick<RecipeIngredient, "foodRefId" | "foodDbId" | "catalogFoodRevisionId">>;
export type RecipeOf = { recipeId: string; revisionId: string };
/** One food, and the ingredients that ask for it. */
export type RecipeNeed = Pick<WeekFood, "key" | "name" | "identity" | "inKitchen" | "sources"> & { note: string | null };
/** Nobody weighs these in the shop: "3 eggs" says more than what three eggs weigh. */
const COUNTED: ReadonlySet<string> = new Set(["whole", "can", "pouch", "tbsp", "tsp"]);

/** What to buy where the recipe knows it, else what the recipe uses. An amount weighed after cooking says so. */
function partOf(item: RecipeItem, share: number, { recipeId, revisionId }: RecipeOf, localDate: string): PlannedPart {
  const cooked = item.state === "cooked", unit = unitOf(item.unit), bought = item.purchaseConversionStatus === "unknown" ? null : item.purchaseGrams;
  const base = { mealKey: "recipe", name: item.name, role: null, mark: null, identity: foodRecord(item.foodRefId ?? null, item.foodDbId ?? null, item.catalogFoodRevisionId ?? null),
    of: { localDate, slotId: RECIPE_SLOT, recipeId, recipeRevisionId: revisionId, ingredientSeq: item.seq, ingredientName: item.name.slice(0, 160) } };
  return bought !== null && (cooked || !COUNTED.has(unit)) ? { ...base, qty: bought * share, unit: "g", grams: bought * share, cooked: false }
    : { ...base, qty: item.quantity * share, unit, grams: item.grams === null ? undefined : item.grams * share, ...(cooked ? { cooked } : {}) };
}
/** `share`: 2 for twice the recipe. */
export function recipeNeeds(recipe: RecipeOf, items: readonly RecipeItem[], share: number, pantry: readonly HomeStock[], metric: boolean, localDate: string): RecipeNeed[] {
  const parts = items.map((item) => partOf(item, share, recipe, localDate));
  return weekFoods({ parts, liked: [], avoid: [], pantry, listed: [], people: 1, metric }).foods
    .map((food) => ({ key: food.key, name: food.name, identity: food.identity, inKitchen: food.inKitchen, sources: food.sources, note: listNote(food, metric) }));
}

/** How well a row is this food: the food itself, only its family ("Milk" for "Milk, oat"), or not at all. A name can hold words that read like an amount: "Half and half". */
export function matchOf(row: string, need: Pick<RecipeNeed, "key" | "name">): "food" | "family" | null {
  const said = [row, withoutAmount(row)];
  return said.some((name) => weekKey(name) === need.key) ? "food" : said.some((name) => isShopFood(name, need.name)) ? "family" : null;
}
const sameAsk = (a: ShoppingSource, b: ShoppingSource) => a.slotId === b.slotId && a.recipeRevisionId === b.recipeRevisionId && a.ingredientSeq === b.ingredientSeq
  && a.amount !== undefined && b.amount !== undefined && a.amount.unit === b.amount.unit && a.amount.cooked === b.amount.cooked;
/** Both together. An ingredient that is there already keeps its one entry, and its amount grows. */
const together = (held: readonly ShoppingSource[], more: readonly ShoppingSource[]): ShoppingSource[] => [
  ...held.map((h) => { const m = more.find((s) => sameAsk(h, s)); return m ? { ...h, amount: { ...h.amount!, qty: h.amount!.qty + m.amount!.qty } } : h; }),
  ...more.filter((s) => !held.some((h) => sameAsk(h, s))),
];
/** How much of a food this recipe asked for on a row already. */
export const askedOn = (row: Pick<ShoppingLine, "sources">, need: Pick<RecipeNeed, "sources">) =>
  row.sources.reduce((sum, s) => sum + (need.sources.some((n) => sameAsk(s, n)) ? s.amount!.qty : 0), 0);
const SOURCES_MAX = 200;
/** A row once the recipe's need is on it too. Null when it says an amount that the app did not work out from meals: the person's own, or one of a plan. That one is not the app's to change. */
export function withNeed(row: Pick<ShoppingLine, "origin" | "name" | "note" | "needGrams" | "buyGrams" | "sources">, need: Pick<RecipeNeed, "name" | "sources">, metric: boolean): Pick<ShoppingLine, "note" | "sources"> | null {
  if (row.origin !== "manual" || row.needGrams !== null || row.buyGrams !== null) return null;
  const name = row.name.trim(), own = row.note?.trim() ? row.note : null;
  if (name.toLowerCase() !== need.name.trim().toLowerCase() && (/\d/.test(name) || withoutAmount(name) !== name)) return null;
  if (row.sources.length ? own === null || ![true, false].some((m) => noteOf(row.sources, m) === own) : own !== null) return null;
  const sources = together(row.sources, need.sources), note = noteOf(sources, metric);
  return note === null || sources.length > SOURCES_MAX ? null : { note, sources };
}
