/** The shopping list comes from the plan. When a change to the plan still waits for Confirm, there is no list yet, and the coach says so. */
import type { CoachAction } from "@/lib/coach/actions";
import { needsConfirmation } from "@/lib/coach/actions/confirm";

export const LIST_WAITS = "I did not touch your shopping list yet, because it comes from your plan. Save the change to your plan first, and then ask me for the list.";
/** These wait too, and leave the plan as it is. */
const OTHER = new Set(["log_meal", "add_to_eats", "remove_from_avoid"]);
export function withoutEarlyList(actions: CoachAction[]): { actions: CoachAction[]; said: string[] } {
  if (!actions.some((a) => a.kind === "build_shopping_list") || !actions.some((a) => !OTHER.has(a.kind) && needsConfirmation(a))) return { actions, said: [] };
  return { actions: actions.filter((a) => a.kind !== "build_shopping_list"), said: [LIST_WAITS] };
}
