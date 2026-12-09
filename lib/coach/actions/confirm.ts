/**
 * Which coach actions wait for the user's tap (audit 2026-12-08 AI-3). The ruling of 2026-09-15
 * made the chat instruction the confirmation, but the model's output can also be steered by text
 * it reads (food names, labels, documents). An action that takes away a food-safety mark or
 * changes or deletes stored data is therefore a proposal: the phone shows it with Confirm and
 * Dismiss and applies it only after Confirm. Every other kind still applies at once, with Undo.
 *
 * Pure: decided from the kind and the server-grounded fields only.
 */

import type { CoachAction } from "@/lib/coach/actions";

const ALWAYS: ReadonlySet<string> = new Set([
  "remove_from_avoid", "set_targets", "update_profile", "delete_entry",
]);

export function needsConfirmation(action: CoachAction): boolean {
  if (ALWAYS.has(action.kind)) return true;
  // Favoring a food the account's rules block, or could not check, overrides a safety mark.
  if (action.kind === "add_to_eats") return action.verdict !== "allowed";
  return false;
}
