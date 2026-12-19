// Shared taste-pool lookup so recipe search and the shopping planner resolve ingredients identically.
import type { Occasion } from "@/lib/meals/occasion";
import { recipeTastePoints, type TasteItem, type TasteValues } from "@/lib/meals/preference";

export type RecipeTaste = { values: TasteValues; alias: Readonly<Record<string, string>> };
type Line = { name: string; grams: number | null; foodRefId: string | null; foodDbId?: string | null };

const nameKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");
const poolKeys = new WeakMap<object, ReadonlySet<string>>();
function keysOf(alias: RecipeTaste["alias"]): ReadonlySet<string> {
  let keys = poolKeys.get(alias);
  if (!keys) { keys = new Set(Object.values(alias)); poolKeys.set(alias, keys); }
  return keys;
}

export function ingredientTasteKey(line: Line, taste: RecipeTaste): string | null {
  for (const id of [line.foodDbId, line.foodRefId]) if (id && Object.hasOwn(taste.alias, id)) return taste.alias[id];
  const name = nameKey(line.name);
  return keysOf(taste.alias).has(name) || Object.hasOwn(taste.values, name) ? name : null;
}

export function recipeTasteTerm<T extends Line>(lines: readonly T[], taste: RecipeTaste, occasion: Occasion | null) {
  const unresolved: T[] = [];
  const items: TasteItem[] = lines.map((line) => {
    const key = ingredientTasteKey(line, taste);
    if (key === null) unresolved.push(line);
    return { key: key ?? "", amount: line.grams ?? 0 };
  });
  return { points: recipeTastePoints(items, taste.values, occasion), unresolved };
}
