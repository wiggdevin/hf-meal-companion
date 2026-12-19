import type { FoodComponent } from "@/lib/types";

export const sameComponent = (a: FoodComponent, b: FoodComponent) =>
  a.name === b.name && a.qty === b.qty && a.unit === b.unit && a.role === b.role
  && a.macros.kcal === b.macros.kcal && a.macros.protein === b.macros.protein
  && a.macros.carbs === b.macros.carbs && a.macros.fat === b.macros.fat;

export function newLines(before: readonly FoodComponent[], after: readonly FoodComponent[]): { line: FoodComponent; more: boolean }[] {
  const left = [...before];
  const take = (found: (line: FoodComponent) => boolean) => {
    const at = left.findIndex(found);
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  };
  return after.filter((line) => !take((kept) => sameComponent(kept, line))).map((line) => ({
    line, more: !take((gone) => gone.name === line.name && gone.unit === line.unit && gone.qty >= line.qty),
  }));
}
