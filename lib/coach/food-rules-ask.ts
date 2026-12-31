/** "What am I allergic to?": does the whole message ask what food rules are saved? Words only, no model. */
import { ASSISTANT_NAME } from "@/lib/brand";
import { HELLO } from "@/lib/coach/food-list-ask";
import { tidy } from "@/lib/coach/reminder-time";

/** Each word can match in one way only: two ways for "do you have saved" doubled the time with every repeat of it. */
const END = `(?:[\\s,.!?]+(?:list|now|right now|currently|at the moment|again|please|pls|thanks|thank you|coach|${ASSISTANT_NAME}|so far|exactly|do you (?:have|know)(?: of| about)?|(?:did|have) you saved?|are saved|you have (?:saved|for me)|saved|for me|in (?:the|this) app))*[^\\p{L}\\p{N}]*$`;
const ALLERGY = "(?:food )?(?:allerg(?:y|ies|ens?)|intolerances?)";
const RULE = "(?:(?:food|diet|dietary|eating) (?:rules?|restrictions?|choices?|requirements?)|diet settings?)";
const SHOW = "(?:show|list|read|give|see|tell|check)(?: me)?(?: out)?(?: all)?(?: of)?";

const asksFor = (name: string, more: string) => new RegExp(`${HELLO}(?:`
  + `(?:what|which)(?:'?s| is| are)(?: all)? my ${name}|(?:what|which) ${name}(?: (?:do i have|have i (?:got|saved|set|told you(?: about)?)|did i (?:save|set|tell you(?: about)?)|am i on|do you (?:have|know)(?: about)?|are saved))|`
  + `${SHOW}(?: my| the)? ${name}|do i have (?:any |an? )?${name}|(?:what do you know about|do you (?:know|remember)(?: about)?) my ${name}|my ${name}|${more})${END}`, "iu");
const ALLERGIES = asksFor(`${ALLERGY}(?: and ${ALLERGY})?`, "(?:what|which)(?: foods?| things?)? am i (?:allergic|intolerant) to|(?:(?:do you (?:know|remember)|tell me|show me) )?what i(?:'?m| am) (?:allergic|intolerant) to|am i (?:allergic|intolerant) to (?:any(?:thing| foods?)?|something)");
const RULES = asksFor(`(?:${RULE}|${ALLERGY} (?:and|or) ${RULE}|${RULE} (?:and|or) ${ALLERGY})`,
  "(?:what|which)(?: foods?| things?)? (?:can'?t|cannot|can not|can|am) i (?:not )?(?:allowed to )?(?:eat|have)(?= *[?.!]*$)|(?:what|which)(?: foods?)? (?:are|is) off limits(?: for me)?");
/** The one that has to say "not": "what can I eat?" asks for ideas. "What should I not eat?" asks for advice, for example before a race. */
const SAYS_NOT = /\b(?:can'?t|cannot|not|off limits)\b/i, EATING = /\b(?:can'?t|cannot|can not|can|am) i (?:not )?(?:allowed to )?(?:eat|have)[\s?.!]*$/i;

/** What the message asks for: the saved allergies first, or all rules. Null when it asks for anything else, or for more. */
export function foodRulesAsked(text: string): "allergies" | "rules" | null {
  const said = tidy(text).replace(/["“”*]/g, "");
  if (/\n/.test(said)) return null;
  if (ALLERGIES.test(said)) return "allergies";
  return RULES.test(said) && (!EATING.test(said) || SAYS_NOT.test(said)) ? "rules" : null;
}
