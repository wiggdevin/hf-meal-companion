import { MACRO_CODES, type NutrientCode } from "@/lib/nutrients/codes";
import { itemKcal } from "@/lib/nutrients/energy";
import { snapshotValue, type Snapshot } from "@/lib/nutrients/snapshot";

type Row = Record<string, unknown>;
export type MealRow = Row & { tz: string; log_items?: Row[] };

const NUTRIENT_COLUMNS: ReadonlyArray<readonly [string, NutrientCode]> = [
  ["energy_kcal", MACRO_CODES.kcal], ["protein_g", MACRO_CODES.protein],
  ["carbohydrate_g", MACRO_CODES.carbs], ["fat_g", MACRO_CODES.fat],
];

export function flattenMeals(rows: MealRow[]): Row[] {
  const out: Row[] = [];
  for (const entry of rows) {
    const { log_items: items, ...head } = entry;
    if (!items?.length) { out.push(head); continue; }
    for (const item of items) {
      const { snapshot: rawSnapshot, ...itemRest } = item;
      const snapshot = (rawSnapshot ?? {}) as Snapshot;
      const nutrients: Row = {};
      for (const [column, code] of NUTRIENT_COLUMNS) nutrients[column] = snapshotValue(snapshot, code)?.amount ?? null;
      nutrients.energy_kcal = itemKcal(snapshot);
      out.push({ ...head, ...itemRest, ...nutrients });
    }
  }
  return out;
}
