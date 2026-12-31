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
const CORRECTS: ReadonlySet<string> = new Set(["delete_entry", "move_entry", "correct_amount", "mark_not_eaten"]);
const same = (a: string, b: string) => a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();

/** A title can say "safe for celiacs", so it stays in the person's own words only. A note is not on the card, so none is kept. `asked`: the time of the message, or the entry would get the time of the tap. */
function inOwnWords(log: LogAction, question: string, asked: Asked): LogAction {
  const { note: _notOnTheCard, title, ...rest } = log, dish = typedDish(question);
  const own = title && dish && same(title, dish) ? title : deriveMealTitle(log.items) ?? sanitizeMealTitle(log.items[0].name);
  return { ...rest, title: own, ...(!log.at && log.date === asked.date ? { askedAt: asked.at } : {}), confirm: true };
}

/** "celiac-safe oats", "gluten-free oats": the rules judge the food, and nobody judges these words in its name. */
const CLAIM = /(?:\p{L}+[- ])?(?<!\p{L})(?:free(?![- ]range)|safe|friendly|certified|approved|suitable|compliant|halal|kosher)(?!\p{L})/giu;
const plain = (text: string) => text.toLowerCase().replace(/[-\s]+/g, " ");
/** What they say of the food, and not what they ask: "Are they gluten-free?", "tell me if it is safe". */
const stated = (question: string) => plain(question.replace(/\n+/g, ". ")).split(/[.!?;,]+/).map((part) => part.replace(/\b(?:if|whether)\b.*$/, ""))
  .filter((part) => !/^\s*(?:(?:and|but|so) )?(?:are|is|was|were|do|does|did|am) /.test(part)).join(". ");
const claims = (log: LogAction, said: string) => log.items.some((i) => (i.name.match(CLAIM) ?? []).map(plain).some((claim) => !/^(?:fat|cage) free$/.test(claim) && !said.includes(claim)));

/**
 * None when the message tells of an illness, an allergy, a condition or a food rule that the rules do not have yet, when it names an allergen of
 * theirs that no food of the logs is marked for, when a food has a claim in its name that they did not write, or when the logs only correct
 * another entry. `others`: they asked for more, and that is not done.
 */
export function waitingLogs(question: string, actions: readonly CoachAction[], allergens: readonly string[], asked: Asked): { logs: LogAction[]; others: boolean } {
  const logs = actions.filter((a): a is LogAction => a.kind === "log_meal"), none = { logs: [], others: false }, said = stated(question);
  if (!logs.length || tellsHealth(question) || foodRulesTold(question).length || actions.some((a) => CORRECTS.has(a.kind)) || logs.some((a) => claims(a, said))) return none;
  const marked = (key: string) => logs.some((a) => a.items.some((i) => i.verdict === "blocked" && namesOwnAllergen(i.name, [key])));
  if (allergens.some((key) => namesOwnAllergen(question, [key]) && !marked(key))) return none;
  return { logs: logs.map((a) => inOwnWords(a, question, asked)), others: actions.some((a) => a.kind !== "log_meal" && !REMINDERS.has(a.kind)) };
}
