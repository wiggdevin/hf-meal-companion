import type { ActivityLevel, Goal, KcalMinSource, Macros, TargetRevision, TargetSource, TargetWeightSource } from "@/lib/types";
import type { ActivityContextV1 } from "@/lib/activity/summary";
export const WEIGHT_TREND_SERIES_DAYS = 90;
export type ExpenditureResponse = {
  status: "burn_in" | "held" | "estimating" | "blocked";
  localDate: string; tdeeKcal: number | null; weightTrendKg: number | null;
  /** One value for each day, the last one on `localDate`. */
  weightTrendSeriesKg?: (number | null)[]; confidence: number;
  intakeCompleteness: number; qualifiedDays: number; weighInCount: number;
  reason: string | null; engineVersion: string; activityContext?: ActivityContextV1;
  profileTdeeKcal?: number | null; learningDaysRemaining?: number;
  phase?: "starting" | "provisional" | "adaptive" | null;
  tdeeLowKcal?: number | null; tdeeHighKcal?: number | null; dataWeight?: number | null;
  seedSource?: "revision" | "live_profile" | null; proposalEligible?: boolean | null;
  reviewFlag?: "far_from_seed" | "bmr_bounds" | null; fluidCycleDays?: number | null;
};
export type ProposedTargets = {
  kcalTrain: number; kcalRest: number; proteinG: number; fatG: number; carbG: number;
  deltaKcalTrain: number; deltaKcalRest: number; raisedToFloor: boolean;
};
export type ProposalSummary = {
  id: string; weekStart: string; createdAt: string;
  status: "pending" | "approved" | "rejected"; basedOnEstimateId: string | null;
  proposed: ProposedTargets; activityContext?: ActivityContextV1;
};
export type DecideRequest = { decision: "approve" | "reject"; expectedStatus: "pending" };
export type DecideResponse = { status: "approved" | "rejected"; targetProfileId: string | null };
export type TargetsRequest = {
  mode: "grams" | "percent"; effectiveFrom: string; kcalTrain: number; kcalRest: number;
  grams?: { proteinG: number; fatG: number; carbG: number };
  percent?: { proteinPct: number; fatPct: number; carbPct: number };
  goalRateBpWeek?: number; maxWeeklyKcalStep?: number;
};
export type TargetsResponse = {
  id: string; mode: "grams" | "percent"; resolved: { training: Macros; rest: Macros };
  raisedToFloor: boolean; revision?: TargetRevision | null;
};
export type JobResponse = { ran: number; skipped: number; errors: number; incomplete?: true; busy?: true };
export type TargetProfile = {
  id: string; user_id: string; effective_from: string; rev: number;
  kcal_train: number; kcal_rest: number; authored_by: "coach" | "engine_proposal" | "user";
  mode: "grams" | "percent";
  protein_g: number | null; fat_g: number | null; carb_g: number | null;
  protein_pct: number | null; fat_pct: number | null; carb_pct: number | null;
  kcal_min: number; protein_g_min: number; fat_g_min: number; carb_g_min: number;
  goal_rate_bp_week: number; max_weekly_kcal_step: number;
  kcal_min_source?: KcalMinSource | null; notes: string | null;
  target_source?: TargetSource | null; training_macros?: Macros | null; rest_macros?: Macros | null;
  pin_training_kcal?: number | null; pin_rest_kcal?: number | null; pin_protein_g?: number | null;
  input_weight_kg?: number | null; input_weight_source?: TargetWeightSource | null;
  input_training_weekdays?: number[] | null; input_activity_level?: ActivityLevel | null;
  input_goal?: Goal | null; formula_name?: string | null;
  initial_tdee_kcal?: number | null; bmr_kcal?: number | null;
  bmr_method?: "mifflin" | "katch" | null;
  activity_model_version?: string | null; derivation_version?: string | null;
};
