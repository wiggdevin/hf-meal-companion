// Shared wire/domain types for Liquid Dynamic Nutrition (split from engine to keep imports light).
import type { WorkoutModality } from "@/lib/health/contract";
import type { Goal, Macros, TargetPins } from "@/lib/types";

export const LIQUID_MODES = ["gentle", "balanced", "performance"] as const;
export type LiquidMode = (typeof LIQUID_MODES)[number];
export type LiquidPreferences = { enabled: boolean; mode: LiquidMode; weeklyRebalance: boolean };
export type LiquidEligibility = { status: "ok"; paceAllowed: boolean; isMinor: boolean } | { status: "unknown" };
export type LiquidFloors = { kcalMin: number; proteinGMin: number; fatGMin: number; carbGMin: number };
export type LiquidBaseline = { macros: Macros; floors: LiquidFloors | null; pins: TargetPins; goal: Goal | null };
export type LiquidWorkout = {
  id?: string; modality: WorkoutModality; start: string; end: string;
  activeKcal: number | null; rpe: number | null; source?: string; unlinkedWorkoutIds?: readonly string[];
};
export type LiquidActiveEnergy = { kcal: number | null; coverage: "whole_day" | "intervals";
  /** `kcal` is set on an hourly total, whose hour can hold far less energy than a workout inside it. */
  windows: { start: string; end: string; kcal?: number }[] };
export type LiquidRecentDay = {
  date: string; activeKcal: number | null; steps: number | null; sleepMinutes: number | null;
  /** The least any record of that sleep says; short, it rules out a cut even when a longer record speaks. */
  shortestSleepMinutes?: number | null;
  /** Compare heart readings only across days from the same provider. */
  hrvSource?: string; rhrSource?: string;
  hrv: number | null; rhr: number | null; readiness: number | null; intakeKcal: number | null; targetKcal: number | null;
};
export type LiquidDynamicInput = {
  date: string; asOf: string; baseline: LiquidBaseline | null; dayType: "training" | "rest";
  eligibility: LiquidEligibility; preferences: LiquidPreferences; todayWorkouts: LiquidWorkout[];
  todayActiveEnergy: LiquidActiveEnergy; recentDays: LiquidRecentDay[]; baselineActivityKcal: number | null; dayProgressFraction: number;
};
type LiquidStatus = "active" | "off" | "held" | "needs_profile";
export type RecoveryState = "primed" | "steady" | "recovering" | "unknown";
type DriverKind = "exercise" | "activity" | "sleep" | "weekly_roll";
export type LiquidDriver = { kind: DriverKind; label: string; deltaKcal: number; detail: string };
export type LiquidAdjustment = { dynamic: Macros; delta: Macros; band: { low: number; high: number } };
export type LiquidWeekDay = { date: string; targetKcal: number | null; intakeKcal: number | null };
export type LiquidDynamicResult = {
  version: string; date: string; status: LiquidStatus; mode: LiquidMode; baseline: Macros | null;
  dynamic: Macros | null; delta: Macros | null; band: { low: number; high: number } | null;
  preview: LiquidAdjustment | null; recoveryState: RecoveryState; dominantModality: WorkoutModality | null;
  exercise: { sessions: number; minutes: number; addedKcal: number; loadKcal: number | null; expectedKcal: number | null };
  week: { days: LiquidWeekDay[]; rollKcal: number; loggedDays: number };
  drivers: LiquidDriver[]; summary: string;
};
