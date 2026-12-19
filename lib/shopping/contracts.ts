import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { isValidDinerCount, MAX_DINERS, type MealPeople } from "@/lib/shopping/diners";
import type { IngredientIdentity, PriceMode, ShoppingPeriod } from "@/lib/shopping/types";

export type ShoppingDraft = Pick<ShoppingPeriod, "startDate" | "endDate" | "timezone" | "people" |
  "mealCoverage" | "mode" | "effort" | "maxActiveMinutes" | "variety" |
  "budgetAmount" | "currency" | "locale" | "lockMode"> & {
  title?: string | null; mealPeople?: MealPeople; priceMode?: PriceMode;
};
export type ShoppingPreviewInput = { draft: ShoppingDraft; basket: IngredientIdentity[]; excludeRecipeIds?: string[] };
export type SavedListSummary = { id: string; title: string | null; startDate: string; endDate: string; itemCount: number; checkedCount: number };
export type PlaceStore = { id: string; name: string; lat: number; lon: number; distanceM: number };
export type GeocodeResult = { lat: number; lon: number; label: string };

export function realCalendarDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

export function draftProblem(draft: ShoppingDraft, { needMeals = true }: { needMeals?: boolean } = {}): string | null {
  if (!realCalendarDate(draft.startDate) || !realCalendarDate(draft.endDate)) return "Enter real calendar dates.";
  if (draft.endDate < draft.startDate) return "Through must be on or after From.";
  if (!Number.isInteger(draft.people) || draft.people < 1) return "People must be a whole number, 1 or more.";
  if (draft.people > MAX_DINERS) return `People can be at most ${MAX_DINERS}.`;
  if (draft.mealPeople && Object.values(draft.mealPeople).some((v) => v !== undefined && !isValidDinerCount(v))) {
    return `Diners for each meal must be a whole number from 1 to ${MAX_DINERS}.`;
  }
  return needMeals && !draft.mealCoverage.length ? "Pick at least one meal." : null;
}

export const defaultShoppingDraft = (startDate: string, timezone: string): ShoppingDraft => ({
  startDate, endDate: realCalendarDate(startDate) ? addDays(startDate, 6) : "", timezone, people: 1,
  mealCoverage: ["dinner"], mode: "balanced", effort: "standard", maxActiveMinutes: null,
  variety: "balanced", budgetAmount: null, currency: null, locale: null, lockMode: "none",
});
