/** What the app says about the prices of the stores nearby. They come from receipts only, and a store without enough of them gets no price. Pure. */
import type { PlaceStore } from "@/lib/shopping/contracts";
import type { StorePrice, StorePrices } from "@/lib/shopping/receipt/compare";
import { needsMembership, type Trip } from "@/lib/shopping/week/trip";

type Prices = ReadonlyMap<string, StorePrice>;
/** How a store is asked for, and how its price is found again. */
export const storeKey = (name: string): string => name.trim().slice(0, 120).trim();
export const priceOf = (prices: Prices, store: Pick<PlaceStore, "name">): StorePrice | null => prices.get(storeKey(store.name)) ?? null;
/** All stores have a total for the same foods, or none has: without a list only their level can be compared. */
const costOf = (p: StorePrice): number => p.total ?? 100 + p.percent;
const month = (ym: string): string => new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${ym}-15T12:00:00Z`));

export const priceText = ({ total, percent }: StorePrice): string => total !== null ? `About $${total}`
  : percent === 0 ? "About average prices" : `About ${Math.abs(percent)}% ${percent < 0 ? "below" : "above"} average`;
/** Less than this is no reason to go to another store: the prices are estimates. */
const WORTH = 0.97;
/** The store nearby that costs clearly less than the picked one. A members-only store counts only when the person shops there. */
export function cheaperStore(trip: Trip, prices: Prices, savedIds: ReadonlySet<string>): { store: PlaceStore; less: string } | null {
  const main = priceOf(prices, trip.main);
  if (!main) return null;
  const best = trip.others.flatMap((store) => { const price = priceOf(prices, store); return price && (savedIds.has(store.id) || !needsMembership(store)) ? [{ store, price }] : []; })
    .sort((a, b) => costOf(a.price) - costOf(b.price) || a.store.distanceM - b.store.distanceM)[0];
  if (!best || costOf(best.price) > costOf(main) * WORTH) return null;
  const less = main.total !== null && best.price.total !== null ? main.total - best.price.total : 0;
  return { store: best.store, less: less >= 1 ? `about $${less} less` : `about ${Math.round((1 - costOf(best.price) / costOf(main)) * 100)}% less` };
}
/** The lowest price of all that are known, or null when there is nothing to compare: one price, or the same one everywhere. */
export function lowestCost(stores: readonly PlaceStore[], prices: Prices): number | null {
  const costs = [...new Set(stores.flatMap((s) => { const price = priceOf(prices, s); return price ? [costOf(price)] : []; }))];
  return costs.length > 1 ? Math.min(...costs) : null;
}
export const isLowest = (price: StorePrice | null, lowest: number | null): boolean => price !== null && lowest !== null && costOf(price) === lowest;
/** Who paid these prices. */
export function sourceText(prices: readonly StorePrice[]): string {
  const people = prices.flatMap((p) => p.people ?? []), months = prices.flatMap((p) => p.month ?? []).sort(), own = prices.some((p) => p.from !== "shared");
  if (!people.length) return "These prices are worked out from your own receipts.";
  return `These prices are worked out from ${own ? "your own receipts and " : ""}receipts of people who share theirs, at least ${Math.min(...people)} for each store${months.length ? `, the newest from ${month(months[0])} or later` : ""}.`;
}
type List = StorePrices["list"];
/** What a total is for: a list can have foods that no average is published for. */
export const forText = (list: List): string => (!list || list.priced === list.foods ? "for your list" : `for ${list.priced} of your ${list.foods} foods`);
export const leftText = (list: List): string | null => {
  const left = list ? list.foods - list.priced : 0;
  return left === 0 ? null : `${left} ${left === 1 ? "food on your list has" : "foods on your list have"} no published average price, and ${left === 1 ? "is" : "are"} in none of these totals.`;
};
/** How much of the total is a real price of this store. `priced`: how many foods the total is for. */
export const knownText = ({ store, known, total }: StorePrice, priced: number): string | null => total === null ? null
  : known === 0 ? `None of the foods in the total has a receipt from ${store} yet, so it follows its usual prices.`
    : known >= priced ? `Each food in the total has a price from ${store}.`
      : `${known} of the ${priced} foods in the total ${known === 1 ? "has a price" : "have prices"} from ${store}. The others follow its usual prices.`;
