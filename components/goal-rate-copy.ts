import type { RateOutcome } from "@/lib/profile/energy";
import { DEFAULT_RATE_BP, RATE_PRESETS_BP } from "@/lib/profile/rate-goal";
import type { Goal } from "@/lib/types";

export const PACE = ["Slow", "Steady", "Fast"] as const;
export const PACE_HELD_NOTE = "Your health answers keep your calories about where you burn, so there’s no pace to set.";
const kcal = new Intl.NumberFormat("en-US");
const pct = (bp: number, sign = true) => `${sign ? (bp < 0 ? "−" : "+") : ""}${Math.abs(bp) / 100}%`;
export const rateLabel = (goal: Goal, bp: number): string =>
  `${PACE[RATE_PRESETS_BP[goal].indexOf(bp)] ?? ""} · ${pct(bp)} of body weight a week${bp === DEFAULT_RATE_BP[goal] ? " (recommended)" : ""}`;
export const rateSentence = (goal: Goal, bp: number | null): string =>
  DEFAULT_RATE_BP[goal] === 0 ? "at maintenance" : bp === null || bp === 0 ? "at maintenance until you choose a rate" : `${bp < 0 ? "losing" : "gaining"} ${pct(bp, false)} of body weight a week`;
export function rateClampCopy(outcome: RateOutcome, bp: number): string | null {
  if (outcome.bound === "rate_cap") {
    const eff = outcome.effectiveRatePctWeek;
    return `${pct(bp)}/week exceeds the plan limit. Using ${bp < 0 ? "20% below" : "10% above"} your current TDEE: ${kcal.format(outcome.targetKcal)} kcal/day, about ${eff < 0 ? "−" : "+"}${Math.abs(eff).toFixed(2)}%/week.`;
  }
  if (outcome.bound === "kcal_min") {
    const min = `${kcal.format(outcome.kcalMin)} kcal/day`;
    return `Your selected rate would fall below your ${min} nutrition minimum. Using ${min}; progress may be slower.`;
  }
  return null;
}
