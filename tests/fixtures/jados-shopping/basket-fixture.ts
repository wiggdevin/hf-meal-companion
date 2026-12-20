import type { CatalogRecipe, RecipeCandidate, RecipeIngredient, RecipeNutrient } from "@/lib/recipe-catalog/types";
import { identityKey } from "@/lib/shopping/aggregate";
import type { PriceBookQuote } from "@/lib/shopping/pricing";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type {
  IngredientIdentity, PantryItem, ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow,
} from "@/lib/shopping/types";
export const SYNTHETIC_ACCOUNT_ID = "acct-synthetic-01";
export const SYNTHETIC_OTHER_ACCOUNT_ID = "acct-synthetic-02";
export const SYNTHETIC_AS_OF = "2026-12-12";
const store = (
  placeId: string, name: string, lat: number, lon: number, aisleOrder: SavedStore["aisleOrder"],
  suggestedOrder: SavedStore["suggestedOrder"] = null, suggestedAt: string | null = null, rev = 1,
): SavedStore => ({ placeId, name, lat, lon, aisleOrder, suggestedOrder, suggestedAt, rev });
export const STORE_HARBOR = store("osm:node/900101", "Harbor Market", 39.74, -104.99,
  ["produce", "protein", "dairy_eggs", "pantry", "frozen"]);
export const STORE_CEDAR = store("osm:node/900102", "Cedar Grocer", 39.76, -104.97,
  ["frozen", "pantry", "produce"], ["produce", "pantry", "frozen"], "2026-12-10T16:00:00Z", 2);
export const STORE_VALLEY = store("osm:node/900103", "Valley Foods", 39.81, -104.92, null);
const known = (value: number, sourceRevisionId = 1): RecipeNutrient => ({ value, status: "known", sourceRevisionId });
const macros = (k: number, p: number, c: number, f: number, rev = 1) =>
  ({ kcal: known(k, rev), protein: known(p, rev), carbs: known(c, rev), fat: known(f, rev) });
export const syntheticIdentity = (foodRefId: string, over: Partial<IngredientIdentity> = {}): IngredientIdentity =>
  ({ foodRefId, foodDbId: null, catalogFoodRevisionId: 1, purchaseState: "raw", variantKey: "raw", ...over });
export const syntheticIdentityFor = (item: RecipeIngredient): IngredientIdentity | null => (!item.foodRefId && !item.foodDbId ? null : {
  foodRefId: item.foodRefId, foodDbId: item.foodDbId ?? null,
  catalogFoodRevisionId: item.catalogFoodRevisionId, purchaseState: item.state, variantKey: item.state,
});
export const syntheticPeriod = (over: Partial<ShoppingPeriod> = {}): ShoppingPeriod => ({
  id: "period-synthetic-01", userId: SYNTHETIC_ACCOUNT_ID, startDate: "2026-12-14", endDate: "2026-12-20",
  timezone: "UTC", people: 2, mealCoverage: ["dinner"], mode: "balanced", effort: "standard",
  maxActiveMinutes: null, variety: "balanced", budgetAmount: 60, currency: "USD", locale: "US-SYNTH",
  lockMode: "none", title: "Synthetic week", planRevision: 1, revision: 1, ...over,
});
export function syntheticIngredient(over: Partial<RecipeIngredient> & Pick<RecipeIngredient, "seq" | "name">): RecipeIngredient {
  const { seq, name, ...rest } = over;
  const revId = over.catalogFoodRevisionId ?? seq;
  return {
    seq, name, foodRefId: over.foodRefId === undefined ? `ref-${name.toLowerCase().replace(/\s+/g, "-")}` : over.foodRefId,
    foodDbId: over.foodDbId ?? null, catalogFoodRevisionId: revId, quantity: 200, unit: "g", grams: 200, state: "raw",
    required: true, purchaseGrams: 200, purchaseConversionStatus: "known", allergenEvidence: {},
    nutrition: macros(250, 20, 20, 8, revId), ...rest,
  };
}
export function syntheticRecipe(over: Partial<CatalogRecipe> = {}): CatalogRecipe {
  const ing = (seq: number, name: string, foodRefId: string, grams: number, foodDbId?: string) =>
    syntheticIngredient({ seq, name, foodRefId, grams, quantity: grams, purchaseGrams: grams, ...(foodDbId ? { foodDbId } : {}) });
  return {
    sourceKind: "shared", recipeId: "recipe-chickpea-skillet", revisionId: "recipe-chickpea-skillet-v1",
    publicationState: "published", withdrawalReason: null, name: "Chickpea pepper skillet",
    cuisine: "Mediterranean", dishTags: ["dinner", "skillet"], activeMinutes: 20, totalMinutes: 30, effort: "standard",
    servings: 2, yieldGrams: 500, yieldStatus: "known", minServingFraction: 0.5, maxServingFraction: 2,
    ingredients: [ing(1, "Chickpeas", "ref-chickpeas", 400), ing(2, "Red bell pepper", "ref-bell-pepper", 240, "bell-pepper-red"),
      ing(3, "Olive oil", "ref-olive-oil", 30, "olive-oil")],
    steps: [{ seq: 1, text: "Saute peppers in olive oil and fold in chickpeas." }], nutritionPerServing: macros(500, 35, 55, 14),
    source: {
      author: "Synthetic Test Kitchen", sourceUrl: null, rightsKind: "original",
      rightsRecord: "synthetic-01", sourceRevision: "1", kitchenTested: true,
    },
    ...over,
  };
}
export const syntheticCandidate = (over: Partial<CatalogRecipe> = {}): RecipeCandidate =>
  ({ ...syntheticRecipe(over), eligibility: { status: "eligible", reasons: [] } });
export const syntheticLine = (over: Partial<ShoppingLine> = {}): ShoppingLine => ({
  id: "line-chickpeas", periodId: "period-synthetic-01", origin: "plan", name: "Chickpeas",
  identity: over.identity === undefined ? syntheticIdentity("ref-chickpeas") : over.identity,
  category: "core", needGrams: 600, confirmedStockGrams: 0, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "known", sources: [], pinned: false, checked: false, note: null, revision: 1, ...over,
});
export const syntheticManualLine = (over: Partial<ShoppingLine> = {}): ShoppingLine => syntheticLine({
  id: "line-manual-foil", origin: "manual", name: "Parchment paper", identity: null, category: "manual",
  needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null, purchaseConversionStatus: "unknown", ...over,
});
export const syntheticPantryItem = (over: Partial<PantryItem> = {}): PantryItem => ({
  id: "pantry-chickpeas", userId: SYNTHETIC_ACCOUNT_ID, name: "Chickpeas", identity: syntheticIdentity("ref-chickpeas"),
  confirmedGrams: 250, confirmedAt: "2026-12-10T12:00:00Z", revision: 1, source: "manual", ...over,
});
export const syntheticWindow = (
  id: string, lineId: string, needGrams: number | null, over: Partial<ShoppingPurchaseWindow> = {},
): ShoppingPurchaseWindow => ({
  id, periodId: "period-synthetic-01", lineId, windowStartDate: "2026-12-14", windowEndDate: "2026-12-20",
  needGrams, confirmedStockGrams: 0, buyGrams: null, checked: false, note: null, revision: 1, ...over,
});
export const syntheticQuote = (over: Partial<PriceBookQuote> = {}): PriceBookQuote => ({
  id: "quote-01", key: identityKey(syntheticIdentity("ref-chickpeas")), storeId: STORE_HARBOR.placeId,
  storeName: STORE_HARBOR.name, basis: "package", amount: 2.5, quantity: 500, unit: "g", gramsPerUnit: 500,
  currency: "USD", source: "manual", observedAt: "2026-12-11T10:00:00Z", createdAt: "2026-12-11T10:00:00Z", ...over,
});
/** Three-store fixture: Harbor complete ($16.50), Cedar missing oil (partial), Valley complete & cheapest ($13.25). */
export function controlledMultiStoreFixture() {
  const chickpeasId = syntheticIdentity("ref-chickpeas");
  const pepperId = syntheticIdentity("ref-bell-pepper", { foodDbId: "bell-pepper-red" });
  const oilId = syntheticIdentity("ref-olive-oil", { foodDbId: "olive-oil" });
  const [ck, pk, ok] = [identityKey(chickpeasId), identityKey(pepperId), identityKey(oilId)];
  const q = (s: SavedStore, id: string, key: string, basis: PriceBookQuote["basis"], amount: number, day: string) => syntheticQuote({
    id, key, storeId: s.placeId, storeName: s.name, basis, amount,
    quantity: basis === "each" ? 1 : 500, unit: basis === "each" ? "each" : "g",
    gramsPerUnit: basis === "each" ? null : 500, observedAt: `2026-12-${day}T10:00:00Z`,
  });
  return {
    lines: [
      syntheticLine({ id: "l-chickpeas", name: "Chickpeas", identity: chickpeasId, needGrams: 800 }),
      syntheticLine({ id: "l-pepper", name: "Red bell pepper", identity: pepperId, needGrams: 300 }),
      syntheticLine({ id: "l-oil", name: "Olive oil", identity: oilId, needGrams: 200 }),
    ],
    quotes: [
      q(STORE_HARBOR, "q-harbor-chickpeas", ck, "package", 2.5, "10"), q(STORE_HARBOR, "q-harbor-pepper", pk, "each", 1.5, "10"),
      q(STORE_HARBOR, "q-harbor-oil", ok, "package", 7.0, "10"), q(STORE_CEDAR, "q-cedar-chickpeas", ck, "package", 2.0, "11"),
      q(STORE_CEDAR, "q-cedar-pepper", pk, "each", 1.0, "11"), q(STORE_VALLEY, "q-valley-chickpeas", ck, "package", 2.25, "09"),
      q(STORE_VALLEY, "q-valley-pepper", pk, "each", 1.25, "09"), q(STORE_VALLEY, "q-valley-oil", ok, "package", 5.0, "09"),
    ],
    stores: [STORE_HARBOR, STORE_CEDAR, STORE_VALLEY],
  };
}
