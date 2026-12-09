/**
 * When an account's custom ingredient rule ("cilantro", "nightshade", "casein") is cleared for a
 * food (audit AI-8). Fail closed: only the complete, verbatim printed ingredient list clears it,
 * and only when that list names nothing the rule covers. The rule's own words are matched before
 * this runs (lib/policy/custom-rules.ts); this adds the built-in allergen the rule names ("casein"
 * is dairy, so "milk" counts), a group's members ("nightshade" covers "potato") and the collective
 * words a label may use for any ingredient ("spices", "natural flavor"). A whole food, a name, or
 * text that is not known to be the printed label never clears a custom rule. Pure. No I/O.
 */
import { allergenKey, looksLikeCompleteList, textNames } from "@/lib/policy/allergens";
import { isBuiltInAllergen } from "@/lib/policy/allergen-rules";
import { normalizeRuleText, type CustomRule } from "@/lib/policy/custom-rules";

/** Rules that name a group of foods, with their members in singular form. */
const RULE_MEMBERS: Readonly<Record<string, readonly string[]>> = {
  nightshade: ["potato", "tomato", "tomatillo", "eggplant", "aubergine", "pepper", "paprika",
    "chili", "chile", "chilli", "cayenne", "pimento", "pimiento", "capsicum", "goji"],
  "red meat": ["beef", "veal", "pork", "ham", "bacon", "lamb", "mutton", "goat", "venison", "bison"],
};

/** Label words that may stand for an ingredient the label does not name. */
const COLLECTIVE_WORDS = ["spice", "seasoning", "flavor", "flavour", "flavoring", "flavouring", "herb"];

export function ingredientRuleCleared(
  rule: CustomRule, text: string | null | undefined, isLabelText: boolean | undefined,
): boolean {
  if (isLabelText !== true || !looksLikeCompleteList(text)) return false;
  const key = allergenKey(rule.text);
  if (isBuiltInAllergen(key) && textNames(key, text)) return false;
  const words = ` ${normalizeRuleText(text ?? "")} `;
  return ![...(RULE_MEMBERS[normalizeRuleText(rule.text)] ?? []), ...COLLECTIVE_WORDS]
    .some((member) => words.includes(` ${member} `));
}
