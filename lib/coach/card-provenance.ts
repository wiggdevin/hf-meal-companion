// Who made a meal card: the app, or an AI step. The phone reads it from here, and not from message-view.ts, which holds the forms of a saved answer.
import type { ComposedMeal } from "@/lib/coach/compose";
import { BY_APP, byJev, parseProvenance, type Provenance } from "@/lib/provenance";

const JEV_RANK_NOTE = /^fits \d+ %, (?:natural|acceptable|not a) /, FIT_RANK_NOTE = /^fits \d+ %$/;

export function cardProvenance(meal: ComposedMeal): Provenance | undefined {
  const stamped = parseProvenance(meal.provenance);
  if (stamped) return stamped;
  if (typeof meal.rankNote !== "string") return undefined;
  return JEV_RANK_NOTE.test(meal.rankNote) ? byJev("suggest-options") : FIT_RANK_NOTE.test(meal.rankNote) ? BY_APP : undefined;
}
/** Never attribute an unstamped ranked card to the turn's model. */
export const mealProvenance = (meal: ComposedMeal, turn: Provenance | undefined) => cardProvenance(meal) ?? (meal.rankNote ? undefined : turn);
