import { deriveTargets, type EnergyProfile } from "./energy";
import { DEFAULT_RATE_BP, RATE_PRESETS_BP } from "./rate-goal";
import { paceAllowed, type TargetEligibility } from "./rate-eligibility";
import type { Goal } from "../types";

export const LB_PER_KG = 2.2046226218;
export const GOAL_DATE_MIN_BMI = 18.5;
export const GOAL_DATE_MAX_WEEKS = 104;
export type PaceLabel = "Gentle" | "Steady" | "Faster";
export type PaceChoice = {
  bp: number; label: PaceLabel; lbPerWeek: number; underTenth: boolean;
  targetKcal: number; bound: "rate_cap" | "kcal_min" | null; effectiveRatePctWeek: number;
};
export type PaceChoices =
  | { kind: "none"; goal: Goal }
  | { kind: "held"; goal: Goal }
  | { kind: "minimum"; goal: Goal; storeBp: number; kcalMin: number; tdeeKcal: number }
  | { kind: "choices"; goal: Goal; choices: PaceChoice[]; preselectedBp: number; kcalMin: number; tdeeKcal: number };
export type PaceInput = {
  profile: Omit<EnergyProfile, "goalRateBpWeek">; today: Date; trainingDays: number;
  eligibility?: TargetEligibility | null;
};
export type ImpliedDate =
  | { kind: "date"; weeks: number; date: string }
  | { kind: "none"; reason: "no_goal_weight" | "wrong_side" | "minimum_sets_pace" | "below_bmi" | "too_long" | "no_pace" };
const LABELS: readonly PaceLabel[] = ["Gentle", "Steady", "Faster"];
// Half-up on magnitude so 0.05 -> 0.1 without banker's rounding.
export function roundLbHalfUp(value: number): number {
  return Math.floor(Math.abs(value) * 10 + 0.5 + 1e-9) / 10;
}

export function paceChoices(input: PaceInput): PaceChoices {
  const { goal } = input.profile;
  const presets = RATE_PRESETS_BP[goal];
  if (presets.every((bp) => bp === 0)) return { kind: "none", goal };
  if (!paceAllowed(input.eligibility)) return { kind: "held", goal };
  const losing = presets[0] < 0;
  const ordered = [...presets].sort((a, b) => Math.abs(a) - Math.abs(b));
  const lb = input.profile.weightKg * LB_PER_KG;
  const raw = ordered.map((bp, i) => {
    const { rate } = deriveTargets({ ...input.profile, goalRateBpWeek: bp }, input.today, input.trainingDays);
    const rounded = roundLbHalfUp((lb * Math.abs(rate.effectiveRatePctWeek)) / 100);
    return { rate, choice: {
      bp, label: LABELS[i] ?? "Faster", lbPerWeek: rounded, underTenth: rounded < 0.1,
      targetKcal: rate.targetKcal, bound: rate.bound, effectiveRatePctWeek: rate.effectiveRatePctWeek,
    } satisfies PaceChoice };
  });
  const { tdeeKcal, kcalMin } = raw[0].rate;
  const toward = (pct: number) => (losing ? pct < 0 : pct > 0);
  if (!toward(raw[0].rate.effectiveRatePctWeek)) {
    return { kind: "minimum", goal, storeBp: ordered[0], kcalMin, tdeeKcal };
  }
  const kept: PaceChoice[] = [];
  for (const { choice } of raw) {
    if (!toward(choice.effectiveRatePctWeek)) continue;
    const dup = kept.some((s) => s.targetKcal === choice.targetKcal
      || (s.lbPerWeek === choice.lbPerWeek && s.underTenth === choice.underTenth));
    if (!dup) kept.push(choice);
  }
  const steady = kept.find((c) => c.bp === DEFAULT_RATE_BP[goal]);
  return { kind: "choices", goal, choices: kept, preselectedBp: (steady ?? kept[kept.length - 1]).bp, kcalMin, tdeeKcal };
}

export function chipForRequestedPace(
  choices: readonly PaceChoice[], requestedLbPerWeek: number,
): { choice: PaceChoice; capped: boolean } | null {
  if (choices.length === 0 || !Number.isFinite(requestedLbPerWeek)) return null;
  const asked = Math.abs(requestedLbPerWeek);
  const atOrBelow = choices.filter((c) => c.lbPerWeek <= asked + 1e-9);
  const choice = atOrBelow.length > 0 ? atOrBelow[atOrBelow.length - 1] : choices[0];
  return { choice, capped: choice.lbPerWeek < asked - 1e-9 };
}

export function impliedDate(input: {
  goal: Goal; currentLb: number; goalLb: number | null | undefined; heightCm: number;
  choice: Pick<PaceChoice, "lbPerWeek" | "underTenth" | "bound" | "effectiveRatePctWeek"> | null;
  today: string;
}): ImpliedDate {
  const { goal, currentLb, goalLb, choice } = input;
  if (goalLb == null || !Number.isFinite(goalLb)) return { kind: "none", reason: "no_goal_weight" };
  if (goal !== "lose_fat" && goal !== "gain_muscle") return { kind: "none", reason: "no_pace" };
  if (goal === "lose_fat" ? goalLb >= currentLb : goalLb <= currentLb) return { kind: "none", reason: "wrong_side" };
  const hM = input.heightCm / 100;
  if ((goalLb / LB_PER_KG) / (hM * hM) < GOAL_DATE_MIN_BMI) return { kind: "none", reason: "below_bmi" };
  if (!choice || choice.underTenth || choice.lbPerWeek <= 0) {
    return { kind: "none", reason: choice?.bound === "kcal_min" ? "minimum_sets_pace" : "no_pace" };
  }
  if (choice.bound === "kcal_min") return { kind: "none", reason: "minimum_sets_pace" };
  const weeks = Math.ceil(Math.abs(currentLb - goalLb) / choice.lbPerWeek);
  if (weeks > GOAL_DATE_MAX_WEEKS) return { kind: "none", reason: "too_long" };
  const [y, m, d] = input.today.split("-").map(Number);
  return { kind: "date", weeks, date: new Date(Date.UTC(y, m - 1, d + weeks * 7)).toISOString().slice(0, 10) };
}
