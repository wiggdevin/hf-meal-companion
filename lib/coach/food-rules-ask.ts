/** "What am I allergic to?": does the whole message ask what food rules are saved? Words only, no model. */
import { ASSISTANT_NAME } from "@/lib/brand";
import { tidy } from "@/lib/coach/reminder-time";

const HELLO = `^(?:(?:hey|hi|ok|okay|please|and|so|coach|${ASSISTANT_NAME}|(?:can|could|would|will) (?:you|i)|i (?:want|would like|'d like) to|i'd like to)[\\s,]+)*`;
const END = "(?: (?:list|now|right now|currently|at the moment|again|please|so far|exactly|do you (?:have|know)(?: saved| of)?|(?:did|have) you saved?|are saved|you have (?:saved|for me)|saved|for me|in (?:the|this) app))*[\\s?.!]*$";
const ALLERGY = "(?:food )?(?:allerg(?:y|ies|ens?)|intolerances?)";
const RULE = "(?:(?:food|diet|dietary|eating) (?:rules?|restrictions?|choices?|requirements?|needs?|limits?)|diet settings?)";
const SHOW = "(?:show|list|read|give|see|tell|check)(?: me)?(?: out)?(?: all)?(?: of)?";

const asksFor = (name: string, more: string) => new RegExp(`${HELLO}(?:`
  + `(?:what|which)(?:'s| is| are)(?: all)? my ${name}|(?:what|which) ${name}(?: (?:do i have|have i (?:got|saved|set)|did i (?:save|set|tell you)|am i on|do you have|are saved))|`
  + `${SHOW}(?: my| the)? ${name}|do i have (?:any |an? )?${name}|(?:what do you know about|do you know(?: about)?) my ${name}|my ${name}|${more})${END}`, "i");
const ALLERGIES = asksFor(`${ALLERGY}(?: and ${ALLERGY})?`, "(?:what|which)(?: foods?| things?)? am i (?:allergic|intolerant) to|(?:do you know )?what i(?:'m| am) (?:allergic|intolerant) to|am i allergic to (?:any(?:thing| foods?)?|something)");
const RULES = asksFor(`(?:${RULE}|${ALLERGY} (?:and|or) ${RULE}|${RULE} (?:and|or) ${ALLERGY})`,
  "(?:what|which)(?: foods?| things?)? (?:can'?t|cannot|can not|can|am|should) i (?:not )?(?:allowed to )?(?:eat|have)(?= *[?.!]*$)|(?:what|which)(?: foods?)? (?:are|is) off limits(?: for me)?");
/** The one that has to say "not": "what can I eat?" asks for ideas. */
const SAYS_NOT = /\b(?:can'?t|cannot|not|off limits)\b/i, EATING = /\b(?:can'?t|cannot|can not|can|am|should) i (?:not )?(?:allowed to )?(?:eat|have)[\s?.!]*$/i;

/** What the message asks for: the saved allergies first, or all rules. Null when it asks for anything else, or for more. */
export function foodRulesAsked(text: string): "allergies" | "rules" | null {
  const said = tidy(text);
  if (/\n/.test(said)) return null;
  if (ALLERGIES.test(said)) return "allergies";
  return RULES.test(said) && (!EATING.test(said) || SAYS_NOT.test(said)) ? "rules" : null;
}
