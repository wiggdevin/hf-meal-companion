/**
 * The foods of an allergy or a reaction that somebody tells of themselves, as names that the food rules can hold:
 * "I'm allergic to kiwi and mango" gives kiwi and mango. Pure. Each part of the sentence has to be the name of an
 * ingredient on the lists here and nothing else. For "avocado toast" there is no name, and the reply says where rules belong.
 */
import { foodRulesTold, tellsIllness } from "@/lib/coach/rule-told";
import { allergenKey, EVIDENCE_KEYS } from "@/lib/policy/allergens";
import { normalizeRuleText } from "@/lib/policy/custom-rules";
import { FOOD_GROUPS, provenDifferentFood } from "@/lib/policy/food-identity";
import { AROUND, rulesHold, type Held } from "@/lib/server/coach-turn/rules-held";

/** Ingredients that people react to and that have no food group of their own. */
const OTHERS = "mustard|lupin|cilantro|coriander|parsley|basil|oregano|thyme|rosemary|dill|cumin|cinnamon|paprika|ginger|vanilla|turmeric|saffron|nutmeg|cardamom|black pepper|pepper|chili|eggplant|aubergine|beet|beetroot|radish|leek|artichoke|okra|papaya|guava|lychee|persimmon|passion fruit|dragon fruit|jackfruit|melon|citrus|nightshade|legume|honey|yeast|cocoa|chocolate|gelatin|malt|sorghum|msg|sulfite|sulphite|poppy seed";
/** One word for two rules: a nut allergy can be about both, and each has its own Confirm. */
const SPECIAL: Readonly<Record<string, readonly string[]>> = {
  nut: ["tree-nut", "peanut"], "tree nut": ["tree-nut"], seafood: ["fish", "shellfish"], celiac: ["gluten"], coeliac: ["gluten"], "cherry tomato": ["tomato"],
  "goat cheese": ["cheese"], "goat milk": ["dairy"],
};
const NAMES = new Map<string, readonly string[]>([
  ...[...FOOD_GROUPS, OTHERS].join("|").split("|").filter((name) => name !== "water").map((name) => [normalizeRuleText(name), [allergenKey(name)]] as const),
  ...EVIDENCE_KEYS.map((key) => [normalizeRuleText(key), [key]] as const), ...Object.entries(SPECIAL),
]);
/** What a food is sold as: garlic powder is garlic, and peanut butter is peanut. "Raw" and "red" name no other food. */
const FORM = /^(?:butter|oil|milk|flour|powder|white|yolk|seed|protein|paste|juice|starch|syrup|meal)$/, LOOKS = /^(?:raw|fresh|whole|cow|ripe|cooked|red|green|yellow|white)$/;
/** Words of a name that also stand around one, so they end no name: "pine nuts", "raw apples". */
const IN_NAMES = new Set(["tree", "pine", "brazil", "cow", "cows", "raw", "fresh", "whole"]);
const TALK = new Set("every each time times sometimes often usually always lately recently childhood kid child birth life though although unfortunately sadly lol haha sorry kind kinds type types all certain some most many lots much bit well one ones thing things other another anything everything containing contains contain called namely including like especially e g eg ie etc".split(" "));
/** "Eggs are fine but shrimp gives me hives", "dairy bloats me so I drink oat milk": each half speaks for itself. */
const HALVES = / (?:(?:but|though|although|while|whereas|because|so|then|except|besides)(?= )|(?:and|or)(?= (?:i|we|my|it|love|like|want|need|eat|prefer|now|then) )) ?/;

function named(part: readonly string[]): readonly string[] {
  for (let words = part; words.length; words = words.slice(1)) {
    for (let end = words.length; end > 0 && words.slice(end).every((word) => FORM.test(word)); end -= 1) {
      const found = NAMES.get(words.slice(0, end).join(" "));
      if (found) return found;
    }
    if (!LOOKS.test(words[0])) return [];
  }
  return [];
}
function namesIn(clause: string): string[] {
  const parts: string[][] = [[]];
  for (const word of clause.split(" ")) {
    if (TALK.has(word) || (AROUND.has(word) && !IN_NAMES.has(word))) parts.push([]); else parts.at(-1)!.push(normalizeRuleText(word));
  }
  return parts.flatMap(named);
}
/** Of "I'm allergic to eggs, kiwi and nuts" the parts after the first comma are only foods. "I have kiwi, mango and nut allergies" starts with one. */
const onlyFoods = (rule: string): boolean => rule.replace(/^i have (?:an? )?/, "").split(" ").every((word) => /^(?:and|or|also|plus|too|as|well|to)$/.test(word) || !AROUND.has(word) || IN_NAMES.has(word));

/** "Allergies: kiwi, mango" on one line, and "My allergies:" with a food on each line below it. */
const HEAD = /\ball?erg(?:y|ies)\s*[:–—-]/i, HEAD_ABOVE = /\ball?erg(?:y|ies|ic(?: to)?)\s*[:–—-]?\s*$/im;

export function allergyNames(message: string): string[] {
  const rules = foodRulesTold(HEAD.test(message) ? message.replace(/,(?=\s*\S)/g, " and ") : message), above = HEAD_ABOVE.test(message);
  const found = rules.flatMap((rule, at) => {
    if (!tellsIllness(rule)) {
      // The rest of a list, before or after the word: "Kiwi, mango and garlic allergy", "allergic to eggs, kiwi and nuts".
      const back = rules.slice(0, at).findLastIndex(tellsIllness), next = rules.findIndex((one, i) => i > at && tellsIllness(one));
      const joined = (from: number, to: number) => rules.slice(from, to).every((one) => tellsIllness(one) || onlyFoods(one));
      return (back >= 0 && joined(back, at + 1)) || (next >= 0 && !AROUND.has(rules[next].split(" ")[0]) && joined(at, next)) || (above && joined(0, at + 1)) ? namesIn(rule) : [];
    }
    const names = rule.split(HALVES).filter(tellsIllness).flatMap(namesIn);
    return names.length ? names : namesIn(rule);
  });
  return [...new Set(found)].slice(0, 8);
}
/** The names that no rule of theirs holds yet. */
export const newAllergies = (message: string, held: Held): string[] => allergyNames(message).filter((name) => !rulesHold([`allergic to ${name.replace("-", " ")}`], held));
/** Can the food rules prove that chicken is free of this one? If not, nearly every food starts as "Not verified". */
export const provesOthers = (name: string): boolean => EVIDENCE_KEYS.includes(name) || provenDifferentFood(name, "Water");
