/** Account eating history as recency-weighted occasion evidence. Pure. */
import type { Occasion } from "@/lib/meals/occasion";

const HISTORY_WINDOW_DAYS = 90;
const HISTORY_MIN_DAYS = 3;
const HISTORY_HALF_LIFE_DAYS = 30;
export const DAY_MS = 86_400_000;

export type HistoryLog = { food: string; occasion: Occasion; localDate: string };
export type HistoryScores = Record<string, Partial<Record<Occasion, number>>>;

export const round4 = (v: number) => Math.round(v * 10_000) / 10_000;

export function dayNumber(date: string): number {
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : Number.NaN;
  return Number.isFinite(parsed) ? Math.round(parsed / DAY_MS) : Number.NaN;
}

export const windowStartDate = (today: string, windowDays: number): string =>
  new Date((dayNumber(today) - (windowDays - 1)) * DAY_MS).toISOString().slice(0, 10);

export const historyWindowStart = (today: string) => windowStartDate(today, HISTORY_WINDOW_DAYS);

export function historyScores(logs: readonly HistoryLog[], today: string): HistoryScores {
  const end = dayNumber(today);
  if (!Number.isFinite(end)) return {};
  const days = new Map<string, Set<number>>();
  for (const log of logs) {
    const day = dayNumber(log.localDate);
    if (!Number.isFinite(day) || day > end || day <= end - HISTORY_WINDOW_DAYS) continue;
    const key = `${log.food}\u0000${log.occasion}`;
    const seen = days.get(key) ?? new Set<number>();
    seen.add(day);
    days.set(key, seen);
  }
  const out: HistoryScores = {};
  for (const key of [...days.keys()].sort()) {
    const seen = days.get(key)!;
    if (seen.size < HISTORY_MIN_DAYS) continue;
    const [food, occasion] = key.split("\u0000") as [string, Occasion];
    const weight = [...seen].reduce((sum, day) => sum + 0.5 ** ((end - day) / HISTORY_HALF_LIFE_DAYS), 0);
    (out[food] ??= {})[occasion] = round4(0.75 + 0.25 * (1 - Math.exp(-weight / 3)));
  }
  return out;
}
