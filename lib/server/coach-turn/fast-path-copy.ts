/** Fast-path action mapping and present-tense/suggestion copy. */
import { actionSpecFor, coachActionSchema, type CoachAction, type CoachActionInput } from "@/lib/coach/actions";
import { dayLabel } from "@/lib/coach/actions/copy";
import type { ClassifiedIntentResult } from "@/lib/coach/intent";
import { NO_MEAL_FIT_MESSAGE, NOTHING_LEFT_MESSAGE } from "@/lib/coach/suggest-messages";
import { ideaReviewCopy } from "@/lib/coach/idea-review-copy";
import type { SuggestionResult } from "@/lib/coach/suggest";
import { RECIPE_IDEAS_INSTEAD } from "@/lib/recipe-pilot-copy";

// `skip_slot` always requires the model turn's prior-offer skip gate.
const NEVER_FAST: ReadonlySet<string> = new Set(["skip_slot"]);
/** These record something that has happened, so nothing goes on a future day. */
const RECORDS: ReadonlySet<string> = new Set(["log_water", "log_weight"]);
/** "Today", "this morning", "now" and "I just drank" name the real today, whatever day is on screen. */
const NAMES_TODAY = /\b(?:today|tonight|now|this\s+(?:morning|afternoon|evening)|just\s+(?:drank|had|got|[a-z]+ed))\b/i;

/** `today` is the day on screen; `realToday` is the person's own date, which "today" and "yesterday" count from. */
export function fastPathAction(result: ClassifiedIntentResult, today: string, realToday = today, message = ""): CoachActionInput | null {
  if (NEVER_FAST.has(result.intent)) return null;
  const namesDay = "dayOffset" in result.args && result.args.dayOffset !== undefined || NAMES_TODAY.test(message);
  const day = RECORDS.has(result.intent) && (namesDay || today > realToday) ? realToday : today;
  const candidate = actionSpecFor(result.intent)?.fastPath?.candidate(result.args, day) ?? null;
  const parsed = candidate === null ? null : coachActionSchema.safeParse(candidate);
  return parsed?.success && !NEVER_FAST.has(parsed.data.kind) ? parsed.data : null;
}
/** With `realToday`, a record for another day names that day. */
export function fastPathReply(action: CoachAction, realToday?: string): string {
  const reply = actionSpecFor(action.kind)?.fastPath?.reply(action) ?? "That change is ready.";
  return realToday && (action.kind === "log_water" || action.kind === "log_weight") && action.date && action.date !== realToday
    ? reply.replace(/\.$/, ` for ${dayLabel(action.date)}.`) : reply;
}

export function fastSuggestionReply(kind: "meal" | "snack" | "recipe", fitRemaining: boolean, result: SuggestionResult): string {
  const composed = [...result];
  if (!composed.length) return result.message ?? (kind === "snack" ? NOTHING_LEFT_MESSAGE : NO_MEAL_FIT_MESSAGE);
  const notices = kind === "recipe" ? [RECIPE_IDEAS_INSTEAD] : [];
  if (notices.length || result.message || composed.some((c) => !c.fitsTarget || c.shortfallNote || c.leftOut?.length)) {
    return ideaReviewCopy(composed, { notices, messages: result.message ? [result.message] : [] });
  }
  if (kind === "snack" && fitRemaining) return `Here are ${composed.length} snacks that fit what you have left today.`;
  return `Here are ${composed.length} ${kind} options ${composed.every((c) => c.allItemsOnEats === true) ? "from your Favorites" : "that fit your day"}.`;
}
