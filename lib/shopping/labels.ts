import type { ShoppingPurchaseWindow } from "@/lib/shopping/types";

/** The `slotId` of a source that is a recipe the person put on the list, not a planned meal. Its row says the meals in its note, next to the amount. */
export const RECIPE_SLOT = "recipe";

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
export const shoppingDate = (date: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(new Date(`${date}T12:00:00Z`).getTime()) ? DAY.format(new Date(`${date}T12:00:00Z`)) : date;
export const shoppingRange = (start: string, end: string) => `${shoppingDate(start)} – ${shoppingDate(end)}`;
export function formatMoney(amount: number, currency: string | null): string {
  if (!currency) return amount.toFixed(2);
  try { return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount); }
  catch { return `${currency} ${amount.toFixed(2)}`; }
}
/** This week's part of a line on a list that is bought week by week, or null for a line bought once. */
export function currentWindow(lineId: string, windows: readonly ShoppingPurchaseWindow[], today: string): ShoppingPurchaseWindow | null {
  const own = windows.filter((r) => r.lineId === lineId).sort((a, b) => a.windowStartDate.localeCompare(b.windowStartDate));
  return own.filter((r) => r.windowStartDate <= today).at(-1) ?? own[0] ?? null;
}
export const currentWindowChecked = (lineId: string, windows: readonly ShoppingPurchaseWindow[], today: string): boolean | null =>
  currentWindow(lineId, windows, today)?.checked ?? null;
export { localDate as localToday } from "@/lib/recipes-hub/put-in-meal";
