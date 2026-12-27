import type { CoachAction } from "@/lib/coach/actions";
import { isFoodOfEntry } from "@/lib/coach/food-evidence";
import { catalogNameMatches } from "@/lib/coach/food-names";
import { asksToLog, namedIn, namesFood, type LogAction } from "@/lib/coach/own-food";
import type { LoggedConfirmationItem } from "@/lib/coach/log-confirmation";
import type { EvidenceByName } from "@/lib/coach/policy";

/**
 * "I'm about to have some overnight oats. Could you log that for me?" names the dish, and the log holds what goes into it. A log with a food
 * that they did not name is theirs only as a part of that dish, and an amount in grams that they gave has to be in it, or be all of it.
 */
function askedFor(request: string, named: string, { title, items }: LogAction, evidence: EvidenceByName): boolean {
  const theirs = (i: LogAction["items"][number]) => [i.name, ...Object.keys(evidence).filter((n) => isFoodOfEntry(evidence[n], i.foodRefId) && catalogNameMatches(n, i.name))]
    .some((name) => namesFood(named, name));
  const dish = title !== undefined && !items.some((i) => catalogNameMatches(i.name, title)) && namesFood(named, title), all = items.reduce((sum, i) => sum + i.grams, 0);
  const grams = [...request.matchAll(/(\d+(?:\.\d+)?)\s*(?:g|grams?)\b/gi)].map(([, said]) => Number(said));
  return (dish || items.every(theirs)) && grams.every((said) => said === all || items.some((i) => i.grams === said));
}

/** The logs of an answer that they asked for in so many words. These stay when the rest of the answer does not pass the food rules. */
export function retainRequestedLogs(
  request: string, actions: readonly CoachAction[], items: readonly LoggedConfirmationItem[], evidence: EvidenceByName, earlier?: readonly string[],
): LogAction[] {
  if (!asksToLog(request)) return [];
  const named = namedIn(request, earlier);
  const held = (a: LogAction) => a.items.length > 0 && a.items.every((i) => i.foodRefId && i.grams > 0
    && items.some((h) => h.foodRefId === i.foodRefId && h.name === i.name && h.grams === i.grams && h.slot === a.slot && h.at === a.at));
  return actions.filter((a): a is LogAction => a.kind === "log_meal" && held(a) && askedFor(request, named, a, evidence));
}
