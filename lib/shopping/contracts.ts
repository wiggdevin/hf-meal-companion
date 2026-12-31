import { addDays } from "@/lib/recipes-hub/put-in-meal";
import type { MealPeople } from "@/lib/shopping/diners";
import type { IngredientIdentity, PriceMode, ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";

export type ShoppingDraft = Pick<ShoppingPeriod, "startDate" | "endDate" | "timezone" | "people" |
  "mealCoverage" | "mode" | "effort" | "maxActiveMinutes" | "variety" |
  "budgetAmount" | "currency" | "locale" | "lockMode"> & {
  title?: string | null; mealPeople?: MealPeople; priceMode?: PriceMode;
};
export type ShoppingLinePatch = Partial<Pick<ShoppingLine, "name" | "checked" | "pinned" | "note" | "storePlaceId" | "sources">>;
export type ShoppingPreviewInput = { draft: ShoppingDraft; basket: IngredientIdentity[]; excludeRecipeIds?: string[] };
/** `full`: a store with a whole grocery floor, not a deli or a butcher. Absent when the source did not say. */
export type PlaceStore = { id: string; name: string; lat: number; lon: number; distanceM: number; full?: boolean };
export type GeocodeResult = { lat: number; lon: number; label: string };

export function realCalendarDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

export const defaultShoppingDraft = (startDate: string, timezone: string): ShoppingDraft => ({
  startDate, endDate: realCalendarDate(startDate) ? addDays(startDate, 6) : "", timezone, people: 1,
  mealCoverage: ["dinner"], mode: "balanced", effort: "standard", maxActiveMinutes: null,
  variety: "balanced", budgetAmount: null, currency: null, locale: null, lockMode: "none",
});
