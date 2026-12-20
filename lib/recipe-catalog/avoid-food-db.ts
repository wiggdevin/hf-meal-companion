import { FOOD_DB } from "@/lib/food-db";

const terms = (v: string) => [...new Set(v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].sort();
const key = (v: string) => terms(v).join(" ");

/** Resolve Avoid display names to bundled FoodDB ids (broad names match every variant). */
export function avoidFoodDbIds(names: readonly string[]): string[] {
  const ids = new Set<string>();
  for (const name of names) {
    const wanted = terms(name);
    if (!wanted.length) continue;
    const joined = wanted.join(" ");
    const exact = FOOD_DB.filter((f) => key(f.name) === joined || key(f.id) === joined);
    const found = exact.length ? exact : FOOD_DB.filter((f) => {
      const words = new Set([...terms(f.name), ...terms(f.id)]);
      return wanted.every((w) => words.has(w));
    });
    for (const f of found) ids.add(f.id);
  }
  return [...ids].sort();
}
