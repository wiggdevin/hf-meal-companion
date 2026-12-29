/** The stored diet choices. `readable` is false when the list is damaged or names a choice that this app does not
 *  know; a caller then fails closed. An account that never made a choice has no list, and that is readable. */
import { normalizePreferenceFlags } from "@/lib/profile/onboarding-state";

export function readDietFlags(dietPrefs: unknown) {
  const prefs = (dietPrefs ?? {}) as { flags?: unknown };
  const raw = prefs.flags === undefined ? [] : prefs.flags;
  const readable = typeof prefs === "object" && !Array.isArray(prefs) && Array.isArray(raw)
    && raw.every((f) => typeof f === "string" && normalizePreferenceFlags([f]).length === 1);
  const flags = normalizePreferenceFlags(Array.isArray(raw) ? raw.filter((f): f is string => typeof f === "string") : []);
  return { flags, readable };
}
