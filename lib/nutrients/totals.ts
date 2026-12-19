// Client half of SQL daily_totals: item-weighted nutrient coverage and sums.
import { isNutrientCode, NUTRIENT_UNITS, TRACKED_MICROS, type NutrientCode } from "./codes";
import { round4, snapshotValue, type Snapshot } from "./snapshot";

export type NutrientTotal = { code: NutrientCode; amount: number; unit: string; itemsWithValue: number; itemsTotal: number; coverage: number };

export function totalsFor(items: { snapshot: Snapshot }[]): Map<NutrientCode, NutrientTotal> {
  const out = new Map<NutrientCode, NutrientTotal>();
  if (items.length === 0) return out;
  for (const { snapshot } of items) {
    for (const key of Object.keys(snapshot)) {
      if (!isNutrientCode(key)) continue;
      const value = snapshotValue(snapshot, key);
      if (!value) continue;
      const row = out.get(key) ?? { code: key, amount: 0, unit: value.unit ?? NUTRIENT_UNITS[key], itemsWithValue: 0, itemsTotal: items.length, coverage: 0 };
      if (value.amount !== null) { row.amount = round4(row.amount + value.amount); row.itemsWithValue += 1; }
      out.set(key, row);
    }
  }
  for (const row of out.values()) row.coverage = round4(row.itemsWithValue / items.length);
  return out;
}

export function microCoverage(totals: Map<NutrientCode, Pick<NutrientTotal, "itemsWithValue">>, codes: readonly NutrientCode[] = TRACKED_MICROS) {
  const covered = codes.filter((code) => (totals.get(code)?.itemsWithValue ?? 0) > 0).length;
  return { covered, tracked: codes.length, pct: codes.length === 0 ? 0 : Math.round((covered / codes.length) * 100) };
}
