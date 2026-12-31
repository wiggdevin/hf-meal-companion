import { FOOD_DB } from "@/lib/food-db";
import { foldPlural } from "@/lib/foods/base-name";

const terms = (v: string) => [...new Set(v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].sort();
/** "Eggs" and "egg" as one word. "Greens" is a food, and "green" is a colour of many. */
const one = (word: string) => word === "greens" ? word : foldPlural(word);
/** Sold as another food: who leaves out olives, oats or potatoes can still have olive oil, oat milk and sweet potatoes, unless the mark says so. */
const OTHER_FOOD = ["oil", "milk", "sweet"];
type Words = { id: string; names: readonly string[]; all: ReadonlySet<string> };
const wordsOf = (fold: (word: string) => string): Words[] => FOOD_DB.map((f) => {
  const [name, id] = [terms(f.name).map(fold), terms(f.id).map(fold)];
  return { id: f.id, names: [name.sort().join(" "), id.sort().join(" ")], all: new Set([...name, ...id]) };
});
/** The bundled foods with their words as they are, and with each word as one of its kind. */
let lists: readonly (readonly [fold: (word: string) => string, foods: readonly Words[]])[] | undefined;

/** Resolve Avoid display names to bundled FoodDB ids (broad names match every variant, and a name counts for one and for many). */
export function avoidFoodDbIds(names: readonly string[]): string[] {
  lists ??= [(word: string) => word, one].map((fold) => [fold, wordsOf(fold)] as const);
  const ids = new Set<string>();
  for (const name of names) for (const [fold, foods] of lists) {
    const wanted = terms(name).map(fold).sort(), asIs = fold !== one;
    if (!wanted.length) continue;
    const joined = wanted.join(" "), exact = foods.filter((f) => f.names.includes(joined));
    const found = exact.length ? exact : foods.filter(({ all }) => wanted.every((w) => all.has(w)) && (asIs || !OTHER_FOOD.some((w) => all.has(w) && !wanted.includes(w))));
    for (const f of found) ids.add(f.id);
  }
  return [...ids].sort();
}
