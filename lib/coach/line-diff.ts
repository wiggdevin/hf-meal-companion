/** What a meal's lines gain between two states of one slot. Pure: the phone and the server share it. */
import type { FoodComponent } from "@/lib/types";

/** Two lines are the same line when every stored field matches; FoodComponent has no id. */
export function sameComponent(a: FoodComponent, b: FoodComponent): boolean {
  return a.name === b.name && a.qty === b.qty && a.unit === b.unit && a.role === b.role
    && a.macros.kcal === b.macros.kcal && a.macros.protein === b.macros.protein
    && a.macros.carbs === b.macros.carbs && a.macros.fat === b.macros.fat;
}

/**
 * The lines `after` holds that `before` does not, each counted once, so a second copy of a line is
 * a new line. `more` is false when the line only takes the place of one of the same food that was
 * at least as large.
 */
export function newLines(before: readonly FoodComponent[], after: readonly FoodComponent[]):
  { line: FoodComponent; more: boolean }[] {
  const left = [...before];
  const take = (found: (line: FoodComponent) => boolean): boolean => {
    const at = left.findIndex(found);
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  };
  return after.filter((line) => !take((kept) => sameComponent(kept, line))).map((line) => ({ line,
    more: !take((gone) => gone.name === line.name && gone.unit === line.unit && gone.qty >= line.qty) }));
}
