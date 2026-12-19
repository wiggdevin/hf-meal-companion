export function todayIso(): string {
  return localIsoDate(new Date());
}
export function localIsoDate(at: Date): string {
  const yyyy = at.getFullYear();
  const mm = String(at.getMonth() + 1).padStart(2, "0");
  const dd = String(at.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}
export function isoDaysBefore(iso: string, days: number): string {
  const [yyyy, mm, dd] = iso.split("-").map(Number);
  const date = new Date(yyyy, mm - 1, dd);
  date.setDate(date.getDate() - days);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
export function localIsoDay(isoTimestamp: string): string {
  return localIsoDate(new Date(isoTimestamp));
}
export function isSameLocalDay(isoTimestamp: string, isoDate: string): boolean {
  return localIsoDay(isoTimestamp) === isoDate;
}
