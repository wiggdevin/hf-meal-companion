import { lineCost, normalizePriceMode, priceList, quoteKeyForLine, STALE_AFTER_DAYS, type PriceBookQuote, type PriceMode } from "./pricing";
import type { SavedStore } from "./saved-stores";
import { money, utcDay } from "./shared";
import type { ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "./types";

export type MissingStoreLine = { lineId: string; name: string; reason: string; stale: boolean; otherCurrencies: string[] };
export type StoreComparisonEntry = {
  store: SavedStore; pricedLines: number; totalLines: number; knownSubtotal: number | null; completeTotal: number | null;
  complete: boolean; missingLines: MissingStoreLine[]; staleLines: number; oldestQuoteDays: number | null;
  oldestObservedAt: string | null; sharedSubtotal: number | null; lineAmounts: Record<string, number | null>;
};
export type WholeListWinner =
  | { kind: "cheapest"; storeId: string; storeName: string; total: number; savingsVsNext: number }
  | { kind: "tied"; storeIds: string[]; storeNames: string[]; total: number };
export type StoreComparison = {
  priceMode: PriceMode; modeNote: string; currency: string | null; currencies: string[]; mixedCurrency: boolean;
  totalLines: number; readComplete: boolean; hasStalePrices: boolean; hasAnyFreshPrice: boolean;
  stores: StoreComparisonEntry[]; sharedLines: { lineId: string; name: string }[];
  sharedRanking: { storeId: string; storeName: string; subtotal: number }[]; winner: WholeListWinner | null;
};

const MODE_NOTES: Record<PriceMode, string> = {
  save_money: "Save money mode: highlights the lowest complete basket total across stores with full pricing.",
  balanced: "Balanced mode: prefers one complete stop within your budget.",
  premium: "Premium mode: keeps your preferred store picks visible and checks complete totals against your budget.",
};
const ageDays = (observedAt: string, asOf: string) => {
  const age = utcDay(asOf) - utcDay(observedAt);
  return Number.isNaN(age) ? null : Math.max(0, Math.round(age));
};
const byName = (a: { name: string; placeId: string }, b: { name: string; placeId: string }) => a.name.localeCompare(b.name) || a.placeId.localeCompare(b.placeId);

export function compareStores(input: {
  period: (Pick<ShoppingPeriod, "currency" | "budgetAmount"> & { priceMode?: PriceMode }) | null;
  openLines: readonly ShoppingLine[]; windows?: readonly ShoppingPurchaseWindow[];
  stores: readonly SavedStore[]; quotes: readonly PriceBookQuote[]; priceMode?: PriceMode; asOf: string; readComplete: boolean;
}): StoreComparison {
  const windows = input.windows ?? [];
  const priceMode = normalizePriceMode(input.priceMode ?? input.period?.priceMode);
  const periodCurrency = input.period?.currency ?? null;
  const budgetAmount = input.period?.budgetAmount ?? null;
  const stores = [...input.stores].sort(byName);
  const probe = priceList({ period: { currency: periodCurrency, budgetAmount }, lines: input.openLines, windows, quotes: [], asOf: input.asOf, readComplete: input.readComplete });
  const requiredIds = new Set(Object.keys(probe.lineCost));
  const requiredLines = input.openLines.filter((l) => requiredIds.has(l.id));
  const totalLines = requiredLines.length;
  const storeIds = new Set(stores.map((s) => s.placeId));
  const lineKeys = new Set(requiredLines.map(quoteKeyForLine));
  const freshCurSet = new Set<string>();
  const freshByPair = new Map<string, Set<string>>();
  for (const q of input.quotes) {
    if (!q.storeId || !storeIds.has(q.storeId) || !lineKeys.has(q.key) || !(q.amount > 0) || !Number.isFinite(q.amount) || !q.source) continue;
    const age = utcDay(input.asOf) - utcDay(q.observedAt);
    if (Number.isNaN(age) || age > STALE_AFTER_DAYS) continue;
    freshCurSet.add(q.currency);
    const k = `${q.storeId}\0${q.key}`;
    (freshByPair.get(k) ?? freshByPair.set(k, new Set()).get(k)!).add(q.currency);
  }
  const freshCurrencies = [...freshCurSet].sort();
  const currencies = [...new Set([...freshCurrencies, ...(periodCurrency && freshCurrencies.some((c) => c !== periodCurrency) ? [periodCurrency] : [])])].sort();
  const mixedCurrency = freshCurrencies.length > 1 || (periodCurrency !== null && freshCurrencies.some((c) => c !== periodCurrency));
  const currency = periodCurrency ?? (freshCurrencies.length === 1 ? freshCurrencies[0] : null);
  const windowsByLine = new Map<string, ShoppingPurchaseWindow[]>();
  for (const w of windows) windowsByLine.set(w.lineId, [...(windowsByLine.get(w.lineId) ?? []), w]);
  const quoteById = new Map(input.quotes.map((q) => [q.id, q]));

  const entries: StoreComparisonEntry[] = stores.map((store) => {
    const summary = priceList({ period: { currency, budgetAmount, priceMode }, lines: requiredLines, windows, quotes: input.quotes, storeId: store.placeId, strictStore: true, priceMode, asOf: input.asOf, readComplete: input.readComplete });
    const missingLines: MissingStoreLine[] = []; const lineAmounts: Record<string, number | null> = {};
    let oldestQuoteDays: number | null = null; let oldestObservedAt: string | null = null;
    for (const line of requiredLines) {
      const e = summary.lineCost[line.id]; const amount = e?.amount ?? null;
      lineAmounts[line.id] = amount;
      const used = e?.quoteId ? quoteById.get(e.quoteId) : undefined;
      const age = used ? ageDays(used.observedAt, input.asOf) : null;
      if (used && age !== null && (oldestQuoteDays === null || age > oldestQuoteDays)) { oldestQuoteDays = age; oldestObservedAt = used.observedAt; }
      if (amount !== null) continue;
      const otherCurrencies = [...(freshByPair.get(`${store.placeId}\0${quoteKeyForLine(line)}`) ?? [])].filter((c) => c !== currency).sort();
      let reason: string; let stale = e?.stale ?? false;
      if (otherCurrencies.length) reason = currency ? `Priced in ${otherCurrencies.join(", ")}, not ${currency}.` : `Priced in ${otherCurrencies.join(", ")}.`;
      else if (currency === null) reason = mixedCurrency ? "Prices are in more than one currency." : "Set a currency to price this list.";
      else {
        const d = lineCost({ line, windows: line.origin === "manual" ? [] : (windowsByLine.get(line.id) ?? []), quotes: input.quotes, currency, storeId: store.placeId, strictStore: true, asOf: input.asOf });
        reason = d.reason ?? "No price on file."; stale = d.stale;
      }
      missingLines.push({ lineId: line.id, name: line.name, reason, stale, otherCurrencies });
    }
    const complete = input.readComplete && currency !== null && totalLines > 0 && summary.pricedLines === totalLines && summary.estimatedCheckoutAmount !== null;
    return {
      store, pricedLines: summary.pricedLines, totalLines, complete, missingLines, staleLines: summary.staleLines,
      knownSubtotal: summary.pricedLines > 0 || summary.knownSubtotal > 0 ? summary.knownSubtotal : null,
      completeTotal: complete ? summary.estimatedCheckoutAmount : null, oldestQuoteDays, oldestObservedAt, sharedSubtotal: null, lineAmounts,
    };
  });
  const sharedLines = entries.length >= 2 && currency !== null
    ? requiredLines.filter((l) => entries.every((e) => e.lineAmounts[l.id] !== null)).map((l) => ({ lineId: l.id, name: l.name })) : [];
  if (sharedLines.length) for (const e of entries) e.sharedSubtotal = money(sharedLines.reduce((s, x) => s + (e.lineAmounts[x.lineId] ?? 0), 0));
  entries.sort((a, b) => Number(b.complete) - Number(a.complete) || b.pricedLines - a.pricedLines
    || (a.knownSubtotal !== null && b.knownSubtotal !== null ? a.knownSubtotal - b.knownSubtotal : Number(b.knownSubtotal !== null) - Number(a.knownSubtotal !== null))
    || byName(a.store, b.store));
  let winner: WholeListWinner | null = null;
  if (input.readComplete && entries.length >= 2 && totalLines > 0 && currency !== null && !mixedCurrency && entries.every((e) => e.complete && e.completeTotal !== null)) {
    const lowest = entries[0].completeTotal!;
    const tied = entries.filter((e) => e.completeTotal === lowest);
    winner = tied.length === 1
      ? { kind: "cheapest", storeId: tied[0].store.placeId, storeName: tied[0].store.name, total: lowest, savingsVsNext: money(entries[1].completeTotal! - lowest) }
      : { kind: "tied", storeIds: tied.map((e) => e.store.placeId), storeNames: tied.map((e) => e.store.name), total: lowest };
  }
  const sharedRanking = entries.length >= 2 && sharedLines.length
    ? entries.map((e) => ({ storeId: e.store.placeId, storeName: e.store.name, subtotal: e.sharedSubtotal! }))
      .sort((a, b) => a.subtotal - b.subtotal || a.storeName.localeCompare(b.storeName) || a.storeId.localeCompare(b.storeId)) : [];
  return {
    priceMode, modeNote: MODE_NOTES[priceMode], currency, currencies, mixedCurrency, totalLines, readComplete: input.readComplete,
    hasStalePrices: entries.some((e) => e.staleLines > 0), hasAnyFreshPrice: entries.some((e) => e.pricedLines > 0 || e.knownSubtotal !== null),
    stores: entries, sharedLines, sharedRanking, winner,
  };
}
export const formatQuoteAge = (days: number | null) =>
  days === null ? "No fresh prices used" : days === 0 ? "Oldest price: today" : `Oldest price: ${days} day${days === 1 ? "" : "s"} old`;
