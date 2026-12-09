/**
 * Which coach actions wait for the user's tap (audit 2026-12-08 AI-3). An action that takes away
 * a food-safety mark or changes or deletes stored data is a proposal: the phone shows it with
 * Confirm and Dismiss and applies it only after Confirm (features.md F-119). Every other kind
 * still applies at once, with Undo.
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

const PROFILE_LABELS: Record<string, [label: string, unit?: string]> = {
  heightCm: ["Height", " cm"], weightKg: ["Weight", " kg"], birthYear: ["Birth year"], sex: ["Sex"],
  bodyFatPct: ["Body fat", " %"], bodyFatSource: ["Body fat source"], bodyFatMeasuredOn: ["Body fat measured"],
  activityLevel: ["Activity"], goal: ["Goal"], goalRateBpWeek: ["Goal rate", " bp/week"],
  trainingWeekdays: ["Training days"], weightUnit: ["Weight unit"], heightUnit: ["Height unit"],
};
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * What a proposal would change, a line each, where its card does not already say it: the
 * `update_profile` card title is only "Profile updated", so its proposal names every value.
 */
export function proposalLines(action: CoachAction): string[] {
  if (action.kind !== "update_profile") return [];
  return Object.entries(action).flatMap(([key, value]) => {
    if (key === "kind" || key === "actionId" || key === "flagged" || value == null) return [];
    const [label, unit = ""] = PROFILE_LABELS[key] ?? [key];
    const shown = Array.isArray(value)
      ? value.map((day) => DAYS[day as number] ?? String(day)).join(", ") || "none"
      : `${String(value).replaceAll("_", " ")}${unit}`;
    return [`${label}: ${shown}`];
  });
}
