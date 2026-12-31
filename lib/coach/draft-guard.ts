import { checkItem, type EvidenceByName } from "@/lib/coach/policy";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import { catalogFoodNames, catalogNameMatches } from "@/lib/coach/food-names";
import { foodEvidenceFor } from "@/lib/coach/food-evidence";
import { textNames } from "@/lib/policy/allergens";
import { isPregnant } from "@/lib/policy/pregnancy-tuna";

/** True when this account sees no words of a reply before the food check has read them (`lib/server/coach-turn/checked-draft.ts`). */
export const draftsCheckedFor = (profile: ConstraintProfile, dietFlags: readonly string[] = []) =>
  dietFlags.length > 0 || (profile.profileRules?.items.length ?? 0) > 0
  || (profile.conditions ?? []).some((text) => text.trim() !== "")
  || isPregnant(profile.conditions, profile.profileIds)
  || (profile.custom_rules?.length ?? 0) > 0
  || profile.avoid_food_ref_ids.length > 0
  || profile.banned_categories.length > 0
  || profile.avoid_allergens.some((allergen) => allergen.trim() !== "");

export function draftNamesBlocked(text: string, profile: ConstraintProfile, evidence: EvidenceByName): boolean {
  if (text.trim() === "") return false;
  if (profile.avoid_allergens.some((a) => a.trim() !== "" && textNames(a, text))) return true;
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu) ?? [];
  return Object.keys(evidence).some((name) => {
    for (const length of new Set(catalogFoodNames(name).map((alias) => alias.split(/[\s,]+/).length))) {
      for (let at = 0; at + length <= words.length; at += 1) {
        const phrase = words.slice(at, at + length).join(" ");
        if (!catalogNameMatches(name, phrase)) continue;
        const found = foodEvidenceFor(evidence, phrase);
        if (found && checkItem({ ...found, name, grams: null }, profile, true).verdict === "blocked") return true;
      }
    }
    return false;
  });
}
