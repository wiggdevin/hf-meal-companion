import type { LiquidDynamicInput, LiquidRecentDay, LiquidWorkout } from "@/lib/nutrition/liquid-dynamic-types";
import type { Macros } from "@/lib/types";

export const [USER, LIQUID_DATE] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "2026-12-10"];
export const MACROS: Macros = { kcal: 2200, protein: 160, carbs: 230, fat: 70 };
export const known = (value: number) => ({ value, status: "known" as const, sourceRevisionId: 1 });
export const visible = (m: string) =>
  m.replace(/<span class="sr-only">.*?<\/span>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
export const liquidDay = (date: string, extra: Partial<LiquidRecentDay> = {}): LiquidRecentDay => ({
  date, activeKcal: null, steps: null, sleepMinutes: null, hrv: null, rhr: null,
  readiness: null, intakeKcal: null, targetKcal: null, ...extra,
});
export const liquidWorkout = (over: Partial<LiquidWorkout> = {}): LiquidWorkout => ({
  modality: "strength", start: `${LIQUID_DATE}T13:00:00.000Z`, end: `${LIQUID_DATE}T14:00:00.000Z`,
  activeKcal: 400, rpe: 8, ...over,
});
export const flatEnergy = (kcal: number | null, windows: { start: string; end: string }[] = []) =>
  ({ kcal, coverage: "intervals" as const, windows });
export const liquidInput = (over: Partial<LiquidDynamicInput> = {}): LiquidDynamicInput => ({
  date: LIQUID_DATE, asOf: `${LIQUID_DATE}T17:00:00.000Z`,
  baseline: { macros: MACROS, floors: { kcalMin: 1600, proteinGMin: 120, fatGMin: 50, carbGMin: 100 },
    pins: { trainingKcal: null, restKcal: null, proteinG: null }, goal: "maintain" },
  dayType: "training", eligibility: { status: "ok", paceAllowed: true, isMinor: false },
  preferences: { enabled: true, mode: "balanced", weeklyRebalance: true }, todayWorkouts: [],
  todayActiveEnergy: flatEnergy(300), recentDays: [liquidDay("2026-12-09", { sleepMinutes: 450 })],
  baselineActivityKcal: 600, dayProgressFraction: 0.5, ...over,
});
export function prng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
