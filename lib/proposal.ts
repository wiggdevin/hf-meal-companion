/** Pure weekly target proposal builder; never mutates storage. */
import type { ExpenditureResult } from "@/lib/expenditure";
import type { ActivityContextV1 } from "@/lib/activity/summary";
import { macroMinimumKcal, rateTarget } from "@/lib/profile/rate-goal";
import { applyFloors, KCAL_PER_G_CARB, KCAL_PER_G_FAT, KCAL_PER_G_PROTEIN, percentToGrams, type GramTargets, type MacroFloors } from "@/lib/targets/percent";
import type { ProposedTargets, TargetProfile } from "@/lib/api-types";
export const DAYS_PER_WEEK = 7;
export const MIN_PROPOSAL_MOVE_KCAL = 75;
export type BuildProposalResult =
  | { kind: "proposal"; proposed: ProposedTargets }
  | { kind: "blocked"; reason: string }
  | { kind: "none"; reason: string };
export const trainingDaysPerWeek = (active: TargetProfile): number | null =>
  Array.isArray(active.input_training_weekdays)
    ? new Set(active.input_training_weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)).size
    : null;
export function proposalActivitySentence(activityContext?: ActivityContextV1): string | null {
  if (activityContext?.smoothing !== "corroborated") return null;
  if (activityContext.band === "lower") {
    return "Your steps were lower than usual and agreed with your logs and weight, so the burn estimate moved down faster. Device calories were not added.";
  }
  return activityContext.band === "higher"
    ? "Your steps were higher than usual and agreed with your logs and weight, so the burn estimate moved up faster. Device calories were not added."
    : null;
}
const authoredGrams = (active: TargetProfile): GramTargets =>
  active.mode === "percent"
    ? percentToGrams(active.kcal_train, {
      proteinPct: Number(active.protein_pct), fatPct: Number(active.fat_pct), carbPct: Number(active.carb_pct),
    })
    : { proteinG: Number(active.protein_g), fatG: Number(active.fat_g), carbG: Number(active.carb_g) };
// Bound both day types by one factor anchored on the larger day so the ratio holds and neither breaches `cap`.
function clampFactor(rawFactor: number, kcalTrain: number, kcalRest: number, cap: number): number {
  const largest = Math.max(kcalTrain, kcalRest);
  if (largest === 0) return 1;
  const step = cap / largest;
  return Math.min(1 + step, Math.max(1 - step, rawFactor));
}
export function buildProposal(args: { estimate: ExpenditureResult; active: TargetProfile }): BuildProposalResult {
  const { estimate, active } = args;
  if (estimate.status !== "estimating" || estimate.tdeeKcal === null) {
    return { kind: "none", reason: estimate.reason ?? `status is ${estimate.status}` };
  }
  if (estimate.proposalEligible !== true) {
    return { kind: "none", reason: estimate.reason ?? "Not enough steady data for a change yet" };
  }
  if (active.goal_rate_bp_week !== 0 && estimate.weightTrendKg === null) {
    return { kind: "none", reason: "No weight trend yet to apply the goal rate to" };
  }
  const trainingDays = trainingDaysPerWeek(active);
  if (trainingDays === null) return { kind: "none", reason: "No training schedule on the current target" };
  const floors: MacroFloors = {
    kcalMin: active.kcal_min, proteinGMin: active.protein_g_min,
    fatGMin: active.fat_g_min, carbGMin: active.carb_g_min,
  };
  const { targetKcal } = rateTarget({
    tdeeKcal: estimate.tdeeKcal, weightBasisKg: estimate.weightTrendKg ?? 0,
    goalRateBpWeek: active.goal_rate_bp_week, kcalMin: Math.max(active.kcal_min, macroMinimumKcal(floors)),
  });
  const currentAvg = (trainingDays * active.kcal_train + (DAYS_PER_WEEK - trainingDays) * active.kcal_rest) / DAYS_PER_WEEK;
  const cap = active.max_weekly_kcal_step;
  const factor = clampFactor(currentAvg === 0 ? 1 : targetKcal / currentAvg, active.kcal_train, active.kcal_rest, cap);
  const kcalTrainRaw = Math.round(active.kcal_train * factor);
  const kcalRestRaw = Math.round(active.kcal_rest * factor);
  const authored = authoredGrams(active);
  const proteinG = authored.proteinG;
  const fatG = Math.max(authored.fatG, active.fat_g_min);
  const training = applyFloors(kcalTrainRaw, { proteinG, fatG, carbG: authored.carbG }, floors);
  const restCarb = Math.round((kcalRestRaw - KCAL_PER_G_PROTEIN * proteinG - KCAL_PER_G_FAT * fatG) / KCAL_PER_G_CARB);
  const rest = applyFloors(kcalRestRaw, { proteinG, fatG, carbG: restCarb }, floors);
  const deltaKcalTrain = training.kcal - active.kcal_train;
  const deltaKcalRest = rest.kcal - active.kcal_rest;
  if (Math.abs(deltaKcalTrain) > cap || Math.abs(deltaKcalRest) > cap) {
    const needed = Math.max(Math.abs(deltaKcalTrain), Math.abs(deltaKcalRest));
    return { kind: "blocked", reason: `Holding the fat and protein floors needs ${needed} kcal, above the ${cap} kcal weekly step. This needs your review.` };
  }
  const weeklyMove = Math.abs((trainingDays * deltaKcalTrain + (DAYS_PER_WEEK - trainingDays) * deltaKcalRest) / DAYS_PER_WEEK);
  if (weeklyMove < MIN_PROPOSAL_MOVE_KCAL) return { kind: "none", reason: "Your current targets already fit your estimate" };
  return {
    kind: "proposal",
    proposed: {
      kcalTrain: training.kcal, kcalRest: rest.kcal,
      proteinG: training.grams.proteinG, fatG: training.grams.fatG, carbG: training.grams.carbG,
      deltaKcalTrain, deltaKcalRest, raisedToFloor: training.raisedToFloor || rest.raisedToFloor,
    },
  };
}
