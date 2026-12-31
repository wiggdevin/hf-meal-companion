/** What a list costs at the stores nearby, from receipts: the person's own, and what others share. Pure. No price of a store's own service is ever in here. */
import type { AveragePrices } from "@/lib/shopping/average/estimate";
import { chainOf } from "@/lib/shopping/chains";
import { LEVEL_FOODS } from "@/lib/shopping/receipt/read";

/** One line of the person's own receipts. */
export type OwnPrice = { store: string; chain: string | null; region: string | null; key: string; ratio: number };
/** A row of `shopping_shared_prices`: at least `people` persons paid about `ratio` times the average, for one food or, with `food` null, over all. `us` is at the US price level. */
export type SharedPrice = { scope: "state" | "us"; chain: string; food: string | null; ratio: number; people: number; month: string };
export type StorePrice = {
  /** The store as it was asked for. */
  store: string;
  /** How far the store is from the US average, in percent: -12 is 12% less. */
  percent: number;
  /** Whole dollars for the foods of the list that have an average, before tax. Null without a list, or when most of its foods have no average. */
  total: number | null;
  /** How many of these foods have a price from this store. The rest follow the store's level. */
  known: number;
  from: "own" | "shared" | "both";
  /** Behind each shared number that was used are at least so many people, and its newest price is from this month or later. Null when all of it is the person's own. */
  people: number | null; month: string | null;
};
/** `list`: how many foods the totals are for, of how many on the list. Null when there is no total. */
export type StorePrices = { stores: StorePrice[]; list: { priced: number; foods: number } | null };
const mean = (n: readonly number[]) => n.reduce((a, b) => a + b, 0) / n.length;
const group = <T,>(rows: readonly T[], of: (row: T) => string) => {
  const found = new Map<string, T[]>();
  for (const row of rows) found.set(of(row), [...(found.get(of(row)) ?? []), row]);
  return found;
};
/** A chain is one shop in all its places. A shop of its own goes by its name. */
const shop = (store: string, chain = chainOf(store)) => chain ?? store.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * One answer for each store that receipts say enough about: a price level from three foods on. The others are left out, and get no number.
 * For each food the person's own price comes first, then the state's, then the country's, then the level of the store.
 * Prices from another state are moved to the price level of this one.
 */
export function compareStores(input: {
  stores: readonly string[]; foods: readonly { key: string; usd: number }[] | null; own: readonly OwnPrice[]; shared: readonly SharedPrice[]; state: string | null; levels: AveragePrices["states"];
}): StorePrice[] {
  const { stores, foods, state, levels } = input, own = group(input.own, (row) => shop(row.store, row.chain));
  const levelOf = (code: string | null) => ((code && levels[code]) || 100) / 100, here = levelOf(state);
  // Without the state of the person or of the receipt, the two are taken for the same.
  const moved = (row: OwnPrice) => (state && row.region ? (row.ratio * here) / levelOf(row.region) : row.ratio);
  return stores.flatMap((store): StorePrice[] => {
    const chain = chainOf(store), used: SharedPrice[] = [];
    const mine = new Map([...group(own.get(shop(store, chain)) ?? [], (row) => row.key)].map(([key, rows]) => [key, Math.exp(mean(rows.map((row) => Math.log(moved(row)))))]));
    const theirs = (food: string | null): number | null => {
      const of = (scope: SharedPrice["scope"]) => input.shared.find((row) => row.scope === scope && row.chain === chain && row.food === food), row = of("state") ?? of("us");
      if (!row) return null;
      used.push(row);
      return row.scope === "us" ? row.ratio * here : row.ratio;
    };
    const ownLevel = mine.size < LEVEL_FOODS ? null : Math.exp(mean([...mine.values()].map(Math.log))), level = ownLevel ?? theirs(null);
    if (level === null) return [];
    let known = 0, byMe = ownLevel !== null, total = 0;
    for (const { key, usd } of foods ?? []) {
      const my = mine.get(key), ratio = my ?? theirs(key);
      if (ratio !== null) known += 1;
      if (my !== undefined) byMe = true;
      total += usd * (ratio ?? level);
    }
    return [{ store, percent: Math.round((level - 1) * 100), total: foods?.length ? Math.round(total) : null, known, from: !used.length ? "own" : byMe ? "both" : "shared",
      people: used.length ? Math.min(...used.map((row) => row.people)) : null, month: used.length ? used.map((row) => row.month).sort()[0] : null }];
  });
}
