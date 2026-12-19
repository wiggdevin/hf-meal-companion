export const TDEE_WINDOW_DAYS = 15;
export const CHART_WINDOW_DAYS = 7;
export function chartDays<T>(days: readonly T[]): T[] {
  return days.slice(-CHART_WINDOW_DAYS);
}
