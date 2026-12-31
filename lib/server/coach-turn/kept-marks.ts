/** "Put paella on my Avoid list" is done, also when the words of the answer around it do not pass the food rules. The app says it in its own words then. */
import { actionSpecFor, type CoachAction } from "@/lib/coach/actions";
import { catalogNameMatches } from "@/lib/coach/food-names";
import type { ReaskFailure } from "@/lib/coach/reask";
import type { ReplyCheckResult } from "@/lib/coach/reply-check";

const MARKS: ReadonlySet<string> = new Set(["add_to_avoid", "remove_from_avoid", "add_to_eats", "remove_from_eats"]);
/** A reminder is kept as well, and told apart. */
const REMINDERS: ReadonlySet<string> = new Set(["set_reminder", "delete_reminder"]);
const same = (a: string, b: string) => catalogNameMatches(a, b) || catalogNameMatches(b, a);
const nameOf = (a: CoachAction) => "name" in a && typeof a.name === "string" ? a.name : "";
const unchecked = (reason: string | null) => reason === null || reason === "unchecked_id";

/**
 * The changes of the food lists that stay, what the app says of them, and what else of the answer did not pass. A favorite that breaks a rule
 * was refused before this. One on the Avoid list ("blocked") waits for Confirm. One whose name has a rule or an Avoid mark against it in another
 * kind ("curry") does not stay.
 */
export function keptMarks(actions: readonly CoachAction[], { replaced, textChecks }: Pick<ReplyCheckResult, "replaced" | "textChecks">) {
  const held: ReaskFailure[] = replaced?.held ?? textChecks.map((c) => ({ name: c.name, reason: c.reason ?? null }));
  const against = (a: CoachAction, f: ReaskFailure) => a.kind === "add_to_eats" && !unchecked(f.reason) && !(f.reason === "avoid_list" && a.verdict === "blocked") && same(nameOf(a), f.name);
  const marks = replaced ? actions.filter((a) => MARKS.has(a.kind) && !held.some((f) => against(a, f))) : [];
  // That a food is on the Avoid list or was not checked is no news about the food that they change. A rule that it breaks is.
  const about = (f: ReaskFailure) => marks.some((a) => same(nameOf(a), f.name) && (unchecked(f.reason) || f.reason === "avoid_list" || a.kind === "add_to_avoid" || a.kind === "remove_from_eats"));
  const others = marks.length ? held.filter((f) => !about(f)) : held;
  return { marks, others, said: [...new Set(marks.map((a) => actionSpecFor(a.kind)!.fastPath!.reply(a)))].join(" "),
    undone: marks.length > 0 && actions.some((a) => !marks.includes(a) && !REMINDERS.has(a.kind)),
    /** Their tap on a log can depend on what was found about its foods, also when a list of theirs changes with one of them. */
    withLogs: (logs: readonly Extract<CoachAction, { kind: "log_meal" }>[]) => held.filter((f) => others.includes(f) || logs.some((l) => l.items.some((i) => same(i.name, f.name)))) };
}
