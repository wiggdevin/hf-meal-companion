"use client";
/** Saves what somebody leaves out by choice: "No pork" and "No beef" are diet choices, and the others go with the allergens. */
import { addAllergens } from "@/lib/constraints-client";
import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import { loadDiet, saveDiet } from "@/lib/foods/diet-client";
import { INGREDIENT_FACET, NAMED_ALLERGEN_FACET } from "@/lib/policy/profiles/confirm-item";
import type { PreferenceFlag } from "@/lib/profile/onboarding-state";

const FLAGS: Readonly<Record<string, PreferenceFlag>> = { pork: "no_pork", beef: "no_beef" };

export async function leaveOut(facets: readonly string[], account: AccountHandle): Promise<void> {
  const under = (head: string) => facets.filter((facet) => facet.startsWith(head)).map((facet) => facet.slice(head.length));
  const flags: (PreferenceFlag | undefined)[] = under(INGREDIENT_FACET).map((name) => FLAGS[name]), known = flags.filter((flag): flag is PreferenceFlag => flag !== undefined), allergens = under(NAMED_ALLERGEN_FACET);
  if (!facets.length || known.length + allergens.length !== facets.length) throw new Error("Unknown food rule.");
  if (known.length) {
    const diet = await loadDiet(account), has = (diet.dietPrefs?.flags ?? []) as PreferenceFlag[], missing = known.filter((flag) => !has.includes(flag));
    assertCurrent(account);
    // A saved list that this version cannot read in full would lose what it does not know.
    if (diet.unreadable) throw new Error("Could not read the diet choices.");
    if (missing.length) await saveDiet([...has, ...missing], diet.rev);
  }
  assertCurrent(account);
  if (allergens.length) await addAllergens(allergens, { account });
}
