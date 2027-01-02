// Pure deterministic Liquid Dynamic Nutrition overlay; never mutates the baseline target revision.
import type { WorkoutModality } from "@/lib/health/contract";
import { withoutManualCopies } from "@/lib/health/workouts";
import type { Macros } from "@/lib/types";
import type { LiquidActiveEnergy, LiquidAdjustment, LiquidBaseline, LiquidDriver, LiquidDynamicInput, LiquidDynamicResult,
  LiquidFloors, LiquidMode, LiquidRecentDay, LiquidWeekDay, LiquidWorkout,
  RecoveryState } from "@/lib/nutrition/liquid-dynamic-types";

const LIQUID_DYNAMIC_VERSION = "liquid-1.0.0";
const DAMPENING: Record<LiquidMode, number> = { gentle: 0.35, balanced: 0.5, performance: 0.65 };
export const INTRA_DAY_MAX_ADD_KCAL = 450;
export const INTRA_DAY_MAX_CUT_KCAL = 200;
export const WEEKLY_ROLL_CAP_KCAL = 150;
export const WEEKLY_ROLL_DAYS = 7;
const [WEEKLY_ROLL_FRACTION, WEEKLY_ROLL_MIN_LOGGED_DAYS] = [0.5, 3];
const [SLEEP_OPTIMAL_MIN, SLEEP_OPTIMAL_MAX, SLEEP_POOR_BELOW_MIN] = [420, 540, 360];
const [READINESS_LOW, READINESS_PRIMED, HRV_LOW_RATIO, RHR_HIGH_DELTA_BPM, RECOVERY_BASELINE_MIN_DAYS] = [60, 80, 0.8, 7, 3];
const [HEAVY_SESSION_KCAL, HEAVY_SESSION_MINUTES, HEAVY_SESSION_RPE] = [300, 45, 7];
export const PROTEIN_BONUS_MAX_G = 10;
const [PROTEIN_BONUS_SHARE, RECOVERY_FUEL_CARB_SHARE] = [0.1, 1];
const CARB_SHARE: Record<WorkoutModality | "none", number> = { endurance: 0.85, hiit: 0.85, strength: 0.7, recovery: 0.75, other: 0.75, none: 0.75 };
export const DEFAULT_KCAL_PER_MIN: Record<WorkoutModality, number> = { strength: 5, endurance: 8, hiit: 9, recovery: 3, other: 5 };
export const BAND_BASE_KCAL = 100;
const BAND_UNCERTAIN_FACTOR = 1.5;
const KCAL_PER_G = { protein: 4, carbs: 4, fat: 9 } as const;
const MODALITY_ORDER: WorkoutModality[] = ["strength", "endurance", "hiit", "recovery", "other"];
const [MINUTE_MS, DAY_MS] = [60_000, 86_400_000];

export const COPY = {
  needsProfile: "Finish your profile to see your targets.",
  held: "Your plan stays on its set targets. Daily adjustments are paused for this account.",
  off: "Daily adjustments are off. Your plan stays on its set targets.",
  steady: "Today matches your plan.",
} as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const signedKcal = (n: number) => `${n > 0 ? "+" : "−"}${Math.abs(Math.round(n))} kcal`;

function covered(windows: LiquidActiveEnergy["windows"], start: number, end: number): number {
  const parts = windows.map((w) => [Math.max(start, Date.parse(w.start)), Math.min(end, Date.parse(w.end))]).filter(([lo, hi]) => hi > lo).sort((a, b) => a[0] - b[0]);
  let [sum, reach] = [0, start];
  for (const [lo, hi] of parts) {
    const from = Math.max(lo, reach);
    if (hi > from) { sum += hi - from; reach = hi; }
  }
  return sum;
}

type Window = LiquidActiveEnergy["windows"][number];
/** Share of a session that is already counted, by the measured energy or an earlier overlapping session.
 *  Raw readings during a synced session hold all of it. Hourly totals hold at most the energy left in them
 *  (`left`), which each session uses up in turn; for a session logged by hand, also no more than the time they span. */
function countedShare(energy: LiquidActiveEnergy, left: Map<Window, number>, earlier: Window[], start: number, end: number, kcal: number, synced: boolean): number {
  if (energy.coverage === "whole_day") return 1;
  const shareOf = (windows: Window[]) => covered(windows, start, end) / (end - start);
  const hit = energy.windows.filter((w) => Date.parse(w.start) < end && Date.parse(w.end) > start);
  const [before, union] = [shareOf(earlier), shareOf([...hit, ...earlier])];
  if (hit.length > 0 && kcal > 0 && hit.every((w) => w.kcal !== undefined)) {
    const cap = kcal * ((synced ? 1 : union) - before);
    let need = cap;
    for (const w of hit) {
      const used = Math.min(left.get(w) ?? 0, need);
      left.set(w, (left.get(w) ?? 0) - used);
      need -= used;
    }
    return before + (cap - need) / kcal;
  }
  if (hit.length > 0 && synced && energy.kcal !== null) return 1;
  const measured = shareOf(hit);
  return Math.max(measured, Math.min(union, measured + before));
}

type Session = { modality: WorkoutModality; minutes: number; kcal: number; added: number; heavy: boolean };
function sessionsOf(workouts: LiquidWorkout[], energy: LiquidActiveEnergy, asOf: number): Session[] {
  const out: Session[] = [];
  const earlier: Window[] = [];
  const left = new Map(energy.windows.map((w) => [w, w.kcal ?? 0]));
  // Synced device sessions first, then earlier/larger sessions so overlapping duplicates count once.
  const ordered = withoutManualCopies(workouts).sort((a, b) =>
    ((a.source && a.source !== "manual" ? 0 : 1) - (b.source && b.source !== "manual" ? 0 : 1))
    || Date.parse(a.start) - Date.parse(b.start) || (b.activeKcal ?? 0) - (a.activeKcal ?? 0));
  for (const w of ordered) {
    const [start, end] = [Date.parse(w.start), Math.min(Date.parse(w.end), asOf)];
    if (!(end > start)) continue;
    const [minutes, fullMinutes] = [(end - start) / MINUTE_MS, (Date.parse(w.end) - start) / MINUTE_MS];
    const kcal = w.activeKcal !== null ? w.activeKcal * (minutes / fullMinutes) : DEFAULT_KCAL_PER_MIN[w.modality] * minutes;
    const syncedDevice = w.source !== undefined && w.source !== "manual";
    const share = countedShare(energy, left, earlier, start, end, kcal, syncedDevice);
    out.push({ modality: w.modality, minutes, kcal, added: kcal * (1 - share), heavy: kcal >= HEAVY_SESSION_KCAL || (minutes >= HEAVY_SESSION_MINUTES && (w.rpe ?? 0) >= HEAVY_SESSION_RPE) });
    earlier.push({ start: new Date(start).toISOString(), end: new Date(end).toISOString() });
  }
  return out;
}

function dominantOf(sessions: Session[]): WorkoutModality | null {
  let [best, bestMinutes]: [WorkoutModality | null, number] = [null, 0];
  for (const modality of MODALITY_ORDER) {
    const minutes = sessions.filter((s) => s.modality === modality).reduce((a, s) => a + s.minutes, 0);
    if (minutes > bestMinutes) { best = modality; bestMinutes = minutes; }
  }
  return best;
}

function recoveryOf(date: string, days: LiquidRecentDay[]): { recovery: RecoveryState; sleepMinutes: number | null; disputed: boolean } {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const [today, prev] = [byDate.get(date), byDate.get(addDays(date, -1))];
  const sleep = prev?.sleepMinutes ?? null; // Filed under the evening before the morning it ended (lib/health/night.ts): one under today has not ended yet.
  const least = prev?.shortestSleepMinutes ?? null; const disputed = sleep !== null && sleep >= SLEEP_POOR_BELOW_MIN && least !== null && least < SLEEP_POOR_BELOW_MIN;
  const [readiness, hrv, rhr] = [today?.readiness ?? prev?.readiness ?? null, today?.hrv ?? prev?.hrv ?? null, today?.rhr ?? prev?.rhr ?? null];
  const history = days.filter((d) => d.date < addDays(date, -1) && d.date >= addDays(date, -WEEKLY_ROLL_DAYS));
  const hrvSource = (today?.hrv != null ? today : prev)?.hrvSource;
  const rhrSource = (today?.rhr != null ? today : prev)?.rhrSource;
  const hrvs = history.flatMap((d) => hrvSource && d.hrvSource === hrvSource && d.hrv !== null ? [d.hrv] : []);
  const rhrs = history.flatMap((d) => rhrSource && d.rhrSource === rhrSource && d.rhr !== null ? [d.rhr] : []);
  if (sleep === null && readiness === null && hrv === null) return { recovery: "unknown", sleepMinutes: sleep, disputed };
  const poor = (sleep !== null && sleep < SLEEP_POOR_BELOW_MIN) || (readiness !== null && readiness < READINESS_LOW)
    || (hrv !== null && hrvs.length >= RECOVERY_BASELINE_MIN_DAYS && hrv < HRV_LOW_RATIO * mean(hrvs))
    || (rhr !== null && rhrs.length >= RECOVERY_BASELINE_MIN_DAYS && rhr > mean(rhrs) + RHR_HIGH_DELTA_BPM);
  if (poor) return { recovery: "recovering", sleepMinutes: sleep, disputed };
  const sleepGood = sleep !== null && !disputed && sleep >= SLEEP_OPTIMAL_MIN && sleep <= SLEEP_OPTIMAL_MAX;
  const readyGood = readiness !== null && readiness >= READINESS_PRIMED;
  return { recovery: (sleepGood || readyGood) && !((sleep !== null && !sleepGood) || (readiness !== null && !readyGood)) ? "primed" : "steady", sleepMinutes: sleep, disputed };
}

function weekOf(input: LiquidDynamicInput): { days: LiquidWeekDay[]; roll: number; logged: number } {
  const byDate = new Map(input.recentDays.map((d) => [d.date, d]));
  const days = Array.from({ length: WEEKLY_ROLL_DAYS }, (_, idx) => {
    const date = addDays(input.date, idx - WEEKLY_ROLL_DAYS);
    const d = byDate.get(date);
    return { date, targetKcal: d?.targetKcal ?? null, intakeKcal: d?.intakeKcal ?? null };
  });
  const logged = days.filter((d) => d.intakeKcal !== null && d.targetKcal !== null);
  if (!input.preferences.weeklyRebalance || logged.length < WEEKLY_ROLL_MIN_LOGGED_DAYS) return { days, roll: 0, logged: logged.length };
  const gap = mean(logged.map((d) => (d.intakeKcal as number) - (d.targetKcal as number)));
  return { days, roll: Math.round(clamp(-gap * WEEKLY_ROLL_FRACTION, -WEEKLY_ROLL_CAP_KCAL, WEEKLY_ROLL_CAP_KCAL)), logged: logged.length };
}

/** Splits a kcal delta across whole grams: protein locked (optional heavy-strength bonus), carbs first, then fat. */
export function splitDelta(base: Macros, kcal: number, ctx: { floors: LiquidFloors | null; proteinBonus: boolean; carbShare: number }): Macros {
  let [protein, carbs, fat] = [0, 0, 0];
  if (kcal > 0) {
    if (ctx.proteinBonus) protein = Math.min(PROTEIN_BONUS_MAX_G, Math.round((kcal * PROTEIN_BONUS_SHARE) / KCAL_PER_G.protein));
    const rest = kcal - protein * KCAL_PER_G.protein;
    carbs = Math.floor((rest * ctx.carbShare) / KCAL_PER_G.carbs);
    fat = Math.max(0, Math.floor((rest - carbs * KCAL_PER_G.carbs) / KCAL_PER_G.fat));
  } else if (kcal < 0 && ctx.floors) {
    const need = -kcal;
    const cutCarbs = Math.min(Math.max(0, Math.floor(base.carbs - ctx.floors.carbGMin)), Math.floor(need / KCAL_PER_G.carbs));
    const cutFat = Math.min(Math.max(0, Math.floor(base.fat - ctx.floors.fatGMin)), Math.floor((need - cutCarbs * KCAL_PER_G.carbs) / KCAL_PER_G.fat));
    carbs = 0 - cutCarbs; fat = 0 - cutFat;
  }
  return { kcal: protein * KCAL_PER_G.protein + carbs * KCAL_PER_G.carbs + fat * KCAL_PER_G.fat, protein, carbs, fat };
}

function compute(input: LiquidDynamicInput, baseline: LiquidBaseline, { recovery, sleepMinutes, disputed }: ReturnType<typeof recoveryOf>, rollKcal: number) {
  const base = baseline.macros;
  const sessions = sessionsOf(input.todayWorkouts, input.todayActiveEnergy, Date.parse(input.asOf));
  const dominant = dominantOf(sessions);
  const [added, workoutKcal] = [sessions.reduce((a, s) => a + s.added, 0), sessions.reduce((a, s) => a + s.kcal, 0)];
  const activeMeasured = input.todayActiveEnergy.kcal !== null;
  const load = (input.todayActiveEnergy.kcal ?? 0) + added;
  const expected = input.baselineActivityKcal === null ? null : input.baselineActivityKcal * clamp(input.dayProgressFraction, 0, 1);
  const damp = DAMPENING[input.preferences.mode];
  const kcalPinned = (input.dayType === "training" ? baseline.pins.trainingKcal : baseline.pins.restKcal) !== null;
  const cutsAllowed = baseline.floors !== null && !kcalPinned && recovery !== "recovering" && !disputed && sleepMinutes !== null && sleepMinutes >= SLEEP_POOR_BELOW_MIN;
  const floorCut = (v: number) => (cutsAllowed ? v : Math.max(0, v));
  const rawIntra = expected === null ? 0 : clamp((load - expected) * damp, -INTRA_DAY_MAX_CUT_KCAL, INTRA_DAY_MAX_ADD_KCAL);
  const [intra, roll] = [activeMeasured ? floorCut(rawIntra) : Math.max(0, rawIntra), floorCut(rollKcal)];
  let total = intra + roll;
  if (total < 0 && baseline.floors) total = Math.max(total, Math.min(0, baseline.floors.kcalMin - base.kcal));

  const [heavyAny, heavyStrength] = [sessions.some((s) => s.heavy), sessions.some((s) => s.heavy && s.modality === "strength")];
  const delta = splitDelta(base, Math.round(total), { floors: baseline.floors, proteinBonus: heavyStrength && baseline.pins.proteinG === null, carbShare: recovery === "recovering" && heavyAny ? RECOVERY_FUEL_CARB_SHARE : CARB_SHARE[dominant ?? "none"] });
  const dynamic: Macros = { kcal: base.kcal + delta.kcal, protein: base.protein + delta.protein, carbs: base.carbs + delta.carbs, fat: base.fat + delta.fat };
  const width = BAND_BASE_KCAL * (recovery === "recovering" || recovery === "unknown" || expected === null || !activeMeasured ? BAND_UNCERTAIN_FACTOR : 1);
  const bandLow = Math.min(dynamic.kcal, Math.max(cutsAllowed ? (baseline.floors ? baseline.floors.kcalMin : base.kcal) : base.kcal, Math.round(dynamic.kcal - width)));
  const adjustment: LiquidAdjustment = { dynamic, delta, band: { low: bandLow, high: Math.max(bandLow, Math.round(dynamic.kcal + width)) } };

  const drivers: LiquidDriver[] = [];
  const totalMin = Math.round(sessions.reduce((a, s) => a + s.minutes, 0));
  const exerciseShare = intra > 0 ? Math.min(intra, workoutKcal * damp) : 0;
  if (sessions.length > 0) drivers.push({ kind: "exercise", label: `${sessions.length} session${sessions.length > 1 ? "s" : ""}, ${totalMin} min`, deltaKcal: Math.round(exerciseShare), detail: added < workoutKcal - 0.5 ? "Already counted in your day's active energy, so it is not added twice." : "Logged sessions count once." });
  if (expected !== null && Math.round(intra - exerciseShare) !== 0) drivers.push({ kind: "activity", label: "Movement so far", deltaKcal: Math.round(intra - exerciseShare), detail: `${Math.round(load)} kcal active against about ${Math.round(expected)} usual by now.` });
  if (recovery === "recovering") drivers.push({ kind: "sleep", label: "Recovery first", deltaKcal: 0, detail: heavyAny ? "Short recovery: no reduction today, and extra energy goes to carbs." : "Short recovery: no reduction today." });
  else if (disputed) drivers.push({ kind: "sleep", label: "Sleep records differ", deltaKcal: 0, detail: "One record of last night shows under 6 hours: no reduction today." });
  else if (recovery === "primed") drivers.push({ kind: "sleep", label: "Well rested", deltaKcal: 0, detail: "Sleep and readiness look good." });
  if (roll !== 0) drivers.push({ kind: "weekly_roll", label: "Evening out the week", deltaKcal: Math.round(roll), detail: `${signedKcal(roll)} spread from the last ${WEEKLY_ROLL_DAYS} logged days.` });
  const summary = delta.kcal > 0 ? `Room for about ${delta.kcal} more kcal today, mostly from carbs.` : delta.kcal < 0 ? `About ${-delta.kcal} kcal lighter today, from carbs first. Protein stays the same.` : COPY.steady;
  return { adjustment, drivers, dominant, summary, exercise: { sessions: sessions.length, minutes: totalMin, addedKcal: Math.round(added), loadKcal: activeMeasured || sessions.length > 0 ? Math.round(load) : null, expectedKcal: expected === null ? null : Math.round(expected) } };
}

export function computeLiquidDynamicNutrition(input: LiquidDynamicInput): LiquidDynamicResult {
  const week = weekOf(input);
  const rest = recoveryOf(input.date, input.recentDays);
  const shell: LiquidDynamicResult = {
    version: LIQUID_DYNAMIC_VERSION, date: input.date, status: "needs_profile", mode: input.preferences.mode,
    baseline: input.baseline?.macros ?? null, dynamic: null, delta: null, band: null, preview: null,
    recoveryState: rest.recovery, dominantModality: null,
    exercise: { sessions: 0, minutes: 0, addedKcal: 0, loadKcal: null, expectedKcal: null },
    week: { days: week.days, rollKcal: 0, loggedDays: week.logged }, drivers: [], summary: COPY.needsProfile,
  };
  if (!input.baseline) return shell;
  if (input.eligibility.status !== "ok" || input.eligibility.isMinor || !input.eligibility.paceAllowed) {
    return { ...shell, status: "held", baseline: null, week: { days: [], rollKcal: 0, loggedDays: 0 }, summary: COPY.held };
  }
  const c = compute(input, input.baseline, rest, week.roll);
  const common = { ...shell, dominantModality: c.dominant, exercise: c.exercise, drivers: c.drivers, week: { ...shell.week, rollKcal: c.drivers.find((d) => d.kind === "weekly_roll")?.deltaKcal ?? 0 } };
  return input.preferences.enabled
    ? { ...common, status: "active", dynamic: c.adjustment.dynamic, delta: c.adjustment.delta, band: c.adjustment.band, summary: c.summary }
    : { ...common, status: "off", preview: c.adjustment, summary: COPY.off };
}
