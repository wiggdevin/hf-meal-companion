/** Shared coach server primitives: turn budget, model id, catalog->coach hit mapping, and weekly review writes. */
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { generateStructured } from "@/lib/ai/adapter";
import { COACH_MODEL_ID, MODELS } from "@/lib/ai/models";
import { isPackagedCatalogSource } from "@/lib/catalog/category-map";
import { statedEvidence } from "@/lib/foods/catalog-ingredients";
import type { FoodHit } from "@/lib/coach/executors";
import { runWeeklyReview } from "@/lib/coach/weekly-review";
import { isFoodKey } from "@/lib/meals/food-key";
import { HttpError } from "@/lib/server/auth";
import type { FoodDetail, FoodSearchHit } from "@/lib/server/catalog";
import { lastAiCallId, nextSeq } from "@/lib/server/coach-threads";
import { latestEstimate } from "@/lib/server/expenditure";
import { enforceRateLimit, RetryableHttpError } from "@/lib/server/ratelimit";

export const TURNS_PER_HOUR = 10, TURNS_PER_DAY = 60;
export const COACH_TURN_PURPOSES = ["coach", "coach-openrouter"] as const;
const REVIEW_SEQ_ATTEMPTS = 3;

export class CoachRateLimited extends HttpError {
  constructor(public readonly retryAfterSeconds: number) {
    super(429, "rate_limited", `Too many coach turns. Try again in ${retryAfterSeconds} s.`);
  }
}
export type WeeklyReviewWrite = { threadId: string; messageId: string; duplicate: boolean } | { skipped: "no_logged_days"; duplicate: false };
export const coachModelId = (): string => COACH_MODEL_ID;

export function mapCatalogFoodHit(hit: FoodSearchHit, detail: FoodDetail, foodRefId: string | null): FoodHit {
  const amount = (code: string): number | null => detail.per100g[code]?.amount ?? null;
  const reason = hit.policy.verdict === "blocked" ? hit.policy.reason : undefined;
  const blockedAllergen = reason?.startsWith("allergen:") ? reason.slice("allergen:".length) : null;
  const tags = [...detail.ingredients.flatMap((i) => i.allergenTags), ...(detail.nameOnlyAllergenHints ?? [])];
  const key = `catalog:${String(detail.catalogFoodId)}`;
  return {
    foodRefId, name: hit.description, brand: hit.brand, catalogFoodRevisionId: detail.revisionId,
    ...(Number.isSafeInteger(detail.catalogFoodId) && detail.catalogFoodId > 0 && isFoodKey(key) ? { foodKey: key } : {}),
    kcalPer100g: detail.kcalPer100g, proteinPer100g: amount("protein"), carbsPer100g: amount("carbohydrate"), fatPer100g: amount("fat_total"),
    prefStatus: hit.prefStatus, allergenTags: tags.length ? tags : blockedAllergen === null ? null : [blockedAllergen],
    allergenEvidence: statedEvidence({ text: detail.ingredientsText, verbatim: detail.ingredientsTextIsLabel }, detail.allergenEvidence), checkedAllergens: detail.checkedAllergens,
    ingredientsText: detail.ingredientsText, ingredientsTextIsLabel: detail.ingredientsTextIsLabel,
    category: detail.policyCategories, rowRead: true, ...(hit.policy.verdict === "blocked" ? { blocked: true } : {}), ...(hit.policy.verdict === "unverified" ? { unverified: true as const } : {}),
    portionGrams: detail.defaultPortion?.grams ?? null, portionLabel: detail.defaultPortion?.label ?? null,
    packaged: isPackagedCatalogSource(hit.source),
  };
}

/** Reserves one turn slot (hour before day); fails closed on limiter outage. */
export async function reserveTurn(userId: string): Promise<void> {
  try {
    await enforceRateLimit(`coach:turn:hour:user:${userId}`, TURNS_PER_HOUR, 3_600);
    await enforceRateLimit(`coach:turn:day:user:${userId}`, TURNS_PER_DAY, 86_400);
  } catch (error) {
    if (error instanceof RetryableHttpError && error.status === 429) throw new CoachRateLimited(error.retryAfterSeconds);
    throw error;
  }
}

async function deliveredReview(admin: SupabaseClient, userId: string, weekStart: string) {
  const { data, error } = await admin.from("coach_messages").select("id, thread_id")
    .eq("user_id", userId).eq("review_week", weekStart).limit(1).maybeSingle();
  if (error) throw new HttpError(500, "internal", "Could not read the weekly review.");
  const row = data as { id: string; thread_id: string } | null;
  return row ? { threadId: row.thread_id, messageId: row.id } : null;
}

export async function writeWeeklyReview(
  admin: SupabaseClient, userId: string, weekStart: string,
  deps: { generate?: typeof generateStructured; latestEstimate?: (userId: string) => Promise<unknown> } = {},
): Promise<WeeklyReviewWrite> {
  const delivered = await deliveredReview(admin, userId, weekStart);
  if (delivered) return { ...delivered, duplicate: true };
  const review = await runWeeklyReview(admin, userId, weekStart, { ...deps, latestEstimate: deps.latestEstimate ?? ((uid) => latestEstimate(admin, uid)) });
  if (!review) return { skipped: "no_logged_days", duplicate: false };
  const existing = await admin.from("coach_threads").select("id").eq("user_id", userId).eq("kind", "weekly_review").is("deleted_at", null).maybeSingle();
  let threadId = (existing.data as { id: string } | null)?.id ?? null;
  if (!threadId) {
    const created = await admin.from("coach_threads").insert({ user_id: userId, kind: "weekly_review", title: "Weekly review" }).select("id").single();
    if (created.error || !created.data) throw new HttpError(500, "internal", "Could not open the weekly-review thread.");
    threadId = (created.data as { id: string }).id;
  }
  const aiCallId = review.modelUsed ? await lastAiCallId(admin, userId, "weeklyReview") : null;
  let messageId = "", error: unknown = null;
  for (let attempt = 0; attempt < REVIEW_SEQ_ATTEMPTS; attempt += 1) {
    messageId = randomUUID();
    ({ error } = await admin.from("coach_messages").insert({
      id: messageId, thread_id: threadId, user_id: userId, role: "assistant", content: review.text, review_week: weekStart,
      seq: await nextSeq(admin, threadId), tool_calls: [], policy_checks: [], deflected: false,
      model_id: review.modelUsed ? MODELS.weeklyReview : "", ai_call_id: aiCallId,
    }));
    if (!error || (error as { code?: string }).code !== "23505") break;
    const winner = await deliveredReview(admin, userId, weekStart);
    if (winner) return { ...winner, duplicate: true };
  }
  if (error) throw new HttpError(500, "internal", "Could not save the weekly review.");
  const at = new Date().toISOString();
  await admin.from("coach_threads").update({ last_message_at: at, unread_at: at }).eq("id", threadId).eq("user_id", userId);
  return { threadId, messageId, duplicate: false };
}
