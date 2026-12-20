import type { SupabaseClient } from "@supabase/supabase-js";
import type { CatalogRecipe } from "@/lib/recipe-catalog/types";
import type { ShoppingDraft } from "@/lib/shopping/contracts";
import { planShoppingPeriod, type PlannerInput } from "@/lib/shopping/planner";
import type { PantryItem, ShoppingLine } from "@/lib/shopping/types";
import { ingredient, recipe } from "../recipes/fixture";
import { identity, identityFor, period } from "./fixture";

export type Row = Record<string, unknown>;
export const known = (value: number, status: "estimated" | "known" = "estimated") => ({
  value, status, sourceRevisionId: null,
});
export const eligible = (partial: Partial<CatalogRecipe> = {}) => ({
  ...recipe(partial), eligibility: { status: "eligible" as const, reasons: [] },
});
export const oatsRecipe = eligible({ recipeId: "oats", revisionId: "oats-v1", name: "Overnight oats",
  dishTags: ["oats", "breakfast"], ingredients: [ingredient({ seq: 1, name: "oats" })] });
export const bowlRecipe = eligible({ recipeId: "bowl", revisionId: "bowl-v1", name: "Steak bowl",
  dishTags: ["beef", "lunch"], ingredients: [ingredient({ seq: 1, name: "beef" })] });
export const shopLine = (over: Partial<ShoppingLine> & { name: string }): ShoppingLine => ({
  id: over.name, periodId: "p", origin: "manual", identity: null, category: "manual",
  needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false,
  note: null, revision: 1, ...over,
});
export const pantryRow = (name: string, over: Partial<PantryItem> = {}): PantryItem => ({
  id: name, userId: "account-a", name, identity: identity(name), confirmedGrams: 100,
  confirmedAt: "2026-09-30T12:00:00Z", revision: 1, source: "manual", ...over,
});
export const previewDraft = (over: Partial<ShoppingDraft> = {}): ShoppingDraft => ({
  startDate: "2026-10-01", endDate: "2026-10-02", timezone: "UTC", people: 1,
  mealCoverage: ["meal-3"], mode: "balanced", effort: "standard", maxActiveMinutes: null,
  variety: "balanced", budgetAmount: null, currency: "USD", locale: "US-CO", lockMode: "none",
  ...over,
});
export const planWith = (over: Partial<PlannerInput> = {}) => planShoppingPeriod({
  period: period(), candidates: [eligible()],
  slots: [{ localDate: "2026-10-01", slotId: "dinner", targetKcal: null }],
  basket: [], pins: [], aggregate: { identityFor }, ...over,
});
/** Read-only PostgREST stand-in: equality and null filters only; range filters pass. */
export function fakeClient(tables: Record<string, Row[]>): SupabaseClient {
  return { from(table: string) {
    const filters: [string, unknown][] = [];
    const rows = () => (tables[table] ?? []).filter((r) => filters.every(([k, v]) => !(k in r) || r[k] === v));
    const b: Row = {
      select: () => b, gte: () => b, lte: () => b, gt: () => b, order: () => b, limit: () => b,
      eq: (k: string, v: unknown) => { filters.push([k, v]); return b; },
      is: (k: string, v: unknown) => { filters.push([k, v]); return b; },
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown) => resolve({ data: rows(), error: null }),
    };
    return b;
  } } as unknown as SupabaseClient;
}
