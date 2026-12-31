/**
 * The foods that somebody leaves out with no illness behind it, "I don't eat pork", as names for one card. Pure. Only the food
 * groups here: a rule holds each of them in every dish, and "No pork" also holds bacon. Any other food goes on the Avoid list
 * (lib/profile/local-avoid-command.ts). It has to be a plain "never": "I don't eat eggs today" and "no pork, but bacon is fine" give none.
 */
import { foodRulesTold, tellsIllness } from "@/lib/coach/rule-told";
import { ownWords } from "@/lib/server/coach-turn/allergy-names";
import { rulesHold, type Held } from "@/lib/server/coach-turn/rules-held";

const GROUPS: Readonly<Record<string, readonly string[]>> = {
  pork: ["pork"], beef: ["beef"], egg: ["egg"], eggs: ["egg"], fish: ["fish"], shellfish: ["shellfish"], seafood: ["fish", "shellfish"],
  dairy: ["dairy"], soy: ["soy"], soya: ["soy"], peanut: ["peanut"], peanuts: ["peanut"], nuts: ["tree-nut", "peanut"], "tree nuts": ["tree-nut"],
  sesame: ["sesame"], wheat: ["wheat"], gluten: ["gluten"],
};
const STARTS = new RegExp("^(?:(?:i|we) (?:(?:really|just|simply|also|still|personally) )*(?:(?:dont|never|no longer) (?:ever )?(?:eat|have|touch)|cant (?:eat|have)|avoid|quit(?: eating)?|stopped eating|gave up|cut out)"
  + "|(?:i|we) (?:am|are) (?:off|avoiding|not eating|no longer eating)|(?:i|we) have (?:given up|cut out|quit|stopped eating)|(?:and|or|nor|also)|no) ");
const WHY = / (?:because|since|so|but|and (?=(?:i|we|my)\b))\b.*$/;
const ENDS = / (?:for me|at all|any ?more|ever|either|too|please|now|(?:last|this) (?:week|month|year)|(?:\w+ )?(?:weeks|months|years?) ago|for (?:religious|ethical|health|medical|personal|moral) reasons)$/;
/** Not always, or not all of it. The food behind the exception would go too, so no card guesses. */
const AT_TIMES = /\b(?:today|tonight|yet|left|until|unless|except|besides|apart from|other than|sometimes|often|usually|mostly|weekdays?|weekends?|r[au]n out)\b/;
const A_PART = "(?:bacon|ham|prosciutto|sausages?|salami|pepperoni|ribs|veal|steaks?|burgers?|(?:egg )?(?:whites?|yolks?)|baked|cooked|salmon|tuna|cod|sardines?|shrimps?|prawns?|crabs?|cheese|butter|ghee|milk|yogh?urts?|whey|cream|almonds?|cashews?|walnuts?|tofu|soy sauce|sourdough|oats)";
const BUT_THIS = new RegExp(`\\b(?:but|though|only|just)\\b.*\\b${A_PART}\\b|\\b${A_PART} (?:is|are) (?:\\w+ )?(?:fine|ok|okay|good|great|alright|allowed)\\b`, "i");

function namesOf(rule: string, open: boolean): string[] | null {
  if (AT_TIMES.test(rule)) return null;
  let words = rule.replace(WHY, "");
  while (ENDS.test(words)) words = words.replace(ENDS, "");
  const list = words.replace(STARTS, "");
  if (list === words && !open) return null;
  const foods = list.split(/ (?:and|or|nor) /).map((one) => one.replace(/^(?:(?:any|no|also) )+/, "").replace(/ products?$/, ""));
  // A longer part is talk and no food: "I eat chicken and fish".
  return foods.every((one) => GROUPS[one] || (one.split(" ").length < 3 && !/\b(?:i|we|eat|love|like|want|is|are)\b/.test(one))) ? foods.flatMap((one) => GROUPS[one] ?? []) : null;
}
/** The names on the card: "I don't eat eggs or fish" gives egg and fish. */
export function leavesOut(message: string): string[] {
  const text = ownWords(message);
  if (BUT_THIS.test(text)) return [];
  let open = false;
  return [...new Set(foodRulesTold(text).slice(0, 40).flatMap((rule) => {
    const names = tellsIllness(rule) ? null : namesOf(rule, open);
    open = names !== null;
    return names ?? [];
  }))];
}
/** The ones that no rule of theirs holds yet: a vegan needs no card for eggs. */
export const newLeavesOut = (message: string, held: Held): string[] => leavesOut(message).filter((name) => !rulesHold([`i dont eat ${name.replace("-", " ")}`], held));
