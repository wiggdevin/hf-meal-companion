"use client";
/** One-await onboarding save: preflight rules -> persist plan (defer stamp) -> write starters -> stamp & drain. */
import { accountHandle, assertCurrent, type AccountHandle } from "@/lib/device/account";
import { loadConstraints, type Profile } from "@/lib/constraints-client";
import { dbFood } from "@/lib/food-db";
import { loadRuleReview } from "@/lib/rule-review-client";
import { fetchProfileInstances } from "@/lib/profile/instances-client";
import type { ProfileInstance } from "@/lib/policy/profiles/types";
import { STARTERS, starterChoices, starterProblemMessage, starterRuleHits, starterSelectionProblem, type Starter, type StarterMark,
  type StarterSelectionProblem } from "@/lib/foods/starter";
import { starterReadiness } from "@/lib/foods/starter-availability";
import { defaultStarterWriter, persistStarterSelection, STARTER_RULE_CHANGED_ERROR, starterMarksStand,
  STARTER_RULES_UNAVAILABLE_ERROR, type StarterWriter } from "@/lib/foods/starter-client";
import { CONSTRAINT_SAVE_WARNING, mirroredOnboardedAt, ONBOARDING_SYNC_WARNING, persistCompletedOnboarding,
  retryOnboardingConstraints, starterRules } from "@/lib/profile/onboarding-client";
import { projectedConstraintProfile, type OnboardingState } from "@/lib/profile/onboarding-state";
import { AdultOnlyError, safetyConditionEntries, type SafetyAnswers, type TargetEligibility } from "@/lib/profile/rate-eligibility";
import { TargetSaveRefusedError } from "@/lib/targets/client";
import { flushOnboardingWritesNow } from "@/lib/sync/client";
import type { Settings } from "@/lib/types";

type FreshStarterRules = { profile: Profile; instances: readonly ProfileInstance[] };
export type OnboardingStarterWrite = { status: "legacy" | "pilot"; marks: Readonly<Record<string, StarterMark>>; plannedCount: number };
export type SaveOnboardingPlanInput = {
  settings: Settings; onboardingState: OnboardingState; starter?: OnboardingStarterWrite | null;
  safety?: SafetyAnswers; targetRequestId?: string; storedEligibility?: TargetEligibility | null;
};
export type SavePlanRefusal = "adult_only" | "rate_not_eligible" | "starter_rules";
export type SaveOnboardingPlanResult = { ok: true } | { ok: false; error: string; code?: SavePlanRefusal };
export const FOODS_NOT_DELIVERED_ERROR = "Some of your foods haven't saved yet. Check your connection, then tap Try again.";
export const FOODS_CHANGED_ELSEWHERE_ERROR = "Some of your foods were changed on another device. Check your picks, then tap Use this plan again.";
export const RATE_NOT_ELIGIBLE_ERROR = "Your saved health answers keep your calories about where you burn, so there's no pace to set. Tap Use this plan again.";
export const PROFILE_REQUIRED_ERROR = "We couldn't read your profile answers yet. Check your connection, then tap Use this plan again.";
function refusal(error: unknown): { error: string; code: SavePlanRefusal } | null {
  if (error instanceof AdultOnlyError) return { error: error.message, code: "adult_only" };
  if (!(error instanceof TargetSaveRefusedError)) return null;
  if (error.code === "adult_only") return { error: new AdultOnlyError().message, code: "adult_only" };
  return error.code === "rate_not_eligible" ? { error: RATE_NOT_ELIGIBLE_ERROR, code: "rate_not_eligible" } : null;
}
export type SaveOnboardingPlanDeps = {
  persistPlan: typeof persistCompletedOnboarding; retryConstraints: typeof retryOnboardingConstraints;
  readRules: (h: AccountHandle) => Promise<FreshStarterRules | null>;
  writeStarter: (marks: Readonly<Record<string, StarterMark>>, allowed: readonly Starter[], deps: StarterWriter, kind: "reviewed" | "suggested", flags: readonly string[]) => Promise<number>;
  deliverWrites: typeof flushOnboardingWritesNow; marksStand: typeof starterMarksStand; mirrorOnboardedAt: typeof mirroredOnboardedAt;
};
/** Fails closed when constraints, review, or instances are missing or review is still required. */
export async function readFreshStarterRules(h: AccountHandle): Promise<FreshStarterRules | null> {
  try {
    const [constraints, review, instances] = await Promise.all([
      loadConstraints({ account: h }), loadRuleReview({ account: h }), fetchProfileInstances(h),
    ]);
    if (!constraints || !review || review.required) return null;
    return { profile: constraints.profile, instances: instances.instances };
  } catch {
    return null;
  }
}
const defaultDeps: SaveOnboardingPlanDeps = {
  persistPlan: persistCompletedOnboarding, retryConstraints: retryOnboardingConstraints,
  readRules: readFreshStarterRules, writeStarter: persistStarterSelection,
  deliverWrites: flushOnboardingWritesNow, marksStand: starterMarksStand, mirrorOnboardedAt: mirroredOnboardedAt,
};

function withheldPickProblem(
  ids: readonly string[], flags: readonly string[], profile: Profile,
  instances: readonly ProfileInstance[], asOf: Date,
): StarterSelectionProblem | null {
  const hits = starterRuleHits(flags, profile, instances, asOf);
  for (const id of ids) {
    const hit = hits.get(id);
    const name = dbFood(id)?.name;
    if (hit && name) return { kind: "rule", foodName: name, rule: hit.rule, verdict: hit.verdict };
  }
  return null;
}
const starterFail = (problem: StarterSelectionProblem | null): SaveOnboardingPlanResult =>
  ({ ok: false, code: "starter_rules", error: problem ? starterProblemMessage(problem) : STARTER_RULE_CHANGED_ERROR });
export async function saveOnboardingPlan(
  input: SaveOnboardingPlanInput, deps: Partial<SaveOnboardingPlanDeps> = {},
): Promise<SaveOnboardingPlanResult> {
  const d = { ...defaultDeps, ...deps };
  let writtenMarks: Readonly<Record<string, StarterMark>> | null = null;
  let writtenChoices: readonly Starter[] | null = null;
  const h = accountHandle();
  try {
    const safety = input.safety ?? {};
    const flags = input.onboardingState.flags;
    const before = starterRules(input.onboardingState);
    let freshChoices: readonly Starter[] = [];
    let scopedMarks: Record<string, StarterMark> = {};
    let fresh: FreshStarterRules | null = null;
    let profile: Profile | null = null;
    const asOf = new Date();
    /** Null when the picked foods can be written under these rules. */
    const chooseFoods = (rules: typeof flags, base: Profile): SaveOnboardingPlanResult | null => {
      const { status, marks, plannedCount } = input.starter!;
      const { instances } = fresh!;
      profile = projectedConstraintProfile(rules, base, safetyConditionEntries(safety));
      freshChoices = starterChoices(rules, profile, instances, asOf);
      const eligible = new Set(freshChoices.map((i) => i.id));
      const picked = Object.entries(marks).filter(([, m]) => m === "eats").map(([id]) => id);
      const withheld = picked.filter((id) => !eligible.has(id));
      if (withheld.length > 0) return starterFail(withheldPickProblem(withheld, rules, profile, instances, asOf));
      const known = new Set(STARTERS.map((i) => i.id));
      scopedMarks = Object.fromEntries(Object.entries(marks).filter(([id, m]) =>
        (m === "eats" && eligible.has(id)) || (m === "avoid" && known.has(id))));
      return starterReadiness(scopedMarks, freshChoices, status === "legacy" ? plannedCount : 0).ready
        ? null : starterFail(starterSelectionProblem(picked, rules, profile, instances, asOf));
    };
    if (input.starter) {
      fresh = await d.readRules(h).catch(() => null);
      if (!fresh) return { ok: false, error: STARTER_RULES_UNAVAILABLE_ERROR };
      assertCurrent(h);
      // A rule that reached this phone during setup counts for the foods too, before anything is written.
      const refused = chooseFoods(before, fresh.profile);
      if (refused) return refused;
    }
    const completed = await d.persistPlan(input.settings, input.onboardingState, undefined, undefined, safety,
      input.targetRequestId, input.storedEligibility ?? null, { deferStamp: true });
    if (!completed.constraintsSaved && safetyConditionEntries(safety).length > 0) {
      return { ok: false, error: completed.error ?? CONSTRAINT_SAVE_WARNING };
    }
    if (!completed.constraintsSaved && !(await d.retryConstraints(flags))) {
      return { ok: false, error: CONSTRAINT_SAVE_WARNING };
    }
    // Checked again for a rule that arrived while the plan was saving.
    const rules = starterRules(input.onboardingState);
    if (fresh && rules.some((r) => !before.includes(r))) {
      const refused = chooseFoods(rules, fresh.profile);
      if (refused) return refused;
    }
    if (fresh && profile && Object.keys(scopedMarks).length > 0) {
      const projected: Profile = profile;
      const instances = fresh.instances;
      await d.writeStarter(scopedMarks, freshChoices,
        { ...defaultStarterWriter, freshRules: async () => ({ profile: projected, instances }) }, "reviewed", rules);
      writtenMarks = scopedMarks;
      writtenChoices = freshChoices;
    }
    assertCurrent(h);
    await completed.stamp?.();
    assertCurrent(h);
    const delivery = await d.deliverWrites(h);
    if (!delivery.delivered) {
      return { ok: false, error: delivery.pending.foodMembership > 0 ? FOODS_NOT_DELIVERED_ERROR : ONBOARDING_SYNC_WARNING };
    }
    if (writtenMarks && writtenChoices && !d.marksStand(writtenMarks, writtenChoices)) {
      return { ok: false, error: FOODS_CHANGED_ELSEWHERE_ERROR };
    }
    return (await d.mirrorOnboardedAt()) === null ? { ok: false, error: ONBOARDING_SYNC_WARNING } : { ok: true };
  } catch (error) {
    const refused = refusal(error);
    if (refused) return { ok: false, ...refused };
    if (error instanceof Error && error.message === STARTER_RULE_CHANGED_ERROR) {
      return { ok: false, code: "starter_rules", error: error.message };
    }
    if (error instanceof TargetSaveRefusedError && error.code === "profile_required") {
      return { ok: false, error: PROFILE_REQUIRED_ERROR };
    }
    return { ok: false, error: error instanceof Error ? error.message : ONBOARDING_SYNC_WARNING };
  }
}
