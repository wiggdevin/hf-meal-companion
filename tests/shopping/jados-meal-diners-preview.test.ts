import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeMealPeople } from "@/lib/shopping/diners";
import { withShoppingRuleMarks } from "@/lib/shopping/rule-marks";
import { ingredient, recipe } from "../recipes/fixture";
import { BASE_DRAFT, avoidRuleCtx } from "./_s1_fixtures";

const FIXED_ID = "22222222-2222-4222-8222-222222222222";
const mocks = vi.hoisted(() => ({
  candidates: [] as unknown[], existing: null as unknown,
  storePreview: vi.fn(async () => ({ data: "preview-diners-1", error: null })),
}));

vi.mock("node:crypto", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:crypto")>()), randomUUID: () => FIXED_ID }));
vi.mock("@/lib/server/targets", () => ({
  activeProfile: vi.fn(async () => ({
    id: "target-1", rev: 3,
    training_macros: { kcal: 2000, protein: 120, carbs: 200, fat: 70 },
    rest_macros: { kcal: 2000, protein: 120, carbs: 200, fat: 70 },
  })),
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ rpc: mocks.storePreview }) }));
vi.mock("@/lib/server/recipe-candidates", () => ({
  loadRecipeCandidates: vi.fn(async () => ({
    candidates: mocks.candidates, noResultReasons: [], rulesFingerprint: "rules-1",
  })),
  loadRecipeDetail: vi.fn(),
}));
vi.mock("@/lib/shopping/repository", () => ({
  getPeriod: vi.fn(async () => mocks.existing), listPantry: vi.fn(async () => []),
}));
vi.mock("@/lib/server/day-context", () => ({ loggedEntries: vi.fn(async () => []) }));
vi.mock("@/lib/recipes/slot-target", () => ({
  authoritativeSlotTarget: vi.fn(() => ({ kcal: 100, protein: 10, carbs: 10, fat: 2 })),
}));

const { previewShopping } = await import("@/lib/server/recipe-plan");
const tables: Record<string, Record<string, unknown>[]> = {
  recipe_plan_state: [{ rev: 1 }], recipe_plan_selections: [],
  user_settings: [{ meals_per_day: 3, diet_prefs: null, slot_times: {}, shift_minutes: 0 }],
};
const fakeClient = (): SupabaseClient => ({
  from(table: string) {
    const filters: [string, unknown][] = [];
    const rows = () => (tables[table] ?? []).filter((r) => filters.every(([k, v]) => !(k in r) || r[k] === v));
    const b: Record<string, unknown> = {
      select: () => b, gte: () => b, lte: () => b, gt: () => b, order: () => b, limit: () => b,
      eq: (k: string, v: unknown) => { filters.push([k, v]); return b; },
      is: (k: string, v: unknown) => { filters.push([k, v]); return b; },
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown) => resolve({ data: rows(), error: null }),
    };
    return b;
  },
}) as unknown as SupabaseClient;
const callPreview = (body: Parameters<typeof previewShopping>[2]) => previewShopping(fakeClient(), "user-1", body);
const eligible = (p: Parameters<typeof recipe>[0]) => ({ ...recipe(p), eligibility: { status: "eligible" as const, reasons: [] } });
const draft = { ...BASE_DRAFT, endDate: "2026-12-15", mealCoverage: ["breakfast", "dinner"], budgetAmount: null, locale: null };
const oats = eligible({
  recipeId: "oats", revisionId: "oats-v1", name: "Overnight oats", dishTags: ["oats", "breakfast"], servings: 1,
  ingredients: [ingredient({ seq: 1, name: "oats", foodRefId: "ref-oats", purchaseGrams: 80 })],
});
const stew = eligible({
  recipeId: "stew", revisionId: "stew-v1", name: "Dinner stew", dishTags: ["beef", "dinner"], servings: 1,
  ingredients: [
    ingredient({ seq: 1, name: "carrots", foodRefId: "ref-carrots", purchaseGrams: 100 }),
    ingredient({ seq: 2, name: "water", foodRefId: "ref-water", state: "as_purchased", purchaseGrams: 200 }),
    ingredient({ seq: 3, name: "Rice, cooked", foodRefId: "ref-rice", state: "cooked",
      purchaseGrams: null, purchaseConversionStatus: "unknown" }),
  ],
});

describe("previewShopping: JD-009 per-meal diners & JD-012 purchase rules", () => {
  afterEach(() => { vi.useRealTimers(); });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-14T12:00:00Z") });
    mocks.candidates = [oats, stew]; mocks.existing = null;
    mocks.storePreview.mockClear(); vi.stubEnv("PRICE_BOOK_ENABLED", "");
  });

  it("scales dinner 4 vs breakfast 2, omits tap water, labels cooked rice, and persists/clears overrides", async () => {
    const res = await callPreview({ draft: { ...draft, mealPeople: { dinner: 4 } }, basket: [] });
    expect(res.period).toMatchObject({ people: 2, mealPeople: { dinner: 4 } });
    expect([res.choices.filter((c) => c.slotId === "meal-1").map((c) => c.servingsConsumed),
      res.choices.filter((c) => c.slotId === "meal-3").map((c) => c.servingsConsumed)]).toEqual([[2, 2], [4, 4]]);
    const call = mocks.storePreview.mock.calls[0] as unknown as [string, { p_proof: { choices: Record<string, unknown>[] } }];
    expect([call[1].p_proof.choices.find((c) => c.slotId === "meal-3")?.dinerKey,
      call[1].p_proof.choices.find((c) => c.slotId === "meal-1")?.dinerKey,
      "dinerKey" in res.choices[0]]).toEqual(["dinner", undefined, false]);
    expect([res.lines.find((l) => l.name === "water"), res.lines.find((l) => l.name === "oats")?.needGrams,
      res.lines.find((l) => l.name === "carrots")?.needGrams]).toEqual([undefined, 320, 800]);
    expect(res.lines.find((l) => l.name === "Rice")).toMatchObject({ needGrams: null, purchaseConversionStatus: "unknown" });

    const baseLine = {
      periodId: FIXED_ID, buyGrams: null, packageGrams: null, sources: [], pinned: false,
      checked: false, storePlaceId: "osm:node/harbor",
    };
    mocks.existing = {
      period: { id: FIXED_ID, userId: "user-1", ...draft, mealPeople: { dinner: 4 }, title: "Week shop", planRevision: 1, revision: 3 },
      purchaseWindows: [], readComplete: true,
      lines: [
        { ...baseLine, id: "line-carrots", origin: "plan", name: "carrots", category: "core",
          identity: { foodRefId: "ref-carrots", foodDbId: null, catalogFoodRevisionId: 1, purchaseState: "raw", variantKey: "raw" },
          needGrams: 400, confirmedStockGrams: 0, purchaseConversionStatus: "known", note: null, revision: 2 },
        { ...baseLine, id: "line-manual", origin: "manual", name: "Bottled water", identity: null, category: "manual",
          needGrams: null, confirmedStockGrams: null, purchaseConversionStatus: "unknown", note: "sparkling", revision: 1 },
      ],
    };
    const regen = await callPreview({
      periodId: FIXED_ID, expectedRevision: 3, draft: { ...draft, mealPeople: { dinner: 4 } }, basket: [],
    });
    expect(regen.period.mealPeople).toEqual({ dinner: 4 });
    expect(regen.lines.find((l) => l.id === "line-carrots")).toMatchObject({ needGrams: 800, storePlaceId: "osm:node/harbor" });
    expect(regen.lines.find((l) => l.id === "line-manual"))
      .toMatchObject({ origin: "manual", name: "Bottled water", storePlaceId: "osm:node/harbor" });
    const cleared = await callPreview({ periodId: FIXED_ID, expectedRevision: 3, draft, basket: [] });
    expect(cleared.period.mealPeople).toBeUndefined();
    expect(cleared.choices.filter((c) => c.slotId === "meal-3").map((c) => c.servingsConsumed)).toEqual([2, 2]);
  });

  it("validates normalizeMealPeople (C5) and carries source ingredient names for Avoid in preview (C1)", async () => {
    expect(normalizeMealPeople({ breakfast: "3", lunch: true, dinner: [2] })).toBeUndefined();
    expect(normalizeMealPeople({
      breakfast: "3", lunch: true, dinner: [2], " Dinner ": 4, BREAKFAST: 2, snack: 2.5, "meal-1": 4,
    })).toEqual({ "meal-1": 4 });
    mocks.candidates = [eligible({
      recipeId: "egg-plate", revisionId: "egg-plate-v1", name: "Egg plate", dishTags: ["egg", "breakfast"],
      ingredients: [ingredient({ seq: 1, name: "hard-boiled eggs", foodRefId: null, foodDbId: "egg-hard-boiled",
        catalogFoodRevisionId: null, state: "cooked", purchaseGrams: null, purchaseConversionStatus: "unknown" })],
    })];
    const preview = await callPreview({ draft: { ...draft, endDate: draft.startDate, mealCoverage: ["breakfast"] }, basket: [] });
    const eggLine = preview.lines.find((l) => l.identity?.foodDbId === "egg-hard-boiled")!;
    expect([eggLine.name, eggLine.sources[0]?.ingredientName]).toEqual(["eggs", "hard-boiled eggs"]);
    expect(withShoppingRuleMarks([eggLine], avoidRuleCtx(["hard-boiled eggs"]))[0].ruleMark)
      .toEqual({ verdict: "blocked", reason: "eggs is on your Avoid list." });
  });
});
