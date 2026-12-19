import type { SupabaseClient } from "@supabase/supabase-js";
import type { SuggestionEvidence, SuggestionFoodEvidence } from "@/lib/coach/suggest-policy";
import { EMPTY_PROFILE, type ConstraintProfile } from "@/lib/policy/constraints";
import { evidenceKey, type ShoppingRuleContext } from "@/lib/shopping/rule-marks";
import type { IngredientIdentity } from "@/lib/shopping/types";

export const uuid = (suffix: string) => `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
export const ROUTE_USER = uuid("1");
export const PERIOD_ID = uuid("f1");
export const PB_REF = uuid("a1");
export const RICE_REF = uuid("a2");

export type DbCall = { table: string; method: string; args: unknown[] };
export type TableSpec = unknown[] | Error | { rows: unknown[]; error?: unknown; count?: number };

export function recordingDb(tables: Record<string, TableSpec>, calls: DbCall[] = []): SupabaseClient {
  return {
    from: (table: string) => {
      const e = tables[table] ?? [];
      const spec = e instanceof Error ? { rows: [], error: e } : Array.isArray(e) ? { rows: e } : e;
      const chain: Record<string, unknown> = {};
      let slice: [number, number] | null = null;
      for (const m of ["select", "eq", "in", "is", "gt", "gte", "lte", "overlaps", "order", "limit"]) {
        chain[m] = (...args: unknown[]) => { calls.push({ table, method: m, args }); return chain; };
      }
      chain.range = (from: number, to: number) => {
        calls.push({ table, method: "range", args: [from, to] }); slice = [from, to]; return chain;
      };
      chain.maybeSingle = async () => ({ data: spec.error ? null : spec.rows[0] ?? null, error: spec.error ?? null });
      chain.then = (res: (v: unknown) => unknown) => {
        const rows = slice ? spec.rows.slice(slice[0], slice[1] + 1) : spec.rows;
        return Promise.resolve({
          data: spec.error ? null : rows, error: spec.error ?? null, count: spec.count ?? spec.rows.length,
        }).then(res);
      };
      return chain;
    },
  } as unknown as SupabaseClient;
}

export const jsonReq = (body: unknown, method = "POST", url = "https://app.test") => new Request(url, {
  method, headers: { "content-type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
export const ruleFacts = (over: Partial<SuggestionFoodEvidence> = {}): SuggestionFoodEvidence => ({
  allergenTags: [], allergenEvidence: {}, checkedAllergens: [], ingredientsText: null,
  foodName: null, foodBrand: null, packaged: false, policyCategories: [], facets: {},
  noCook: null, onEatsList: false, onAvoidList: false, role: null, ...over,
});
export const refId = (foodRefId: string, rev = 7): IngredientIdentity => ({
  foodRefId, catalogFoodRevisionId: rev, purchaseState: "as_purchased", variantKey: "default",
});
export const ruleCtx = (profile: Partial<ConstraintProfile>, over: {
  byIdentity?: SuggestionEvidence["byIdentity"]; avoidNames?: string[]; avoidRefIds?: string[];
  avoidFoodDbIds?: string[]; evidenceStatus?: SuggestionEvidence["status"];
} = {}): ShoppingRuleContext => ({
  profile: { ...EMPTY_PROFILE, ...profile },
  evidence: over.evidenceStatus === "unavailable" ? { status: "unavailable" } : {
    status: "ready", preferenceFlags: [],
    facts: new Map(Object.entries(over.byIdentity ?? {}).map(([k, v]) => [evidenceKey(k.replace(/^ref:/, ""), 7), v])),
  },
  avoid: {
    refIds: new Set(over.avoidRefIds ?? []), names: new Set(over.avoidNames ?? []),
    foodDbIds: new Set(over.avoidFoodDbIds ?? []),
  },
});
export const periodRow = (over: Record<string, unknown> = {}) => ({
  id: PERIOD_ID, user_id: ROUTE_USER, start_date: "2026-10-05", end_date: "2026-10-11", timezone: "UTC",
  people: 1, meal_coverage: ["meal-1"], mode: "simple", effort: "none", max_active_minutes: null,
  variety: "balanced", budget_amount: null, currency: null, locale: null, lock_mode: "none",
  plan_revision: 1, rev: 1, ...over,
});
export const lineRow = (id: string, name: string, foodRefId: string | null, over: Record<string, unknown> = {}) => ({
  id, period_id: PERIOD_ID, user_id: ROUTE_USER, origin: foodRefId ? "plan" : "manual", name,
  identity: foodRefId ? refId(foodRefId) : null, category: foodRefId ? "core" : "manual",
  need_grams: null, confirmed_stock_grams: null, buy_grams: null, package_grams: null,
  purchase_conversion_status: "unknown", sources: [], pinned: false, checked: false, note: null, rev: 1, ...over,
});
