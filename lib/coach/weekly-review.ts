// Weekly review model call; model returns enum codes only, app owns all prose.
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { generateStructured } from "@/lib/ai/adapter";
import { AttestationRefused, assertGeminiAttested } from "@/lib/ai/attestation";
import { CallRefused } from "@/lib/ai/call";
import { weeklyReviewPayload } from "@/lib/ai/gemini-payloads";
import { MODELS } from "@/lib/ai/models";
import { renderToolResult, wrapUntrusted } from "@/lib/coach/envelope";
import type { TurnStep } from "@/lib/coach/turn";
import type { DayTotals } from "@/lib/log/contract";

type ReviewDeps = { generate?: typeof generateStructured; latestEstimate?: (userId: string) => Promise<unknown> };
const reviewDimension = z.enum(["logging", "protein", "carbohydrates", "fat", "meal_timing", "energy_trend", "not_enough_data"]);
const weeklyReviewSchema = z.object({
  wentWell: reviewDimension,
  focus: z.enum(["logging", "protein", "carbohydrates", "fat", "meal_timing", "energy_trend", "not_enough_data", "none"]),
});
type WeeklyReviewChoice = z.infer<typeof weeklyReviewSchema>;

export const WEEKLY_REVIEW_MAX_OUTPUT_TOKENS = 4096;
export const MODEL_MIN_LOGGED_DAYS = 3;
export type WeeklyReviewResult = TurnStep & { kind: "final"; modelUsed: boolean };

const STRENGTH_COPY: Record<WeeklyReviewChoice["wentWell"], string> = {
  logging: "logging consistency was the strongest pattern",
  protein: "protein was the strongest pattern",
  carbohydrates: "carbohydrate consistency was the strongest pattern",
  fat: "fat intake consistency was the strongest pattern",
  meal_timing: "meal timing was the strongest pattern",
  energy_trend: "the logged energy trend was the strongest pattern",
  not_enough_data: "there was not enough logged data to identify a strongest pattern",
};
const FOCUS_COPY: Record<WeeklyReviewChoice["focus"], string> = {
  logging: "Next week, focus on logging consistently.",
  protein: "Next week, focus on protein consistency.",
  carbohydrates: "Next week, focus on carbohydrate consistency.",
  fat: "Next week, focus on fat intake consistency.",
  meal_timing: "Next week, focus on meal timing.",
  energy_trend: "Next week, focus on the logged energy trend.",
  not_enough_data: "Next week, focus on logging consistently.",
  none: "Keep the same routine next week.",
};

export const renderWeeklyReview = (choice: WeeklyReviewChoice): string =>
  `Based on your logged week, ${STRENGTH_COPY[choice.wentWell]}. ${FOCUS_COPY[choice.focus]}`;
export const loggedDayCount = (days: readonly DayTotals[]): number =>
  days.filter((day) => day.nutrients.some((n) => n.code === "energy_kcal" && Number(n.amount) > 0)).length;
export const anyLoggedItem = (days: readonly DayTotals[]): boolean =>
  days.some((day) => day.nutrients.some((n) => Number(n.itemsTotal) > 0));
export function fallbackReview(days: readonly DayTotals[]): WeeklyReviewChoice {
  const logged = loggedDayCount(days);
  return logged < MODEL_MIN_LOGGED_DAYS ? { wentWell: "not_enough_data", focus: "logging" }
    : { wentWell: "logging", focus: logged < 6 ? "logging" : "none" };
}

export async function runWeeklyReview(
  admin: SupabaseClient, userId: string, weekStart: string, deps: ReviewDeps,
): Promise<WeeklyReviewResult | null> {
  const { dayTotalsPrivileged } = await import("@/lib/server/day-totals");
  const start = Date.parse(`${weekStart}T00:00:00.000Z`);
  const days = await Promise.all(Array.from({ length: 7 }, (_, i) =>
    dayTotalsPrivileged(admin, userId, new Date(start + i * 86_400_000).toISOString().slice(0, 10))));
  if (!anyLoggedItem(days)) return null;
  if (loggedDayCount(days) < MODEL_MIN_LOGGED_DAYS) {
    return { kind: "final", text: renderWeeklyReview(fallbackReview(days)), modelUsed: false };
  }
  try {
    assertGeminiAttested();
    const estimate = await (deps.latestEstimate ?? (async () => null))(userId);
    const payload = weeklyReviewPayload([
      "Classify the user's logged week using only the allowed enum values.",
      "Do not write prose or name a food, meal, symptom, condition, supplement, or medication.",
      "Choose one wentWell dimension and one focus dimension. Use none only for focus.",
      `Week starting ${weekStart}.`,
      renderToolResult({ name: "get_week_totals", ok: true, data: wrapUntrusted(days) }),
      renderToolResult({ name: "get_expenditure_status", ok: true, data: wrapUntrusted(estimate) }),
    ].join("\n\n"));
    const choice = await (deps.generate ?? generateStructured)({
      payload, userId, admin, schema: weeklyReviewSchema,
      route: { provider: "google", modelId: MODELS.weeklyReview },
      maxOutputTokens: WEEKLY_REVIEW_MAX_OUTPUT_TOKENS,
    });
    return { kind: "final", text: renderWeeklyReview(choice), modelUsed: true };
  } catch (error) {
    if (error instanceof AttestationRefused || error instanceof CallRefused) throw error;
    console.error("weekly review model unavailable; using the logged-days review", { error });
    return { kind: "final", text: renderWeeklyReview(fallbackReview(days)), modelUsed: false };
  }
}
