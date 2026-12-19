import type { NoticeTone } from "@/components/ui/Notice";
import { CoachError } from "@/lib/coach-client";
import type { ComposedMeal } from "@/lib/coach/compose";
import {
  LABELS_HIDDEN_MESSAGE, NO_MEAL_FIT_MESSAGE, NO_SAVED_FOODS_MESSAGE, NO_SNACK_FIT_MESSAGE,
  NO_TARGET_SUGGEST_MESSAGE, NOTHING_LEFT_MESSAGE, REQUIRES_PREPARATION_MESSAGE,
  RULE_REVIEW_SUGGEST_MESSAGE, SUGGEST_RETRY_MESSAGE, SUGGEST_TIMEOUT_MESSAGE,
} from "@/lib/coach/suggest-messages";
import { NO_QUICK_MESSAGE, ON_HAND_EMPTY_MESSAGE, ON_HAND_NO_FIT_MESSAGE } from "@/lib/plan/chips";

const ATTENTION = new Set([LABELS_HIDDEN_MESSAGE, RULE_REVIEW_SUGGEST_MESSAGE, NO_TARGET_SUGGEST_MESSAGE,
  SUGGEST_RETRY_MESSAGE, SUGGEST_TIMEOUT_MESSAGE]);
const NEUTRAL = [NO_MEAL_FIT_MESSAGE, NO_SNACK_FIT_MESSAGE, NO_SAVED_FOODS_MESSAGE, NOTHING_LEFT_MESSAGE,
  REQUIRES_PREPARATION_MESSAGE, ON_HAND_EMPTY_MESSAGE, ON_HAND_NO_FIT_MESSAGE, NO_QUICK_MESSAGE];

export function replyTone(reply: string | undefined): NoticeTone | null {
  if (!reply) return null;
  for (const line of ATTENTION) if (reply.includes(line)) return "attention";
  return NEUTRAL.some((line) => reply.includes(line)) ? "neutral" : null;
}

export const EMPTY_TITLE = "No ready meal options yet";
export const EMPTY_BODY = "Tap another pick or tell me what you’d like.";
export const selectable = (meal: ComposedMeal): boolean =>
  meal.items.length > 0 && meal.fitsTarget && meal.flagged.length === 0 && meal.items.every((i) => i.verdict === "allowed");

const NO_CONNECTION = "Couldn’t get meal ideas. Check your connection and try again.";
export function planFailure(caught: unknown): { message: string; retryable: boolean } {
  if (!(caught instanceof CoachError) || caught.status === 0) return { message: NO_CONNECTION, retryable: true };
  if (caught.status === 404) return { message: "Meal ideas aren’t available right now.", retryable: false };
  return { message: caught.message || NO_CONNECTION, retryable: caught.status === 429 || caught.status >= 500 };
}
