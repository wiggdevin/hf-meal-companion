/**
 * Liquid Dynamic Nutrition (Lane 4): a deterministic, opt-in overlay on the viewed date's server
 * target revision. Pure: no I/O, no clock (the caller passes `asOf` and the day's progress).
 *
 * The server `target_profiles` revision stays the only baseline. This module returns a delta and
 * the reasons for it; it never writes a revision, `Settings.activeTargetProfile` or any cache.
 *
 * Order (each step only narrows the next):
 *   1. status: needs_profile → held → off (off still computes a preview) → active;
 *   2. exercise load, deduplicated: a hand log of a synced session is that session (the week summary's
 *      rule, lib/health/workouts.ts), and a workout adds only the part of its window that no active-
 *      energy sample already covers (a whole-day source covers every window);
 *   3. intra-day: the load against the usual activity scaled to the elapsed day (the baseline is
 *      multiplied by the day's progress; actuals are never divided by it), dampened by the mode;
 *   4. sleep and recovery: context only — poor sleep never cuts food;
 *   5. weekly roll: the last 7 recorded days, unlogged days excluded, capped at ±150 kcal;
 *   6. macros: protein locked (it may rise on a heavy strength day without a pin), carbs first,
 *      then fat; every floor holds after integer rounding;
 *   7. drivers and a neutral summary.
 *
 * Fails closed: an unknown eligibility, a minor or any pace hold returns `held` and no delta.
 * With no floors on the revision or a calorie pin for the day type, nothing is ever cut.
 */
import type { WorkoutModality } from "@/lib/health/contract";
import { withoutManualCopies } from "@/lib/health/workouts";
import type { Macros } from "@/lib/types";
import type {
  LiquidActiveEnergy, LiquidAdjustment, LiquidBaseline, LiquidDriver, LiquidDynamicInput, LiquidDynamicResult,
  LiquidFloors, LiquidMode, LiquidRecentDay, LiquidWeekDay, LiquidWorkout, RecoveryState,
} from "@/lib/nutrition/liquid-dynamic-types";

export const LIQUID_DYNAMIC_VERSION = "liquid-1.0.0";
export const DAMPENING: Record<LiquidMode, number> = { gentle: 0.35, balanced: 0.5, performance: 0.65 };
export const INTRA_DAY_MAX_ADD_KCAL = 450;
export const INTRA_DAY_MAX_CUT_KCAL = 200;
export const WEEKLY_ROLL_CAP_KCAL = 150;
/** Half the recent daily gap, spread into today; the cap above bounds it. */
export const WEEKLY_ROLL_FRACTION = 0.5;
export const WEEKLY_ROLL_DAYS = 7;
export const WEEKLY_ROLL_MIN_LOGGED_DAYS = 3;
export const SLEEP_OPTIMAL_MIN = 420;
export const SLEEP_OPTIMAL_MAX = 540;
export const SLEEP_POOR_BELOW_MIN = 360;
export const READINESS_LOW = 60;
export const READINESS_PRIMED = 80;
export const HRV_LOW_RATIO = 0.8;
export const RHR_HIGH_DELTA_BPM = 7;
export const RECOVERY_BASELINE_MIN_DAYS = 3;
export const HEAVY_SESSION_KCAL = 300;
export const HEAVY_SESSION_MINUTES = 45;
export const HEAVY_SESSION_RPE = 7;
export const PROTEIN_BONUS_MAX_G = 10;
/** The share of a heavy-strength surplus that may go to protein before the 10 g cap. */
export const PROTEIN_BONUS_SHARE = 0.1;
export const CARB_SHARE: Record<WorkoutModality | "none", number> = {
  endurance: 0.85, hiit: 0.85, strength: 0.7, recovery: 0.75, other: 0.75, none: 0.75 };
export const RECOVERY_FUEL_CARB_SHARE = 1;
/** A hand-logged session with no number: a modest per-minute figure, never the vendor's. */
export const DEFAULT_KCAL_PER_MIN: Record<WorkoutModality, number> = {
  strength: 5, endurance: 8, hiit: 9, recovery: 3, other: 5 };
export const BAND_BASE_KCAL = 100;
export const BAND_UNCERTAIN_FACTOR = 1.5;
const KCAL_PER_G = { protein: 4, carbs: 4, fat: 9 } as const;
const MODALITY_ORDER: WorkoutModality[] = ["strength", "endurance", "hiit", "recovery", "other"];
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export const COPY = {
  needsProfile: "Finish your profile to see your targets.",
  held: "Your plan stays on its set targets. Daily adjustments are paused for this account.",
  off: "Daily adjustments are off. Your plan stays on its set targets.",
  steady: "Today matches your plan.",
} as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const addDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

function covered(windows: LiquidActiveEnergy["windows"], start: number, end: number): number {
  const parts = windows.map((w) => [Math.max(start, Date.parse(w.start)), Math.min(end, Date.parse(w.end))])
    .filter(([lo, hi]) => hi > lo).sort((a, b) => a[0] - b[0]);
  let sum = 0;
  let reach = start;
  for (const [lo, hi] of parts) {
    const from = Math.max(lo, reach);
    if (hi > from) { sum += hi - from; reach = hi; }
  }
  return sum;
}

type Session = { modality: WorkoutModality; minutes: number; kcal: number; added: number; heavy: boolean };

function sessionsOf(workouts: LiquidWorkout[], energy: LiquidActiveEnergy, asOf: number): Session[] {
  const out: Session[] = [];
  const countedWindows: LiquidActiveEnergy["windows"] = [...energy.windows];
  // Process synced device sessions before manual ones, then earlier / larger sessions first so
  // overlapping duplicates never double-count the same time window.
  const ordered = withoutManualCopies(workouts).sort((a, b) => {
    const aDevice = a.source !== undefined && a.source !== "manual" ? 0 : 1;
    const bDevice = b.source !== undefined && b.source !== "manual" ? 0 : 1;
    if (aDevice !== bDevice) return aDevice - bDevice;
    return Date.parse(a.start) - Date.parse(b.start) || (b.activeKcal ?? 0) - (a.activeKcal ?? 0);
  });
  for (const w of ordered) {
    const start = Date.parse(w.start);
    const end = Math.min(Date.parse(w.end), asOf);
    if (!(end > start)) continue; // not started yet, or malformed
    const minutes = (end - start) / MINUTE_MS;
    const fullMinutes = (Date.parse(w.end) - start) / MINUTE_MS;
    const kcal = w.activeKcal !== null
      ? w.activeKcal * (minutes / fullMinutes)
      : DEFAULT_KCAL_PER_MIN[w.modality] * minutes;
    const syncedDevice = w.source !== undefined && w.source !== "manual";
    const overlapsDeviceEnergy = energy.kcal !== null && covered(energy.windows, start, end) > 0;
    // A synced HealthKit workout whose window overlaps active_energy samples is already reflected in
    // those samples even when discrete intervals have small gaps between them.
    const share = energy.coverage === "whole_day" || (syncedDevice && overlapsDeviceEnergy)
      ? 1
      : covered(countedWindows, start, end) / (end - start);
    const heavy = kcal >= HEAVY_SESSION_KCAL
      || (minutes >= HEAVY_SESSION_MINUTES && (w.rpe ?? 0) >= HEAVY_SESSION_RPE);
    out.push({ modality: w.modality, minutes, kcal, added: kcal * (1 - share), heavy });
    countedWindows.push({ start: new Date(start).toISOString(), end: new Date(end).toISOString() });
  }
  return out;
}

function dominantOf(sessions: Session[]): WorkoutModality | null {
  let best: WorkoutModality | null = null;
  let bestMinutes = 0;
  for (const modality of MODALITY_ORDER) {
    const minutes = sessions.filter((s) => s.modality === modality).reduce((a, s) => a + s.minutes, 0);
    if (minutes > bestMinutes) { best = modality; bestMinutes = minutes; }
  }
  return best;
}

function lastNightSleep(date: string, days: LiquidRecentDay[]): number | null {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const today = byDate.get(date);
  const prev = byDate.get(addDays(date, -1));
  // A night is filed under the day it began (lib/health/daily.ts), so last night is yesterday's.
  return prev?.sleepMinutes ?? today?.sleepMinutes ?? null;
}

function recoveryOf(date: string, days: LiquidRecentDay[]): RecoveryState {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const today = byDate.get(date);
  const prev = byDate.get(addDays(date, -1));
  const sleep = lastNightSleep(date, days);
  const readiness = today?.readiness ?? prev?.readiness ?? null;
  const hrv = today?.hrv ?? prev?.hrv ?? null;
  const rhr = today?.rhr ?? prev?.rhr ?? null;
  const history = days.filter((d) => d.date < addDays(date, -1) && d.date >= addDays(date, -WEEKLY_ROLL_DAYS));
  const hrvs = history.map((d) => d.hrv).filter((v): v is number => v !== null);
  const rhrs = history.map((d) => d.rhr).filter((v): v is number => v !== null);
  if (sleep === null && readiness === null && hrv === null) return "unknown";

  const lowHrv = hrv !== null && hrvs.length >= RECOVERY_BASELINE_MIN_DAYS && hrv < HRV_LOW_RATIO * mean(hrvs);
  const highRhr = rhr !== null && rhrs.length >= RECOVERY_BASELINE_MIN_DAYS
    && rhr > mean(rhrs) + RHR_HIGH_DELTA_BPM;
  const poor = (sleep !== null && sleep < SLEEP_POOR_BELOW_MIN)
    || (readiness !== null && readiness < READINESS_LOW) || lowHrv || highRhr;
  if (poor) return "recovering";
  const sleepGood = sleep !== null && sleep >= SLEEP_OPTIMAL_MIN && sleep <= SLEEP_OPTIMAL_MAX;
  const readyGood = readiness !== null && readiness >= READINESS_PRIMED;
  const anyShort = (sleep !== null && !sleepGood) || (readiness !== null && !readyGood);
  return (sleepGood || readyGood) && !anyShort ? "primed" : "steady";
}

function weekOf(input: LiquidDynamicInput): { days: LiquidWeekDay[]; roll: number; logged: number } {
  const byDate = new Map(input.recentDays.map((d) => [d.date, d]));
  const days: LiquidWeekDay[] = [];
  for (let i = WEEKLY_ROLL_DAYS; i >= 1; i -= 1) {
    const date = addDays(input.date, -i);
    const d = byDate.get(date);
    days.push({ date, targetKcal: d?.targetKcal ?? null, intakeKcal: d?.intakeKcal ?? null });
  }
  // Unlogged days are unknown, not zero: only days with both numbers count.
  const logged = days.filter((d) => d.intakeKcal !== null && d.targetKcal !== null);
  if (!input.preferences.weeklyRebalance || logged.length < WEEKLY_ROLL_MIN_LOGGED_DAYS) {
    return { days, roll: 0, logged: logged.length };
  }
  const gap = mean(logged.map((d) => (d.intakeKcal as number) - (d.targetKcal as number)));
  const roll = clamp(-gap * WEEKLY_ROLL_FRACTION, -WEEKLY_ROLL_CAP_KCAL, WEEKLY_ROLL_CAP_KCAL);
  return { days, roll: Math.round(roll), logged: logged.length };
}

type SplitContext = { floors: LiquidFloors | null; proteinBonus: boolean; carbShare: number };

/** Protein is locked; energy moves through carbs first, then fat, in whole grams. */
export function splitDelta(base: Macros, kcal: number, ctx: SplitContext): Macros {
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  if (kcal > 0) {
    if (ctx.proteinBonus) protein = Math.min(PROTEIN_BONUS_MAX_G, Math.round((kcal * PROTEIN_BONUS_SHARE) / KCAL_PER_G.protein));
    const rest = kcal - protein * KCAL_PER_G.protein;
    // Whole grams rounded down: the macros never add up to more than the capped energy.
    carbs = Math.floor((rest * ctx.carbShare) / KCAL_PER_G.carbs);
    fat = Math.max(0, Math.floor((rest - carbs * KCAL_PER_G.carbs) / KCAL_PER_G.fat));
  } else if (kcal < 0 && ctx.floors) {
    const need = -kcal;
    const carbRoom = Math.max(0, Math.floor(base.carbs - ctx.floors.carbGMin));
    const cutCarbs = Math.min(carbRoom, Math.floor(need / KCAL_PER_G.carbs));
    const fatRoom = Math.max(0, Math.floor(base.fat - ctx.floors.fatGMin));
    const cutFat = Math.min(fatRoom, Math.floor((need - cutCarbs * KCAL_PER_G.carbs) / KCAL_PER_G.fat));
    carbs = 0 - cutCarbs;
    fat = 0 - cutFat;
  }
  const total = protein * KCAL_PER_G.protein + carbs * KCAL_PER_G.carbs + fat * KCAL_PER_G.fat;
  return { kcal: total, protein, carbs, fat };
}

function signedKcal(n: number): string {
  return `${n > 0 ? "+" : "−"}${Math.abs(Math.round(n))} kcal`;
}

function summaryOf(delta: Macros): string {
  if (delta.kcal > 0) return `Room for about ${delta.kcal} more kcal today, mostly from carbs.`;
  if (delta.kcal < 0) return `About ${-delta.kcal} kcal lighter today, from carbs first. Protein stays the same.`;
  return COPY.steady;
}

type Computed = { adjustment: LiquidAdjustment; drivers: LiquidDriver[];
  exercise: LiquidDynamicResult["exercise"]; dominant: WorkoutModality | null; summary: string };

function compute(input: LiquidDynamicInput, baseline: LiquidBaseline, recovery: RecoveryState,
    rollKcal: number): Computed {
  const base = baseline.macros;
  const sessions = sessionsOf(input.todayWorkouts, input.todayActiveEnergy, Date.parse(input.asOf));
  const dominant = dominantOf(sessions);
  const added = sessions.reduce((a, s) => a + s.added, 0);
  const workoutKcal = sessions.reduce((a, s) => a + s.kcal, 0);
  const activeMeasured = input.todayActiveEnergy.kcal !== null;
  const load = (input.todayActiveEnergy.kcal ?? 0) + added;
  const progress = clamp(input.dayProgressFraction, 0, 1);
  const expected = input.baselineActivityKcal === null ? null : input.baselineActivityKcal * progress;
  const damp = DAMPENING[input.preferences.mode];

  const sleepMinutes = lastNightSleep(input.date, input.recentDays);
  const sleepAdequate = sleepMinutes !== null && sleepMinutes >= SLEEP_POOR_BELOW_MIN;
  const kcalPinned = (input.dayType === "training" ? baseline.pins.trainingKcal : baseline.pins.restKcal) !== null;
  // Missing or poor sleep never allows a calorie cut.
  const cutsAllowed = baseline.floors !== null && !kcalPinned && recovery !== "recovering" && sleepAdequate;
  const floorCut = (v: number) => (cutsAllowed ? v : Math.max(0, v));

  // Unmeasured active energy (null) is never coerced to 0 to create a negative adjustment.
  const rawIntra = expected === null ? 0
    : clamp((load - expected) * damp, -INTRA_DAY_MAX_CUT_KCAL, INTRA_DAY_MAX_ADD_KCAL);
  const intra = activeMeasured ? floorCut(rawIntra) : Math.max(0, rawIntra);
  const roll = floorCut(rollKcal);
  let total = intra + roll;
  if (total < 0 && baseline.floors) total = Math.max(total, Math.min(0, baseline.floors.kcalMin - base.kcal));

  const heavyAny = sessions.some((s) => s.heavy);
  const heavyStrength = sessions.some((s) => s.heavy && s.modality === "strength");
  const carbShare = recovery === "recovering" && heavyAny ? RECOVERY_FUEL_CARB_SHARE : CARB_SHARE[dominant ?? "none"];
  const delta = splitDelta(base, Math.round(total), { floors: baseline.floors,
    proteinBonus: heavyStrength && baseline.pins.proteinG === null, carbShare });
  const dynamic: Macros = { kcal: base.kcal + delta.kcal, protein: base.protein + delta.protein,
    carbs: base.carbs + delta.carbs, fat: base.fat + delta.fat };
  const uncertain = recovery === "recovering" || recovery === "unknown" || expected === null || !activeMeasured;
  const width = BAND_BASE_KCAL * (uncertain ? BAND_UNCERTAIN_FACTOR : 1);
  const bandFloor = cutsAllowed ? (baseline.floors ? baseline.floors.kcalMin : base.kcal) : base.kcal;
  const bandLow = Math.min(dynamic.kcal, Math.max(bandFloor, Math.round(dynamic.kcal - width)));
  const bandHigh = Math.max(bandLow, Math.round(dynamic.kcal + width));

  const drivers: LiquidDriver[] = [];
  const exerciseShare = intra > 0 ? Math.min(intra, workoutKcal * damp) : 0;
  if (sessions.length > 0) {
    const minutes = Math.round(sessions.reduce((a, s) => a + s.minutes, 0));
    drivers.push({ kind: "exercise", label: `${sessions.length} session${sessions.length > 1 ? "s" : ""}, ${minutes} min`,
      deltaKcal: Math.round(exerciseShare), detail: added < workoutKcal - 0.5
        ? "Already counted in your day's active energy, so it is not added twice."
        : "Logged sessions count once." });
  }
  if (expected !== null && Math.round(intra - exerciseShare) !== 0) {
    drivers.push({ kind: "activity", label: "Movement so far", deltaKcal: Math.round(intra - exerciseShare),
      detail: `${Math.round(load)} kcal active against about ${Math.round(expected)} usual by now.` });
  }
  if (recovery === "recovering") {
    drivers.push({ kind: "sleep", label: "Recovery first", deltaKcal: 0,
      detail: heavyAny ? "Short recovery: no reduction today, and extra energy goes to carbs."
        : "Short recovery: no reduction today." });
  } else if (recovery === "primed") {
    drivers.push({ kind: "sleep", label: "Well rested", deltaKcal: 0, detail: "Sleep and readiness look good." });
  }
  if (roll !== 0) {
    drivers.push({ kind: "weekly_roll", label: "Evening out the week", deltaKcal: Math.round(roll),
      detail: `${signedKcal(roll)} spread from the last ${WEEKLY_ROLL_DAYS} logged days.` });
  }
  return { adjustment: { dynamic, delta, band: { low: bandLow, high: bandHigh } },
    drivers, dominant, summary: summaryOf(delta),
    exercise: { sessions: sessions.length, minutes: Math.round(sessions.reduce((a, s) => a + s.minutes, 0)),
      addedKcal: Math.round(added), loadKcal: Math.round(load),
      expectedKcal: expected === null ? null : Math.round(expected) } };
}

function heldOf(e: LiquidDynamicInput["eligibility"]): boolean {
  return e.status !== "ok" || e.isMinor || !e.paceAllowed;
}

export function computeLiquidDynamicNutrition(input: LiquidDynamicInput): LiquidDynamicResult {
  const week = weekOf(input);
  const recovery = recoveryOf(input.date, input.recentDays);
  const shell: LiquidDynamicResult = {
    version: LIQUID_DYNAMIC_VERSION, date: input.date, status: "needs_profile", mode: input.preferences.mode,
    baseline: input.baseline?.macros ?? null, dynamic: null, delta: null, band: null, preview: null,
    recoveryState: recovery, dominantModality: null,
    exercise: { sessions: 0, minutes: 0, addedKcal: 0, loadKcal: 0, expectedKcal: null },
    week: { days: week.days, rollKcal: 0, loggedDays: week.logged }, drivers: [], summary: COPY.needsProfile,
  };
  if (!input.baseline) return shell;
  if (heldOf(input.eligibility)) {
    return {
      ...shell, status: "held", baseline: null, dynamic: null, delta: null, band: null, preview: null,
      week: { days: [], rollKcal: 0, loggedDays: 0 }, drivers: [], summary: COPY.held,
    };
  }

  const c = compute(input, input.baseline, recovery, week.roll);
  const common = { ...shell, dominantModality: c.dominant, exercise: c.exercise, drivers: c.drivers,
    week: { ...shell.week, rollKcal: c.drivers.find((d) => d.kind === "weekly_roll")?.deltaKcal ?? 0 } };
  if (!input.preferences.enabled) return { ...common, status: "off", preview: c.adjustment, summary: COPY.off };
  return { ...common, status: "active", dynamic: c.adjustment.dynamic, delta: c.adjustment.delta,
    band: c.adjustment.band, summary: c.summary };
}
