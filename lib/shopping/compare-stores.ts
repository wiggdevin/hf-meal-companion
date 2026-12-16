/**
 * Like-for-like store comparison (JADOS 04a / JD-007). Pure and I/O free.
 *
 * Prices the exact same open lines once per saved store with `strictStore: true`, so a store never
 * borrows another store's price. Only names a cheapest store for the whole list when every compared
 * store has a fresh price for every compared line in one currency and the list was fully read.
 * Otherwise compares only the lines priced at all stores and names no whole-list winner.
 */
import {
  lineCost,
  normalizePriceMode,
  priceList,
  quoteKeyForLine,
  STALE_AFTER_DAYS,
  type PriceBookQuote,
  type PriceMode,
} from "./pricing";
import type { SavedStore } from "./saved-stores";
import type { ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "./types";

export type MissingStoreLine = {
  lineId: string;
  name: string;
  reason: string;
  stale: boolean;
  /** Non-null when the store has a fresh quote for this line in a different currency. */
  otherCurrencies: string[];
};

export type StoreComparisonEntry = {
  store: SavedStore;
  /** Lines priced with a fresh, compatible quote at this store in the comparison currency. */
  pricedLines: number;
  /** Total open lines that require buying. */
  totalLines: number;
  /** Sum of priced lines at this store, or null when 0 lines are priced (never 0 for unknown). */
  knownSubtotal: number | null;
  /** Complete total for the whole basket, only when readComplete and every line is priced here. */
  completeTotal: number | null;
  /** True only when readComplete and every required line is freshly priced at this store. */
  complete: boolean;
  /** Lines lacking a usable fresh price in the comparison currency at this store. */
  missingLines: MissingStoreLine[];
  /** Number of required lines whose only quote at this store was stale (> 30 days). */
  staleLines: number;
  /** Age in whole days of the oldest fresh quote actually used for this store, or null if none. */
  oldestQuoteDays: number | null;
  /** ISO observedAt of that oldest quote used, or null if none. */
  oldestObservedAt: string | null;
  /** Subtotal over only the lines priced by ALL compared stores (null when no shared lines). */
  sharedSubtotal: number | null;
  /** Per-line fresh amounts at this store (null when unpriced). */
  lineAmounts: Record<string, number | null>;
};

export type WholeListWinner =
  | { kind: "cheapest"; storeId: string; storeName: string; total: number; savingsVsNext: number }
  | { kind: "tied"; storeIds: string[]; storeNames: string[]; total: number };

export type StoreComparison = {
  /** Active price mode used to frame the comparison; never relaxes `strictStore` honesty. */
  priceMode: PriceMode;
  /** Plain-language note describing how the active price mode frames this comparison. */
  modeNote: string;
  /** Currency used for subtotals, or null when unset and quotes span 0 or multiple currencies. */
  currency: string | null;
  /** Distinct currencies found among fresh quotes for the compared stores and lines (plus list currency if set and mismatched). */
  currencies: string[];
  /** True when fresh quotes across compared stores/lines span >1 currency or conflict with list currency. */
  mixedCurrency: boolean;
  /** Total open lines that need buying. */
  totalLines: number;
  /** Whether the server read the full list. */
  readComplete: boolean;
  /** True when at least one compared store had a stale-only quote on a compared line. */
  hasStalePrices: boolean;
  /** True when at least one store priced at least one line. */
  hasAnyFreshPrice: boolean;
  /** Per-store entries, ordered honestly (complete stores before partial ones). */
  stores: StoreComparisonEntry[];
  /** Lines that EVERY compared store has a fresh price for in `currency` (when 2+ stores). */
  sharedLines: { lineId: string; name: string }[];
  /** Shared-lines comparison ranked lowest to highest (only populated when 2+ stores & sharedLines > 0). */
  sharedRanking: { storeId: string; storeName: string; subtotal: number }[];
  /** Whole-list winner: non-null ONLY when 2+ stores, all complete, readComplete, one currency, no mixed currencies. */
  winner: WholeListWinner | null;
};

const money = (value: number) => Math.round(value * 100) / 100;

const dayNumber = (iso: string): number => {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(iso)?.[0];
  return day ? Date.parse(`${day}T00:00:00Z`) / 86_400_000 : NaN;
};

function quoteAgeDays(observedAt: string, asOf: string): number | null {
  const age = dayNumber(asOf) - dayNumber(observedAt);
  if (Number.isNaN(age)) return null;
  return Math.max(0, Math.round(age));
}

/**
 * Compares all saved stores on the exact same open lines using `strictStore: true`.
 * Never treats an unknown price as 0 and never names a winner on partial or mixed-currency baskets.
 */
export function compareStores(input: {
  period: (Pick<ShoppingPeriod, "currency" | "budgetAmount"> & { priceMode?: PriceMode }) | null;
  openLines: readonly ShoppingLine[];
  windows?: readonly ShoppingPurchaseWindow[];
  stores: readonly SavedStore[];
  quotes: readonly PriceBookQuote[];
  priceMode?: PriceMode;
  asOf: string;
  readComplete: boolean;
}): StoreComparison {
  const windows = input.windows ?? [];
  const priceMode = normalizePriceMode(input.priceMode ?? input.period?.priceMode);
  const periodCurrency = input.period?.currency ?? null;
  const budgetAmount = input.period?.budgetAmount ?? null;
  const stores = [...input.stores].sort(
    (a, b) => a.name.localeCompare(b.name) || a.placeId.localeCompare(b.placeId),
  );

  // Determine which open lines actually need buying using priceList's own rule (passing a sentinel
  // currency only to learn the required line set when periodCurrency is null).
  const probe = priceList({
    period: { currency: periodCurrency, budgetAmount },
    lines: input.openLines,
    windows,
    quotes: [],
    asOf: input.asOf,
    readComplete: input.readComplete,
  });
  const requiredLineIds = new Set(Object.keys(probe.lineCost));
  const requiredLines = input.openLines.filter((line) => requiredLineIds.has(line.id));
  const totalLines = requiredLines.length;

  const storeIds = new Set(stores.map((s) => s.placeId));
  const lineKeys = new Set(requiredLines.map((line) => quoteKeyForLine(line)));
  const asOfDay = dayNumber(input.asOf);

  // Inspect fresh quotes across the compared stores and compared lines to detect mixed currencies.
  const freshCurrenciesSet = new Set<string>();
  const freshCurrenciesByStoreKey = new Map<string, Set<string>>();
  for (const q of input.quotes) {
    if (!q.storeId || !storeIds.has(q.storeId)) continue;
    if (!lineKeys.has(q.key)) continue;
    if (!(q.amount > 0) || !Number.isFinite(q.amount) || !q.source) continue;
    const age = asOfDay - dayNumber(q.observedAt);
    if (Number.isNaN(age) || age > STALE_AFTER_DAYS) continue;
    freshCurrenciesSet.add(q.currency);
    const pairKey = `${q.storeId}\0${q.key}`;
    const set = freshCurrenciesByStoreKey.get(pairKey) ?? new Set<string>();
    set.add(q.currency);
    freshCurrenciesByStoreKey.set(pairKey, set);
  }

  const freshCurrencies = [...freshCurrenciesSet].sort();
  const allCurrenciesSet = new Set(freshCurrencies);
  if (periodCurrency && freshCurrencies.some((c) => c !== periodCurrency)) {
    allCurrenciesSet.add(periodCurrency);
  }
  const currencies = [...allCurrenciesSet].sort();

  const mixedCurrency =
    freshCurrencies.length > 1 ||
    (periodCurrency !== null && freshCurrencies.some((c) => c !== periodCurrency));

  const currency: string | null =
    periodCurrency ?? (freshCurrencies.length === 1 ? freshCurrencies[0] : null);

  const windowsByLine = new Map<string, ShoppingPurchaseWindow[]>();
  for (const w of windows) {
    const list = windowsByLine.get(w.lineId) ?? [];
    list.push(w);
    windowsByLine.set(w.lineId, list);
  }
  const quoteById = new Map(input.quotes.map((q) => [q.id, q]));

  const entries: StoreComparisonEntry[] = stores.map((store) => {
    const summary = priceList({
      period: { currency, budgetAmount, priceMode },
      lines: requiredLines,
      windows,
      quotes: input.quotes,
      storeId: store.placeId,
      strictStore: true,
      priceMode,
      asOf: input.asOf,
      readComplete: input.readComplete,
    });

    const missingLines: MissingStoreLine[] = [];
    const lineAmounts: Record<string, number | null> = {};
    let oldestQuoteDays: number | null = null;
    let oldestObservedAt: string | null = null;

    for (const line of requiredLines) {
      const entry = summary.lineCost[line.id];
      const amount = entry?.amount ?? null;
      lineAmounts[line.id] = amount;

      const usedQuote = entry?.quoteId ? quoteById.get(entry.quoteId) : undefined;
      if (usedQuote) {
        const age = quoteAgeDays(usedQuote.observedAt, input.asOf);
        if (age !== null && (oldestQuoteDays === null || age > oldestQuoteDays)) {
          oldestQuoteDays = age;
          oldestObservedAt = usedQuote.observedAt;
        }
      }

      if (amount === null) {
        const lineKey = quoteKeyForLine(line);
        const pairCurrencies = [...(freshCurrenciesByStoreKey.get(`${store.placeId}\0${lineKey}`) ?? [])]
          .filter((c) => c !== currency)
          .sort();

        let reason: string;
        let stale = entry?.stale ?? false;
        if (pairCurrencies.length > 0) {
          reason = currency
            ? `Priced in ${pairCurrencies.join(", ")}, not ${currency}.`
            : `Priced in ${pairCurrencies.join(", ")}.`;
        } else if (currency === null) {
          reason = mixedCurrency
            ? "Prices are in more than one currency."
            : "Set a currency to price this list.";
        } else {
          const lineWindows = line.origin === "manual" ? [] : (windowsByLine.get(line.id) ?? []);
          const detail = lineCost({
            line,
            windows: lineWindows,
            quotes: input.quotes,
            currency,
            storeId: store.placeId,
            strictStore: true,
            asOf: input.asOf,
          });
          reason = detail.reason ?? "No price on file.";
          stale = detail.stale;
        }

        missingLines.push({
          lineId: line.id,
          name: line.name,
          reason,
          stale,
          otherCurrencies: pairCurrencies,
        });
      }
    }

    const complete =
      input.readComplete &&
      currency !== null &&
      totalLines > 0 &&
      summary.pricedLines === totalLines &&
      summary.estimatedCheckoutAmount !== null;

    return {
      store,
      pricedLines: summary.pricedLines,
      totalLines,
      knownSubtotal: summary.pricedLines > 0 || summary.knownSubtotal > 0 ? summary.knownSubtotal : null,
      completeTotal: complete ? summary.estimatedCheckoutAmount : null,
      complete,
      missingLines,
      staleLines: summary.staleLines,
      oldestQuoteDays,
      oldestObservedAt,
      sharedSubtotal: null,
      lineAmounts,
    };
  });

  // Identify lines priced with a fresh price in `currency` at EVERY compared store.
  const sharedLines =
    entries.length >= 2 && currency !== null
      ? requiredLines
          .filter((line) => entries.every((e) => e.lineAmounts[line.id] !== null))
          .map((line) => ({ lineId: line.id, name: line.name }))
      : [];

  if (sharedLines.length > 0) {
    for (const entry of entries) {
      let sum = 0;
      for (const shared of sharedLines) {
        sum += entry.lineAmounts[shared.lineId] ?? 0;
      }
      entry.sharedSubtotal = money(sum);
    }
  }

  const allComplete =
    input.readComplete &&
    entries.length >= 2 &&
    totalLines > 0 &&
    currency !== null &&
    !mixedCurrency &&
    entries.every((e) => e.complete && e.completeTotal !== null);

  // Order stores honestly: complete stores before partial ones; within the same coverage, lowest known
  // subtotal first (stores with 0 priced lines last), then name and placeId.
  entries.sort((a, b) => {
    if (a.complete !== b.complete) return a.complete ? -1 : 1;
    if (b.pricedLines !== a.pricedLines) return b.pricedLines - a.pricedLines;
    if (a.knownSubtotal !== null && b.knownSubtotal !== null && a.knownSubtotal !== b.knownSubtotal) {
      return a.knownSubtotal - b.knownSubtotal;
    }
    if ((a.knownSubtotal === null) !== (b.knownSubtotal === null)) {
      return a.knownSubtotal !== null ? -1 : 1;
    }
    return a.store.name.localeCompare(b.store.name) || a.store.placeId.localeCompare(b.store.placeId);
  });

  let winner: WholeListWinner | null = null;
  if (allComplete) {
    const lowest = entries[0].completeTotal!;
    const tied = entries.filter((e) => e.completeTotal === lowest);
    if (tied.length === 1) {
      const next = entries[1].completeTotal!;
      winner = {
        kind: "cheapest",
        storeId: tied[0].store.placeId,
        storeName: tied[0].store.name,
        total: lowest,
        savingsVsNext: money(next - lowest),
      };
    } else {
      winner = {
        kind: "tied",
        storeIds: tied.map((e) => e.store.placeId),
        storeNames: tied.map((e) => e.store.name),
        total: lowest,
      };
    }
  }

  const sharedRanking =
    entries.length >= 2 && sharedLines.length > 0
      ? entries
          .map((e) => ({
            storeId: e.store.placeId,
            storeName: e.store.name,
            subtotal: e.sharedSubtotal!,
          }))
          .sort(
            (a, b) =>
              a.subtotal - b.subtotal ||
              a.storeName.localeCompare(b.storeName) ||
              a.storeId.localeCompare(b.storeId),
          )
      : [];

  const modeNote =
    priceMode === "save_money"
      ? "Save money mode: highlights the lowest complete basket total across stores with full pricing."
      : priceMode === "premium"
        ? "Premium mode: keeps your preferred store picks visible and checks complete totals against your budget."
        : "Balanced mode: prefers one complete stop within your budget.";

  return {
    priceMode,
    modeNote,
    currency,
    currencies,
    mixedCurrency,
    totalLines,
    readComplete: input.readComplete,
    hasStalePrices: entries.some((e) => e.staleLines > 0),
    hasAnyFreshPrice: entries.some((e) => e.pricedLines > 0 || e.knownSubtotal !== null),
    stores: entries,
    sharedLines,
    sharedRanking,
    winner,
  };
}

/** Human-readable age of the oldest fresh price used at a store. */
export function formatQuoteAge(days: number | null): string {
  if (days === null) return "No fresh prices used";
  if (days === 0) return "Oldest price: today";
  if (days === 1) return "Oldest price: 1 day old";
  return `Oldest price: ${days} days old`;
}
