/** Display-only BMR and health-window helpers (never imported on the target path). */
import type { DailyHealthRow } from "@/lib/health/contract";
export type Sex = "female" | "male" | "unspecified";
export type BodyProfile = { heightCm: number | null; birthYear: number | null; sex: Sex | null; bodyFatPct: number | null };
export type ProfileState = { status: "ready"; profile: BodyProfile | null } | { status: "unavailable" };
export type ActiveEnergy = { avgKcal: number; daysWithData: number; sourceKinds: string[] };
export const EMPTY_BODY_PROFILE: BodyProfile = { heightCm: null, birthYear: null, sex: null, bodyFatPct: null };
export const PROFILE_UNAVAILABLE: ProfileState = { status: "unavailable" };
export const profileState = (profile: BodyProfile | null): ProfileState => ({ status: "ready", profile });
export const ACTIVITY_WINDOW_DAYS = 7;
export const WEIGHT_MAX_AGE_DAYS = 14;
export const bmrMifflinStJeor = (weightKg: number, heightCm: number, ageYears: number, sex: Sex): number =>
  10 * weightKg + 6.25 * heightCm - 5 * ageYears + (sex === "female" ? -161 : sex === "unspecified" ? -78 : 5);
export const bmrKatchMcArdle = (weightKg: number, bodyFatPct: number): number =>
  370 + 21.6 * weightKg * (1 - bodyFatPct / 100);
export const ageYears = (birthYear: number, localDate: string): number => Number(localDate.slice(0, 4)) - birthYear;
const inWindow = (day: DailyHealthRow, localDate: string, windowDays: number) => {
  const age = Math.round((Date.parse(`${localDate}T00:00:00Z`) - Date.parse(`${day.local_date}T00:00:00Z`)) / 86_400_000);
  return age >= 0 && age < windowDays;
};
export function latestWeightKg(days: readonly DailyHealthRow[], localDate: string): number | null {
  let latest: { date: string; kg: number } | null = null;
  for (const day of days) {
    if (day.body_mass_kg === null || !inWindow(day, localDate, WEIGHT_MAX_AGE_DAYS + 1)) continue;
    if (!latest || day.local_date > latest.date) latest = { date: day.local_date, kg: day.body_mass_kg };
  }
  return latest?.kg ?? null;
}
export function activeEnergy7d(days: readonly DailyHealthRow[], localDate: string): ActiveEnergy {
  const measured = days.filter((d) => d.active_kcal !== null && inWindow(d, localDate, ACTIVITY_WINDOW_DAYS));
  const total = measured.reduce((sum, d) => sum + (d.active_kcal ?? 0), 0);
  const sourceKinds: string[] = [];
  for (const day of [...measured].sort((a, b) => (a.local_date < b.local_date ? 1 : -1))) {
    const kind = day.provenance?.active_energy?.kind;
    if (kind && !sourceKinds.includes(kind)) sourceKinds.push(kind);
  }
  return { avgKcal: measured.length ? total / measured.length : 0, daysWithData: measured.length, sourceKinds };
}
