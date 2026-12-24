/** The list or the pantry in the app's own words, from what `get_shopping` returned. It answers when the food check holds back the
 *  model's reply: the check cannot tell a list that is read out from advice, and each marked food keeps its reason here. */
type Row = { item: string; buy_grams?: number; grams?: number; may_be_used_up?: boolean; rule_mark?: string };
type Read = { list?: { to_buy?: Row[]; to_buy_left_out?: number; ticked_off?: Row[] } | null; pantry?: Row[]; pantry_left_out?: number };

const SHOWN = 30, REASONS = 5;
const LIST = /\b(?:list|groceries|(?:left|still|need|have|got) to (?:buy|get))\b/i, PANTRY = /\b(?:pantry|fridge|freezer|cupboard|at home|in the house)\b/i;
/** A question about what to make or buy, or an ask to change the list, is not one about what is on it. */
const OTHER = /\b(?:should|add|remove|put|take|tick|swap|change|make|cook|bake|recipes?|meals?|eat|dinner|lunch|breakfast|snacks?|ideas?|instead)\b/i;

const joined = (words: string[]) => words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
function told(rows: Row[], leftOut = 0): string {
  const more = rows.length - Math.min(rows.length, SHOWN) + leftOut;
  const names = rows.slice(0, SHOWN).map((r) => { const g = r.buy_grams ?? r.grams; return g ? `${r.item} (${g.toLocaleString("en-US")} g)` : r.item; });
  return joined(more ? [...names, `${more} more`] : names);
}

export function shoppingReport(read: unknown, message: string): string | null {
  const { list, pantry = [], pantry_left_out } = (read ?? {}) as Read, asksPantry = PANTRY.test(message), asksList = LIST.test(message);
  if (OTHER.test(message) || !(asksList || asksPantry)) return null;
  const buy = asksList ? list?.to_buy ?? [] : [], home = asksPantry ? pantry : [];
  const parts = [...(buy.length ? [`Still to buy: ${told(buy, list?.to_buy_left_out)}.`] : []), ...(home.length ? [`At home: ${told(home, pantry_left_out)}.`] : [])];
  if (!parts.length) return null;
  const reasons = [...new Set([...buy.slice(0, SHOWN), ...home.slice(0, SHOWN)].flatMap((r) => r.rule_mark ?? []))];
  return [...parts, ...reasons.slice(0, REASONS), ...(reasons.length > REASONS ? [`${reasons.length - REASONS} more have a mark on the list.`] : [])].join(" ");
}
