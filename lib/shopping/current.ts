export type DatedList = { startDate: string; endDate: string; updatedAt?: string | null; shared?: "mine" | "theirs" | "aside" };
export function compareLists(a: DatedList, b: DatedList): number {
  if (a.startDate !== b.startDate) return a.startDate < b.startDate ? 1 : -1;
  const at = a.updatedAt ?? ""; const bt = b.updatedAt ?? "";
  return at === bt ? 0 : at < bt ? 1 : -1;
}
export function currentShoppingPeriod<T extends DatedList>(periods: readonly T[], today: string): T | null {
  // Who shops from somebody else's lists puts nothing on an own one by mistake: the other person would never see it.
  const covering = periods.filter((r) => r.shared !== "aside" && r.startDate <= today && r.endDate >= today);
  return covering.length ? [...covering].sort(compareLists)[0] : null;
}
