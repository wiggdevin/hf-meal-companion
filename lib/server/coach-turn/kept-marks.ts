/** "Put paella on my Avoid list", "delete the paella from my log" and "log 2 cups of water" are done, also when the words of the answer around them do not pass the food rules. The app says it in its own words then. */
import { actionSpecFor, type CoachAction } from "@/lib/coach/actions";
import { profileParts, proposalTitle } from "@/lib/coach/actions/confirm";
import { dayLabel } from "@/lib/coach/actions/copy";
import { inTheirWords } from "@/lib/coach/actions/log-workout";
import { avoidedInText } from "@/lib/coach/avoid-words";
import { catalogNameMatches } from "@/lib/coach/food-names";
import type { ReaskFailure } from "@/lib/coach/reask";
import type { ReplyCheckResult } from "@/lib/coach/reply-check";

const MARKS: ReadonlySet<string> = new Set(["add_to_avoid", "remove_from_avoid", "add_to_eats", "remove_from_eats"]);
/** These name no food, so no food rule speaks about them. */
const PLAIN: ReadonlySet<string> = new Set(["log_water", "log_weight", "log_workout", "move_slot", "shift_schedule", "skip_slot", "restore_slot", "set_meal_times", "set_meal_count",
  "set_shopping_focus", "set_targets", "update_profile", "move_workout", "change_exercises", "set_day_type"]);
/** So do these, but beside a log they belong to it, and it can wait. */
const EATEN: ReadonlySet<string> = new Set(["mark_eaten", "mark_not_eaten"]);
/** So do these. Their food is on the log already, so no food rule stands in the way of a correction. */
const LOGGED: ReadonlySet<string> = new Set(["delete_entry", "move_entry", "correct_amount", "remove_logged_food", "note_meal"]);
/** Food that comes. "Not eaten yet, make it my dinner" deletes nothing when the dinner is not set: the meal would be nowhere. */
const COMES: ReadonlySet<string> = new Set(["log_meal", "add_slot_item", "set_slot_item", "set_slot_meal", "plan_meals", "save_recipe"]);
/**
 * A change that takes a food away, or says what is bought or at home. No food rule stands in the way of these either. "Laksa instead of the satay"
 * takes nothing out when the laksa does not come, and a list waits for the plan that it is made from. A new name is a new food, and a note can hold one.
 */
function takes(a: CoachAction, all: readonly CoachAction[]): boolean {
  if (a.kind === "change_shopping_list") return a.lines.every((l) => !l.rename && !l.note) && !(a.lines.some((l) => l.remove) && all.some((other) => other.kind === "add_to_shopping_list"));
  return a.kind === "change_kitchen" || ((a.kind === "remove_slot_item" || a.kind === "build_shopping_list") && !all.some((other) => COMES.has(other.kind)));
}
/** The foods of these, on the plan, on the list or at home. */
const takenOf = (a: CoachAction): string[] => a.kind === "remove_slot_item" ? [a.name]
  : (a.kind === "change_shopping_list" ? a.lines : a.kind === "change_kitchen" ? [...a.have, ...a.gone] : []).map((food) => food.name);
/** A reminder is kept as well, and told apart. */
const REMINDERS: ReadonlySet<string> = new Set(["set_reminder", "delete_reminder"]);
const same = (a: string, b: string) => a !== "" && (catalogNameMatches(a, b) || catalogNameMatches(b, a) || avoidedInText(b, [a]).length > 0);
/** What the log has under each id, as the coach read it. A meal of three foods is called "3 items", so its foods are read too. */
type Logged = readonly { entryId: string; items: readonly string[] }[];
/** Is this food in the logged meal that they change? Not each "tuna salad" is their "Salad". */
function inMeal(a: CoachAction, food: string, log: Logged): boolean {
  if (!LOGGED.has(a.kind) || !("what" in a)) return false;
  const id = a.kind === "note_meal" ? "entryId" in a.at ? a.at.entryId : null : "entryId" in a ? a.entryId : null;
  const texts = [a.what.replace(/ at (?:\d\d:\d\d|\?)$/, ""), ...("foods" in a ? a.foods.map((f) => f.name) : []), ...(log.find((e) => e.entryId === id)?.items ?? [])];
  return texts.some((text) => catalogNameMatches(text, food) || avoidedInText(text, [food]).length > 0) || (a.kind === "note_meal" && !!a.note?.toLowerCase().includes(food.toLowerCase()));
}
/** "Delete the satay. Can I have satay tomorrow?": what was found about satay is the answer then. "Can you delete the satay?" asks nothing about it. */
const asksAbout = (food: string, question: string) => question.split(/(?<=[.!?])\s+/).some((said) => said.endsWith("?") && !/\b(?:can|could|will|would) you\b/i.test(said) && avoidedInText(said, [food]).length > 0);
/** Does this food go away with the change? Then a rule that it breaks is no news either. */
const leaves = (a: CoachAction, food: string) => a.kind === "add_to_avoid" || a.kind === "remove_from_eats" || a.kind === "delete_entry" || a.kind === "remove_slot_item"
  || (a.kind === "remove_logged_food" ? a.foods : a.kind === "change_kitchen" ? a.gone : a.kind === "change_shopping_list" ? a.lines.filter((l) => l.remove) : []).some((f) => same(f.name, food));
const nameOf = (a: CoachAction) => MARKS.has(a.kind) && "name" in a && typeof a.name === "string" ? a.name : "";
/** What the app says of a change, because the words of the coach are held back: all that it touches, and not only that there is one. */
function saidOf(a: CoachAction, today: string): string {
  const { fastPath, card } = actionSpecFor(a.kind)!;
  if (fastPath) return (a.kind === "log_water" || a.kind === "log_weight") && a.date && a.date !== today ? fastPath.reply(a).replace(/\.$/, ` for ${dayLabel(a.date)}.`) : fastPath.reply(a);
  const parts = a.kind === "update_profile" ? profileParts(a).join(", ") : "", proposed = proposalTitle(a);
  if (proposed) return `${proposed}.${parts ? ` It also saves your ${parts}.` : ""}`;
  // Nothing is done yet when they read this.
  return `${parts ? `Updating your ${parts}` : (card.pending ?? card.title)(a).replace(/^(Mov|Remov|Delet)ed\b/, "$1ing")}.`;
}
/** A food goes on a list once, however often it is named. Two cups of water are two. */
const eachOnce = (marks: readonly CoachAction[], today: string) => [...marks.reduce((all, a) => { const said = saidOf(a, today), before = all.get(said); return all.set(said, before && !MARKS.has(a.kind) ? before + 1 : 1); }, new Map<string, number>())]
  .map(([said, times]) => (times > 1 ? said.replace(/\.$/, `, ${times} times.`) : said)).join(" ");
const unchecked = (reason: string | null) => reason === null || reason === "unchecked_id";

/**
 * The changes that stay: those of the food lists, those of a meal that is logged, those that take a food away, and those with no food in them. Then
 * what the app says of them, and what else of the answer did not pass. A favorite that breaks a rule was refused before this. One on the Avoid list ("blocked") waits for Confirm. One whose name has a rule
 * or an Avoid mark against it in another kind ("curry") does not stay.
 */
export function keptMarks(actions: readonly CoachAction[], { replaced, textChecks }: Pick<ReplyCheckResult, "replaced" | "textChecks">, asked: { question: string; today: string; log?: Logged }) {
  const held: ReaskFailure[] = replaced?.held ?? textChecks.map((c) => ({ name: c.name, reason: c.reason ?? null }));
  const against = (a: CoachAction, f: ReaskFailure) => a.kind === "add_to_eats" && !unchecked(f.reason) && !(f.reason === "avoid_list" && a.verdict === "blocked") && same(nameOf(a), f.name);
  const alone = !actions.some((a) => a.kind === "log_meal"), comes = actions.some((a) => COMES.has(a.kind));
  const goes = (a: CoachAction) => a.kind === "delete_entry" || a.kind === "remove_logged_food";
  const stay = replaced ? actions.filter((a) => PLAIN.has(a.kind) || (goes(a) ? !comes : alone && (EATEN.has(a.kind) || LOGGED.has(a.kind))) || takes(a, actions) || (MARKS.has(a.kind) && !held.some((f) => against(a, f)))) : [];
  const marks = stay.map((a) => (a.kind === "log_workout" ? inTheirWords(a, asked.question) : a)), left = (kept: readonly CoachAction[]) => actions.some((a) => !stay.includes(a) && !kept.includes(a) && !REMINDERS.has(a.kind));
  // That a food is on the Avoid list or was not checked is no news about the food that they change. A rule that it breaks is.
  const about = (f: ReaskFailure) => !asksAbout(f.name, asked.question) && marks.some((a) => (same(nameOf(a), f.name) || inMeal(a, f.name, asked.log ?? []) || takenOf(a).some((name) => same(name, f.name))) && (unchecked(f.reason) || f.reason === "avoid_list" || leaves(a, f.name)));
  const others = marks.length ? held.filter((f) => !about(f)) : held;
  return { marks, others, said: eachOnce(marks, asked.today), rest: actions.filter((a) => !stay.includes(a)), undone: marks.length > 0 && left([]), /** What is not done beside these logs. */ left,
    /** Their tap on a log can depend on what was found about its foods, also when a list of theirs changes with one of them. */
    withLogs: (logs: readonly Extract<CoachAction, { kind: "log_meal" }>[]) => held.filter((f) => others.includes(f) || logs.some((l) => l.items.some((i) => same(i.name, f.name)))) };
}
