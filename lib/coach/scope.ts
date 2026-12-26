// Scoped AI input rules: narrows allowed actions via transcript-tail guidance and server filtering.
import type { CoachAction } from "@/lib/coach/actions";
import type { CoachPage, CoachScope, SlotId } from "@/lib/coach/types";

export type { CoachPage, CoachScope } from "@/lib/coach/types";
type ActionKind = CoachAction["kind"];

const COMPONENT_KINDS: readonly ActionKind[] = [
  "add_slot_item", "remove_slot_item", "set_slot_item", "set_slot_meal", "move_slot", "skip_slot", "restore_slot", "log_meal",
  "mark_eaten", "mark_not_eaten",
];
const PAGE_KINDS: Record<CoachPage, readonly ActionKind[]> = {
  today: [...COMPONENT_KINDS, "delete_entry", "move_entry", "correct_amount", "log_water", "log_weight", "shift_schedule", "set_meal_times", "move_workout", "change_exercises", "log_workout"],
  body: ["log_weight", "log_water", "update_profile", "set_targets", "move_workout", "change_exercises", "log_workout"],
  foods: ["add_to_avoid", "remove_from_avoid", "add_to_eats", "remove_from_eats", "add_to_shopping_list", "save_recipe", "set_shopping_focus"],
  settings: ["update_profile", "set_targets", "shift_schedule", "set_meal_times"],
};

export const allowedKinds = (scope: CoachScope | undefined): ReadonlySet<ActionKind> | null =>
  !scope || scope.kind === "global" ? null : new Set(scope.kind === "component" ? COMPONENT_KINDS : PAGE_KINDS[scope.page]);

export function actionsInScope<A extends { kind: ActionKind }>(actions: readonly A[], scope: CoachScope | undefined): A[] {
  const allowed = allowedKinds(scope);
  if (!allowed) return [...actions];
  return actions.filter((action) => {
    if (!allowed.has(action.kind)) return false;
    if (scope?.kind !== "component") return true;
    const target = action as unknown as { slot?: unknown; more?: unknown; date?: unknown; from?: unknown; through?: unknown };
    return (target.slot === undefined || target.slot === scope.slotId)
      // `mark_eaten` can name more meals. `marksFirst` makes one action of each before this.
      && (!Array.isArray(target.more) || target.more.every((slot) => slot === scope.slotId))
      && (target.date === undefined || target.date === scope.date)
      && [target.from, target.through].every((b) => b === undefined || b === null || b === scope.date);
  });
}

export const scopeDate = (scope: CoachScope | undefined): string | null =>
  scope?.kind === "component" ? scope.date : scope?.kind === "page" ? scope.date ?? null : null;
export const scopeSlot = (scope: CoachScope | undefined): SlotId | null =>
  scope?.kind === "component" ? scope.slotId : null;

const PAGE_LABEL: Record<CoachPage, string> = {
  today: "Today (the day's meals, workout, logging, water and weight)",
  body: "Body (weight, activity, workouts, profile and targets)",
  foods: "Foods (the Favorites and Avoid lists, recipes and shopping)",
  settings: "Settings (profile, targets and schedule)",
};
const PAGE_NAME: Record<CoachPage, string> = { today: "Today", body: "Body", foods: "Foods", settings: "Settings" };

/** `kept` is true when a part of the answer is done. */
export function scopeDropNotice(scope: CoachScope | undefined, dropped: readonly ActionKind[], kept = false): string {
  if (scope?.kind === "component") {
    return `I did not change anything${kept ? " else" : ""}: from this meal card I can only change this meal on this day. Ask in the main coach for ${kept ? "the rest" : "anything else"}.`;
  }
  const here = scope?.kind === "page" ? `the ${PAGE_NAME[scope.page]} page` : "here";
  const homes = (Object.keys(PAGE_KINDS) as CoachPage[]).filter((p) => dropped.some((k) => PAGE_KINDS[p].includes(k))).map((p) => PAGE_NAME[p]);
  return `I did not do that: it cannot be done from ${here}. Ask on ${homes.length ? `${homes.join(" or ")} or the main coach` : "the main coach"}.`;
}

export function scopeGuidance(scope: CoachScope | undefined): string[] {
  const allowed = allowedKinds(scope);
  if (!scope || !allowed) return [];
  const kinds = [...allowed].join(", ");
  if (scope.kind === "component") {
    return [`SCOPE: this ask comes from the ${scope.slotId} meal card for ${scope.date}. Answer about that meal only. Actions may only change ${scope.slotId} on ${scope.date}; allowed kinds: ${kinds}. For anything else, say it belongs in the main coach and emit no action.`];
  }
  return scope.kind === "page"
    ? [`SCOPE: this ask comes from the ${PAGE_LABEL[scope.page]} page${scope.date ? `, viewing ${scope.date}` : ""}. Prefer that page's topic. Allowed action kinds: ${kinds}. For anything else, answer in words and emit no action.`]
    : [];
}
