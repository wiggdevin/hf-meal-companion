import type { CoachAction, CoachActionInput } from "@/lib/coach/actions";
import { catalogFoodNames, foodNameKey, spellings } from "@/lib/coach/food-names";

/** A sentence that says it was logged, and an amount or energy figure in one. */
const SAYS_LOGGED = /\b(?:logged|added|recorded|entered|tracked|saved|noted|log|diary)\b/i;
const FIGURE = /\d[\d.,]*[\s-]*(?:g|grams?|oz|ounces?|cups?|kcal|cal|calories?)\b|\b(?:servings?|portions?)\b/i;
/** Between sentences and between lines, but not after "approx." or the number of a list. */
const GAPS = /((?<=[.!?])(?<!\b(?:dr|mr|mrs|st|mt|approx|oz)\.|(?:^|\n)\s*\d{1,2}\.)\s+|\s*\n\s*)/i;

/**
 * The model does not know the amount of a food that it logs without grams. A sentence about the log, or about a logged food, that
 * holds a figure gives way to the line from the log. Every other sentence stays, and without such a sentence the line comes last.
 */
export function withLoggedAmounts(text: string, sent: readonly CoachActionInput[], actions: readonly CoachAction[]): string {
  const asked = sent.flatMap((a) => (a.kind === "log_meal" ? a.items : [])), logged = actions.flatMap((a) => (a.kind === "log_meal" ? a.items : []));
  if (logged.length === 0 || asked.every((item) => item.grams !== undefined)) return text;
  const log = `Logged ${logged.map((item) => `${item.grams} g ${item.name}`).join(" and ")}.`;
  // A dish goes by its title too: "BLT".
  const titles = actions.flatMap((a) => (a.kind === "log_meal" && a.title ? [a.title] : []));
  const names = [...logged.map((item) => item.name), ...titles].flatMap(catalogFoodNames).map(foodNameKey).filter(Boolean).flatMap(spellings);
  const aboutLog = (part: string) => SAYS_LOGGED.test(part) || names.some((name) => ` ${foodNameKey(part)} `.includes(` ${name} `));
  const parts = text.split(GAPS); // The odd ones are the gaps.
  let said = false;
  for (let i = 0; i < parts.length; i += 2) {
    if (!FIGURE.test(parts[i]) || !aboutLog(parts[i])) continue;
    if (said && i > 0) parts[i - 1] = "";
    parts[i] = said ? "" : log;
    said = true;
  }
  return said ? parts.join("") : `${text} ${log}`.trim();
}
