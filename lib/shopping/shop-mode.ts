import { STALE_AFTER_DAYS, VALID_BASIS_UNITS, type PriceBookQuote, type PriceUnit, type QuoteBasis } from "./pricing";
import { DAY_MS } from "./shared";
import type { ShoppingLine, ShoppingPurchaseWindow } from "./types";

export type PriceDraft = { amount: string; quantity: string; unit: PriceUnit; basis: QuoteBasis };
export function shopWindow(lineId: string, windows: readonly ShoppingPurchaseWindow[], today: string): ShoppingPurchaseWindow | null {
  const own = windows.filter((r) => r.lineId === lineId).sort((a, b) => a.windowStartDate.localeCompare(b.windowStartDate));
  return own.find((r) => r.windowStartDate <= today && today <= r.windowEndDate) ?? own.find((r) => !r.checked) ?? own.at(-1) ?? null;
}
export const lastQuote = (key: string, quotes: readonly PriceBookQuote[], storeId: string | null, currency: string | null): PriceBookQuote | null =>
  quotes.filter((r) => r.key === key && r.storeId === storeId && r.currency === currency)
    .sort((a, b) => b.observedAt.localeCompare(a.observedAt) || b.createdAt.localeCompare(a.createdAt))[0] ?? null;

export function priceDraft(line: ShoppingLine, key: string, quotes: readonly PriceBookQuote[], storeId: string | null, currency: string | null): PriceDraft {
  const last = lastQuote(key, quotes, storeId, currency);
  if (last) return { amount: String(last.amount), quantity: String(last.quantity), unit: last.unit, basis: last.basis };
  const grams = line.packageGrams ?? line.buyGrams ?? line.needGrams;
  return grams !== null && grams > 0
    ? { amount: "", quantity: String(Math.round(grams)), unit: "g", basis: "package" }
    : { amount: "", quantity: "1", unit: "each", basis: "each" };
}
const isoDay = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY_MS;
export const quoteIsStale = (quote: PriceBookQuote, today: string) => isoDay(today) - isoDay(quote.observedAt) > STALE_AFTER_DAYS;
export const unitFor = (basis: QuoteBasis, unit: PriceUnit): PriceUnit =>
  VALID_BASIS_UNITS[basis].includes(unit) ? unit : VALID_BASIS_UNITS[basis][0];
export function positiveNumber(value: string): number | null {
  const t = value.trim();
  const parsed = Number(t.replace(",", "."));
  return t && Number.isFinite(parsed) && parsed > 0 && parsed <= 100_000 ? parsed : null;
}
