/** The list or the pantry in the app's own words, from what `get_shopping` returned. It answers when the food check holds back the
 *  model's reply: the check cannot tell a list that is read out from advice, and each marked food keeps its reason here. */
import { REPLY_CHECK_INCOMPLETE, type ReaskFailure } from "@/lib/coach/reask";
import { normalizeFoodText } from "@/lib/coach/reply-mentions";
import { reasonFragment } from "@/lib/policy/reason-words";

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

/** `held` are the foods that the check held back. One that it knows to break a rule is told with its reason, the others as not checked.
 *  A mark matches words only, so the text says so of a food without one. */
export function shoppingReport(read: unknown, message: string, held: readonly ReaskFailure[]): string | null {
  const ask = plain(message), { list, pantry = [], pantry_left_out } = (read ?? {}) as Read;
  if (!ASKS.test(ask)) return null;
  const buy = LIST.test(ask) ? list?.to_buy ?? [] : [], home = PANTRY.test(ask) ? pantry : [];
  const parts = [...(buy.length ? [`Still to buy: ${told(buy, list?.to_buy_left_out)}.`] : []), ...(home.length ? [`At home: ${told(home, pantry_left_out)}.`] : [])];
  if (!parts.length) return null;
  const shown = [...buy.slice(0, SHOWN), ...home.slice(0, SHOWN)], reasons = [...new Set(shown.flatMap((r) => r.rule_mark ?? []))];
  const unmarked = [...new Set(shown.filter((r) => !r.rule_mark).map((r) => r.item))];
  const found = held.filter((f) => f.reason !== REPLY_CHECK_INCOMPLETE && unmarked.some((item) => overlaps(item, f.name))), against = found.filter((f) => f.reason !== null && f.reason !== "unchecked_id");
  const broken = (item: string) => against.some((f) => plain(f.name) === plain(item)), left = unmarked.filter((item) => !broken(item));
  const unchecked = left.filter((item) => found.some((f) => overlaps(item, f.name)));
  return [...parts, ...reasons.slice(0, REASONS), ...(reasons.length > REASONS ? [`${reasons.length - REASONS} more have a mark on the list.`] : []),
    ...new Set(against.map((f) => `${f.name.charAt(0).toUpperCase()}${f.name.slice(1)} ${reasonFragment(f.reason)}`)),
    ...(unchecked.length ? [`I could not check ${joined(unchecked)} against your food rules.`] : []),
    ...(left.length > unchecked.length ? [`I only matched ${unchecked.length ? "the other" : "the"} names to your food rules, so a food without a note is not checked.`] : [])].join(" ");
}
function overlaps(item: string, name: string): boolean {
  const [a, b] = [plain(item), plain(name)];
  return !!a && !!b && (` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `));
}
