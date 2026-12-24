// Pure 28-day trends series, intake, and formatting helpers (missing data stays null, never 0).
import type { DailyHealthRow } from "@/lib/health/contract";
import { kgToLb, lbToKg, type WeightUnit } from "@/lib/health/units";
import { snapshotMacros } from "@/lib/plan/entry-macros";
import { slotHasOwnLog, storedEatenLines } from "@/lib/plan/eaten-estimate";
import { resolveTargets, targetDayType } from "@/lib/targets";
import { itemKcal } from "@/lib/nutrients/energy";
import type { DayType, LoggedItem, SlotId, Store, StoredDay } from "@/lib/types";
import { formatWater, type WaterUnit } from "@/lib/water-units";

export type TrendMetric = "kcal" | "protein" | "water" | "sleep" | "activity" | "weight";
export type TrendDay = {
  date: string; weekday: number; today: boolean; dayType: DayType; kcal: number | null; protein: number | null;
  intakePartial: boolean; proteinPartial: boolean; kcalTarget: number | null; proteinTarget: number | null;
  fullyLogged: boolean; cups: number | null; waterGoal: number | null; sleepMin: number | null;
  activeKcal: number | null; steps: number | null; weightKg: number | null;
};
export type TrendPoint = { date: string; end: string; value: number | null; target: number | null; partial: boolean; days: number; span: number; training: boolean };
export type MacroKey = "kcal" | "protein" | "carbs" | "fat";
export const MACRO_KEYS: readonly MacroKey[] = ["kcal", "protein", "carbs", "fat"];
type MacroIntake = { value: number | null; partial: boolean };
export type DayMacroIntake = Record<MacroKey, MacroIntake>;

const SNAPSHOT_CODE: Record<Exclude<MacroKey, "kcal">, string> = { protein: "protein", carbs: "carbohydrate", fat: "fat_total" };
const finite = (v: number | null | undefined): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const mean = (xs: number[]): number | null => (xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length);
const round1 = (n: number) => Math.round(n * 10) / 10;

export function isoShift(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
export const windowDates = (end: string, n: number): string[] => Array.from({ length: n }, (_, i) => isoShift(end, i - (n - 1)));
const weekdayOf = (date: string) => { const [y, m, d] = date.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };

function itemMeasures(item: LoggedItem, key: MacroKey): boolean {
  const snapshot = item.snapshot ?? {};
  if (Object.keys(snapshot).length === 0) return false;
  if (key === "kcal") return itemKcal(snapshot) !== null;
  const amount = (snapshot as Record<string, { amount?: unknown } | undefined>)[SNAPSHOT_CODE[key]]?.amount;
  return (typeof amount === "number" || (typeof amount === "string" && amount.trim() !== "")) && Number.isFinite(Number(amount));
}

function intakeRecords(day: StoredDay | undefined) {
  if (!day) return null;
  const entries = day.extras ?? [];
  const eaten = Object.entries(day.eaten ?? {}).filter(([, at]) => !!at).map(([slot]) => slot as SlotId);
  return entries.length === 0 && eaten.length === 0 ? null : { entries, eaten };
}

export function dayIntake(day: StoredDay | undefined): { kcal: number | null; protein: number | null; partial: boolean; proteinPartial: boolean } | null {
  const rec = intakeRecords(day);
  if (!rec) return null;
  const keys = ["kcal", "protein"] as const;
  const sum = { kcal: 0, protein: 0 };
  const measured = { kcal: false, protein: false };
  const missing = { kcal: false, protein: false };
  let floor = false;
  for (const entry of rec.entries) {
    if (entry.nutritionPartial || entry.massUnknown) floor = true;
    const items = entry.items ?? [];
    if (items.length === 0) { missing.kcal = true; missing.protein = true; continue; }
    const macros = snapshotMacros(items.filter((i) => Object.keys(i.snapshot ?? {}).length > 0));
    for (const key of keys) {
      if (macros && items.some((i) => itemMeasures(i, key))) { sum[key] += macros[key]; measured[key] = true; }
      if (items.some((i) => !itemMeasures(i, key))) missing[key] = true;
    }
  }
  for (const slot of rec.eaten) {
    const lines = storedEatenLines(day!, slot);
    if (!lines) { if (!slotHasOwnLog(day!, slot)) floor = true; continue; }
    for (const line of lines) for (const key of keys) {
      const value = line.macros?.[key];
      if (typeof value === "number" && Number.isFinite(value)) { sum[key] += value; measured[key] = true; }
      else missing[key] = true;
    }
  }
  const partial = { kcal: floor || missing.kcal, protein: floor || missing.protein };
  const val = (k: "kcal" | "protein") => (measured[k] ? (partial[k] ? Math.floor(sum[k]) : Math.round(sum[k])) : null);
  return { kcal: val("kcal"), protein: val("protein"), partial: partial.kcal, proteinPartial: partial.protein };
}

export function dayMacroIntake(day: StoredDay | undefined): DayMacroIntake | null {
  const rec = intakeRecords(day);
  if (!rec) return null;
  const sum: Record<MacroKey, number> = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  const measured: Record<MacroKey, boolean> = { kcal: false, protein: false, carbs: false, fat: false };
  const missing: Record<MacroKey, boolean> = { kcal: false, protein: false, carbs: false, fat: false };
  let floor = false;
  const add = (key: MacroKey, value: number | undefined, known: boolean) => {
    if (known && typeof value === "number" && Number.isFinite(value)) { sum[key] += value; measured[key] = true; }
    else missing[key] = true;
  };
  for (const entry of rec.entries) {
    if (entry.nutritionPartial || entry.massUnknown) floor = true;
    const items = entry.items ?? [];
    for (const key of MACRO_KEYS) {
      if (items.length === 0) add(key, entry.macros?.[key], true);
      else for (const item of items) add(key, item.macros?.[key], itemMeasures(item, key));
    }
  }
  for (const slot of rec.eaten) {
    const lines = storedEatenLines(day!, slot);
    if (!lines) { if (!slotHasOwnLog(day!, slot)) floor = true; continue; }
    for (const line of lines) for (const key of MACRO_KEYS) add(key, line.macros?.[key], !!line.macros);
  }
  return Object.fromEntries(MACRO_KEYS.map((k) => [k, { value: measured[k] ? sum[k] : null, partial: floor || missing[k] }])) as DayMacroIntake;
}

export function buildTrendDays({ store, today, dates, cups, waterGoal, health }: {
  store: Store; today: string; dates: string[]; cups: ReadonlyMap<string, number> | null;
  waterGoal: ((date: string, dayType: DayType, store?: Store) => number | null) | null; health: DailyHealthRow[] | null;
}): TrendDay[] {
  const rows = new Map((health ?? []).map((row) => [row.local_date, row]));
  return dates.map((date) => {
    const day = store.days[date];
    const dayType = targetDayType(date, day?.dayTypeOverride, store.settings);
    const targets = resolveTargets(dayType, store.settings, date)?.macros ?? null;
    const intake = dayIntake(day);
    const fullyLogged = !!day?.dayCompleteAt;
    const open = date === today && !fullyLogged;
    const row = rows.get(date);
    const loggedLb = finite(day?.weightLb);
    return {
      date, weekday: weekdayOf(date), today: date === today, dayType,
      kcal: intake?.kcal ?? null, protein: intake?.protein ?? null,
      intakePartial: !!intake && (intake.partial || open), proteinPartial: !!intake && (intake.proteinPartial || open),
      kcalTarget: finite(targets?.kcal), proteinTarget: finite(targets?.protein), fullyLogged,
      cups: finite(cups?.get(date)), waterGoal: waterGoal ? waterGoal(date, dayType, store) : null,
      sleepMin: finite(row?.sleep_minutes), activeKcal: finite(row?.active_kcal), steps: finite(row?.steps),
      weightKg: finite(row?.body_mass_kg) ?? (loggedLb !== null ? lbToKg(loggedLb) : null),
    };
  });
}

function dayValue(day: TrendDay, metric: TrendMetric, unit: WeightUnit = "lb"): { value: number | null; target: number | null; partial: boolean } {
  switch (metric) {
    case "kcal": return { value: day.kcal, target: day.kcalTarget, partial: day.intakePartial };
    case "protein": return { value: day.protein, target: day.proteinTarget, partial: day.proteinPartial };
    case "water": return { value: day.cups, target: day.waterGoal, partial: day.today };
    case "sleep": return { value: day.sleepMin, target: null, partial: false };
    case "activity": return { value: day.activeKcal, target: null, partial: day.today };
    case "weight": {
      const value = day.weightKg === null ? null : unit === "lb" ? kgToLb(day.weightKg) : day.weightKg;
      return { value: value === null ? null : round1(value), target: null, partial: false };
    }
  }
}

export const dailyPoints = (days: TrendDay[], metric: TrendMetric, unit: WeightUnit = "lb"): TrendPoint[] =>
  days.map((day) => { const v = dayValue(day, metric, unit); return { date: day.date, end: day.date, ...v, days: v.value === null ? 0 : 1, span: 1, training: day.dayType !== "rest" }; });

export function weeklyPoints(days: TrendDay[], metric: TrendMetric, unit: WeightUnit = "lb"): TrendPoint[] {
  const out: TrendPoint[] = [];
  const round = metric === "weight" ? round1 : Math.round;
  for (let start = days.length % 7; start + 7 <= days.length; start += 7) {
    const week = days.slice(start, start + 7).map((d) => dayValue(d, metric, unit));
    const valued = week.filter((v) => v.value !== null);
    const avg = mean(valued.map((v) => v.value as number));
    const target = mean(week.filter((v) => v.target !== null).map((v) => v.target as number));
    out.push({ date: days[start].date, end: days[start + 6].date, value: avg === null ? null : round(avg), target: target === null ? null : Math.round(target), partial: (valued.length > 0 ? valued : week).some((v) => v.partial), days: valued.length, span: 7, training: false });
  }
  return out;
}

export function sevenDayMean(days: TrendDay[], metric: TrendMetric, unit: WeightUnit = "lb"): number | null {
  const avg = mean(days.slice(-7).map((d) => dayValue(d, metric, unit)).filter((v) => v.value !== null && !v.partial).map((v) => v.value as number));
  return avg === null ? null : metric === "weight" ? round1(avg) : Math.round(avg);
}

export const metGoal = (metric: TrendMetric, value: number, target: number): boolean =>
  metric === "kcal" ? Math.abs(value - target) <= target * 0.1 : value >= target;

export function goalProgress(points: TrendPoint[], metric: TrendMetric): { met: number; of: number } | null {
  if (metric !== "kcal" && metric !== "protein" && metric !== "water") return null;
  const judged = points.filter((p) => p.span === 1 && p.value !== null && p.target !== null && p.target > 0 && !p.partial);
  return judged.length === 0 ? null : { met: judged.filter((p) => metGoal(metric, p.value as number, p.target as number)).length, of: judged.length };
}

export function formatMetric(metric: TrendMetric, value: number, opts: { weightUnit?: WeightUnit; waterUnit?: WaterUnit } = {}): string {
  switch (metric) {
    case "kcal": case "activity": return `${Math.round(value).toLocaleString("en-US")} kcal`;
    case "protein": return `${Math.round(value)} g`;
    case "water": return formatWater(value, opts.waterUnit ?? "cups");
    case "sleep": { const m = Math.round(value); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`; }
    case "weight": return `${round1(value)} ${opts.weightUnit ?? "lb"}`;
  }
}

export const weekdayShort = (date: string): string => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
export const monthDay = (date: string): string => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
