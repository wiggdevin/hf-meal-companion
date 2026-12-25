/** The list as this week's shop needs it. A list for a month is bought week by week, so its rows say, and tick, this week's part. */
import { currentWindow } from "@/lib/shopping/labels";
import { netGrams } from "@/lib/shopping/shared";
import type { ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";

/** `week` is the part a tick belongs to. A row without it is bought once, and its tick is the line's own. */
export type ShopRow = ShoppingLine & { week?: ShoppingPurchaseWindow };
const DAY_MS = 86_400_000, MONTH_DAYS = 27;
const noon = (date: string) => new Date(`${date}T12:00:00Z`).getTime();
export const boughtByWeek = (period: Pick<ShoppingPeriod, "startDate" | "endDate"> | null): boolean =>
  period !== null && Math.round((noon(period.endDate) - noon(period.startDate)) / DAY_MS) >= MONTH_DAYS;

/** The server writes weekly parts for every plan. A shorter list is still one shop, ticked on its lines. */
export function shopRows(period: Pick<ShoppingPeriod, "startDate" | "endDate"> | null, lines: readonly ShoppingLine[],
  windows: readonly ShoppingPurchaseWindow[], today: string): ShopRow[] {
  if (!boughtByWeek(period) || !windows.length) return [...lines];
  // Before the list starts, its first week is the one to shop for.
  const day = period && today < period.startDate ? period.startDate : today;
  return lines.flatMap((line): ShopRow[] => {
    const week = line.origin === "plan" ? currentWindow(line.id, windows, day) : null;
    // A food that only a later week needs is not on this week's list yet.
    if (week && week.windowStartDate > day) return [];
    return [week ? { ...line, week, checked: week.checked, needGrams: week.needGrams, confirmedStockGrams: week.confirmedStockGrams,
      buyGrams: week.buyGrams, sources: line.sources.filter((s) => s.localDate >= week.windowStartDate && s.localDate <= week.windowEndDate) } : line];
  });
}
/** The foods that a later week still needs: they are not on this week's list, or they are ticked on it already. */
export function laterFoods(rows: readonly ShopRow[], lines: readonly ShoppingLine[], windows: readonly ShoppingPurchaseWindow[]): ShoppingLine[] {
  const shown = new Map(rows.map((r) => [r.id, r]));
  return lines.filter((line) => {
    const row = shown.get(line.id), week = row?.week;
    return !row || (week && row.checked && windows.some((w) => w.lineId === line.id && !w.checked && w.windowStartDate > week.windowStartDate));
  });
}
/** Not in the cart yet, and not a food of which the kitchen holds enough. */
export const stillToBuy = (row: ShopRow): boolean => !row.checked && netGrams(row) !== 0;
/** Changes when the saved row does: a tick made on this phone holds only until then. */
export const rowVersion = (row: ShopRow): string => (row.week ? `${row.revision}:${row.week.id}:${row.week.revision}` : String(row.revision));
