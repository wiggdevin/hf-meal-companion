/**
 * A log that the coach made while its reply did not pass the food rules. The reply is not shown, and the log does not
 * run by itself: it waits on a card for their tap, with its foods, amounts and marks (`confirm` on the action).
 */
import type { CoachAction } from "@/lib/coach/actions";
import { deriveMealTitle, sanitizeMealTitle } from "@/lib/coach/meal-title";
import { namesOwnAllergen, tellsHealth, typedDish } from "@/lib/coach/held-log-step";

type LogAction = Extract<CoachAction, { kind: "log_meal" }>;
/** Reminders are kept beside a held reply. The others are not, and these belong to the log: without them it would stand twice. */
const REMINDERS: ReadonlySet<string> = new Set(["set_reminder", "delete_reminder"]);
const CORRECTS: ReadonlySet<string> = new Set(["delete_entry", "move_entry", "correct_amount", "mark_not_eaten"]);
const same = (a: string, b: string) => a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();

/** Only the foods stay as the model wrote them, because the rules judged each one. A title and a note can say "safe for celiacs", so they stay in the person's own words only. */
function inOwnWords(log: LogAction, question: string): LogAction {
  const { note, title, ...rest } = log, dish = typedDish(question);
  const own = title && dish && same(title, dish) ? title : deriveMealTitle(log.items) ?? sanitizeMealTitle(log.items[0].name);
  return { ...rest, title: own, ...(note?.trim() && question.toLowerCase().includes(note.trim().toLowerCase()) ? { note } : {}), confirm: true };
}

/**
 * None when the message tells of an illness, an allergy or a condition that the rules do not have yet, when it names their own allergen and no food
 * of the logs is marked for it, or when the logs only correct another entry. `others`: they asked for more, and that is not done.
 */
export function waitingLogs(question: string, actions: readonly CoachAction[], allergens: readonly string[]): { logs: LogAction[]; others: boolean } {
  const logs = actions.filter((a): a is LogAction => a.kind === "log_meal"), marked = logs.some((a) => a.items.some((i) => i.verdict === "blocked"));
  if (!logs.length || tellsHealth(question) || (namesOwnAllergen(question, allergens) && !marked) || actions.some((a) => CORRECTS.has(a.kind))) return { logs: [], others: false };
  return { logs: logs.map((a) => inOwnWords(a, question)), others: actions.some((a) => a.kind !== "log_meal" && !REMINDERS.has(a.kind)) };
}
