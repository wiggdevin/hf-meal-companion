/** About what a list costs, from published average prices. An estimate for a whole list, never the price of one store. Pure. */
import { isHousehold } from "@/lib/foods/aisle";
import { AVERAGE_FOODS, BONES, shareKey, type AverageFood } from "@/lib/shopping/average/foods";
import { asKind, saidAmount, type Amount } from "@/lib/shopping/kroger/amounts";
import { weightsOf, type Weights } from "@/lib/shopping/kroger/measures";
import { readLine } from "@/lib/shopping/kroger/line";
import { shopAisle } from "@/lib/shopping/kroger/typed";
import { distance, isHow, namesOtherSort, readWanted, wordsOf } from "@/lib/shopping/kroger/words";

export type AveragePrices = {
  /** The newest month of the monthly prices ("2026-11"), and the years of the produce tables and of the state levels. */
  month: string; produceYear: number; levelYear: number;
  /** The day the numbers were read from their sources. */
  readOn: string;
  /** US average in dollars, by the key in `foods.ts`. */
  usd: Readonly<Record<string, number>>;
  /** What is on the plate for one pound bought: 0.64 pounds of a banana, and 2.47 pounds of cooked beans. Left out when it is all of it. */
  eaten: Readonly<Record<string, number>>;
  /** Price level for goods, the US is 100. By the two letters of the state. */
  states: Readonly<Record<string, number>>;
};
export type AverageLine = { name: string; grams: number | null; note: string | null; /** The app put it on the list, not the person. */ offered?: boolean };
export type AverageEstimate = {
  total: number; priced: string[]; unpriced: string[];
  /** Priced as one pack, one piece or one pound, because the list names no amount, or one that the app cannot weigh. */
  single: string[];
  /** Some of it is from the monthly prices, and some from the older produce tables. */
  monthly: boolean; produce: boolean;
  /** What each priced line costs on average, by the key of its food. */
  rows: { key: string; usd: number }[];
};

const POUND = 453.592;
/** "Frozen Peas": the price is for a food that was kept this way, so the list has to say it too. */
const KEPT = /^(frozen|canned|dried)\b/i;
/** The averages are for the plain grade, and these cost a lot more. */
const GRADE = /\b(?:organic|cage[- ]free|free[- ]range|pastured?|pasture[- ]raised|grass[- ](?:fed|finished)|heirloom|wild[- ]caught|prime|wagyu|artisan(?:al)?|raw (?:milk|sugar)|(?:milk|sugar)\W+raw|00|a2|ultra[- ]?filtered)\b/i;
/** A list that says only this can mean any cut, or any chips, and the averages are for one of them. */
const VAGUE: ReadonlySet<string> = new Set(["beef", "chicken", "pork", "chip"]);
const isMonthly = (food: AverageFood) => !food.key.startsWith("ers:");
/** The published food that is the one on the list. Null when none is: a dearer cousin's price would be a wrong price. */
export function averageFor(name: string, usd: AveragePrices["usd"]): AverageFood | null {
  const want = readWanted(name), aisle = shopAisle(name), raw = aisle === "produce";
  // Fresh pasta and fresh bread are other foods than the dry pasta and the pan bread of the averages.
  if (!want || GRADE.test(name) || (/\bfresh(?:ly)?\b/i.test(name) && !["produce", "protein", "dairy_eggs"].includes(aisle))) return null;
  const said = wordsOf(name).filter((w) => w === "ground" || w === "whole" || !isHow(w)), isFresh = /\bfresh(?:ly)?\b/i.test(name), isRaw = /\braw\b/i.test(name), boneless = /\bboneless\b/i.test(name);
  if (said.length === 1 && VAGUE.has(said[0])) return null;
  let best: { food: AverageFood; far: number } | null = null;
  for (const food of AVERAGE_FOODS) {
    // Fresh or raw peas and dates are not the frozen and the dried ones, but raw lentils are the dry ones that nobody cooked yet. Boneless legs cost more than legs.
    if (!(usd[food.key] > 0) || ((isFresh || (isRaw && !food.labels[0].startsWith("Dry "))) && /^ers:(?:Frozen|Dried|Canned):/.test(food.key)) || (boneless && food.raw === BONES)) continue;
    for (const label of food.labels) {
      const kept = KEPT.exec(label)?.[1].toLowerCase();
      if (namesOtherSort(want, label) || (kept && want.keeping !== kept)) continue;
      // "Produce": a plain label is the plain food, so what the list wants frozen or in a can only gets the price of a label that says so.
      const far = distance(want, { name: label, brand: null, categories: ["Produce"] }, raw);
      if (far !== null && far <= 1 && far < (best?.far ?? Infinity)) best = { food, far };
    }
  }
  return best?.food ?? null;
}
/**
 * How much is bought, in the units of the price, with the peel and the bones that are bought too. Whole packs when it comes in packs,
 * whole melons and heads when it comes in pieces. `known` is false when the app had to guess, for want of an amount.
 * `typed`: the person wrote what to buy ("3 lb bananas") and not what the meals use. Such a weight is what lies in the bag.
 */
export function boughtAmount(food: AverageFood, said: Amount | null, w: Weights, eaten: AveragePrices["eaten"], typed = false): { n: number; known: boolean } {
  const key = shareKey(food), told = food.eaten ?? eaten[key] ?? 1, pack = food.pack ?? (food.kind === "ct" ? food.per : null);
  // One melon, one head, one chicken: as it lies in the shop.
  const piece = food.each ?? (food.kind === "g" && w.piece !== null && !w.part ? (w.piece * (w.pieceCooked ? food.raw ?? 1 : 1)) / told : null);
  const guess = pack ?? (piece !== null && piece > POUND ? piece : POUND);
  // "20 olives" are no twenty jars, and "2 loaves" are no two slices.
  if (said?.few && pack !== null && food.kind === "g" && w.piece !== null && !w.part && w.piece * 4 < pack) return boughtAmount(food, { kind: "ct", n: said.n }, w, eaten, typed);
  if (said?.kind === "pack") {
    if (said.few && said.n > 12) return { n: guess, known: false };
    const one = pack ?? (said.bulk ? food.bag : piece ?? food.bag) ?? null;
    // "3 bunches of grapefruit": nobody knows how much that is, so it counts as one, and the card says so.
    return one === null ? { n: guess, known: false } : { n: said.n * one, known: true };
  }
  if (said?.kind === "ct" && food.each) return { n: said.n * food.each, known: true };
  const same = said && asKind(said, food.kind, w);
  if (!said || !same) return { n: guess, known: false };
  // A carton of 18 eggs, a pound of bacon: the person knows the pack. Less than the smallest one is not sold.
  if (typed && (said.kind !== "ct" || food.kind === "ct")) return { n: Math.max(same.n, pack ?? 0), known: true };
  const n = (same.n * (same.cooked ? food.raw ?? 1 : 1)) / (told > 1 && key.startsWith("ers:") && !same.cooked ? 1 : told), whole = pack ?? (key.startsWith("ers:Fresh:") ? piece : null);
  return { n: whole ? Math.max(1, Math.ceil(n / whole - 0.05)) * whole : n, known: true };
}
/** `level`: the state's price level, or null for the US average. */
export function estimateList(lines: readonly AverageLine[], prices: AveragePrices, level: number | null): AverageEstimate {
  const found = lines.map((line) => {
    // What only the person can read gets no price, and neither does a name with a word that had to be left out.
    const read = readLine(line, line.offered ?? false), note = line.note ?? "", none = { name: line.name, food: null, bought: null, usd: 0 };
    if (!read?.sure) return none;
    const { name, amount } = read, cans = /^about [\d.]+ cans?\b/i.test(note), plain = averageFor(name, prices.usd);
    // "Black beans, about 3 cans" are canned beans. Three cans of chicken are no fresh chicken.
    const food = cans ? averageFor(`${name}, canned`, prices.usd) ?? (plain?.key.startsWith("ers:Canned:") ? plain : null) : plain;
    if (!food) return none;
    const w = weightsOf(name, /\bcooked\b/i.test(note), food.table ?? food.labels[0]), inMeals: Amount | null = line.grams !== null && line.grams > 0 ? { kind: "g", n: line.grams } : saidAmount(line.note, w);
    const bought = boughtAmount(food, inMeals ?? amount, w, prices.eaten, !inMeals);
    return { name: line.name, food, bought: read.unread ? { ...bought, known: false } : bought, usd: (bought.n / food.per) * prices.usd[food.key] };
  });
  const names = (rows: typeof found) => rows.map((row) => row.name);
  return { total: found.reduce((sum, row) => sum + row.usd, 0) * ((level ?? 100) / 100), priced: names(found.filter((f) => f.food)), unpriced: names(found.filter((f) => !f.food && isFood(f.name))),
    single: names(found.filter((f) => f.bought && !f.bought.known)), monthly: found.some((f) => f.food && isMonthly(f.food)), produce: found.some((f) => f.food && !isMonthly(f.food)),
    rows: found.flatMap((f) => (f.food ? [{ key: f.food.key, usd: f.usd }] : [])) };
}
/** Foods only: a list also holds paper towels. */
export const isFood = (name: string): boolean => !isHousehold(name);
