/**
 * A log that the coach made while its reply did not pass the food rules. The reply is not shown, and the log does not
 * run by itself: it waits on a card for their tap, with its foods, amounts and marks (`confirm` on the action).
 */
import type { CoachAction } from "@/lib/coach/actions";
import { deriveMealTitle, sanitizeMealTitle } from "@/lib/coach/meal-title";
import { namesOwnAllergen, tellsHealth, typedDish } from "@/lib/coach/held-log-step";
import { foodRulesTold } from "@/lib/coach/rule-told";

type LogAction = Extract<CoachAction, { kind: "log_meal" }>;
/** The person's own day and time of the message. */
type Asked = { date: string; at: string };
/** Reminders are kept beside a held reply. The others are not, and these belong to the log: without them it would stand twice. */
const REMINDERS: ReadonlySet<string> = new Set(["set_reminder", "delete_reminder"]);
const CORRECTS: ReadonlySet<string> = new Set(["delete_entry", "move_entry", "correct_amount", "remove_logged_food", "mark_not_eaten"]);
const same = (a: string, b: string) => a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();

/** A title can say "safe for celiacs", so it stays in the person's own words only. A note is not on the card, so none is kept. `asked`: the time of the message, or the entry would get the time of the tap. */
function inOwnWords(log: LogAction, question: string, asked: Asked): LogAction {
  const { note: _notOnTheCard, title, ...rest } = log, dish = typedDish(question);
  const own = title && dish && same(title, dish) ? title : deriveMealTitle(log.items) ?? sanitizeMealTitle(log.items[0].name);
  return { ...rest, title: own, ...(!log.at && log.date === asked.date ? { askedAt: asked.at } : {}), confirm: true };
}

/** "celiac-safe oats", "gluten-free oats": the rules judge the food, and nobody judges these words in its name. */
const CLAIM = /(?:\p{L}+ )?(?<!\p{L})(?:free(?! range)|safe|friendly|certified|approved|suitable|compliant)(?!\p{L})|(?<!\p{L})(?:halal|kosher|vegan|(?:no|without) gluten)(?!\p{L})/gu;
const NO_RULE = /^(?:fat|sugar|cage) free$/;
const plain = (text: string) => text.toLowerCase().replace(/[\p{Pd}\s]+/gu, " ").replace(/(?<!\p{L})gf(?!\p{L})/gu, "gluten free").replace(/(?<=\p{L}{3})free(?!\p{L})/gu, " free");
const ONLY_ASKS = /^ ?(?:(?:and|but|so) )?(?:are|is|was|were|does|do|what|which|how|why|would|should|will|(?:can|could) i)\b(?!.*\b(?:log|track|record)\b)/;
/** The claim is in this text if it stands before the food: "gluten-free oats". "Are they gluten-free?", "not gluten-free" and "should I buy gluten-free ones?" are no words for what they ate. */
function claimed(claim: string, food: readonly string[], text: string): boolean {
  const parts = text.split(/[.!?;:,\n]+/).map(plain).filter((part) => !ONLY_ASKS.test(part));
  return parts.some((part) => part.split(claim).slice(1).some((after) => after.split(/ (?:and|or|but) /)[0].trim().split(" ").slice(0, 4).some((word) => food.includes(word))));
}
/** "Safe for celiacs" in a note, when they did not say it: the coach never writes that a food is safe. */
export const unsaidClaim = (text: string, said: string) => (plain(text).match(CLAIM) ?? []).some((claim) => !NO_RULE.test(claim) && !plain(said).includes(claim));
/** A claim that is not theirs. The names of their own foods are: "Log my usual breakfast" can bring "gluten-free bread". */
const addsClaim = (log: LogAction, texts: readonly string[]) => log.items.some(({ name }) => {
  const food = plain(name).replace(CLAIM, " ").split(/[^\p{L}]+/u).filter((word) => word.length > 2);
  return (plain(name).match(CLAIM) ?? []).some((claim) => !NO_RULE.test(claim) && !texts.some((text) => claimed(claim, food, text)));
});

/**
 * None when the message tells of an illness, an allergy, a condition or a food rule that the rules do not have yet, when it names an allergen of
 * theirs that no food of the logs is marked for, when a food has a claim in its name that is not theirs, or when the logs only correct another
 * entry. `others`: they asked for more, and that is not done.
 */
export function waitingLogs(question: string, actions: readonly CoachAction[], own: { allergens: readonly string[]; foods: readonly string[]; asked: Asked }): { logs: LogAction[]; others: boolean } {
  const logs = actions.filter((a): a is LogAction => a.kind === "log_meal"), none = { logs: [], others: false };
  if (!logs.length || tellsHealth(question) || foodRulesTold(question).length || actions.some((a) => CORRECTS.has(a.kind)) || logs.some((a) => addsClaim(a, [question, ...own.foods]))) return none;
  const marked = (key: string) => logs.some((a) => a.items.some((i) => i.verdict === "blocked" && namesOwnAllergen(i.name, [key])));
  if (own.allergens.some((key) => namesOwnAllergen(question, [key]) && !marked(key))) return none;
  return { logs: logs.map((a) => inOwnWords(a, question, own.asked)),
    others: actions.some((a) => a.kind !== "log_meal" && !REMINDERS.has(a.kind)) || (logs.some((a) => a.note) && /\bnotes?\b/i.test(question)) };
}
