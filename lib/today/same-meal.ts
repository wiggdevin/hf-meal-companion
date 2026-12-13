import { ruleMarkKey } from "@/lib/rule-mark";
import type { ResolvedSlot } from "@/lib/types";

/** Everything a log writes about a planned meal, and whether it is logged already. */
function content({ meal, eaten, components }: ResolvedSlot): string {
  return JSON.stringify([meal?.id, meal?.name, eaten, components.map(({ name, qty, unit, foodKey, macros }) =>
    [name, qty, unit, foodKey, macros.kcal, macros.protein, macros.carbs, macros.fat])]);
}

/** The meal on screen is still the meal the plan holds: same meal, foods, amounts and eaten state. */
export function sameMeal(shown: ResolvedSlot | undefined, fresh: ResolvedSlot | undefined): boolean {
  return Boolean(shown && fresh) && content(shown!) === content(fresh!);
}

const marksOf = (slot: ResolvedSlot): string[] =>
  [slot.ruleMark, ...(slot.componentRuleMarks ?? [])].map(ruleMarkKey).filter(Boolean);

/** The food rules mark something in this meal now that the screen does not show yet. */
export function hasUnseenMark(shown: ResolvedSlot, fresh: ResolvedSlot): boolean {
  const seen = marksOf(shown);
  return marksOf(fresh).some((mark) => !seen.includes(mark));
}
