export type DatedList = { startDate: string; endDate: string; updatedAt?: string | null };
export function compareLists(a: DatedList, b: DatedList): number {
  if (a.startDate !== b.startDate) return a.startDate < b.startDate ? 1 : -1;
  const at = a.updatedAt ?? ""; const bt = b.updatedAt ?? "";
  return at === bt ? 0 : at < bt ? 1 : -1;
}
export function currentShoppingPeriod<T extends DatedList>(periods: readonly T[], today: string): T | null {
  const covering = periods.filter((r) => r.startDate <= today && r.endDate >= today);
  return covering.length ? [...covering].sort(compareLists)[0] : null;
}
