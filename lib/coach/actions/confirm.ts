// Actions that remove food-safety protection wait for explicit user Confirm/Dismiss.
import type { CoachAction } from "@/lib/coach/actions";

export const needsConfirmation = (action: CoachAction): boolean =>
  action.kind === "remove_from_avoid" || (action.kind === "add_to_eats" && action.verdict !== "allowed");
export const favorRefusedLine = (name: string): string =>
  `I didn't mark ${name} Favored — it goes against your food rules.`;
export function proposalLines(action: CoachAction): string[] {
  if (action.kind === "remove_from_avoid") return ["Your other food rules still apply."];
  if (action.kind !== "add_to_eats") return [];
  return [action.verdict === "blocked"
    ? `${action.name} is on your Avoid list. Confirming takes it off.`
    : `${action.name} could not be checked against your food rules.`];
}
