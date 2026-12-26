import { PACE } from "@/components/goal-rate-copy";
import { TARGET_FORMULA_NAME } from "@/lib/profile/derive";
import { deriveTargets, energyProfileFrom, isProfileComplete, type RateOutcome } from "@/lib/profile/energy";
import { RATE_PRESETS_BP } from "@/lib/profile/rate-goal";
import type { Goal, Settings } from "@/lib/types";

type GoalSettings = Pick<Settings, "goal" | "goalRateBpWeek" | "activeTargetProfile">;
export const GOAL_LABEL: Record<Goal, string> = {
  lose_fat: "Lose fat", recomp: "Recomp", maintain: "Maintain", gain_muscle: "Gain muscle" };
/** What the agent is there to do, after "help you". */
export const GOAL_JOB: Record<Goal, string> = {
  lose_fat: "lose fat", recomp: "build muscle and lose fat", maintain: "hold your weight", gain_muscle: "build muscle" };

/** The goal and its pace. A pace that is held is not named, because it does nothing. */
export function goalSummary(settings: GoalSettings, held = paceHeld(settings)): string {
  const { goal, goalRateBpWeek: rate } = settings;
  if (!goal) return "Not chosen yet";
  const pace = rate && !held ? PACE[RATE_PRESETS_BP[goal].indexOf(rate)] : undefined;
  return pace ? `${GOAL_LABEL[goal]}, ${pace.toLowerCase()}` : GOAL_LABEL[goal];
}

const kcal = new Intl.NumberFormat("en-US");
/** The one sentence the agent says about its job, with today's numbers once they are known. */
export function agentLine(goal: Goal | null | undefined, trainingKcal: number | null, restKcal: number | null): string {
  if (!goal) return "Choose a goal and I will plan your meals around it.";
  const job = `I help you ${GOAL_JOB[goal]}.`;
  if (trainingKcal === null || restKcal === null) return job;
  if (trainingKcal === restKcal) return `${job} That is ${kcal.format(restKcal)} kcal a day.`;
  return `${job} That is ${kcal.format(trainingKcal)} kcal on training days and ${kcal.format(restKcal)} on rest days.`;
}

/** The health answers hold the calories where they are, whatever pace is saved. */
export function paceHeld({ activeTargetProfile, goal, goalRateBpWeek }: GoalSettings): boolean {
  const inputs = activeTargetProfile?.inputs;
  return inputs?.goal === goal && inputs?.goalRateBpWeek === 0 && !!goalRateBpWeek;
}
/** What the chosen pace comes to, or nothing when this formula's own number is not the one in force. */
export function rateOutcome(settings: Settings): RateOutcome | undefined {
  // The plan in force knows the weight it was made from. With calories the person set, an approved proposal
  // or a pace held at 0, this formula's deficit is not in force.
  const inputs = settings.activeTargetProfile?.inputs, pins = settings.activeTargetProfile?.pins;
  if (inputs?.formulaName && inputs.formulaName !== TARGET_FORMULA_NAME || pins?.trainingKcal != null || pins?.restKcal != null) return undefined;
  if (paceHeld(settings)) return undefined;
  const basis = { ...settings, weightKg: inputs?.weightKg ?? settings.weightKg };
  if (!isProfileComplete(basis)) return undefined;
  const noon = new Date(); noon.setUTCHours(12, 0, 0, 0);
  try { return deriveTargets(energyProfileFrom(basis), noon, settings.trainingWeekdays?.length ?? 0).rate; } catch { return undefined; }
}
