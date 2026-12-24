/** Deterministic evaluator for confirmed profile "never" rules (no Jev facet reads). */
import { allergenKey, textNames } from "@/lib/policy/allergens";
import { FACETS, NEW_FACETS, type Facet, type NewFacet } from "@/lib/foods/facet-vocabulary";
import type { FacetOutcome } from "@/lib/policy/facet-rules";
import type { NutrientCode } from "@/lib/nutrients/codes";
import { dietFacetOutcome, nameAndLabel, type DietEvidence } from "@/lib/policy/diet-evidence";
import { evaluateNewFacet } from "@/lib/policy/profiles/new-facets";
import { isActiveHardRule, type RuleItem } from "@/lib/policy/profiles/types";

const FACET_SET = new Set<string>(FACETS);
const NEW_FACET_SET = new Set<string>(NEW_FACETS);
const ALLERGEN_PREFIX = "contains_allergen:";
const FOOD_NAMED_PREFIX = "food_named:";
const INGREDIENT_PREFIX = "contains_ingredient:";
export type ProfileFacetEvidence = DietEvidence & {
  ingredientsText?: string | null; foodName?: string | null;
  nutrientsPerServing?: Readonly<Partial<Record<NutrientCode, number>>>;
};
const escapeWord = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const namesFood = (name: string, text: string | null | undefined): boolean => {
  const key = name.trim().toLowerCase();
  return key !== "" && !!text && new RegExp(`(^|[^a-z])${escapeWord(key)}([^a-z]|$)`).test(text.toLowerCase());
};

export function ingredientTerms(description: string): string[] {
  const text = description.toLowerCase()
    .replace(/\(\s*(?:including|incl\.?|e\.g\.?|such as)\b[^)]*\)/g, " ")
    .replace(/\b(?:other than|except(?: for)?|excluding|but not)\b[^(),]*/g, " ")
    .replace(/[()]/g, ",");
  return [...new Set(text.split(/,|\/|;|\bor\b|\band\b/)
    .map((t) => t.replace(/^\s*(?:(?:any|all|added|other)\s+)+/, "").trim())
    .filter((t) => t.length > 1 && /[a-z]/.test(t)))];
}
const namesIngredient = (term: string, text: string) =>
  [...new Set([term, `${term}s`, `${term}es`, term.replace(/(?:es|s)$/, "")])]
    .some((form) => form.length > 1 && namesFood(form, text));
export function profileFacetOutcome(facet: string, evidence: ProfileFacetEvidence): FacetOutcome {
  if (FACET_SET.has(facet)) return dietFacetOutcome(facet as Facet, evidence);
  const text = [evidence.foodName, evidence.ingredientsText].filter(Boolean).join(" ");
  if (NEW_FACET_SET.has(facet)) {
    const [asOne, apart] = nameAndLabel(evidence).map((text) => evaluateNewFacet(facet as NewFacet, { text, nutrientsPerServing: evidence.nutrientsPerServing }));
    if (apart !== "present" || asOne === "present") return asOne;
    return asOne === "absent" ? "unknown" : "present"; // a phrase that only the two form together ("canned" + "tuna") clears nothing
  }
  if (facet.startsWith(ALLERGEN_PREFIX)) return textNames(allergenKey(facet.slice(ALLERGEN_PREFIX.length)), evidence.ingredientsText) ? "present" : "unknown";
  if (facet.startsWith(FOOD_NAMED_PREFIX)) return namesFood(facet.slice(FOOD_NAMED_PREFIX.length), text) ? "present" : "unknown";
  if (facet.startsWith(INGREDIENT_PREFIX)) {
    return ingredientTerms(facet.slice(INGREDIENT_PREFIX.length)).some((t) => namesIngredient(t, text)) ? "present" : "unknown";
  }
  return "unknown";
}
export type ProfileRuleSet = { items: readonly RuleItem[]; asOf: Date };
export type ProfilePolicyMark = { facet: string; source: "profile"; outcome: FacetOutcome };

export function activeConfirmedHardMarks(ruleSet: ProfileRuleSet | undefined, evidence: ProfileFacetEvidence): ProfilePolicyMark[] {
  const marks: ProfilePolicyMark[] = [];
  for (const rule of ruleSet?.items ?? []) {
    if (!isActiveHardRule(rule, ruleSet!.asOf)) continue;
    const outcome = profileFacetOutcome(rule.facet, evidence);
    if (outcome !== "absent") marks.push({ facet: rule.facet, source: "profile", outcome });
  }
  return marks;
}
