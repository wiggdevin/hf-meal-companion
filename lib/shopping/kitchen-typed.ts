/** What a person typed about their kitchen: "2 lb chicken, 12 eggs, half an onion". Pure, and only the server loads it: it needs the food table. */
import { asKind } from "@/lib/shopping/kroger/amounts";
import { isTableFood, weightsOf } from "@/lib/shopping/kroger/measures";
import { readTyped, type Typed } from "@/lib/shopping/kroger/typed";
import { isFoodWord } from "@/lib/shopping/kroger/words";
import { allKnown, COUNT, MASS, only, VOLUME } from "@/lib/shopping/known-words";
import { isAmountOnly } from "@/lib/shopping/quick-add";
import { isCooked, weekKey } from "@/lib/shopping/week/foods";

/** `typed` holds the person's own words, which an answer about this food repeats. `open`: they say how much, and nobody can weigh it: "1 bag", "a little". */
export type TypedStock = { typed: string[]; name: string; grams: number | null; open: boolean };
export type TypedRefusal = { name: string; message: string };

const LEAD = /^(?:(?:i|we)\s+(?:(?:still|also)\s+)?(?:have|got)\s+|(?:i|we)['’]ve\s+got\s+)/i;
const VAGUE = /^(?:some|a\s+few|a\s+little(?:\s+bit\s+of)?|a\s+bit\s+of|a\s+couple(?:\s+of)?|lots\s+of|a\s+lot\s+of|plenty\s+of|enough)\s+/i;
/** "No salt" is none, and "no salt added beans" are beans. */
const NONE = [
  /^(?:no|zero|0)\s+(?!(?:(?:salt|sugar)\s+added|added|bake|boil|knead|pulp|fat|sodium|calories?|carbs?)\s+\S)/i, /^no\s+more\s/i,
  /^(?:(?:i|we)(?:['’](?:m|re)|\s+(?:am|are))?\s+)?(?:all\s+|almost\s+)?(?:ran\s+|run\s+|running\s+|are\s+|is\s+)?out\s+of\s/i,
  /^(?:i|we)\s+(?:do\s+not|don['’]?t|have\s+no|haven['’]?t)\s/i, /^(?:used\s+up|finished)\s/i, /\s(?:is|are)\s+(?:all\s+)?(?:gone|out|finished|empty)$/i, /\sran\s+out$/i,
];
const HALF = /^half\s+(?:of\s+)?(?:an?|the)\s+/i;
const AND = /\s+(?:and|&|plus)\s+/i, STARTS = /^(?:\d|(?:an?|one|two|three|four|five|six|half|some|no|lots|plenty)\s)/i;
/** One food, or one box, with two names in it. */
const DISH = /^(?:.*\s)?(?:mac(?:aroni)? and cheese|half and half|pork and beans|peas and carrots|biscuits and gravy)$/i;
/** Less than the shop sells as one, and more than nobody knows how much: a slice of what? */
const PART = /\b(?:slices?|stalks?|pieces?|cloves?|wedges?|strips?)\b/i, SPOON = /\b(?:cups?|tbsp|tsp|tablespoons?|teaspoons?)\b/i;

const isFood = (name: string) => isTableFood(name) || (!/\s/.test(name) && isFoodWord(name));
/** "2 lb chicken and 12 eggs" are two foods, and so are "milk and eggs". "Salt and vinegar chips" are one. */
function split(text: string): string[] {
  const [first = "", ...more] = text.split(AND), rows = [first];
  for (const next of more) {
    const last = rows[rows.length - 1], two = !DISH.test(`${last} and ${next}`) && (STARTS.test(next) || (isFood(readTyped(last).name) && isFood(next)));
    if (two) rows[rows.length] = next; else rows[rows.length - 1] = `${last} and ${next}`;
  }
  return rows;
}
type Read = Typed & { open: boolean };
function readOne(text: string): Read {
  const plain = text.replace(VAGUE, ""), said = readTyped(plain), open = plain !== text || said.amount !== null || said.unread;
  if (said.amount || !HALF.test(plain)) return { ...said, open };
  const one = readTyped(plain.replace(HALF, "1 "));
  return one.amount ? { ...one, amount: { ...one.amount, n: one.amount.n / 2 }, open: true } : { ...said, name: plain.replace(HALF, ""), open: true };
}
/** Null when the words do not say what it weighs: how big a can or a bag is, nobody knows, and a cooked chicken breast weighs less than the raw one. */
function gramsOf({ name, amount, unread }: Read, text: string): number | null {
  if (!amount || unread) return null;
  const cooked = isCooked({ name }), w = weightsOf(name, cooked), weight = asKind(amount, "g", w), used = (word: RegExp) => word.test(text) && !word.test(name);
  // Two slices are not two watermelons, and three garlics are not three cloves.
  if (amount.kind === "ct" && used(PART) !== w.part) return null;
  // The table knows only what a cup of it weighs cooked.
  if (used(SPOON) && w.mlCooked !== cooked && !w.liquid) return null;
  return weight && (cooked || !weight.cooked) ? Math.round(weight.n * 10) / 10 || 0.1 : null;
}
/** One row for each food. The same food typed twice is one stock, and its amount is known only when both are. */
export function readStock(rows: readonly string[]): { foods: TypedStock[]; refused: TypedRefusal[] } {
  const foods = new Map<string, TypedStock>();
  let refused: TypedRefusal[] = [];
  const refuse = (name: string, message: string) => { if (!refused.some((r) => r.name === name)) refused = [...refused, { name, message }]; };
  for (const row of rows) for (const part of split(row.trim().replace(/\s+/g, " "))) {
    const text = NONE.some((none) => none.test(part)) ? part : part.replace(LEAD, "");
    if (NONE.some((none) => none.test(text))) { refuse(row, "Type only what you have."); continue; }
    const read = readOne(text), name = read.name.charAt(0).toLocaleUpperCase() + read.name.slice(1), grams = gramsOf(read, text);
    if (isAmountOnly(text) || allKnown(name, only(MASS), only(VOLUME), only(COUNT))) { refuse(row, "Type which food it is."); continue; }
    const key = `${isCooked({ name })}:${weekKey(name)}`, before = foods.get(key);
    foods.set(key, before ? { ...before, typed: [...before.typed, row], grams: before.grams === null || grams === null ? null : before.grams + grams, open: true }
      : { typed: [row], name, grams, open: read.open });
  }
  return { foods: [...foods.values()], refused };
}
