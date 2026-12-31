// Where an ask comes from. A meal card may change only its own meal; a page says what the ask is likely about and limits nothing.
import type { CoachAction } from "@/lib/coach/actions";
import type { CoachPage, CoachScope, SlotId } from "@/lib/coach/types";

export type { CoachPage, CoachScope } from "@/lib/coach/types";
type ActionKind = CoachAction["kind"];

const COMPONENT_KINDS: readonly ActionKind[] = [
  "add_slot_item", "remove_slot_item", "set_slot_item", "set_slot_meal", "move_slot", "skip_slot", "restore_slot", "log_meal",
  "mark_eaten", "mark_not_eaten", "note_meal",
];
export const allowedKinds = (scope: CoachScope | undefined): ReadonlySet<ActionKind> | null =>
  scope?.kind === "component" ? new Set(COMPONENT_KINDS) : null;

export function actionsInScope<A extends { kind: ActionKind }>(actions: readonly A[], scope: CoachScope | undefined): A[] {
  const allowed = allowedKinds(scope);
  if (!allowed) return [...actions];
  return actions.filter((action) => {
    if (!allowed.has(action.kind)) return false;
    if (scope?.kind !== "component") return true;
    const target = action as unknown as { slot?: unknown; more?: unknown; entryId?: unknown; date?: unknown; from?: unknown; through?: unknown };
    // An entry says neither its day nor its meal, so a note goes by the meal of the card.
    if (action.kind === "note_meal" && (target.entryId !== undefined || target.slot === undefined)) return false;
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
  body: "Train (workouts, activity, weight and recovery)",
  foods: "Shop and foods (the shopping list, recipes, and the Favorites and Avoid lists)",
  settings: "Profile (profile, targets and schedule)",
};

/** Only a meal card drops an action, so only a meal card needs these words. `kept` is true when a part of the answer is done. */
export const scopeDropNotice = (kept = false): string =>
  `I did not change anything${kept ? " else" : ""}: from this meal card I can only change this meal on this day. Ask in the main coach for ${kept ? "the rest" : "anything else"}.`;

export function scopeGuidance(scope: CoachScope | undefined): string[] {
  if (scope?.kind === "component") {
    return [`SCOPE: this ask comes from the ${scope.slotId} meal card for ${scope.date}. Answer about that meal only. Actions may only change ${scope.slotId} on ${scope.date}; allowed kinds: ${COMPONENT_KINDS.join(", ")} (note_meal by date and slot, without entryId). For anything else, say it belongs in the main coach and emit no action.`];
  }
  return scope?.kind === "page"
    ? [`SCOPE: this ask comes from the ${PAGE_LABEL[scope.page]} page${scope.date ? `, viewing ${scope.date}` : ""}. Take that topic only when the ask does not say what it is about. Every action you have works from this page: never send them to another page to ask.`]
    : [];
}
