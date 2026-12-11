/**
 * Shop mode's pure rules (Phase 20 1a, spec D11): which purchase window a monthly plan line ticks,
 * and what its price row starts from. No I/O; `components/shopping/ShopMode.tsx` renders them.
 */
import { STALE_AFTER_DAYS, VALID_BASIS_UNITS, type PriceBookQuote, type PriceUnit, type QuoteBasis } from "./pricing";
import type { ShoppingLine, ShoppingPurchaseWindow } from "./types";

/**
 * The window a tick in Shop mode acts on: the one whose dates hold today, else the earliest not
 * yet ticked. With every window ticked and none holding today, the last one (so a second tap
 * unticks it). Null when the line has no windows: it ticks as a line.
 */
export function shopWindow(lineId: string, windows: readonly ShoppingPurchaseWindow[],
  today: string): ShoppingPurchaseWindow | null {
  const own = windows.filter((row) => row.lineId === lineId)
    .sort((a, b) => a.windowStartDate.localeCompare(b.windowStartDate));
  return own.find((row) => row.windowStartDate <= today && today <= row.windowEndDate)
    ?? own.find((row) => !row.checked) ?? own.at(-1) ?? null;
}

export type PriceDraft = { amount: string; quantity: string; unit: PriceUnit; basis: QuoteBasis };

/** Grams the line asks to buy, when it says. */
function lineGrams(line: ShoppingLine): number | null {
  const grams = line.packageGrams ?? line.buyGrams ?? line.needGrams;
  return grams !== null && grams > 0 ? grams : null;
}

/**
 * The price row's first values: the newest quote for this key, store and currency (D11), else a package in
 * grams for a line that knows its grams, else one item. Never a guessed amount.
 */
export function priceDraft(line: ShoppingLine, key: string, quotes: readonly PriceBookQuote[],
  storeId: string | null, currency: string | null): PriceDraft {
  const last = lastQuote(key, quotes, storeId, currency);
  if (last) return { amount: String(last.amount), quantity: String(last.quantity), unit: last.unit, basis: last.basis };
  const grams = lineGrams(line);
  return grams === null ? { amount: "", quantity: "1", unit: "each", basis: "each" }
    : { amount: "", quantity: String(Math.round(grams)), unit: "g", basis: "package" };
}

/** The newest quote for this key, store and currency, the one the price row starts from. Only a
 *  quote in the list's own currency counts: a CAD 12 is never offered as USD 12. */
export function lastQuote(key: string, quotes: readonly PriceBookQuote[], storeId: string | null,
  currency: string | null): PriceBookQuote | null {
  return quotes.filter((row) => row.key === key && row.storeId === storeId && row.currency === currency)
    .sort((a, b) => b.observedAt.localeCompare(a.observedAt) || b.createdAt.localeCompare(a.createdAt))[0] ?? null;
}

/** Whether a quote is too old to count in totals on `today` (D3: day 30 counts, day 31 is stale). */
export function quoteIsStale(quote: PriceBookQuote, today: string): boolean {
  const day = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86_400_000;
  return day(today) - day(quote.observedAt) > STALE_AFTER_DAYS;
}

/** The unit a basis keeps: the current one when it is valid for the basis, else its first. */
export function unitFor(basis: QuoteBasis, unit: PriceUnit): PriceUnit {
  const valid = VALID_BASIS_UNITS[basis];
  return valid.includes(unit) ? unit : valid[0];
}

/** A typed amount or quantity as the route takes it, or null when it is not a positive number. */
export function positiveNumber(value: string): number | null {
  const parsed = Number(value.trim().replace(",", "."));
  return value.trim() && Number.isFinite(parsed) && parsed > 0 && parsed <= 100_000 ? parsed : null;
}
