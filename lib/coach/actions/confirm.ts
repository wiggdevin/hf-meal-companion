/**
 * Which coach actions wait for the user's tap (owner decision 2026-12-08,
 * docs/decisions/2026-12-08-coach-confirms-safety-removals.md). The coach applies every action on
 * its own, with Undo, except one that removes food-safety protection: taking a food off Avoid, or
 * marking Favored a food the full policy has not cleared (on the user's own Avoid list, or not
 * checked). The phone shows it with Confirm and Dismiss (features.md F-119).
 *
 * `update_profile` is never gated: its schema holds body, activity, goal and unit fields only, none
 * of the allergens, conditions or dietary rules (tests/coach/action-confirm.test.ts pins this).
 *
 * Pure: decided from the kind and the server-grounded fields only.
 */

import type { CoachAction } from "@/lib/coach/actions";

export function needsConfirmation(action: CoachAction): boolean {
  if (action.kind === "remove_from_avoid") return true;
  // The verdict is the server's full policy pass (lib/coach/eats-clearance.ts): unknown is not cleared.
  if (action.kind === "add_to_eats") return action.verdict !== "allowed";
  return false;
}

/** A Favored mark another food rule blocks: refused with a reason, never a Confirm. */
export const favorRefusedLine = (name: string): string =>
  `I didn't mark ${name} Favored — it goes against your food rules.`;

/** What Confirm would take away, under the card's own words. */
export function proposalLines(action: CoachAction): string[] {
  if (action.kind === "remove_from_avoid") return ["Your other food rules still apply."];
  if (action.kind !== "add_to_eats") return [];
  return [action.verdict === "blocked"
    ? `${action.name} is on your Avoid list. Confirming takes it off.`
    : `${action.name} could not be checked against your food rules.`];
}
