// Rejects plan-write actions carrying any blocked food (logging marks instead of refusing).
import type { CoachAction } from "@/lib/coach/actions";
import { withoutMeals } from "@/lib/coach/actions/plan-meals";

export const PLAN_WRITE_KINDS = new Set<CoachAction["kind"]>(["set_slot_meal", "add_slot_item", "set_slot_item", "plan_meals"]);

export function refusePlanBlocked(actions: readonly CoachAction[]): { actions: CoachAction[]; refusals: string[] } {
  const kept: CoachAction[] = [], refusals: string[] = [];
  for (const action of actions) {
    if (action.kind === "plan_meals") {
      const left = withoutMeals(action, "blocked", (names) => `your food rules or Avoid list block ${names}`);
      kept.push(...left.action); refusals.push(...left.said); continue;
    }
    const blocked = PLAN_WRITE_KINDS.has(action.kind) && "flagged" in action ? (action.flagged as string[]) : [];
    if (!blocked.length) { kept.push(action); continue; }
    refusals.push(`I didn't put ${blocked.join(", ")} in your plan — your food rules or Avoid list block it. Pick something else, or change the rule first.`);
  }
  return { actions: kept, refusals };
}
