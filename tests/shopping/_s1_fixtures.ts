import { baseFoodName } from "@/lib/foods/base-name";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { avoidFoodDbIds } from "@/lib/recipe-catalog/avoid-food-db";
import type { CatalogRecipe } from "@/lib/recipe-catalog/types";
import { aggregateShopping, identityKey, type RecipeUse } from "@/lib/shopping/aggregate";
import { compareStores } from "@/lib/shopping/compare-stores";
import { planShoppingPeriod } from "@/lib/shopping/planner";
import { priceList, type PriceBookQuote } from "@/lib/shopping/pricing";
import type { ShoppingRuleContext } from "@/lib/shopping/rule-marks";
import type { ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import {
  STORE_CEDAR, STORE_HARBOR, STORE_VALLEY, SYNTHETIC_ACCOUNT_ID, SYNTHETIC_AS_OF,
  SYNTHETIC_OTHER_ACCOUNT_ID, controlledMultiStoreFixture, syntheticCandidate, syntheticIdentity,
  syntheticIdentityFor, syntheticIngredient, syntheticLine, syntheticManualLine,
  syntheticPantryItem, syntheticPeriod, syntheticQuote, syntheticRecipe, syntheticWindow,
} from "../fixtures/jados-shopping/basket-fixture";
import { identity } from "./fixture";

export {
  STORE_CEDAR as CEDAR, STORE_HARBOR as HARBOR, STORE_VALLEY as VALLEY,
  SYNTHETIC_ACCOUNT_ID, SYNTHETIC_AS_OF as AS_OF, SYNTHETIC_OTHER_ACCOUNT_ID,
  controlledMultiStoreFixture, syntheticCandidate as cand, syntheticIdentity as idOf,
  syntheticIngredient as ing, syntheticLine as sLine, syntheticManualLine as sManual,
  syntheticPantryItem as pantryItem, syntheticPeriod as sPeriod, syntheticQuote as sQuote,
  syntheticRecipe as sRecipe, syntheticWindow as sWin,
};
export const PRICING_AS_OF = "2026-12-11";
export const BASE_DRAFT = {
  startDate: "2026-12-14", endDate: "2026-12-20", timezone: "UTC", people: 2,
  mealCoverage: ["dinner"], mode: "balanced" as const, effort: "standard" as const,
  maxActiveMinutes: null, variety: "balanced" as const, budgetAmount: 60,
  currency: "USD", locale: "US-SYNTH", lockMode: "none" as const,
};
export const emptyRuleCtx = (over: Partial<ShoppingRuleContext> = {}): ShoppingRuleContext => ({
  profile: EMPTY_PROFILE, avoid: { refIds: new Set(), names: new Set(), foodDbIds: new Set() },
  evidence: { status: "ready", preferenceFlags: [], facts: new Map() }, ...over,
});
export const avoidRuleCtx = (list: readonly string[], over: Partial<ShoppingRuleContext> = {}) =>
  emptyRuleCtx({
    avoid: {
      refIds: new Set(), names: new Set(list.map(baseFoodName).filter(Boolean)),
      foodDbIds: new Set(avoidFoodDbIds(list)),
    }, ...over,
  });
export const simpleQuote = (key: string, over: Partial<PriceBookQuote> = {}): PriceBookQuote => ({
  id: "q1", key, storeId: null, storeName: null, basis: "package", amount: 3, quantity: 500,
  unit: "g", gramsPerUnit: 500, currency: "USD", source: "manual",
  observedAt: "2026-12-10", createdAt: "2026-12-10T10:00:00Z", ...over,
});
export const simpleLine = (over: Partial<ShoppingLine> = {}): ShoppingLine => ({
  id: "l1", periodId: "p", origin: "plan", name: "beans", identity: identity("beans"),
  category: "core", needGrams: 600, confirmedStockGrams: 0, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "known", sources: [], pinned: false, checked: false, note: null,
  revision: 0, ...over,
});
export const simpleWin = (
  id: string, lineId: string, needGrams: number | null, over: Partial<ShoppingPurchaseWindow> = {},
): ShoppingPurchaseWindow => ({
  id, periodId: "p", lineId, windowStartDate: "2026-12-01", windowEndDate: "2026-12-07",
  needGrams, confirmedStockGrams: 0, buyGrams: null, checked: false, note: null, revision: 0, ...over,
});
export const priceAt = (
  lines: ShoppingLine[], quotes: PriceBookQuote[],
  over: Omit<Partial<Parameters<typeof priceList>[0]>, "lines" | "quotes" | "period"> & {
    budget?: number | null; currency?: string | null; priceMode?: ShoppingPeriod["priceMode"];
  } = {},
) => priceList({
  period: {
    currency: over.currency === undefined ? "USD" : over.currency, budgetAmount: over.budget ?? null,
    ...(over.priceMode ? { priceMode: over.priceMode } : {}),
  },
  lines, windows: over.windows ?? [], quotes, storeId: over.storeId,
  strictStore: over.strictStore, asOf: over.asOf ?? SYNTHETIC_AS_OF, readComplete: over.readComplete ?? true,
});
export const compareAt = (
  openLines: ShoppingLine[], stores: Parameters<typeof compareStores>[0]["stores"],
  quotes: PriceBookQuote[],
  over: { currency?: string | null; priceMode?: ShoppingPeriod["priceMode"]; readComplete?: boolean } = {},
) => compareStores({
  period: { currency: over.currency === undefined ? "USD" : over.currency, budgetAmount: null },
  openLines, stores, quotes, priceMode: over.priceMode, asOf: SYNTHETIC_AS_OF,
  readComplete: over.readComplete ?? true,
});
export const completeMultiStoreFixture = () => {
  const fx = controlledMultiStoreFixture();
  return {
    ...fx,
    quotes: [...fx.quotes, syntheticQuote({
      id: "q-cedar-oil", key: identityKey(fx.lines[2].identity!),
      storeId: STORE_CEDAR.placeId, storeName: STORE_CEDAR.name,
      amount: 8.0, observedAt: "2026-12-08T10:00:00Z",
    })],
  };
};
export const dinnerUse = (
  localDate = "2026-12-14", batchId = "b1", recipe: CatalogRecipe = syntheticRecipe(),
  slotId = "meal-3", servingsConsumed = 2,
): RecipeUse => ({ recipe, localDate, slotId, servingsConsumed, batchId });
export const aggSynthetic = (
  uses: RecipeUse[], over: Partial<Parameters<typeof aggregateShopping>[2]> = {},
  period: ShoppingPeriod = syntheticPeriod(),
) => aggregateShopping(period, uses, { identityFor: syntheticIdentityFor, ...over });
export const planSynthetic = (
  over: Partial<Omit<Parameters<typeof planShoppingPeriod>[0], "aggregate">> & {
    aggregate?: Partial<Parameters<typeof planShoppingPeriod>[0]["aggregate"]>;
  } = {},
) => planShoppingPeriod({
  period: over.period ?? syntheticPeriod(),
  slots: over.slots ?? [{ localDate: "2026-12-14", slotId: "meal-3", targetKcal: 500 }],
  candidates: over.candidates ?? [], basket: over.basket ?? [], pins: over.pins ?? [],
  existingPurchaseWindows: over.existingPurchaseWindows,
  aggregate: { identityFor: syntheticIdentityFor, ...over.aggregate },
});
