import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import type { ConstraintsPut } from "@/lib/coach/types";
import { loadProfile, type ConstraintProfile } from "@/lib/policy/constraints";
import { applyRuleChoices, reviewStatus, type RuleChoices } from "@/lib/rule-review";
import { parseCustomRules, type CustomRule } from "@/lib/policy/custom-rules";

export type StoredProfile = ConstraintProfile & { conditions: string[]; notes: string | null; custom_rules?: CustomRule[] };
type ProfileRow = {
  rev: number; conditions: string[] | null; notes: string | null; avoid_allergens: string[] | null;
  avoid_food_ref_ids: string[] | null; banned_categories: string[] | null; custom_rules: CustomRule[] | null;
  rule_review_required: boolean | null; rule_reviewed_at: string | null; condition_review_required?: boolean | null;
};
const SELECT = "rev, conditions, notes, avoid_allergens, avoid_food_ref_ids, banned_categories, custom_rules, rule_review_required, rule_reviewed_at";
const NOT_ONE_LINE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;
const toProfile = (row: ProfileRow | null): StoredProfile => {
  const customRules = parseCustomRules(row === null ? [] : row.custom_rules);
  const base = loadProfile(row === null ? null : { avoid_allergens: row.avoid_allergens ?? undefined,
    avoid_food_ref_ids: row.avoid_food_ref_ids ?? undefined, banned_categories: row.banned_categories ?? undefined, custom_rules: customRules });
  return { ...base, conditions: row?.conditions ?? [], notes: row?.notes ?? null, custom_rules: customRules };
};
const conflict = (rev: number, value: StoredProfile) =>
  ({ status: "conflict" as const, current_rev: rev, entity: "constraint_profiles" as const, value });
export const normalizeAllergens = (next: string[]): string[] =>
  [...new Set(next.map((raw) => raw.toLowerCase().trim()).filter(Boolean))];
export async function getProfile(client: SupabaseClient, userId: string, signal?: AbortSignal) {
  const read = (cols: string) => {
    const q = client.from("constraint_profiles").select(cols).eq("user_id", userId);
    return (signal && typeof q.abortSignal === "function" ? q.abortSignal(signal) : q).maybeSingle();
  };
  let { data, error } = await read(`${SELECT}, condition_review_required`);
  if (error && (error as { code?: string }).code === "42703" && !signal?.aborted) {
    console.error("constraint_profiles.condition_review_required is missing; reading it as false");
    ({ data, error } = await read(SELECT));
  }
  if (error) {
    if (signal?.aborted) { const abort = new Error("constraint profile read aborted"); abort.name = "AbortError"; throw abort; }
    throw new HttpError(500, "internal", "Could not read the constraint profile.");
  }
  const row = (data ?? null) as ProfileRow | null;
  return { profile: toProfile(row), rev: row?.rev ?? 0, reviewRequired: row?.rule_review_required ?? false,
    reviewedAt: row?.rule_reviewed_at ?? null, conditionReview: row?.condition_review_required === true };
}
export async function getRuleReviewStatus(client: SupabaseClient, userId: string, signal?: AbortSignal) {
  const { profile, rev, reviewRequired, reviewedAt, conditionReview } = await getProfile(client, userId, signal);
  const status = reviewStatus(reviewRequired, reviewedAt, profile);
  return conditionReview ? { ...status, required: true, conditionReview: true as const, rev } : { ...status, rev };
}
function assertOneLineNames(sent: string[] | undefined, stored: string[], norm: (n: string[]) => string[]) {
  const kept = new Set(stored);
  for (const name of sent ?? []) {
    if (!NOT_ONE_LINE.test(name) || kept.has(name) || norm([name]).some((n) => kept.has(n))) continue;
    throw new HttpError(400, "invalid_rule_name", "Enter one name on one line, without control characters.");
  }
}
export async function putProfile(client: SupabaseClient, userId: string, req: ConstraintsPut, options: { completeReview?: boolean } = {}): Promise<
  { status: "ok"; profile: StoredProfile; rev: number } | { status: "conflict"; current_rev: number; entity: "constraint_profiles"; value: StoredProfile }
> {
  const { profile: current, rev, reviewRequired, reviewedAt } = await getProfile(client, userId);
  const nextAllergens = normalizeAllergens(req.avoidAllergens ?? current.avoid_allergens);
  if (reviewRequired && reviewedAt === null && !options.completeReview) {
    const pending = reviewStatus(true, null, current);
    if (pending.candidateAllergens.some((k) => !nextAllergens.includes(k))
      || pending.candidateCategories.some((k) => !(req.bannedCategories ?? current.banned_categories).includes(k))) {
      throw new HttpError(409, "rule_review_required", "Review your existing food rules before removing them.");
    }
  }
  if (req.baseRev !== rev) return conflict(rev, current);
  assertOneLineNames(req.avoidAllergens, current.avoid_allergens, normalizeAllergens);
  assertOneLineNames(req.bannedCategories, current.banned_categories, (names) => names);
  const now = new Date().toISOString();
  const next = {
    user_id: userId, rev: rev + 1, conditions: req.conditions ?? current.conditions,
    notes: req.notes === undefined ? current.notes : req.notes,
    avoid_allergens: nextAllergens, avoid_food_ref_ids: req.avoidFoodRefIds ?? current.avoid_food_ref_ids,
    banned_categories: req.bannedCategories ?? current.banned_categories,
    custom_rules: req.customRules ?? current.custom_rules ?? [], updated_at: now,
    ...(options.completeReview ? { rule_review_required: false, rule_reviewed_at: now } : {}),
  };
  // Plain INSERT for rev 0 and CAS on rev otherwise so concurrent writers never clobber.
  const written = rev === 0
    ? await client.from("constraint_profiles").insert(next).select(SELECT).maybeSingle()
    : await client.from("constraint_profiles").update(next).eq("user_id", userId).eq("rev", rev).select(SELECT).maybeSingle();
  if (written.error && !(rev === 0 && (written.error as { code?: string }).code === "23505")) {
    throw new HttpError(500, "internal", "Could not save the profile.");
  }
  if (written.error || written.data === null) { const fresh = await getProfile(client, userId); return conflict(fresh.rev, fresh.profile); }
  return { status: "ok", profile: toProfile(written.data as ProfileRow | null), rev: rev + 1 };
}
export async function completeRuleReview(client: SupabaseClient, userId: string, baseRev: number, choices: RuleChoices) {
  const { profile, rev, reviewRequired, reviewedAt } = await getProfile(client, userId);
  if (baseRev !== rev) return conflict(rev, profile);
  const status = reviewStatus(reviewRequired, reviewedAt, profile);
  if (!status.required) throw new HttpError(409, "review_not_required", "These rules have already been reviewed.");
  let next: ReturnType<typeof applyRuleChoices>;
  try { next = applyRuleChoices(profile, status, choices); }
  catch { throw new HttpError(400, "incomplete_review", "Choose Keep or Remove for every rule."); }
  return putProfile(client, userId, { baseRev, avoidAllergens: next.avoid_allergens, bannedCategories: next.banned_categories }, { completeReview: true });
}
