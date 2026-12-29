import type { CoachAction } from "@/lib/coach/actions";
import { isFoodOfEntry } from "@/lib/coach/food-evidence";
import { catalogNameMatches } from "@/lib/coach/food-names";
import { asksToLog, namedIn, namesFood, type LogAction } from "@/lib/coach/own-food";
import type { LoggedConfirmationItem } from "@/lib/coach/log-confirmation";
import type { EvidenceByName } from "@/lib/coach/policy";

/** "Not eggs", "leave the eggs out", "the eggs I did not eat", "don't add it": words that take something back, wherever they stand. */
const DENIED = /\b(?:not|no|never|without|minus|except|skip\w*|hold|instead|rather|forg[eo]t\w*|passed on|pass on|leave|left|drop\w*|remove\w*|exclude\w*|omit\w*|neither|nor|none|nothing|dont|didnt|doesnt|havent|wasnt|isnt|cant|wont)\b|n't\b/i;
const DOUBT = /(?:\bnot|n't) (?:sure|certain|know|forget)\b|\bno idea\b/gi;

/** An amount belongs to the food right behind it: "150 g rice", else to the one before it: "rice 150 g". Else it is the whole dish. */
function amountsFit(request: string, items: LogAction["items"], namedBy: (text: string) => LogAction["items"]): boolean {
  const all = items.reduce((sum, i) => sum + i.grams, 0);
  let from = 0;
  // An amount in another unit cannot be compared with grams.
  if (/\d\s*(?:kg|kilos?|oz|ounces?|lbs?|pounds?|ml|l)\b/i.test(request)) return false;
  return [...request.matchAll(/(\d+(?:[.,]\d+)*)\s*(?:g|gr|gm|gms|grs|grams?|grammes?)\b/gi)].every((match) => {
    const before = request.slice(from, match.index), said = Number(match[1].replace(/,(?=\d{3}\b)/g, "").replace(",", "."));
    from = match.index + match[0].length;
    const after = request.slice(from).split(/[.,;:!?()\d\n]|\b(?:and|with|plus)\b/i)[0];
    let of = namedBy(after);
    if (!of.length && /^\s*(?:$|(?:for|at|as|to|in|on)\b)/i.test(after)) of = namedBy(before.split(/[,;.!?\n]|\b(?:and|with|plus)\b/i).filter((part) => /[a-z]/i.test(part)).at(-1) ?? "");
    return of.length ? of.some((i) => i.grams === said) : said === all || items.some((i) => i.grams === said);
  });
}

/**
 * "I'm about to have some overnight oats. Could you log that for me?" names the dish, and the log holds what goes into it. A log with a food
 * that they did not name is theirs only as a part of that dish, and an amount in grams that they gave has to be in it, or be all of it. A log
 * is not theirs when their words take anything back.
 */
function askedFor(request: string, named: string, earlier: readonly string[], { title, items }: LogAction, evidence: EvidenceByName): boolean {
  const isIn = (text: string) => (i: LogAction["items"][number]) => [i.name, ...Object.keys(evidence).filter((n) => isFoodOfEntry(evidence[n], i.foodRefId) && catalogNameMatches(n, i.name))]
    .some((name) => namesFood(text, name));
  const dish = title !== undefined && !items.some((i) => catalogNameMatches(i.name, title)) && namesFood(named, title);
  const referred = /\b(?:it|that|this|them|those|these|yes)\b/i.test(request) ? earlier.slice(-3) : [];
  const denied = DENIED.test([request, ...referred].join("\n").replace(/\u2019/g, "'").replace(DOUBT, ""));
  return !denied && (dish || items.every(isIn(named))) && amountsFit(request, items, (text) => items.filter(isIn(text)))
    && amountsFit(named, items, (text) => items.filter(isIn(text)));
}

/** The logs of an answer that they asked for in so many words. These stay when the rest of the answer does not pass the food rules. */
export function retainRequestedLogs(
  request: string, actions: readonly CoachAction[], items: readonly LoggedConfirmationItem[], evidence: EvidenceByName, earlier?: readonly string[],
): LogAction[] {
  if (!asksToLog(request)) return [];
  const named = namedIn(request, earlier);
  const held = (a: LogAction) => a.items.length > 0 && a.items.every((i) => i.foodRefId && i.grams > 0
    && items.some((h) => h.foodRefId === i.foodRefId && h.name === i.name && h.grams === i.grams && h.slot === a.slot && h.at === a.at));
  return actions.filter((a): a is LogAction => a.kind === "log_meal" && held(a) && askedFor(request, named, earlier ?? [], a, evidence));
}
