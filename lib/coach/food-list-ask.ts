/** "What's on my Avoid list?": does the whole message ask to see the Avoid list or the Favored list? Words only, no model. */
import { ASSISTANT_NAME } from "@/lib/brand";
import { tidy } from "@/lib/coach/reminder-time";

export type FoodListName = "avoid" | "eats";
const FOODS = "(?:foods?|things?|items?|ones)";
/** The name of the list, and the word for what the person does with the foods on it. */
const LISTS: Record<FoodListName, { name: string; does: string }> = {
  avoid: { name: `avoid(?:ed|ance)?(?: ${FOODS})?`, does: "(?:avoid(?:ing|ed)?|put on avoid)" },
  eats: { name: `(?:favou?red|favou?rites?|eats)(?: ${FOODS})?`, does: "(?:favou?r(?:ing|ed)?|marked? as (?:a )?favou?rites?)" },
};
const HELLO = `^(?:(?:hey|hi|ok|okay|please|and|so|coach|${ASSISTANT_NAME}|(?:can|could|would|will) (?:you|i)|i (?:want|would like|'d like) to|i'd like to)[\\s,]+)*`;
const END = "(?: (?:list|lists|now|right now|currently|at the moment|again|please|so far|these days))*[\\s?.!]*$";
const SHOW = "(?:show|list|read|give|see|tell|open|check)(?: me)?(?: out)?(?: what(?:'s| is| are))?(?: all)?(?: of)?";
const THERE = "(?:do i have|have i (?:put|got)|did i put|are(?: there)?|is(?: there)?)";

const asksFor = (name: string, does: string) => new RegExp(`${HELLO}(?:`
  + `(?:what|which|how many)(?: all)?(?:'s| ${FOODS})?(?: ${THERE})?(?: ${FOODS})? (?:on|in) (?:my|the) ${name}|`
  + `what(?:'s| is| are)(?: all)? (?:my|the) (?:${FOODS} (?:on|in) my )?${name}|`
  + `${SHOW}(?: (?:my|the|${FOODS}))?(?: ${FOODS})?(?: (?:on|in) my)? ${name}|`
  + `(?:what|which)(?: ${FOODS})? (?:do|am|have|did) i(?: currently| always)? ${does}|`
  + `(?:(?:what are|${SHOW})(?: my| the)? )${FOODS}(?: that)? i(?: am|'m| have)? ${does}|`
  + `my ${name}|${name} list)${END}`, "i");
const AVOID = asksFor(LISTS.avoid.name, LISTS.avoid.does), EATS = asksFor(LISTS.eats.name, LISTS.eats.does);
const BOTH = asksFor(`(?:${LISTS.avoid.name}(?: list)? and(?: my)? ${LISTS.eats.name}|${LISTS.eats.name}(?: list)? and(?: my)? ${LISTS.avoid.name}|food)`, "(?:avoid and favou?r|favou?r and avoid)");

/** The lists that the message asks for. Empty when it asks for anything else, or for more than the lists. */
export function foodListsAsked(text: string): FoodListName[] {
  const said = tidy(text);
  if (/\n/.test(said)) return [];
  if (AVOID.test(said)) return ["avoid"];
  if (EATS.test(said)) return ["eats"];
  return BOTH.test(said) && /\blists\b|\band\b/i.test(said) ? ["avoid", "eats"] : [];
}
