/** Fast-path action mapping and present-tense/suggestion copy. */
import { actionSpecFor, coachActionSchema, type CoachAction, type CoachActionInput } from "@/lib/coach/actions";
import type { ClassifiedIntentResult } from "@/lib/coach/intent";
import { NO_MEAL_FIT_MESSAGE, NOTHING_LEFT_MESSAGE } from "@/lib/coach/suggest-messages";
import { ideaReviewCopy } from "@/lib/coach/idea-review-copy";
import type { SuggestionResult } from "@/lib/coach/suggest";
import { RECIPE_IDEAS_INSTEAD } from "@/lib/recipe-pilot-copy";

// `skip_slot` always requires the model turn's prior-offer skip gate.
const NEVER_FAST: ReadonlySet<string> = new Set(["skip_slot"]);

export function fastPathAction(result: ClassifiedIntentResult, today: string): CoachActionInput | null {
  if (NEVER_FAST.has(result.intent)) return null;
  const candidate = actionSpecFor(result.intent)?.fastPath?.candidate(result.args, today) ?? null;
  const parsed = candidate === null ? null : coachActionSchema.safeParse(candidate);
  return parsed?.success && !NEVER_FAST.has(parsed.data.kind) ? parsed.data : null;
}
export const fastPathReply = (action: CoachAction): string => actionSpecFor(action.kind)?.fastPath?.reply(action) ?? "That change is ready.";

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
