/** The list or the pantry in the app's own words, from what `get_shopping` returned. It answers when the food check holds back the
 *  model's reply: the check cannot tell a list that is read out from advice, and each marked food keeps its reason here. */
import { normalizeFoodText } from "@/lib/coach/reply-mentions";

type Row = { item: string; buy_grams?: number; grams?: number; may_be_used_up?: boolean; rule_mark?: string };
type Read = { list?: { to_buy?: Row[]; to_buy_left_out?: number; ticked_off?: Row[] } | null; pantry?: Row[]; pantry_left_out?: number };

const SHOWN = 30, REASONS = 5;
const LIST = /\b(?:list|groceries|to (?:buy|get))\b/, PANTRY = /\b(?:pantry|fridge|freezer|cupboards?|home|house)\b/;
const THING = "(?:(?:my|our|the|this weeks|todays) )?(?:(?:shopping|grocery|food) )?(?:list|groceries|pantry|fridge|freezer|cupboards?)", PLACE = `(?:${THING}|home|(?:my|the|our) house)`;
/** The questions that only ask what is on it. Any other one ("which of them is peanut free?") would take the list for its answer. */
const ASKS = new RegExp(`^(?:(?:hey|hi|ok|okay|so|and|please|just|can you|could you) )*(?:${[
  THING,
  `(?:read|show|tell|give|list)(?: me)?(?: out)?(?: (?:what is|whats|everything)(?: (?:left|still))?(?: on| in| at)?)? ${PLACE}(?: out)?(?: to me)?`,
  `(?:what is|whats)(?: (?:left|still|else))? (?:on|in|at) ${PLACE}`,
  `what(?: food| else)? (?:do (?:i|we)(?: still)? have|have (?:i|we)(?: still)? got)(?: left)? (?:on|in|at) ${PLACE}`,
  "(?:what(?: else)? (?:do (?:i|we)(?: still)? (?:need|have)|have (?:i|we)(?: still)? got)|(?:what is|whats)(?: still)?(?: left)?) to (?:buy|get)(?: this week| today)?",
].join("|")})(?: (?:please|now|right now|again|thanks|thank you))*$`);
const plain = (text: string) => normalizeFoodText(text.replace(/['’]/g, "").replace(/-/g, " "));

const joined = (words: string[]) => words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
function told(rows: Row[], leftOut = 0): string {
  const more = rows.length - Math.min(rows.length, SHOWN) + leftOut;
  const names = rows.slice(0, SHOWN).map((r) => { const g = r.buy_grams ?? r.grams; return g ? `${r.item} (${g.toLocaleString("en-US")} g)` : r.item; });
  return joined(more ? [...names, `${more} more`] : names);
}

/** `held` are the foods that the check held back, null when it did not finish. A mark matches words only, so the text says so of a food without one. */
export function shoppingReport(read: unknown, message: string, held: readonly string[] | null): string | null {
  const ask = plain(message), { list, pantry = [], pantry_left_out } = (read ?? {}) as Read;
  if (!ASKS.test(ask)) return null;
  const buy = LIST.test(ask) ? list?.to_buy ?? [] : [], home = PANTRY.test(ask) ? pantry : [];
  const parts = [...(buy.length ? [`Still to buy: ${told(buy, list?.to_buy_left_out)}.`] : []), ...(home.length ? [`At home: ${told(home, pantry_left_out)}.`] : [])];
  if (!parts.length) return null;
  const shown = [...buy.slice(0, SHOWN), ...home.slice(0, SHOWN)], reasons = [...new Set(shown.flatMap((r) => r.rule_mark ?? []))];
  const unmarked = [...new Set(shown.filter((r) => !r.rule_mark).map((r) => r.item))];
  const unchecked = unmarked.filter((item) => held?.some((name) => sameFood(plain(item), plain(name))));
  return [...parts, ...reasons.slice(0, REASONS), ...(reasons.length > REASONS ? [`${reasons.length - REASONS} more have a mark on the list.`] : []),
    ...(unchecked.length ? [`I could not check ${joined(unchecked)} against your food rules.`] : []),
    ...(unmarked.length > unchecked.length ? [`I only matched ${unchecked.length ? "the other" : "the"} names to your food rules, so a food without a note is not checked.`] : [])].join(" ");
}
const sameFood = (a: string, b: string) => !!a && !!b && (` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `));
