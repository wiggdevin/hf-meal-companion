/** Stated cuisines as a non-penalizing plate-score multiplier (>= 1). Pure. */
import type { Food } from "@/lib/foods";
import { pairingRank } from "@/lib/coach/meal-pairings";
import { CUISINE_SIDES, CUISINE_STAPLES, type Cuisine as PairingGroup } from "@/lib/meals/data/cuisine";
import { mealFamily, type Part } from "@/lib/meals/parts";
import type { TemplateKey } from "@/lib/meals/templates";
import { CUISINE_PAIRING_GROUP, CUISINES, type CuisineKey } from "@/lib/profile/cuisines";

const CUISINE_WEIGHT = 0.6;

export type CuisineRanking = { cuisines: readonly CuisineKey[]; groups: ReadonlySet<PairingGroup> };

export function cuisineRanking(stored: readonly string[] | null | undefined): CuisineRanking | undefined {
  const cuisines = CUISINES.filter((key) => stored?.includes(key));
  return cuisines.length ? { cuisines, groups: new Set(cuisines.map((key) => CUISINE_PAIRING_GROUP[key])) } : undefined;
}

export const cuisineKey = (ranking: CuisineRanking | undefined) => (ranking ? ranking.cuisines.join(",") : "");

function cuisineTierScore(food: Pick<Food, "name">, ranking: CuisineRanking): number {
  let best = 0;
  for (const cuisine of ranking.cuisines) {
    const staples = CUISINE_STAPLES[cuisine];
    if (!staples) continue;
    if (pairingRank(food.name, staples.core) >= 0) return 1;
    if (pairingRank(food.name, staples.common) >= 0) best = 0.6;
  }
  return best;
}

function listedForGroup(anchor: Food | null, side: Food, part: Part, template: TemplateKey, ranking: CuisineRanking): boolean {
  if (part === "anchor" || part === "protein") return false;
  const family = anchor ? mealFamily(anchor.name)?.key ?? "*" : "*";
  return CUISINE_SIDES.some((row) => (row.family === family || row.family === "*")
    && row.template === template && row.cuisines.some((g) => ranking.groups.has(g))
    && pairingRank(side.name, row.sides[part as keyof typeof row.sides] ?? []) >= 0);
}

export function cuisineFactor(
  rows: readonly { food: Food; part: Part; kcal: number }[], template: TemplateKey, ranking: CuisineRanking,
): number {
  const anchor = rows.find((r) => r.part === "anchor")?.food ?? null;
  let total = 0;
  let weighted = 0;
  for (const row of rows) {
    const kcal = Math.max(0, row.kcal);
    total += kcal;
    weighted += kcal * (listedForGroup(anchor, row.food, row.part, template, ranking) ? 1 : cuisineTierScore(row.food, ranking));
  }
  return total > 0 ? 1 + CUISINE_WEIGHT * (weighted / total) : 1;
}
