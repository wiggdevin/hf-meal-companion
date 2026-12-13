import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { baseFoodName } from "@/lib/foods/base-name";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { avoidFoodDbIds } from "@/lib/recipe-catalog/avoid-food-db";
import { normalizeMealPeople } from "@/lib/shopping/diners";
import { withShoppingRuleMarks } from "@/lib/shopping/rule-marks";
import { ingredient, recipe } from "../recipes/fixture";

const FIXED_ID = "22222222-2222-4222-8222-222222222222";
const mocks = vi.hoisted(() => ({
  candidates: [] as unknown[],
  storePreview: vi.fn(async () => ({ data: "preview-diners-1", error: null })),
  existing: null as unknown,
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
    candidates: mocks.candidates,
    noResultReasons: [],
    rulesFingerprint: "rules-1",
  })),
  loadRecipeDetail: vi.fn(),
}));
vi.mock("@/lib/shopping/repository", () => ({
  getPeriod: vi.fn(async () => mocks.existing),
  listPantry: vi.fn(async () => []),
}));
vi.mock("@/lib/server/day-context", () => ({ loggedEntries: vi.fn(async () => []) }));
vi.mock("@/lib/recipes/slot-target", () => ({
  authoritativeSlotTarget: vi.fn(() => ({ kcal: 100, protein: 10, carbs: 10, fat: 2 })),
}));

const { previewShopping } = await import("@/lib/server/recipe-plan");

type Row = Record<string, unknown>;
function fakeClient(tables: Record<string, Row[]>): SupabaseClient {
  return {
    from(table: string) {
      const filters: [string, unknown][] = [];
      const rows = () => (tables[table] ?? []).filter((row) =>
        filters.every(([key, value]) => !(key in row) || row[key] === value));
      const builder: Record<string, unknown> = {
        select: () => builder, gte: () => builder, lte: () => builder, gt: () => builder,
        order: () => builder, limit: () => builder,
        eq: (key: string, value: unknown) => { filters.push([key, value]); return builder; },
        is: (key: string, value: unknown) => { filters.push([key, value]); return builder; },
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => unknown) => resolve({ data: rows(), error: null }),
      };
      return builder;
    },
  } as unknown as SupabaseClient;
}

const eligible = (partial: Parameters<typeof recipe>[0]) =>
  ({ ...recipe(partial), eligibility: { status: "eligible" as const, reasons: [] } });

const oats = eligible({
  recipeId: "oats", revisionId: "oats-v1", name: "Overnight oats",
  dishTags: ["oats", "breakfast"], servings: 1,
  ingredients: [ingredient({ seq: 1, name: "oats", foodRefId: "ref-oats", purchaseGrams: 80 })],
});

const stew = eligible({
  recipeId: "stew", revisionId: "stew-v1", name: "Dinner stew",
  dishTags: ["beef", "dinner"], servings: 1,
  ingredients: [
    ingredient({ seq: 1, name: "carrots", foodRefId: "ref-carrots", purchaseGrams: 100 }),
    ingredient({ seq: 2, name: "water", foodRefId: "ref-water", state: "as_purchased", purchaseGrams: 200 }),
    ingredient({ seq: 3, name: "Rice, cooked", foodRefId: "ref-rice", state: "cooked", purchaseGrams: null, purchaseConversionStatus: "unknown" }),
  ],
});

const baseDraft = {
  startDate: "2026-12-14", endDate: "2026-12-15", timezone: "UTC", people: 2,
  mealCoverage: ["breakfast", "dinner"], mode: "balanced" as const, effort: "standard" as const,
  maxActiveMinutes: null, variety: "balanced" as const, budgetAmount: null, currency: "USD",
  locale: null, lockMode: "none" as const,
};

const tables = {
  recipe_plan_state: [{ rev: 1 }],
  recipe_plan_selections: [],
  user_settings: [{ meals_per_day: 3, diet_prefs: null, slot_times: {}, shift_minutes: 0 }],
};

describe("previewShopping: JD-009 per-meal diners & JD-012 purchase rules", () => {
  beforeEach(() => {
    mocks.candidates = [oats, stew];
    mocks.existing = null;
    mocks.storePreview.mockClear();
    vi.stubEnv("PRICE_BOOK_ENABLED", "");
  });

  it("scales dinner for 4 and breakfast for 2, omits tap water, labels unknown-raw cooked rice, and records dinerKey in proof", async () => {
    const result = await previewShopping(fakeClient(tables), "user-1", {
      draft: { ...baseDraft, mealPeople: { dinner: 4 } },
      basket: [],
    });

    expect(result.period.people).toBe(2);
    expect(result.period.mealPeople).toEqual({ dinner: 4 });
    expect(result.choices.filter((c) => c.slotId === "meal-1").map((c) => c.servingsConsumed)).toEqual([2, 2]);
    expect(result.choices.filter((c) => c.slotId === "meal-3").map((c) => c.servingsConsumed)).toEqual([4, 4]);

    // Proof carries dinerKey for SQL recipe_accept_preview verification, while wire choices stay clean.
    const storedCall = mocks.storePreview.mock.calls[0] as unknown as [string, { p_proof: { choices: Record<string, unknown>[] } }];
    const proofChoices = storedCall[1].p_proof.choices;
    expect(proofChoices.find((c) => c.slotId === "meal-3")?.dinerKey).toBe("dinner");
    expect(proofChoices.find((c) => c.slotId === "meal-1")?.dinerKey).toBeUndefined();
    expect("dinerKey" in result.choices[0]).toBe(false);

    // JD-012: tap water omitted; carrots scaled for 2 days x 4 diners; cooked rice kept with null grams.
    expect(result.lines.find((l) => l.name === "water")).toBeUndefined();
    expect(result.lines.find((l) => l.name === "oats")?.needGrams).toBe(320);
    expect(result.lines.find((l) => l.name === "carrots")?.needGrams).toBe(800);
    expect(result.lines.find((l) => l.name === "Rice")).toMatchObject({
      needGrams: null,
      purchaseConversionStatus: "unknown",
    });
  });

  it("preserves per-meal diners, store choices and manual lines across regeneration and clears mealPeople when removed", async () => {
    const savedPeriod = {
      id: FIXED_ID, userId: "user-1", ...baseDraft, mealPeople: { dinner: 4 },
      title: "Week shop", planRevision: 1, revision: 3,
    };
    mocks.existing = {
      period: savedPeriod,
      purchaseWindows: [],
      readComplete: true,
      lines: [
        {
          id: "line-carrots", periodId: FIXED_ID, origin: "plan", name: "carrots",
          identity: { foodRefId: "ref-carrots", foodDbId: null, catalogFoodRevisionId: 1, purchaseState: "raw", variantKey: "raw" },
          category: "core", needGrams: 400, confirmedStockGrams: 0, buyGrams: null, packageGrams: null,
          purchaseConversionStatus: "known", sources: [], pinned: false, checked: false, note: null,
          revision: 2, storePlaceId: "osm:node/harbor",
        },
        {
          id: "line-manual", periodId: FIXED_ID, origin: "manual", name: "Bottled water",
          identity: null, category: "manual", needGrams: null, confirmedStockGrams: null,
          buyGrams: null, packageGrams: null, purchaseConversionStatus: "unknown",
          sources: [], pinned: false, checked: false, note: "sparkling", revision: 1,
          storePlaceId: "osm:node/harbor",
        },
      ],
    };

    // Regenerate keeping mealPeople: { dinner: 4 }.
    const regen = await previewShopping(fakeClient(tables), "user-1", {
      periodId: FIXED_ID,
      expectedRevision: 3,
      draft: { ...baseDraft, mealPeople: { dinner: 4 } },
      basket: [],
    });
    expect(regen.period.mealPeople).toEqual({ dinner: 4 });
    expect(regen.lines.find((l) => l.id === "line-carrots")).toMatchObject({
      needGrams: 800,
      storePlaceId: "osm:node/harbor",
    });
    expect(regen.lines.find((l) => l.id === "line-manual")).toMatchObject({
      origin: "manual",
      name: "Bottled water",
      storePlaceId: "osm:node/harbor",
    });

    // Clearing mealPeople (omitted in next draft) resets dinner back to period's people (2).
    const cleared = await previewShopping(fakeClient(tables), "user-1", {
      periodId: FIXED_ID,
      expectedRevision: 3,
      draft: baseDraft,
      basket: [],
    });
    expect(cleared.period.mealPeople).toBeUndefined();
    expect(cleared.choices.filter((c) => c.slotId === "meal-3").map((c) => c.servingsConsumed)).toEqual([2, 2]);
  });

  it("C5: normalizeMealPeople rejects coerced strings, booleans, arrays and non-canonical keys", () => {
    expect(normalizeMealPeople({ breakfast: "3", lunch: true, dinner: [2] })).toBeUndefined();
    expect(normalizeMealPeople({
      breakfast: "3",
      lunch: true,
      dinner: [2],
      " Dinner ": 4,
      BREAKFAST: 2,
      snack: 2.5,
      "meal-1": 4,
    })).toEqual({ "meal-1": 4 });
  });

  it("C1: previewShopping carries differing source ingredient names so preview marks Avoid before accept", async () => {
    const eggBreakfast = eligible({
      recipeId: "egg-plate",
      revisionId: "egg-plate-v1",
      name: "Egg plate",
      dishTags: ["egg", "breakfast"],
      ingredients: [ingredient({
        seq: 1,
        name: "hard-boiled eggs",
        foodRefId: null,
        foodDbId: "egg-hard-boiled",
        catalogFoodRevisionId: null,
        state: "cooked",
        purchaseGrams: null,
        purchaseConversionStatus: "unknown",
      })],
    });
    mocks.candidates = [eggBreakfast];

    const preview = await previewShopping(fakeClient(tables), "user-1", {
      draft: { ...baseDraft, endDate: baseDraft.startDate, mealCoverage: ["breakfast"] },
      basket: [],
    });

    const eggLine = preview.lines.find((l) => l.identity?.foodDbId === "egg-hard-boiled")!;
    expect(eggLine.name).toBe("eggs");
    expect(eggLine.sources[0]?.ingredientName).toBe("hard-boiled eggs");

    const avoidList = ["hard-boiled eggs"];
    const [marked] = withShoppingRuleMarks([eggLine], {
      profile: EMPTY_PROFILE,
      evidence: { status: "ready", preferenceFlags: [], facts: new Map() },
      avoid: {
        refIds: new Set(),
        names: new Set(avoidList.map(baseFoodName).filter(Boolean)),
        foodDbIds: new Set(avoidFoodDbIds(avoidList)),
      },
    });
    expect(marked.ruleMark).toEqual({ verdict: "blocked", reason: "eggs is on your Avoid list." });
  });
});
