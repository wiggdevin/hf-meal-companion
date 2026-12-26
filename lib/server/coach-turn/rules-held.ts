/** Do this person's food rules hold already what the message says: "I'm vegan, what can I eat?", "I'm allergic to eggs". Then the reply needs no word about the food rules. */
import { detectProfileCandidates } from "@/lib/coach/profile-detect";
import { lexiconMentions } from "@/lib/coach/reply-mentions";
import { allergenKey, namedAllergenHints } from "@/lib/policy/allergens";
import type { ProfileInstance } from "@/lib/policy/profiles/types";
import { mentionsSymptom } from "@/lib/profile/taste-safety";

const all = <T,>(list: readonly T[], has: (one: T) => boolean) => list.length > 0 && list.every(has);

export function rulesHold(text: string, instances: readonly Pick<ProfileInstance, "profileId">[], allergens: readonly string[]): boolean {
  const ids = detectProfileCandidates(text), foods = lexiconMentions(text), held = new Set(allergens.map(allergenKey));
  if (all(foods, (food) => namedAllergenHints(food, allergens).some((a) => held.has(a)))) return true;
  // "I'm vegan and allergic to kiwi": the diet is known, and the allergy is not.
  const bad = /all?erg(?!en)|intoleran/i.test(text) || mentionsSymptom(text);
  return all(ids, (id) => (!bad || id.startsWith("allergy_")) && instances.some((i) => i.profileId === id)) && (!bad || ids.length >= foods.length);
}
