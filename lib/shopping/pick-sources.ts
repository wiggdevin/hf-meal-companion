import type { Food } from "@/lib/foods";
import { sameBaseName } from "@/lib/foods/base-name";
import { aisleOf, aisleRank, type Aisle } from "@/lib/foods/aisle";
import { componentRuleMark, type EligibleView } from "@/lib/foods/rule-marks";
import { isPlainTapWater } from "@/lib/shopping/purchase-form";
import { boughtName } from "@/lib/shopping/quick-add";
import type { ShoppingLine } from "@/lib/shopping/types";
import type { RuleMark } from "@/lib/types";

export type PickSource = "favorite" | "starred" | "often";
export const PICK_SOURCE_LABEL: Readonly<Record<PickSource, string>> = { starred: "Starred", favorite: "Favorite", often: "Eaten often" };
export type PickItem = {
  key: string; name: string; source: PickSource; role: Food["role"] | null;
  aisle: Aisle; ruleMark: RuleMark | null; onList: boolean; removable: ShoppingLine | null;
};
export type PickStarRow = { name: string };
export type PickTasteRow = { key: string; name: string; days180: number };

export const pickKey = (name: string) => name.trim().toLocaleLowerCase().replace(/\s+/g, " ");
const matchKey = (name: string) => pickKey(name).replace(/(\w{2,}[^s])s$/, "$1");

export function pickSources({ foods, starred, starredRows = [], taste, view, lines, overrides }: {
  foods: Readonly<Record<string, Food>>; starred: (food: Food) => boolean;
  starredRows?: readonly PickStarRow[]; taste: readonly PickTasteRow[];
  view: EligibleView | undefined; lines: readonly ShoppingLine[]; overrides?: ReadonlyMap<string, Aisle>;
}): { favorites: PickItem[]; often: PickItem[] } {
  const all = Object.values(foods);
  const avoided = all.filter((f) => f.status === "avoid");
  const isAvoided = (name: string) => avoided.some((f) => sameBaseName(f.name, name));
  const byName = new Map<string, ShoppingLine[]>();
  for (const line of lines) {
    for (const k of new Set([matchKey(boughtName(line.name) || line.name), matchKey(line.name.split(",")[0] ?? "")])) {
      if (k) byName.set(k, [...(byName.get(k) ?? []), line]);
    }
  }
  const seen = new Set<string>();
  const item = (name: string, source: PickSource, role: Food["role"] | null): PickItem | null => {
    const bought = isPlainTapWater(name) ? "" : boughtName(name) || name.trim();
    const key = pickKey(bought);
    if (!key || isPlainTapWater(bought) || seen.has(key) || isAvoided(name)) return null;
    seen.add(key);
    const listed = byName.get(matchKey(bought)) ?? [];
    return {
      key, name: bought, source, role, aisle: aisleOf({ name, bundledId: null, role }, overrides),
      ruleMark: componentRuleMark({ name }, foods as Record<string, Food>, view),
      onList: listed.length > 0, removable: listed.find((l) => l.origin === "manual" && !l.checked) ?? null,
    };
  };
  const eats = all.filter((f) => f.status === "eats").map((food) => ({ food, star: starred(food) }))
    .sort((a, b) => Number(b.star) - Number(a.star) || b.food.updatedAt.localeCompare(a.food.updatedAt) || a.food.name.localeCompare(b.food.name));
  const collect = <T,>(rows: readonly T[], fn: (r: T) => PickItem | null) => rows.flatMap((r) => { const x = fn(r); return x ? [x] : []; });
  const favorites = [
    ...collect(eats.filter((r) => r.star), ({ food }) => item(food.name, "starred", food.role)),
    ...collect(starredRows, (s) => s.name.trim() ? item(s.name, "starred", all.find((f) => f.status !== "avoid" && sameBaseName(f.name, s.name))?.role ?? null) : null),
    ...collect(eats.filter((r) => !r.star), ({ food }) => item(food.name, "favorite", food.role)),
  ];
  const often = collect(taste, (r) => item(r.name, "often", all.find((f) => f.status === "eats" && sameBaseName(f.name, r.name))?.role ?? null));
  return { favorites, often };
}

export const byAisle = (items: readonly PickItem[]): PickItem[] =>
  items.map((row, index) => ({ row, index })).sort((a, b) => aisleRank(a.row.aisle) - aisleRank(b.row.aisle) || a.index - b.index).map(({ row }) => row);
