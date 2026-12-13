/**
 * The one local Avoid check every recipe surface shares (JA-014): does a recipe line fall under an
 * Avoid mark this phone holds NOW? The server's own verdict may be older than a mark that has not
 * synced, so this runs over it each time a verdict is shown or applied. It only adds holds: nothing
 * here clears a line.
 *
 * A line matches by name family (its name, its catalog name, its database food's name), by the food
 * ref an avoided food resolved to, or by the database foods an avoided name means to the server
 * ("Salmon" holds "Canned salmon, pink"). The marks are the Avoid rows of the Foods list plus the
 * marks put from an open recipe, which have no row there until they sync.
 */
import { currentAccountOrNull } from "@/lib/device/account";
import { dbFood } from "@/lib/food-db";
import type { Food } from "@/lib/foods";
import { baseFoodName } from "@/lib/foods/base-name";
import { MEMBERSHIP_CACHE_PREFIX, readStoredPrefRefs } from "@/lib/foods/pref-ref-store";
import { avoidFoodDbIds } from "@/lib/recipe-catalog/avoid-food-db";

type Refs = Readonly<Record<string, { userRefId?: string; catalogRefId?: string; status?: unknown } | undefined>>;
export type AvoidLine = { name: string; catalogFoodName?: string | null; foodDbId?: string | null;
  foodRefId?: string | null };
/** `key` changes with the marks, so a surface can tell that they moved. `ids`: food refs and database foods. */
export type LocalAvoids = Readonly<{ key: string; families: ReadonlySet<unknown>; ids: ReadonlySet<unknown> }>;

// One cache, per Avoid list: every card asks on every render, and the match reads the whole database.
let last: LocalAvoids | null = null;

/** The marks this phone holds now, for the account it acts for (the server has no phone marks). */
export function localAvoids(foods: Readonly<Record<string, Food>> | undefined): LocalAvoids {
  const stored = (readStoredPrefRefs()[currentAccountOrNull()?.userId ?? ""] ?? {}) as Refs;
  const rows = Object.values(foods ?? {}).filter((food) => food.status === "avoid");
  const names = rows.map((food) => food.name).sort();
  const marked = Object.keys(stored).filter((key) => key.startsWith(MEMBERSHIP_CACHE_PREFIX)
    && stored[key]?.status === "avoid").map((key) => key.slice(MEMBERSHIP_CACHE_PREFIX.length)).sort();
  const refIds = rows.flatMap((food) => [stored[food.id]?.userRefId, stored[food.id]?.catalogRefId])
    .filter((id) => typeof id === "string").sort();
  const key = JSON.stringify([names, marked, refIds]);
  if (last?.key !== key) last = { key, ids: new Set([...refIds, ...avoidFoodDbIds([...names, ...marked])]),
    families: new Set([...names, ...marked].map(baseFoodName).filter(Boolean)) };
  return last;
}

/** The first line a local Avoid holds, by its own name, or undefined. A stored line may be malformed. */
export function avoidedLine(lines: readonly AvoidLine[] | undefined, { ids, families }: LocalAvoids): string | undefined {
  if (!Array.isArray(lines) || (!families.size && !ids.size)) return undefined;
  return (lines as readonly (AvoidLine | null)[]).find((line) => line && (ids.has(line.foodRefId) || ids.has(line.foodDbId)
    || [line.name, line.catalogFoodName, line.foodDbId && dbFood(line.foodDbId)?.name]
      .some((name) => typeof name === "string" && families.has(baseFoodName(name)))))?.name;
}
