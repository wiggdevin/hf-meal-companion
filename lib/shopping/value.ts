import { dbFood } from "@/lib/food-db";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { dateIn, pantryAmountCounts } from "./focus";
import { foodItemGrams, lineCost, pickQuote, quoteKeyForLine, type PriceBookQuote, type RecipeCost } from "./pricing";
import { money, positiveNum } from "./shared";
import type { PantryItem, ShoppingLine, ShoppingPurchaseWindow } from "./types";

export type LineValue = { per100g: number | null; per30gProtein: number | null };
export type PantrySavings = { amount: number; pricedLines: number; unpricedLines: number };
export const NEAR_EXPIRY_FROM_DAYS = 11;
export const NEAR_EXPIRY_TO_DAYS = 14;
const UNKNOWN: LineValue = { per100g: null, per30gProtein: null };

export const unitPrice = (quote: PriceBookQuote, itemGrams: number | null) => {
  const gramsPer = quote.basis === "each" ? itemGrams : quote.gramsPerUnit;
  return gramsPer && gramsPer > 0 && quote.amount > 0 ? quote.amount / gramsPer : null;
};
const proteinPerGram = (foodDbId: string | null | undefined) => {
  const protein = foodDbId ? dbFood(foodDbId)?.per100g.protein : undefined;
  return positiveNum(protein) ? protein / 100 : null;
};
export function lineValue(input: {
  line: Pick<ShoppingLine, "identity" | "name" | "storePlaceId">; quotes: readonly PriceBookQuote[];
  currency: string | null; asOf: string; storeId?: string | null;
}): LineValue {
  if (!input.currency) return UNKNOWN;
  const itemGrams = foodItemGrams(input.line.identity?.foodDbId);
  const { quote } = pickQuote(input.quotes, { key: quoteKeyForLine(input.line), currency: input.currency,
    storeId: input.storeId ?? input.line.storePlaceId ?? null, asOf: input.asOf, itemGrams });
  const unit = quote ? unitPrice(quote, itemGrams) : null;
  if (unit === null) return UNKNOWN;
  const protein = proteinPerGram(input.line.identity?.foodDbId);
  return { per100g: unit * 100, per30gProtein: protein === null ? null : (unit * 30) / protein };
}
export const recipeProteinValue = (cost: Pick<RecipeCost, "status" | "perServing"> | undefined, proteinPerServing: number | null) =>
  cost?.status === "priced" && cost.perServing !== null && proteinPerServing !== null && proteinPerServing > 0
    ? (cost.perServing / proteinPerServing) * 30 : null;

export function pantrySavings(input: {
  lines: readonly ShoppingLine[]; windows?: readonly ShoppingPurchaseWindow[];
  quotes: readonly PriceBookQuote[]; currency: string | null; asOf: string; storeId?: string | null;
}): PantrySavings | null {
  const { currency } = input;
  if (!currency) return null;
  let amount = 0; let priced = 0; let unpriced = 0;
  for (const line of input.lines) {
    const all = line.origin === "manual" ? [] : (input.windows ?? []).filter((w) => w.lineId === line.id);
    const open = all.filter((w) => !w.checked);
    if (all.length ? !open.length : line.checked) continue;
    if (!(all.length ? open.some((w) => (w.confirmedStockGrams ?? 0) > 0) : (line.confirmedStockGrams ?? 0) > 0)) continue;
    const price = (withStock: boolean) => lineCost({
      currency, quotes: input.quotes, storeId: input.storeId, asOf: input.asOf,
      line: { ...line, buyGrams: null, confirmedStockGrams: withStock ? line.confirmedStockGrams : null },
      windows: open.map((w) => ({ ...w, buyGrams: null, confirmedStockGrams: withStock ? w.confirmedStockGrams : null })),
    }).amount;
    const full = price(false); const rest = price(true);
    if (full === null || rest === null) { unpriced++; continue; }
    priced++; amount += full - rest;
  }
  return priced === 0 && unpriced === 0 ? null : { amount: money(amount), pricedLines: priced, unpricedLines: unpriced };
}
export const pantryNearExpiry = (item: Pick<PantryItem, "confirmedAt" | "confirmedGrams">, today: string, zone?: string | null) => {
  if (!pantryAmountCounts(item.confirmedGrams)) return false;
  const confirmed = dateIn(item.confirmedAt, zone);
  return today >= addDays(confirmed, NEAR_EXPIRY_FROM_DAYS) && today <= addDays(confirmed, NEAR_EXPIRY_TO_DAYS);
};
export const pantryNeedsReconfirm = (item: Pick<PantryItem, "confirmedAt" | "confirmedGrams" | "unsure" | "bought">, today: string, zone?: string | null) => {
  // Nobody is asked about every food of last week's shop: only about what they once said was here.
  if (item.unsure) return !item.bought;
  if (!pantryAmountCounts(item.confirmedGrams)) return false;
  const confirmed = dateIn(item.confirmedAt, zone);
  return !/^\d{4}-\d{2}-\d{2}$/.test(confirmed) || today >= addDays(confirmed, NEAR_EXPIRY_FROM_DAYS);
};
