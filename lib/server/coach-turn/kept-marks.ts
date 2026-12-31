/** "Put paella on my Avoid list" is done, also when the words of the answer around it do not pass the food rules. The app says it in its own words then. */
import { actionSpecFor, type CoachAction } from "@/lib/coach/actions";
import { catalogNameMatches } from "@/lib/coach/food-names";
import type { ReaskFailure } from "@/lib/coach/reask";
import type { ReplyCheckResult } from "@/lib/coach/reply-check";

/** These take a food away, or wait for Confirm where the food rules ask for it. A food that breaks a rule never comes on the Favored list. */
const kept = (a: CoachAction) => a.kind === "add_to_avoid" || a.kind === "remove_from_avoid" || a.kind === "remove_from_eats"
  || (a.kind === "add_to_eats" && a.verdict !== "blocked");
const same = (a: string, b: string) => catalogNameMatches(a, b) || catalogNameMatches(b, a);
/** That a food is on the Avoid list or was not checked is no news about the food that they change. A rule that it breaks is. */
const noNews = (reason: string | null) => reason === null || reason === "unchecked_id" || reason === "avoid_list";

/** The changes of the food lists that stay, what the app says of them, and what else of the answer did not pass. */
export function keptMarks(actions: readonly CoachAction[], { replaced, textChecks }: Pick<ReplyCheckResult, "replaced" | "textChecks">) {
  const marks = replaced ? actions.filter(kept) : [];
  const held: ReaskFailure[] = replaced?.held ?? textChecks.map((c) => ({ name: c.name, reason: c.reason ?? null }));
  const about = (f: ReaskFailure) => marks.some((a) => "name" in a && typeof a.name === "string" && same(a.name, f.name) && (noNews(f.reason) || a.kind === "add_to_avoid" || a.kind === "remove_from_eats"));
  return { marks, said: marks.map((a) => actionSpecFor(a.kind)!.fastPath!.reply(a)).join(" "), others: marks.length ? held.filter((f) => !about(f)) : held };
}
