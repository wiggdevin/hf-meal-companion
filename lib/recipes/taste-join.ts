/**
 * Phase 20 1b D9 (Sol 1b BLOCK): which `pref-2` taste value a recipe ingredient takes, shared by
 * recipe search and the shopping planner so the two can never disagree.
 *
 * Taste values are keyed by the pool food's name key (`foodKey`), but an authored ingredient is
 * named for a cook ("cooked lean ground beef"), not like the pool food ("ground beef 90/10,
 * cooked"): only 24 of the 119 pilot ingredient rows match by name, 110 by id. So an ingredient
 * resolves through the account's own pool: its bundled food id (`foodDbId`, a universe id), then its
 * catalog food ref (`foodRefId`, a `food_refs` id), then its exact name key. An ingredient none of
 * those reach is unresolved: it adds nothing to the taste term and keeps the favorite/usual term.
 * "Resolved" is pool membership (the alias), never taste-map membership: `tasteValues` drops a
 * neutral (z = 0) food, which is still in the pool.
 */
import type { Occasion } from "@/lib/meals/occasion";
import { recipeTastePoints, type TasteItem, type TasteValues } from "@/lib/meals/preference";

/** The account's values plus the pool's id → name key alias (universe ids and food ref ids). */
export type RecipeTaste = { values: TasteValues; alias: Readonly<Record<string, string>> };

type Line = { name: string; grams: number | null; foodRefId: string | null; foodDbId?: string | null };

const nameKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");
const poolKeys = new WeakMap<object, ReadonlySet<string>>();
function keysOf(alias: RecipeTaste["alias"]): ReadonlySet<string> {
  let keys = poolKeys.get(alias);
  if (!keys) { keys = new Set(Object.values(alias)); poolKeys.set(alias, keys); }
  return keys;
}

/** The pool name key an ingredient takes, or null when it is not in the account's pool. A key in
 *  `values` is a pool food too (values are computed over the pool). */
export function ingredientTasteKey(line: Line, taste: RecipeTaste): string | null {
  const { alias, values } = taste;
  for (const id of [line.foodDbId, line.foodRefId]) if (id && Object.hasOwn(alias, id)) return alias[id];
  const name = nameKey(line.name);
  return keysOf(alias).has(name) || Object.hasOwn(values, name) ? name : null;
}

/** The recipe's taste points over every ingredient by grams, and the lines no pool food reached. */
export function recipeTasteTerm<T extends Line>(lines: readonly T[], taste: RecipeTaste,
  occasion: Occasion | null): { points: number; unresolved: T[] } {
  const unresolved: T[] = [];
  const items: TasteItem[] = lines.map((line) => {
    const key = ingredientTasteKey(line, taste);
    if (key === null) unresolved.push(line);
    // An unresolved line still holds its share of the grams, at z = 0: an unknown food is neutral.
    return { key: key ?? "", amount: line.grams ?? 0 };
  });
  return { points: recipeTastePoints(items, taste.values, occasion), unresolved };
}
