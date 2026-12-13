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

export const STORE_HARBOR: SavedStore = {
  placeId: "osm:node/900101",
  name: "Harbor Market",
  lat: 39.74,
  lon: -104.99,
  aisleOrder: ["produce", "protein", "dairy_eggs", "pantry", "frozen"],
  suggestedOrder: null,
  suggestedAt: null,
  rev: 1,
};

export const STORE_CEDAR: SavedStore = {
  placeId: "osm:node/900102",
  name: "Cedar Grocer",
  lat: 39.76,
  lon: -104.97,
  aisleOrder: ["frozen", "pantry", "produce"],
  suggestedOrder: ["produce", "pantry", "frozen"],
  suggestedAt: "2026-12-10T16:00:00Z",
  rev: 2,
};

export const STORE_VALLEY: SavedStore = {
  placeId: "osm:node/900103",
  name: "Valley Foods",
  lat: 39.81,
  lon: -104.92,
  aisleOrder: null,
  suggestedOrder: null,
  suggestedAt: null,
  rev: 1,
};

const knownNutrient = (value: number, sourceRevisionId = 1): RecipeNutrient => ({
  value,
  status: "known",
  sourceRevisionId,
});

export function syntheticIdentity(
  foodRefId: string,
  over: Partial<IngredientIdentity> = {},
): IngredientIdentity {
  return {
    foodRefId,
    foodDbId: null,
    catalogFoodRevisionId: 1,
    purchaseState: "raw",
    variantKey: "raw",
    ...over,
  };
}

export function syntheticIdentityFor(item: RecipeIngredient): IngredientIdentity | null {
  if (!item.foodRefId && !item.foodDbId) return null;
  return {
    foodRefId: item.foodRefId,
    foodDbId: item.foodDbId ?? null,
    catalogFoodRevisionId: item.catalogFoodRevisionId,
    purchaseState: item.state,
    variantKey: item.state,
  };
}

export function syntheticPeriod(over: Partial<ShoppingPeriod> = {}): ShoppingPeriod {
  return {
    id: "period-synthetic-01",
    userId: SYNTHETIC_ACCOUNT_ID,
    startDate: "2026-12-14",
    endDate: "2026-12-20",
    timezone: "UTC",
    people: 2,
    mealCoverage: ["dinner"],
    mode: "balanced",
    effort: "standard",
    maxActiveMinutes: null,
    variety: "balanced",
    budgetAmount: 60,
    currency: "USD",
    locale: "US-SYNTH",
    lockMode: "none",
    title: "Synthetic week",
    planRevision: 1,
    revision: 1,
    ...over,
  };
}

export function syntheticIngredient(
  over: Partial<RecipeIngredient> & Pick<RecipeIngredient, "seq" | "name">,
): RecipeIngredient {
  const { seq, name, ...rest } = over;
  const revId = over.catalogFoodRevisionId ?? seq;
  return {
    seq,
    name,
    foodRefId: over.foodRefId === undefined ? `ref-${name.toLowerCase().replace(/\s+/g, "-")}` : over.foodRefId,
    foodDbId: over.foodDbId ?? null,
    catalogFoodRevisionId: revId,
    quantity: 200,
    unit: "g",
    grams: 200,
    state: "raw",
    required: true,
    purchaseGrams: 200,
    purchaseConversionStatus: "known",
    allergenEvidence: {},
    nutrition: {
      kcal: knownNutrient(250, revId),
      protein: knownNutrient(20, revId),
      carbs: knownNutrient(20, revId),
      fat: knownNutrient(8, revId),
    },
    ...rest,
  };
}

export function syntheticRecipe(over: Partial<CatalogRecipe> = {}): CatalogRecipe {
  return {
    sourceKind: "shared",
    recipeId: "recipe-chickpea-skillet",
    revisionId: "recipe-chickpea-skillet-v1",
    publicationState: "published",
    withdrawalReason: null,
    name: "Chickpea pepper skillet",
    cuisine: "Mediterranean",
    dishTags: ["dinner", "skillet"],
    activeMinutes: 20,
    totalMinutes: 30,
    effort: "standard",
    servings: 2,
    yieldGrams: 500,
    yieldStatus: "known",
    minServingFraction: 0.5,
    maxServingFraction: 2,
    ingredients: [
      syntheticIngredient({
        seq: 1,
        name: "Chickpeas",
        foodRefId: "ref-chickpeas",
        purchaseGrams: 400,
        grams: 400,
        quantity: 400,
      }),
      syntheticIngredient({
        seq: 2,
        name: "Red bell pepper",
        foodRefId: "ref-bell-pepper",
        foodDbId: "bell-pepper-red",
        purchaseGrams: 240,
        grams: 240,
        quantity: 240,
      }),
      syntheticIngredient({
        seq: 3,
        name: "Olive oil",
        foodRefId: "ref-olive-oil",
        foodDbId: "olive-oil",
        purchaseGrams: 30,
        grams: 30,
        quantity: 30,
      }),
    ],
    steps: [{ seq: 1, text: "Saute peppers in olive oil and fold in chickpeas." }],
    nutritionPerServing: {
      kcal: knownNutrient(500, 1),
      protein: knownNutrient(35, 1),
      carbs: knownNutrient(55, 1),
      fat: knownNutrient(14, 1),
    },
    source: {
      author: "Synthetic Test Kitchen",
      sourceUrl: null,
      rightsKind: "original",
      rightsRecord: "synthetic-01",
      sourceRevision: "1",
      kitchenTested: true,
    },
    ...over,
  };
}

export function syntheticCandidate(over: Partial<CatalogRecipe> = {}): RecipeCandidate {
  return {
    ...syntheticRecipe(over),
    eligibility: { status: "eligible", reasons: [] },
  };
}

export function syntheticLine(over: Partial<ShoppingLine> = {}): ShoppingLine {
  const idObj = over.identity === undefined ? syntheticIdentity("ref-chickpeas") : over.identity;
  return {
    id: "line-chickpeas",
    periodId: "period-synthetic-01",
    origin: "plan",
    name: "Chickpeas",
    identity: idObj,
    category: "core",
    needGrams: 600,
    confirmedStockGrams: 0,
    buyGrams: null,
    packageGrams: null,
    purchaseConversionStatus: "known",
    sources: [],
    pinned: false,
    checked: false,
    note: null,
    revision: 1,
    ...over,
  };
}

export function syntheticManualLine(over: Partial<ShoppingLine> = {}): ShoppingLine {
  return syntheticLine({
    id: "line-manual-foil",
    origin: "manual",
    name: "Parchment paper",
    identity: null,
    category: "manual",
    needGrams: null,
    confirmedStockGrams: null,
    buyGrams: null,
    packageGrams: null,
    purchaseConversionStatus: "unknown",
    ...over,
  });
}

export function syntheticPantryItem(over: Partial<PantryItem> = {}): PantryItem {
  return {
    id: "pantry-chickpeas",
    userId: SYNTHETIC_ACCOUNT_ID,
    name: "Chickpeas",
    identity: syntheticIdentity("ref-chickpeas"),
    confirmedGrams: 250,
    confirmedAt: "2026-12-10T12:00:00Z",
    revision: 1,
    source: "manual",
    ...over,
  };
}

export function syntheticWindow(
  id: string,
  lineId: string,
  needGrams: number | null,
  over: Partial<ShoppingPurchaseWindow> = {},
): ShoppingPurchaseWindow {
  return {
    id,
    periodId: "period-synthetic-01",
    lineId,
    windowStartDate: "2026-12-14",
    windowEndDate: "2026-12-20",
    needGrams,
    confirmedStockGrams: 0,
    buyGrams: null,
    checked: false,
    note: null,
    revision: 1,
    ...over,
  };
}

export function syntheticQuote(over: Partial<PriceBookQuote> = {}): PriceBookQuote {
  return {
    id: "quote-01",
    key: identityKey(syntheticIdentity("ref-chickpeas")),
    storeId: STORE_HARBOR.placeId,
    storeName: STORE_HARBOR.name,
    basis: "package",
    amount: 2.5,
    quantity: 500,
    unit: "g",
    gramsPerUnit: 500,
    currency: "USD",
    source: "manual",
    observedAt: "2026-12-11T10:00:00Z",
    createdAt: "2026-12-11T10:00:00Z",
    ...over,
  };
}

/**
 * Controlled three-store fixture for JADOS 04 comparison & mode tests:
 * - Harbor Market: complete basket, mid-range price ($16.50 total across 3 items)
 * - Cedar Grocer: cheapest on 2 of 3 items, missing quote on the 3rd (partial basket!)
 * - Valley Foods: complete basket, cheapest comparable total ($13.25) but farther away
 */
export function controlledMultiStoreFixture() {
  const chickpeasId = syntheticIdentity("ref-chickpeas");
  const pepperId = syntheticIdentity("ref-bell-pepper", { foodDbId: "bell-pepper-red" });
  const oilId = syntheticIdentity("ref-olive-oil", { foodDbId: "olive-oil" });

  const lines: ShoppingLine[] = [
    syntheticLine({ id: "l-chickpeas", name: "Chickpeas", identity: chickpeasId, needGrams: 800 }),
    syntheticLine({ id: "l-pepper", name: "Red bell pepper", identity: pepperId, needGrams: 300 }),
    syntheticLine({ id: "l-oil", name: "Olive oil", identity: oilId, needGrams: 200 }),
  ];

  const quotes: PriceBookQuote[] = [
    // Harbor Market: all 3 priced (chickpeas 2x$2.50=$5, pepper 3x$1.50=$4.50, oil 1x$7.00=$7 -> $16.50)
    syntheticQuote({
      id: "q-harbor-chickpeas",
      key: identityKey(chickpeasId),
      storeId: STORE_HARBOR.placeId,
      storeName: STORE_HARBOR.name,
      basis: "package",
      amount: 2.5,
      quantity: 500,
      unit: "g",
      gramsPerUnit: 500,
      observedAt: "2026-12-10T10:00:00Z",
    }),
    syntheticQuote({
      id: "q-harbor-pepper",
      key: identityKey(pepperId),
      storeId: STORE_HARBOR.placeId,
      storeName: STORE_HARBOR.name,
      basis: "each",
      amount: 1.5,
      quantity: 1,
      unit: "each",
      gramsPerUnit: null,
      observedAt: "2026-12-10T10:00:00Z",
    }),
    syntheticQuote({
      id: "q-harbor-oil",
      key: identityKey(oilId),
      storeId: STORE_HARBOR.placeId,
      storeName: STORE_HARBOR.name,
      basis: "package",
      amount: 7.0,
      quantity: 500,
      unit: "g",
      gramsPerUnit: 500,
      observedAt: "2026-12-10T10:00:00Z",
    }),
    // Cedar Grocer: only 2 of 3 priced (chickpeas 2x$2.00=$4, pepper 3x$1.00=$3, NO oil quote!)
    syntheticQuote({
      id: "q-cedar-chickpeas",
      key: identityKey(chickpeasId),
      storeId: STORE_CEDAR.placeId,
      storeName: STORE_CEDAR.name,
      basis: "package",
      amount: 2.0,
      quantity: 500,
      unit: "g",
      gramsPerUnit: 500,
      observedAt: "2026-12-11T10:00:00Z",
    }),
    syntheticQuote({
      id: "q-cedar-pepper",
      key: identityKey(pepperId),
      storeId: STORE_CEDAR.placeId,
      storeName: STORE_CEDAR.name,
      basis: "each",
      amount: 1.0,
      quantity: 1,
      unit: "each",
      gramsPerUnit: null,
      observedAt: "2026-12-11T10:00:00Z",
    }),
    // Valley Foods: all 3 priced, lowest complete total ($4.50 + $3.75 + $5.00 = $13.25)
    syntheticQuote({
      id: "q-valley-chickpeas",
      key: identityKey(chickpeasId),
      storeId: STORE_VALLEY.placeId,
      storeName: STORE_VALLEY.name,
      basis: "package",
      amount: 2.25,
      quantity: 500,
      unit: "g",
      gramsPerUnit: 500,
      observedAt: "2026-12-09T10:00:00Z",
    }),
    syntheticQuote({
      id: "q-valley-pepper",
      key: identityKey(pepperId),
      storeId: STORE_VALLEY.placeId,
      storeName: STORE_VALLEY.name,
      basis: "each",
      amount: 1.25,
      quantity: 1,
      unit: "each",
      gramsPerUnit: null,
      observedAt: "2026-12-09T10:00:00Z",
    }),
    syntheticQuote({
      id: "q-valley-oil",
      key: identityKey(oilId),
      storeId: STORE_VALLEY.placeId,
      storeName: STORE_VALLEY.name,
      basis: "package",
      amount: 5.0,
      quantity: 500,
      unit: "g",
      gramsPerUnit: 500,
      observedAt: "2026-12-09T10:00:00Z",
    }),
  ];

  return { lines, quotes, stores: [STORE_HARBOR, STORE_CEDAR, STORE_VALLEY] };
}
