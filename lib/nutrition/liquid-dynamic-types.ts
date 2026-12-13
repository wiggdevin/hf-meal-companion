/**
 * The types of Liquid Dynamic Nutrition (lib/nutrition/liquid-dynamic.ts). A separate module so
 * the routes, the client cache and the cards can name the shapes without importing the engine.
 */
import type { WorkoutModality } from "@/lib/health/contract";
import type { Goal, Macros, TargetPins } from "@/lib/types";

export const LIQUID_MODES = ["gentle", "balanced", "performance"] as const;
export type LiquidMode = (typeof LIQUID_MODES)[number];

export type LiquidPreferences = { enabled: boolean; mode: LiquidMode; weeklyRebalance: boolean };

/** `unknown` means the server could not read the account's eligibility: the engine fails closed. */
export type LiquidEligibility =
  | { status: "ok"; paceAllowed: boolean; isMinor: boolean }
  | { status: "unknown" };

export type LiquidFloors = { kcalMin: number; proteinGMin: number; fatGMin: number; carbGMin: number };

/** The viewed date's server revision, for that date's day type. Never written by the engine. */
export type LiquidBaseline = {
  macros: Macros;
  floors: LiquidFloors | null;
  pins: TargetPins;
  goal: Goal | null;
};

export type LiquidWorkout = {
  id?: string;
  modality: WorkoutModality;
  start: string;
  end: string;
  /** The session's own figure; null for a hand-logged session with no number. */
  activeKcal: number | null;
  rpe: number | null;
  /** The source kind (`apple_healthkit`, `manual`, …); omitted for legacy callers. */
  source?: string;
  /** Imported workout ids the person explicitly unlinked from this manual session's workout. */
  unlinkedWorkoutIds?: readonly string[];
};

/**
 * Today's active energy so far. `whole_day` is a source that reports one figure for the day
 * (Oura, a folded Health Auto Export day): it covers every workout window. `intervals` lists the
 * windows the active-energy samples actually span, so a workout inside one adds nothing.
 */
export type LiquidActiveEnergy = {
  kcal: number | null;
  coverage: "whole_day" | "intervals";
  windows: { start: string; end: string }[];
};

/** One past local day. A null is "not recorded", never zero. */
export type LiquidRecentDay = {
  date: string;
  activeKcal: number | null;
  steps: number | null;
  sleepMinutes: number | null;
  hrv: number | null;
  rhr: number | null;
  readiness: number | null;
  intakeKcal: number | null;
  targetKcal: number | null;
};

export type LiquidDynamicInput = {
  date: string;
  asOf: string;
  baseline: LiquidBaseline | null;
  dayType: "training" | "rest";
  eligibility: LiquidEligibility;
  preferences: LiquidPreferences;
  todayWorkouts: LiquidWorkout[];
  todayActiveEnergy: LiquidActiveEnergy;
  /** Up to 7 days before `date` (the engine ignores any other date) plus `date` itself. */
  recentDays: LiquidRecentDay[];
  /** The account's typical whole-day active kcal; null when there is no history yet. */
  baselineActivityKcal: number | null;
  /** How much of the local day has passed, 0..1. */
  dayProgressFraction: number;
};

export type LiquidStatus = "active" | "off" | "held" | "needs_profile";
export type RecoveryState = "primed" | "steady" | "recovering" | "unknown";
export type DriverKind = "exercise" | "activity" | "sleep" | "weekly_roll";
export type LiquidDriver = { kind: DriverKind; label: string; deltaKcal: number; detail: string };

export type LiquidAdjustment = { dynamic: Macros; delta: Macros; band: { low: number; high: number } };

export type LiquidWeekDay = { date: string; targetKcal: number | null; intakeKcal: number | null };

export type LiquidDynamicResult = {
  version: string;
  date: string;
  status: LiquidStatus;
  mode: LiquidMode;
  baseline: Macros | null;
  /** Set only when status is `active`. */
  dynamic: Macros | null;
  delta: Macros | null;
  band: { low: number; high: number } | null;
  /** Set only when status is `off`: what turning it on would show. */
  preview: LiquidAdjustment | null;
  recoveryState: RecoveryState;
  dominantModality: WorkoutModality | null;
  exercise: { sessions: number; minutes: number; addedKcal: number; loadKcal: number;
    expectedKcal: number | null };
  week: { days: LiquidWeekDay[]; rollKcal: number; loggedDays: number };
  drivers: LiquidDriver[];
  summary: string;
};
