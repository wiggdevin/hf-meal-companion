/** Which product on the shelf is the food on the list. Pure: the closest one at the lowest price, or none. */
import type { Aisle } from "@/lib/foods/aisle";
import { asKind, DRY_SHARE, packAmount, packCount, packPieces, shopShare, type Amount } from "@/lib/shopping/kroger/amounts";
import type { Weights } from "@/lib/shopping/kroger/measures";
import { priceOf } from "@/lib/shopping/kroger/price";
import { distance, isDryPulse, isPlainProduce, readWanted, wishesMet } from "@/lib/shopping/kroger/words";

export type KrogerProduct = {
  upc: string; name: string; brand: string | null; size: string | null; categories: readonly string[];
  /** Dollars. `sale` is set only while a lower price runs. */
  regular: number; sale: number | null; inStock: boolean;
};
export type FoodVerdict = "allowed" | "likely" | "unverified" | "doubtful" | "blocked";
/** `doubtful`: unverified, and it usually holds what the rules leave out. It is taken when the shelf has no other. `likely`: unverified, and its name says that it does not hold it. `loose`: one plain fruit or vegetable from the produce shelf, so its name says all that is in it. */
export type Judge = (product: KrogerProduct, loose: boolean) => FoodVerdict;
/** `guess`: the pack's size could not be compared with what the list needs, so the person looks at the amount. `need`: what the list needs of this product. */
export type Found = { product: KrogerProduct; quantity: number; guess: boolean; need: Amount | null; verdict: "allowed" | "unverified" };

export const QUANTITY_MAX = 12;
/** A better grade is worth up to this much more. */
const QUALITY_WORTH = 1.15;
const QUALITY = /\b(?:organic|cage free|free range|pasture raised|grass fed|wild caught|usda (?:choice|prime))\b/;
/** What a person can ask for, and a label can say. */
const WISH = /\b(?:organic|cage free|free range|pasture raised|grass fed|wild caught|non gmo|not from concentrate|usda (?:choice|prime))\b/g;
/** A roast of eight pounds for a meal of one is for the person to look at. */
const TOO_MUCH = 4;
/** A cup of it is mostly water, and the shop sells it dry. */
const BREWED = /\b(?:coffee|espresso|tea)\b/i;
const NOT_FOOD = /\b(?:pet|baby|beauty|health|personal care|garden|floral|kitchen|household|cleaning|home|electronics|toys?|office|apparel|adult beverage)\b/i;
/** The shelf where the plain food stands, in the shop's own words. */
const SHELF: Partial<Record<Aisle, RegExp>> = { produce: /produce/i, protein: /meat|seafood/i, dairy_eggs: /dairy|egg/i, bakery: /bakery|bread/i, frozen: /frozen/i };
const weighed = (pack: Amount | null): pack is Amount => pack?.kind === "g" || pack?.kind === "ml";
const wordsText = (text: string) => text.toLowerCase().replace(/[^a-z]+/g, " ");

/** Fewer than this in a pack are whole heads or loaves, not their stalks or slices. */
const PARTS_MIN = 6;
/**
 * The packs that cover the need. Five percent short is close enough: nobody buys a second bag for one spoon.
 * With `w`, a need in pounds is counted against a pack of 12 eggs. That number is near and not exact, so the person looks at it.
 * Seven stalks of celery are not seven bunches: when a piece is only a part of what the shop sells, it is one, and the person looks.
 * `share`: what to buy for one gram on the plate. `wanted` is the number before it is cut to what one cart line can hold.
 */
export type Packs = { quantity: number; wanted: number; fits: boolean; guess: boolean; /** The need and the pack could be counted in one unit. */ same: boolean };
export function packsFor(size: string | null, need: Amount | null, w?: Weights | null, share = 1): Packs {
  const packs = (n: number, fits: boolean, guess: boolean, same = true): Packs => {
    const wanted = Math.max(1, Math.ceil(n - 0.05));
    return { quantity: Math.min(QUANTITY_MAX, wanted), wanted, fits, guess: guess || wanted > QUANTITY_MAX, same };
  };
  if (!need) return packs(1, false, false, false);
  const count = packCount(size);
  if (need.kind === "pack") {
    // "10 tortillas" are pieces when the pack counts them. "2 milks" are read as two packs, and the person looks at it.
    if (need.few && need.n >= 3 && count !== null && count >= 4) return packs(need.n / count, true, false);
    if (need.crate && packPieces(size) < 6) return packs(need.n, false, true);
    if (need.bulk && (count === 1 || /^\s*1 ?(?:lb|each|ct)\s*$/i.test(size ?? ""))) return packs(need.n, false, true);
    return packs(need.n / (need.each ? packPieces(size) : 1), true, need.few === true && need.n > 1 && count !== 1);
  }
  // Pieces against pieces, also when the size says their weight too: "8 ct / 16 oz".
  const pack = need.kind === "ct" && count !== null ? { kind: "ct" as const, n: count } : packAmount(size), whole = pack?.kind === "ct" && pack.n < PARTS_MIN && !!w?.part;
  const same = pack && !whole ? asKind(need, pack.kind, w) : null;
  if (!same || !pack) return packs(need.kind === "ct" && need.n <= 2 ? need.n : 1, false, true, false);
  const fits = pack.kind === need.kind;
  return packs((same.n * (same.cooked && !need.cooked ? share : 1)) / pack.n, fits, !fits);
}

/** Answers "blocked" when the shelf has the food, and the food rules leave out every product of it. */
export function findProduct(food: string, need: Amount | null, aisle: Aisle, products: readonly KrogerProduct[], judge: Judge, w?: Weights | null): Found | "blocked" | null {
  const want = readWanted(food), shelf = SHELF[aisle], asked = wordsText(food).match(WISH) ?? [], brewed = need?.kind === "ml" && BREWED.test(food);
  let blocked = false;
  if (!want) return null;
  const rows = products.flatMap((product) => {
    if (!product.inStock || !(priceOf(product) > 0) || (product.categories.length > 0 && product.categories.every((c) => NOT_FOOD.test(c)))) return [];
    const far = distance(want, product, aisle === "produce" || aisle === "protein" || /^fresh\b/i.test(food));
    if (far === null) return [];
    const judged = judge(product, far === 0 && isPlainProduce(want, product));
    if (judged === "blocked") { blocked = true; return []; }
    // Who asks for organic milk looks first at one that does not say so.
    const said = wordsText(product.name), as = asked.every((wish) => said.includes(wish)) && wishesMet(want, product), verdict = as || judged === "doubtful" ? judged : "unverified" as const;
    const dry = need?.cooked ? isDryPulse(want, product) : false, grounds = brewed && packAmount(product.size)?.kind !== "ml", own = grounds ? null : need && dry ? { ...need, n: need.n * DRY_SHARE } : need;
    const packs = packsFor(product.size, own, w, shopShare(food, aisle) ?? 1);
    const pack = packAmount(product.size), heavy = aisle === "protein" && own?.kind === "g" && pack?.kind === "g" && pack.n > own.n * TOO_MUCH;
    // With no amount, coffee is a bag of it and not one bottle to drink.
    const bottled = !need && BREWED.test(food) && pack?.kind === "ml";
    return [{ product, verdict, as, far, ...packs, fits: need ? packs.fits : !bottled, guess: packs.guess || dry === null || grounds || heavy, need: own, cost: packs.wanted * priceOf(product), pack, home: !shelf || product.categories.some((c) => shelf.test(c)) }];
  });
  const only = <T,>(list: readonly T[], keep: (row: T) => boolean) => { const kept = list.filter(keep); return kept.length ? kept : list; };
  const fitting = only(rows, (r) => r.as), cleared = fitting.filter((r) => r.verdict === "allowed");
  // Where one flour has gluten, the next one has it too, unless it says that it does not.
  const likely = fitting.some((r) => r.verdict === "doubtful") ? only(only(fitting, (r) => r.verdict !== "doubtful"), (r) => r.verdict === "likely") : fitting;
  const home = only(cleared.length ? cleared : likely, (r) => want.keeping !== null || r.home), near = Math.min(...home.map((r) => r.far));
  let left = only(only(home.filter((r) => r.far === near), (r) => r.wanted <= QUANTITY_MAX), (r) => r.fits);
  if (!need) {
    // With no amount to go by, a single-serving pack is not the week's food.
    const sizes = left.flatMap((r) => (weighed(r.pack) ? r.pack.n : [])).sort((a, b) => a - b), middle = sizes[sizes.length >> 1] ?? 0;
    left = only(left, (r) => !weighed(r.pack) || r.pack.n >= middle * 0.4);
  }
  const byCost = [...left].sort((a, b) => a.cost - b.cost || a.product.upc.localeCompare(b.product.upc)), cheapest = byCost[0];
  if (!cheapest) return blocked ? "blocked" : null;
  const best = byCost.find((r) => QUALITY.test(wordsText(r.product.name)) && r.cost <= cheapest.cost * QUALITY_WORTH) ?? cheapest;
  return { product: best.product, quantity: best.quantity, guess: best.guess, need: best.need, verdict: best.verdict === "allowed" ? "allowed" : "unverified" };
}
