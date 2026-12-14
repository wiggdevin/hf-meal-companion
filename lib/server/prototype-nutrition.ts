/** Read-only account replay. Never updates the nightly estimate, a proposal or the active revision. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { estimateExpenditure, type ExpenditureInput } from "@/lib/expenditure";
import { buildProposal } from "@/lib/proposal";
import { accountDay, addIsoDays } from "@/lib/server/account-day";
import { HISTORY_DAYS } from "@/lib/server/expenditure";
import { intakeDays } from "@/lib/server/expenditure-intake";
import { weighInsKg } from "@/lib/server/health-daily";
import { seedFor } from "@/lib/server/profile-tdee";
import { toSummary } from "@/lib/server/proposals";
import { activeProfile } from "@/lib/server/targets";
import { readTargetEligibility } from "@/lib/server/target-eligibility";
import { paceAllowed } from "@/lib/profile/rate-eligibility";
import { nutritionReviewSchema } from "@/lib/training/nutrition-review";

export function replayNutrition(input: ExpenditureInput) {
  const start = addIsoDays(input.asOf, -28);
  const replay = (omit: 0 | 14 | 28) => {
    const until = addIsoDays(input.asOf, -omit);
    const intake = input.intake.filter(d => d.date < until);
    const weighIns = omit === 28 ? input.weighIns.filter(w => w.date < start) : input.weighIns;
    const result = estimateExpenditure({ ...input, intake, weighIns });
    const known = new Set(intake.filter(d => d.date >= start && Number.isFinite(d.kcal)).map(d => d.date));
    return { result, view: {
      status: result.status, kcal: result.tdeeKcal, low: result.tdeeLowKcal, high: result.tdeeHighKcal,
      qualifiedDays: result.qualifiedDays, weighInCount: result.weighInCount, missingIntake: 28 - known.size,
      reason: result.reason, dataWeight: result.dataWeight,
    } };
  };
  const { result, view: current } = replay(0);
  return { result, current, partial: replay(14).view, stale: replay(28).view };
}

export async function nutritionReview(client: SupabaseClient, userId: string) {
  const { date } = await accountDay(client, userId, { purpose: "Craft nutrition review" });
  const active = await activeProfile(client, userId, date);
  const target = active ? { rev: active.rev, training: active.kcal_train, rest: active.kcal_rest } : null;
  const seed = await seedFor(client, userId, date);
  if (!seed) return { date, target, current: null, partial: null, stale: null, proposal: null };

  const from = addIsoDays(date, -HISTORY_DAYS);
  const [intake, weighIns, marks, pending] = await Promise.all([
    intakeDays(client, userId, from, date), weighInsKg(client, userId, from, date),
    client.from("user_settings").select("day_marks_started_on").eq("user_id", userId).maybeSingle(),
    client.from("target_proposals").select("id,week_start,created_at,status,based_on_estimate_id,base_target_profile_id,proposed")
      .eq("user_id", userId).eq("status", "pending").order("week_start", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (marks.error || pending.error) throw new Error("Could not read nutrition review");
  const { result, current, partial, stale } = replayNutrition({ intake, weighIns, asOf: date,
    marksStartedOn: marks.data?.day_marks_started_on, seedKcal: seed.tdeeKcal, bmrKcal: seed.bmrKcal });
  let proposal = null;
  // The weekly job owns proposals. Only offer a decision if the current evidence still agrees.
  if (active && pending.data?.base_target_profile_id === active.id && result.proposalEligible) {
    const eligibility = await readTargetEligibility(client, userId, date);
    if (!eligibility.minor && (active.goal_rate_bp_week === 0 || paceAllowed(eligibility))) {
      const candidate = buildProposal({ estimate: result, active });
      const stored = toSummary(pending.data);
      if (candidate.kind === "proposal" && Object.entries(candidate.proposed).every(
        ([key, value]) => stored.proposed?.[key as keyof typeof stored.proposed] === value,
      )) proposal = stored;
    }
  }
  return nutritionReviewSchema.parse({ date, target, current, partial, stale, proposal });
}
