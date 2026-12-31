// Local Avoid overlay across recipe surfaces; only adds holds, never clears server verdicts.
import { currentAccountOrNull } from "@/lib/device/account";
import { dbFood } from "@/lib/food-db";
import type { Food } from "@/lib/foods";
import { baseFoodName } from "@/lib/foods/base-name";
import { inAvoidFamily } from "@/lib/foods/world/avoid-names";
import { MEMBERSHIP_CACHE_PREFIX, readStoredPrefRefs } from "@/lib/foods/pref-ref-store";
import { avoidFoodDbIds } from "@/lib/recipe-catalog/avoid-food-db";

type Refs = Readonly<Record<string, { userRefId?: string; catalogRefId?: string; status?: unknown } | undefined>>;
export type AvoidLine = { name: string; catalogFoodName?: string | null; foodDbId?: string | null; foodRefId?: string | null };
export type LocalAvoids = Readonly<{ key: string; families: ReadonlySet<string>; ids: ReadonlySet<unknown> }>;

let last: LocalAvoids | null = null;

export function localAvoids(foods: Readonly<Record<string, Food>> | undefined): LocalAvoids {
  const stored = (readStoredPrefRefs()[currentAccountOrNull()?.userId ?? ""] ?? {}) as Refs;
  const rows = Object.values(foods ?? {}).filter((f) => f.status === "avoid");
  const names = rows.map((f) => f.name).sort();
  const marked = Object.keys(stored).filter((k) => k.startsWith(MEMBERSHIP_CACHE_PREFIX) && stored[k]?.status === "avoid")
    .map((k) => k.slice(MEMBERSHIP_CACHE_PREFIX.length)).sort();
  const refIds = rows.flatMap((f) => [stored[f.id]?.userRefId, stored[f.id]?.catalogRefId])
    .filter((id) => typeof id === "string").sort();
  const key = JSON.stringify([names, marked, refIds]);
  if (last?.key !== key) {
    last = {
      key, ids: new Set([...refIds, ...avoidFoodDbIds([...names, ...marked])]),
      families: new Set([...names, ...marked].map(baseFoodName).filter(Boolean)),
    };
  }
  return last;
}

export function avoidedLine(lines: readonly AvoidLine[] | undefined, { ids, families }: LocalAvoids): string | undefined {
  if (!Array.isArray(lines) || (!families.size && !ids.size)) return undefined;
  return (lines as readonly (AvoidLine | null)[]).find((line) => line && (ids.has(line.foodRefId) || ids.has(line.foodDbId)
    || inAvoidFamily([line.name, line.catalogFoodName, line.foodDbId ? dbFood(line.foodDbId)?.name : null], families)))?.name;
}
