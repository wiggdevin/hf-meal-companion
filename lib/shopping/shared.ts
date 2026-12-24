// Shared pure helpers for shopping arithmetic, dates, and runtime guards.
export const DAY_MS = 86_400_000;
export const money = (value: number): number => Math.round(value * 100) / 100;
export const round4 = (value: number): number => Math.round(value * 10_000) / 10_000;
/** What is left to buy. A saved line keeps `buyGrams` null when stock covers only a part of the need. */
export const netGrams = (row: { needGrams: number | null; confirmedStockGrams: number | null; buyGrams: number | null }) =>
  row.buyGrams !== null ? row.buyGrams : row.needGrams === null ? null : Math.max(0, round4(row.needGrams - (row.confirmedStockGrams ?? 0)));
export const utcDay = (iso: string): number => {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(iso)?.[0];
  return day ? Date.parse(`${day}T00:00:00Z`) / DAY_MS : NaN;
};
export const text = (v: unknown): v is string => typeof v === "string";
export const textOrNull = (v: unknown): v is string | null => v === null || typeof v === "string";
export const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
export const positiveNum = (v: unknown): v is number => finite(v) && v > 0;
export const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;
export const packBreakdown = (buyGrams: number | null, packageGrams: number | null): { packs: number | null; packageGrams: number | null } => {
  if (packageGrams !== null && packageGrams > 0 && buyGrams !== null && buyGrams > 0) {
    const packs = Math.round(buyGrams / packageGrams);
    if (packs > 0 && Math.abs(buyGrams - packs * packageGrams) < 0.001) {
      return { packs, packageGrams: Math.round(packageGrams) };
    }
  }
  return { packs: null, packageGrams: null };
};
