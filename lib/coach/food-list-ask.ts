/** "What's on my Avoid list?": does the whole message ask to see the Avoid list or the Favored list? Words only, no model. */
import { ASSISTANT_NAME } from "@/lib/brand";
import { tidy } from "@/lib/coach/reminder-time";

export type FoodListName = "avoid" | "eats";
const FOODS = "(?:foods?|things?|items?|ones|everything)";
/** The name of the list, and the word for what the person does with the foods on it. */
const LISTS: Record<FoodListName, { name: string; does: string; alone: string }> = {
  avoid: { name: `avoid(?:s|ed|ance)?(?: ${FOODS})?`, does: "(?:avoid(?:ing|ed)?|put on avoid)", alone: "avoid(?:s|ed)?" },
  // "My favorite!" is what they say to an idea, and "my favorites" can be the answer to a question of the coach.
  eats: { name: `(?:favou?red|favou?rites|favou?rite(?= (?:list|${FOODS}))|eats)(?: ${FOODS})?`, does: "(?:favou?r(?:ing|ed)?|marked? as (?:a )?favou?rites?)", alone: "(?:favou?red|favou?rites?|eats) lists?" },
};
/** What can stand before the question. */
export const HELLO = `^(?:(?:hey|hi|hello|good (?:morning|afternoon|evening)|thanks|thank you|ok|okay|please|pls|and|so|coach|${ASSISTANT_NAME}|(?:can|could|would|will) (?:you|u|i)|i (?:want|would like|'d like) to|i'd like to|do you know|let me|remind me)[\\s,.!]+)*`;
const END = `(?:[\\s,.!?]+(?:lists?|now|right now|currently|at the moment|again|please|pls|so far|these days|thanks|thank you|coach|${ASSISTANT_NAME}|out loud|to me))*[^\\p{L}\\p{N}]*$`;
const SHOW = "(?:show|list|read|give|see|view|tell|open|check)(?: me)?(?: out)?(?: what(?:'?s| is| are))?(?: all)?(?: of)?";
const THERE = "(?:do i have|have i (?:put|got)|did i put|are(?: there)?|is(?: there)?)";

const asksFor = (name: string, does: string, alone: string) => new RegExp(`${HELLO}(?:`
  + `(?:what|which|how many)(?: all)?(?:'?s| ${FOODS})?(?: ${THERE})?(?: currently)?(?: ${FOODS})? (?:on|in)(?: my| the)? ${name}|`
  + `(?:(?:do i have|have i (?:put|got)|is there) )?anything (?:on|in) (?:my|the) ${name}|`
  + `(?:what|which) ${FOODS} are(?: marked(?: as)?| my)? ${name}|`
  + `what(?:'?s| is| are)(?: all)? (?:my|the) (?:${FOODS} (?:on|in) my )?${name}|`
  + `${SHOW}(?: (?:my|the|${FOODS}))?(?: ${FOODS})?(?: (?:on|in) my)? ${name}|`
  + `(?:what|which)(?: ${FOODS})? (?:do|am|have|did) i(?: currently| always)? ${does}|`
  + `(?:(?:what are|${SHOW})(?: my| the)? )${FOODS}(?: that)? i(?: am|'m| have)? ${does}|`
  + `(?:${SHOW} )?what(?: ${FOODS})? i(?: am|'m| have)? ${does}|`
  + `my ${alone}|${name} list)${END}`, "iu");
const AVOID = asksFor(LISTS.avoid.name, LISTS.avoid.does, `${LISTS.avoid.alone}(?: ${FOODS})?`), EATS = asksFor(LISTS.eats.name, LISTS.eats.does, LISTS.eats.alone);
const AND = `(?:${LISTS.avoid.name}(?: list)? and(?: my)? ${LISTS.eats.name}|${LISTS.eats.name}(?: list)? and(?: my)? ${LISTS.avoid.name}|food(?= lists))`;
const BOTH = asksFor(AND, "(?:avoid and favou?r|favou?r and avoid)", AND);

/** The lists that the message asks for. Empty when it asks for anything else, or for more than the lists. */
export function foodListsAsked(text: string): FoodListName[] {
  const said = tidy(text).replace(/["“”*]/g, "").replace(/-(?=lists?\b)/gi, " ");
  if (/\n/.test(said)) return [];
  if (AVOID.test(said)) return ["avoid"];
  if (EATS.test(said)) return ["eats"];
  return BOTH.test(said) ? ["avoid", "eats"] : [];
}
