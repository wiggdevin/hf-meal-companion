/**
 * Value per gram of food and per gram of protein (Phase 20 1b B3, spec D4) and what pantry stock
 * saved on a list plus the near-expiry prompt (B4, D5 and D6). Pure, no I/O.
 *
 * B3 reads the picked quote's unit price, never the package-rounded line cost, so a cheaper unit
 * price always reads cheaper. Every unknown is null; the screen shows `—`.
 */
import { dbFood } from "@/lib/food-db";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { dateIn, pantryAmountCounts } from "./focus";
import {
  foodItemGrams, lineCost, pickQuote, quoteKeyForLine, type PriceBookQuote, type RecipeCost,
} from "./pricing";
import type { PantryItem, ShoppingLine, ShoppingPurchaseWindow } from "./types";

export type LineValue = { per100g: number | null; per30gProtein: number | null };

const UNKNOWN: LineValue = { per100g: null, per30gProtein: null };

/** Price of one gram under a quote, or null when the quote has no grams basis. */
export function unitPrice(quote: PriceBookQuote, itemGrams: number | null): number | null {
  const gramsPer = quote.basis === "each" ? itemGrams : quote.gramsPerUnit;
  return gramsPer && gramsPer > 0 && quote.amount > 0 ? quote.amount / gramsPer : null;
}

/** Protein grams in one gram of the food, or null when the food or its nutrition is unknown. */
function proteinPerGram(foodDbId: string | null | undefined): number | null {
  const food = foodDbId ? dbFood(foodDbId) : undefined;
  const protein = food?.per100g.protein;
  return typeof protein === "number" && Number.isFinite(protein) && protein > 0 ? protein / 100 : null;
}

/** D4 for one list line: fresh quote only, in the list's currency. */
export function lineValue(input: {
  line: Pick<ShoppingLine, "identity" | "name" | "storePlaceId">; quotes: readonly PriceBookQuote[];
  currency: string | null; asOf: string; storeId?: string | null;
}): LineValue {
  const { line, currency } = input;
  if (!currency) return UNKNOWN;
  const itemGrams = foodItemGrams(line.identity?.foodDbId);
  const { quote } = pickQuote(input.quotes, { key: quoteKeyForLine(line), currency,
    storeId: input.storeId ?? line.storePlaceId ?? null, asOf: input.asOf, itemGrams });
  const unit = quote ? unitPrice(quote, itemGrams) : null;
  if (unit === null) return UNKNOWN;
  const protein = proteinPerGram(line.identity?.foodDbId);
  return { per100g: unit * 100, per30gProtein: protein === null ? null : (unit * 30) / protein };
}

/** D4 for a recipe: per serving ÷ protein per serving × 30, only for a fully priced recipe. */
export function recipeProteinValue(cost: Pick<RecipeCost, "status" | "perServing"> | undefined,
  proteinPerServing: number | null): number | null {
  if (!cost || cost.status !== "priced" || cost.perServing === null) return null;
  if (proteinPerServing === null || !(proteinPerServing > 0)) return null;
  return (cost.perServing / proteinPerServing) * 30;
}

export type PantrySavings = { amount: number; pricedLines: number; unpricedLines: number };

/**
 * D5. For each open line with confirmed stock: what the list costs with no stock less what it
 * costs now, both through the meter's own `lineCost` (same quote, purchase windows, package
 * rounding and "estimated conversion is unpriced" rule). A line that cannot be priced counts as
 * unpriced. Null when no line has stock or the list has no currency.
 */
export function pantrySavings(input: {
  lines: readonly ShoppingLine[]; windows?: readonly ShoppingPurchaseWindow[];
  quotes: readonly PriceBookQuote[]; currency: string | null; asOf: string; storeId?: string | null;
}): PantrySavings | null {
  const { currency } = input;
  if (!currency) return null;
  let amount = 0;
  let priced = 0;
  let unpriced = 0;
  for (const line of input.lines) {
    const all = line.origin === "manual" ? [] : (input.windows ?? []).filter((w) => w.lineId === line.id);
    // A windowed line is open while any week is unticked; a plain line while it is unticked.
    const open = all.filter((w) => !w.checked);
    if (all.length > 0 ? open.length === 0 : line.checked) continue;
    const stocked = all.length > 0 ? open.some((w) => (w.confirmedStockGrams ?? 0) > 0)
      : (line.confirmedStockGrams ?? 0) > 0;
    if (!stocked) continue;
    const price = (withStock: boolean) => lineCost({ currency, quotes: input.quotes,
      storeId: input.storeId, asOf: input.asOf,
      line: { ...line, buyGrams: null, confirmedStockGrams: withStock ? line.confirmedStockGrams : null },
      windows: open.map((w) => ({ ...w, buyGrams: null,
        confirmedStockGrams: withStock ? w.confirmedStockGrams : null })) }).amount;
    const full = price(false);
    const rest = price(true);
    if (full === null || rest === null) { unpriced++; continue; }
    priced++;
    amount += full - rest;
  }
  if (priced === 0 && unpriced === 0) return null;
  return { amount: Math.round(amount * 100) / 100, pricedLines: priced, unpricedLines: unpriced };
}

export const NEAR_EXPIRY_FROM_DAYS = 11;
export const NEAR_EXPIRY_TO_DAYS = 14;

/** D6: confirmed 11 to 14 days before `today` (inclusive, local dates) and still counting. */
export function pantryNearExpiry(item: Pick<PantryItem, "confirmedAt" | "confirmedGrams">,
  today: string, zone?: string | null): boolean {
  if (!pantryAmountCounts(item.confirmedGrams)) return false;
  const confirmed = dateIn(item.confirmedAt, zone);
  return today >= addDays(confirmed, NEAR_EXPIRY_FROM_DAYS) && today <= addDays(confirmed, NEAR_EXPIRY_TO_DAYS);
}

/**
 * Confirmed 11 or more days before `today` (inclusive, local dates) and still counting: covers
 * both the 11–14 day near-expiry prompt (D6) and stale stock (>14 days, JD-005) so "Still have
 * it?" can answer a shopping line's `pantryCheck` from day 15 onward.
 */
export function pantryNeedsReconfirm(item: Pick<PantryItem, "confirmedAt" | "confirmedGrams">,
  today: string, zone?: string | null): boolean {
  if (!pantryAmountCounts(item.confirmedGrams)) return false;
  const confirmed = dateIn(item.confirmedAt, zone);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(confirmed)) return true;
  return today >= addDays(confirmed, NEAR_EXPIRY_FROM_DAYS);
}
