/** Phase 13 slice 4: confirmed dietary-profile hard rules reach the suggest_options fast path. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IntentResult } from "@/lib/coach/intent";
import type { SuggestionEvidence } from "@/lib/coach/suggest-policy";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { db, TEST_ID, type Row } from "./_w4c3_turn_harness";

const { evidenceMock } = vi.hoisted(() => ({ evidenceMock: vi.fn() }));
vi.mock("@/lib/ai/typesafe", () => ({
  choice: (instructions: string, criteria: Record<string, string>) => ({ type: "choice", instructions, criteria }),
  noul: (instructions: string) => ({ type: "noul", instructions }), systemOne: async () => ({}),
}));
vi.mock("@/lib/server/catalog-names", () => ({ sameNameRefIds: async () => [] }));
vi.mock("@/lib/server/day-context", async (orig) => ({ ...await orig<typeof import("@/lib/server/day-context")>(),
  buildDayContext: async () => ({ date: "2026-09-19", dayType: "rest", targets: null, slots: [], entries: [],
    consumed: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, remaining: { kcal: 400, protein: 50, carbs: 0, fat: 20 },
    stillToEat: "" }) }));
vi.mock("@/lib/server/coach-context", async (orig) => ({ ...await orig<typeof import("@/lib/server/coach-context")>(),
  foodLists: async () => ({ eats: ["Pork chop"], avoid: [], eatsMore: 0, avoidMore: 0 }),
  eatsForSuggestions: async () => ({ all: ["Pork chop"], anchors: ["Pork chop"] }) }));
vi.mock("@/lib/server/catalog", async (orig) => ({ ...await orig<typeof import("@/lib/server/catalog")>(),
  searchFoods: async () => ({ catalogVersion: 1, hits: [{ catalogFoodId: 1, description: "Pork chop",
    brand: null, prefStatus: "eats", policy: { verdict: "allowed" } }] }),
  getFoodDetail: async () => ({ revisionId: 7, ingredients: [], policyCategories: [], allergenEvidence: {},
    checkedAllergens: [], ingredientsText: null, ingredientsTextIsLabel: false, kcalPer100g: 200,
    per100g: { energy_kcal: { amount: 200 }, protein: { amount: 25 },
      carbohydrate: { amount: 0 }, fat_total: { amount: 10 } },
    simplePer100g: { kcal: 200, protein: 25, carbs: 0, fat: 10 }, portions: [],
    servingPortions: [{ id: null, label: "100 g", grams: 100, kcal: 200 }], defaultPortion: null }) }));
vi.mock("@/lib/coach/suggest-policy", async (orig) => ({ ...await orig<typeof import("@/lib/coach/suggest-policy")>(),
  loadSuggestionEvidence: evidenceMock }));

const PORK_REF = "3f1b1a2c-0000-4000-8000-000000000011";
const porkEvidence: SuggestionEvidence = { status: "ready", preferenceFlags: [],
  byIdentity: { [`ref:${PORK_REF}`]: { allergenTags: [], policyCategories: [], noCook: null, onEatsList: true,
    onAvoidList: false, role: "protein", foodName: "Pork chop",
    facets: { pork: { p: 0.99 }, human_food: { p: 0.99 } } as never } } };
const profile = (profileId: string, hardBasis: string, confirmation: string): Record<string, Row[]> => ({
  user_dietary_profiles: [{ user_id: "u1", profile_id: profileId, source: "user_stated",
    confirmed_at: "2026-09-18T00:00:00.000Z", options: {}, notes: null,
    rules: [{ id: `${profileId}:pork`, profileId, facet: "pork", strength: "never", hardBasis,
      evidenceStrength: null, confirmation, expiresAt: null }] }],
});
const suggestFor = (tables: Record<string, Row[]>) => {
  const client = db(tables, { rpc: async () => ({ data: PORK_REF, error: null }) });
  return runTurn(client, client, "u1", { threadId: null, messageId: TEST_ID, text: "suggest a meal",
    now: "2026-09-19T10:00:00-06:00", tz: "America/Denver" }, {
    classifyIntent: vi.fn().mockResolvedValue({ intent: "suggest_options", confidence: 0.97,
      args: { kind: "meal", count: 1 }, argConfidence: {}, raw: {} as never } as unknown as IntentResult) as never,
    generate: vi.fn(() => { throw new Error("the fast path must not call the model"); }) as never,
    now: () => new Date("2026-09-19T16:00:00.000Z").getTime(), newId: () => "id-1",
  });
};
const names = (r: Awaited<ReturnType<typeof runTurn>>) => (r.composed ?? []).flatMap((m) => m.items.map((i) => i.name));

describe("runTurn — confirmed profile hard rules reach the suggestion policy", () => {
  beforeEach(() => { vi.stubEnv("COACH_ENABLED", "1"); evidenceMock.mockReset().mockResolvedValue(porkEvidence); });
  afterEach(() => vi.unstubAllEnvs());
  it("suggests the pork chop to an account with no profile rules (control)", async () => {
    const res = await suggestFor({});
    expect(res.intent).toBe("suggest_options");
    expect(names(res)).toContain("Pork chop");
  });
  it("blocks a pork suggestion under a confirmed religious 'pork' rule", async () => {
    expect(names(await suggestFor(profile("halal", "religious", "confirmed")))).not.toContain("Pork chop");
    expect(evidenceMock).toHaveBeenCalledWith("u1", expect.any(Array),
      expect.objectContaining({ facets: expect.arrayContaining(["pork"]) }));
  });
  it("does not block under an UNCONFIRMED medical rule on the same facet", async () => {
    expect(names(await suggestFor(profile("some_condition", "user_confirmed_safety", "unconfirmed"))))
      .toContain("Pork chop");
  });
});
