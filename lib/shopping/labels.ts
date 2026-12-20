import type { ShoppingLine, ShoppingPurchaseWindow } from "@/lib/shopping/types";

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
export const CATEGORY_LABEL: Record<ShoppingLine["category"], string> = {
  core: "For your meals", pantry_top_up: "Pantry top-ups", optional_extra: "Optional extras", manual: "Added by you",
};
export const SOURCE_LABEL: Record<string, string> = {
  favorite: "Favorite", list: "On your list", pantry: "In your pantry", search: "Search result",
};
export const shoppingDate = (date: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(new Date(`${date}T12:00:00Z`).getTime()) ? DAY.format(new Date(`${date}T12:00:00Z`)) : date;
export const shoppingRange = (start: string, end: string) => `${shoppingDate(start)} – ${shoppingDate(end)}`;
export const mealLabel = (slot: string) =>
  /^meal-[1-6]$/.test(slot) ? `Meal ${slot.slice(5)}` : slot.replaceAll("_", " ").replaceAll("-", " ").replace(/\b\w/g, (l) => l.toUpperCase());
export function formatMoney(amount: number, currency: string | null): string {
  if (!currency) return amount.toFixed(2);
  try { return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount); }
  catch { return `${currency} ${amount.toFixed(2)}`; }
}
export function currentWindowChecked(lineId: string, windows: readonly ShoppingPurchaseWindow[], today: string): boolean | null {
  const own = windows.filter((r) => r.lineId === lineId).sort((a, b) => a.windowStartDate.localeCompare(b.windowStartDate));
  return own.length ? (own.filter((r) => r.windowStartDate <= today).at(-1) ?? own[0]).checked : null;
}
export { localDate as localToday } from "@/lib/recipes-hub/put-in-meal";
