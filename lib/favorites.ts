export type FavoriteKind = "food" | "recipe" | "meal";
export type FavoriteRow = {
  kind: FavoriteKind; id: string; name: string; sort: number;
  foodRefId?: string; catalogFoodId?: number | null; revisionId?: number | null;
};
export const FAVORITES_CHANGED_EVENT = "favorites-changed";
export const PINNED_LIMIT = 12;
export function nextSort(existing: { sort: number }[]): number {
  return existing.reduce((max, row) => Math.max(max, row.sort), 0) + 1;
}
export function mergeFavorites<T extends { key: string; sort: number; clientTs: string }>(
  mine: T[], theirs: T[],
): T[] {
  const byKey = new Map<string, T>();
  for (const row of [...mine, ...theirs]) {
    const seen = byKey.get(row.key);
    if (!seen || Date.parse(row.clientTs) > Date.parse(seen.clientTs)) byKey.set(row.key, row);
  }
  return [...byKey.values()].sort((a, b) => a.sort - b.sort || a.key.localeCompare(b.key));
}
export function pinnedAndRest(
  rows: FavoriteRow[], limit: number = PINNED_LIMIT,
): { pinned: FavoriteRow[]; rest: FavoriteRow[] } {
  const ordered = [...rows].sort((a, b) => a.sort - b.sort || a.id.localeCompare(b.id));
  return { pinned: ordered.slice(0, limit), rest: ordered.slice(limit) };
}
export function favoritesFirst<T>(rows: T[], isFavorite: (row: T) => boolean): T[] {
  const starred: T[] = [];
  const rest: T[] = [];
  for (const row of rows) (isFavorite(row) ? starred : rest).push(row);
  return starred.length === 0 ? rows : [...starred, ...rest];
}
