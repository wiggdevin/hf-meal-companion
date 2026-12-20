/** UTC-safe week-date query parsing and Monday-relative week offsets. Pure. */
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const pad = (n: number) => String(n).padStart(2, "0");
const utcMs = (date: string) => { const [y, m, d] = date.split("-").map(Number); return Date.UTC(y, m - 1, d); };

function isValidIsoDate(value: string): boolean {
  const match = ISO_DATE.exec(value);
  if (!match) return false;
  const [, y, m, d] = match.map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  return parsed.getUTCFullYear() === y && parsed.getUTCMonth() === m - 1 && parsed.getUTCDate() === d;
}

export function weekDateFromSearch(search: string): string | null {
  const params = new URLSearchParams(search);
  const candidate = params.get("d") ?? params.get("date");
  return candidate && isValidIsoDate(candidate) ? candidate : null;
}

export function mostRecentMonday(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  parsed.setUTCDate(parsed.getUTCDate() - ((parsed.getUTCDay() + 6) % 7));
  return `${parsed.getUTCFullYear()}-${pad(parsed.getUTCMonth() + 1)}-${pad(parsed.getUTCDate())}`;
}

export const weekOffsetFor = (date: string, today: string) =>
  Math.round(Math.round((utcMs(mostRecentMonday(date)) - utcMs(mostRecentMonday(today))) / 86_400_000) / 7);
