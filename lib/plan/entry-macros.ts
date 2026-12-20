/** Computes one logged entry's macros from nutrient snapshots with stored-macro fallback. Pure. */
import { MACRO_CODES, type NutrientCode } from "@/lib/nutrients/codes";
import { itemKcal } from "@/lib/nutrients/energy";
import type { Snapshot } from "@/lib/nutrients/snapshot";
import { totalsFor } from "@/lib/nutrients/totals";
import type { LoggedFood, LoggedItem, Macros } from "@/lib/types";

export const measuredItems = (items: LoggedItem[] | undefined) =>
  (items ?? []).filter((i) => Object.keys(i.snapshot ?? {}).length > 0) as { snapshot: Snapshot }[];

export function snapshotMacros(items: LoggedItem[] | undefined): Macros | null {
  const all = items ?? [];
  const measured = measuredItems(all);
  if (!measured.length) return null;
  const totals = totalsFor(measured);
  const at = (code: NutrientCode) => totals.get(code)?.amount ?? 0;
  const base: Macros = {
    kcal: measured.reduce((sum, i) => sum + (itemKcal(i.snapshot) ?? 0), 0),
    protein: at(MACRO_CODES.protein), carbs: at(MACRO_CODES.carbs), fat: at(MACRO_CODES.fat),
  };
  return all.filter((i) => !Object.keys(i.snapshot ?? {}).length).reduce((acc, i) => ({
    kcal: acc.kcal + (i.macros?.kcal ?? 0), protein: acc.protein + (i.macros?.protein ?? 0),
    carbs: acc.carbs + (i.macros?.carbs ?? 0), fat: acc.fat + (i.macros?.fat ?? 0),
  }), base);
}

export const entryMacros = (entry: LoggedFood): Macros => snapshotMacros(entry.items) ?? entry.macros;
