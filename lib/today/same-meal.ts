/** Compares a displayed slot against the fresh plan and detects newly added rule marks. */
import { ruleMarkKey } from "@/lib/rule-mark";
import type { ResolvedSlot } from "@/lib/types";

const content = ({ meal, eaten, components }: ResolvedSlot) =>
  JSON.stringify([meal?.id, meal?.name, eaten, components.map(({ name, qty, unit, foodKey, macros }) =>
    [name, qty, unit, foodKey, macros.kcal, macros.protein, macros.carbs, macros.fat])]);

export const sameMeal = (shown: ResolvedSlot | undefined, fresh: ResolvedSlot | undefined) =>
  Boolean(shown && fresh) && content(shown!) === content(fresh!);

const marksOf = (slot: ResolvedSlot) => [slot.ruleMark, ...(slot.componentRuleMarks ?? [])].map(ruleMarkKey).filter(Boolean);

export const hasUnseenMark = (shown: ResolvedSlot, fresh: ResolvedSlot) => {
  const seen = marksOf(shown);
  return marksOf(fresh).some((mark) => !seen.includes(mark));
};
