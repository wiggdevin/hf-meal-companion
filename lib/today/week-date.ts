const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function utcDayMs(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

/** True only for real calendar dates in `YYYY-MM-DD` form (rejects `2026-02-30`). */
export function isValidIsoDate(value: string): boolean {
  const match = ISO_DATE.exec(value);
  if (!match) return false;
  const [, y, m, d] = match.map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  return parsed.getUTCFullYear() === y && parsed.getUTCMonth() === m - 1 && parsed.getUTCDate() === d;
}

/** Reads `?d=YYYY-MM-DD` (or `?date=YYYY-MM-DD`) from a URL search string, dropping invalid values. */
export function weekDateFromSearch(search: string): string | null {
  const params = new URLSearchParams(search);
  const candidate = params.get("d") ?? params.get("date");
  return candidate && isValidIsoDate(candidate) ? candidate : null;
}

/** The Monday on or before `date` — weeks in this app run Monday..Sunday. */
export function mostRecentMonday(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  const dow = parsed.getUTCDay(); // 0 = Sun .. 6 = Sat
  parsed.setUTCDate(parsed.getUTCDate() - ((dow + 6) % 7));
  return `${parsed.getUTCFullYear()}-${pad(parsed.getUTCMonth() + 1)}-${pad(parsed.getUTCDate())}`;
}

/** Whole-week delta from `today`'s week to `date`'s week (UTC math avoids DST drift). */
export function weekOffsetFor(date: string, today: string): number {
  const diffDays = Math.round((utcDayMs(mostRecentMonday(date)) - utcDayMs(mostRecentMonday(today))) / MS_PER_DAY);
  return Math.round(diffDays / 7);
}
