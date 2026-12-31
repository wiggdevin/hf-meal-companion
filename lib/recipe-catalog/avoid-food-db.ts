import { FOOD_DB } from "@/lib/food-db";
import { foldPlural } from "@/lib/foods/base-name";

const wordsIn = (v: string): string[] => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const joined = (words: readonly string[]) => [...new Set(words)].sort().join(" ");
/** "Eggs" and "egg", "cookies" and "cookie", "peaches" and "peach" as one word. "Greens" is a food, and "green" is a colour of many. */
const one = (word: string) => word === "greens" ? word : foldPlural(word).replace(/ie$/, "y").replace(/e$/, "");
const asWritten = (word: string) => word;
type Words = { id: string; name: readonly string[]; slug: readonly string[]; keys: readonly string[]; all: ReadonlySet<string> };
const wordsOf = (fold: (word: string) => string): Words[] => FOOD_DB.map((f) => {
  const [name, slug] = [wordsIn(f.name).map(fold), wordsIn(f.id).map(fold)];
  return { id: f.id, name, slug, keys: [joined(name), joined(slug)], all: new Set([...name, ...slug]) };
});
/** The bundled foods with their words as they are, and with each word as one of its kind. */
let lists: readonly (readonly [fold: (word: string) => string, foods: readonly Words[]])[] | undefined;

/** Sold as another food: who leaves out olives, oats or potatoes can still have olive oil, oat milk and sweet potatoes, unless the mark says so. Sardines in oil are sardines. */
function otherFood({ name, slug }: Words, wanted: readonly string[]): boolean {
  const words = wanted.every((word) => name.includes(word)) ? name : slug;
  const isOther = (at: number) => ["oil", "milk"].some((next) => words[at + 1] === next && !wanted.includes(next)) || (words[at - 1] === "sweet" && !wanted.includes("sweet"));
  return wanted.some((word) => words.includes(word) && words.every((w, at) => w !== word || isOther(at)));
}

/** Resolve Avoid display names to bundled FoodDB ids (broad names match every variant, and a name counts for one and for many). */
export function avoidFoodDbIds(names: readonly string[]): string[] {
  lists ??= [asWritten, one].map((fold) => [fold, wordsOf(fold)] as const);
  const ids = new Set<string>();
  for (const name of names) for (const [fold, foods] of lists) {
    const wanted = [...new Set(wordsIn(name).map(fold))];
    if (!wanted.length) continue;
    const key = joined(wanted), exact = foods.filter((f) => f.keys.includes(key));
    const found = exact.length ? exact : foods.filter((f) => wanted.every((w) => f.all.has(w)) && (fold === asWritten || !otherFood(f, wanted)));
    for (const f of found) ids.add(f.id);
  }
  return [...ids].sort();
}
