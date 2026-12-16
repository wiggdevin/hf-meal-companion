import type { RuleMark } from "@/lib/types";
import type { MealPeople } from "@/lib/shopping/diners";

export const PRICE_MODES = ["save_money", "balanced", "premium"] as const;
export type PriceMode = (typeof PRICE_MODES)[number];

/** Account-owned period and basket state. Derived requirements pin source revisions. */
export type ShoppingPeriod = {
  id: string;
  userId: string;
  startDate: string;
  endDate: string;
  timezone: string;
  people: number;
  /** Optional diners override per meal slot or occasion (JD-009). Absent means `people`. */
  mealPeople?: MealPeople;
  mealCoverage: string[];
  mode: "simple" | "balanced";
  /** JADOS 04a price strategy: Save money, Balanced, or Premium. Absent defaults to `"balanced"`. */
  priceMode?: PriceMode;
  effort: "none" | "minimal" | "standard";
  maxActiveMinutes: number | null;
  variety: "repeat_friendly" | "balanced" | "high";
  budgetAmount: number | null;
  currency: string | null;
  locale: string | null;
  lockMode: "none" | "ingredients" | "available_quantities";
  /** The list's name (1-60 characters); null is an untitled list. Absent from an older server. */
  title?: string | null;
  /** When the list last changed (ISO). Response only; absent from an older server. */
  updatedAt?: string;
  planRevision: number;
  revision: number;
};
export type IngredientIdentity = {
  /** Same purchase identity only when dietary and preparation variants are compatible. */
  foodRefId: string | null;
  /** Bundled USDA-backed canonical ID when a unique Postgres food ref cannot be resolved. */
  foodDbId?: string | null;
  catalogFoodRevisionId: number | null;
  purchaseState: "raw" | "cooked" | "ready_to_eat" | "as_purchased";
  variantKey: string;
};
export type ShoppingSource = {
  localDate: string;
  slotId: string;
  recipeId: string;
  recipeRevisionId: string;
  ingredientSeq: number;
  batchId: string | null;
  requiredGrams: number | null;
  /** Recipe ingredient name when it differs from the line's purchase name (JD-012). */
  ingredientName?: string;
};
export type ShoppingLine = {
  id: string;
  periodId: string;
  origin: "plan" | "manual";
  name: string;
  identity: IngredientIdentity | null;
  category: "core" | "pantry_top_up" | "optional_extra" | "manual";
  needGrams: number | null;
  confirmedStockGrams: number | null;
  buyGrams: number | null;
  packageGrams: number | null;
  purchaseConversionStatus: "known" | "estimated" | "unknown";
  sources: ShoppingSource[];
  pinned: boolean;
  checked: boolean;
  note: string | null;
  revision: number;
  /** The saved store this line is meant to be bought at (2a S8); absent or null means none. */
  storePlaceId?: string | null;
  /**
   * Response only, never stored: this line under the account's CURRENT food rules
   * (lib/shopping/rule-marks.ts). Null when it fits or names nothing a rule matches.
   */
  ruleMark?: RuleMark | null;
  /**
   * Response/preview only, never stored (JD-005): matching pantry stock confirmed more than
   * 14 days ago was not subtracted silently; asks the user to confirm before subtracting.
   */
  pantryCheck?: {
    staleGrams: number;
    confirmedAt: string;
    prompt: string;
  } | null;
};
export type PantryItem = {
  id: string;
  userId: string;
  name: string;
  identity: IngredientIdentity;
  confirmedGrams: number | null;
  confirmedAt: string;
  revision: number;
  /** migration 20261226090000 (W12). "photo" only for a confirmed pantry-from-a-photo item
   *  (lib/server/pantry-photo.ts); every other writer defaults to "manual". */
  source: "manual" | "photo";
  /** Response only, never stored: same meaning as ShoppingLine.ruleMark. */
  ruleMark?: RuleMark | null;
};

/** One dated, plan-derived purchase requirement. Manual lines stay in ShoppingLine only. */
export type ShoppingPurchaseWindow = {
  id: string;
  periodId: string;
  lineId: string;
  windowStartDate: string;
  windowEndDate: string;
  needGrams: number | null;
  confirmedStockGrams: number | null;
  buyGrams: number | null;
  checked: boolean;
  note: string | null;
  revision: number;
};
