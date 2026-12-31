import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import type { ConstraintsPut } from "@/lib/coach/types";
import { loadProfile, type ConstraintProfile } from "@/lib/policy/constraints";
import { applyRuleChoices, reviewStatus, type RuleChoices } from "@/lib/rule-review";
import { parseCustomRules, type CustomRule } from "@/lib/policy/custom-rules";
import { readRuleSources, settleChoices, type DietChoices, type RuleSources } from "@/lib/profile/choice-rules";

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
/** Which diet choices put which rules on the lists. Null when the column cannot be read: the write leaves it out then. */
async function readSources(client: SupabaseClient, userId: string, rev: number): Promise<RuleSources | null> {
  const { data, error } = await client.from("constraint_profiles").select("choice_rules").eq("user_id", userId).maybeSingle();
  if (error) { console.error("constraint_profiles.choice_rules is unreadable; no rule counts as added by a diet choice", { code: error.code }); return null; }
  return readRuleSources((data as { choice_rules?: unknown } | null)?.choice_rules, rev);
}
/**
 * `choices` comes from the app's own editors: with it, a rule that a diet choice brought in can leave with that choice.
 * A write without it states its lists for the person, so every rule it names counts as the person's own from then on.
 */
export async function putProfile(client: SupabaseClient, userId: string, req: ConstraintsPut, options: { completeReview?: boolean; choices?: DietChoices } = {}): Promise<
  { status: "ok"; profile: StoredProfile; rev: number } | { status: "conflict"; current_rev: number; entity: "constraint_profiles"; value: StoredProfile }
> {
  const { profile: current, rev, reviewRequired, reviewedAt } = await getProfile(client, userId);
  const nextAllergens = normalizeAllergens(req.avoidAllergens ?? current.avoid_allergens);
  const nextCategories = req.bannedCategories ?? current.banned_categories;
  const underReview = reviewRequired && reviewedAt === null;
  if (underReview && !options.completeReview) {
    const pending = reviewStatus(true, null, current);
    if (pending.candidateAllergens.some((k) => !nextAllergens.includes(k))
      || pending.candidateCategories.some((k) => !nextCategories.includes(k))) {
      throw new HttpError(409, "rule_review_required", "Review your existing food rules before removing them.");
    }
  }
  if (req.baseRev !== rev) return conflict(rev, current);
  assertOneLineNames(req.avoidAllergens, current.avoid_allergens, normalizeAllergens);
  assertOneLineNames(req.bannedCategories, current.banned_categories, (names) => names);
  const named = options.choices ? [] : [...(req.avoidAllergens ? nextAllergens : []), ...(req.bannedCategories ?? [])];
  const stored = await readSources(client, userId, rev);
  const known = Object.fromEntries(Object.entries(stored ?? {}).filter(([rule]) => !named.includes(rule)));
  const choices = { on: [], off: [], ...options.choices, ...(underReview ? { ask: true as const } : {}) };
  const { gone, sources } = settleChoices([...normalizeAllergens(current.avoid_allergens), ...current.banned_categories],
    [...nextAllergens, ...nextCategories], known, choices);
  const stays = (rule: string) => !gone.includes(rule);
  const now = new Date().toISOString();
  const next = {
    user_id: userId, rev: rev + 1, conditions: req.conditions ?? current.conditions,
    notes: req.notes === undefined ? current.notes : req.notes,
    avoid_allergens: nextAllergens.filter(stays), avoid_food_ref_ids: req.avoidFoodRefIds ?? current.avoid_food_ref_ids,
    banned_categories: nextCategories.filter(stays), ...(stored ? { choice_rules: { rev: rev + 1, by: sources } } : {}),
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
