import { beforeEach, describe, expect, it, vi } from "vitest";
import { BASE_HIT, BASE_REQ, makeProposeDb, uId } from "./_helpers";

vi.mock("@/lib/ai/typesafe", () => ({ systemOne: vi.fn(async () => null) }));

const { systemOne } = await import("@/lib/ai/typesafe");
const { proposeDraft } = await import("@/lib/server/capture");
const { adviseDraftFoodRoles } = await import("@/lib/server/food-role-advice");
const { MEAL_COMPONENT_ROLES } = await import("@/lib/coach/role-advice");
const { choiceAnswer, fakeClient } = await import("@/tests/helpers/role-advice-fakes");

const [NEW_FOOD, SET_FOOD, LISTED_NO_ROLE] = [1, 2, 3].map(uId);
const TABLES = () => ({
  user_food_prefs: [{ user_id: "u1", food_ref_id: SET_FOOD, status: "eats", role: "fat" },
    { user_id: "u1", food_ref_id: LISTED_NO_ROLE, status: "eats", role: null }],
  food_refs: [NEW_FOOD, SET_FOOD, LISTED_NO_ROLE].map((id) => ({ id, catalog_food_id: 5, user_food_id: null, user_foods: null })),
  catalog_food_revisions: [{ catalog_food_id: 5, is_active: true, description: "Rice, white", prep_state: "cooked",
    catalog_food_nutrients: [{ nutrient_code: "protein", amount_per_100g: 2.7 },
      { nutrient_code: "carbohydrate", amount_per_100g: 28 }, { nutrient_code: "fat_total", amount_per_100g: 0.3 }] }],
});

beforeEach(() => { vi.mocked(systemOne).mockReset(); vi.unstubAllEnvs(); vi.stubEnv("CAPTURE_METHODS", "text,voice,label,photo"); });

describe("adviseDraftFoodRoles and proposeDraft roleAdvice", () => {
  it("advises unset grounded foods, skips set roles, writes nothing, and fails soft", async () => {
    const db = fakeClient(TABLES()); vi.mocked(systemOne).mockResolvedValue(choiceAnswer("carb_source") as never);
    const advice = await adviseDraftFoodRoles(db.client, "u1", [NEW_FOOD, null, SET_FOOD, LISTED_NO_ROLE]);
    expect([...advice.keys()].sort()).toEqual([NEW_FOOD, LISTED_NO_ROLE]);
    expect(advice.get(NEW_FOOD)).toEqual({ foodRefId: NEW_FOOD, suggestedRole: "carb_source", proposedRole: "carb",
      currentRole: null, reason: MEAL_COMPONENT_ROLES.carb_source, confidence: 0.9, requiresConfirmation: true });
    expect([vi.mocked(systemOne).mock.calls.length, db.writes]).toEqual([2, []]);
    vi.mocked(systemOne).mockClear();
    expect((await adviseDraftFoodRoles(fakeClient(TABLES()).client, "u1", [SET_FOOD])).size).toBe(0);
    expect(systemOne).not.toHaveBeenCalled();
    await expect(adviseDraftFoodRoles(fakeClient(TABLES(), { failTable: "user_food_prefs" }).client, "u1", [NEW_FOOD]))
      .resolves.toEqual(new Map());
    vi.mocked(systemOne).mockImplementation(async () => { throw new Error("down"); });
    await expect(adviseDraftFoodRoles(fakeClient(TABLES()).client, "u1", [NEW_FOOD])).resolves.toEqual(new Map());
  });
  it("attaches advice to grounded items only, fails soft, and survives coach block schema", async () => {
    const ADVICE = { foodRefId: "ref-70", suggestedRole: "carb_source" as const, proposedRole: "carb" as const,
      currentRole: null, reason: MEAL_COMPONENT_ROLES.carb_source, confidence: 0.9, requiresConfirmation: true as const };
    const hit = { ...BASE_HIT, description: "Rice, white", prefStatus: null };
    const run = (adviseRoles: (refs: (string | null)[]) => Promise<Map<string, typeof ADVICE>>) => {
      const db = makeProposeDb();
      return proposeDraft(db.client, db.client, "u1", { ...BASE_REQ, text: "rice and butter" }, {
        runCapture: (async () => ({ items: [{ label: "rice", grams: 150, qty: 1, unit: "cup", confidence: 0.8 },
          { label: "mystery", grams: 10, qty: 1, unit: "g", confidence: 0.3 }], notes: [] })) as never,
        searchFoods: (async (_c: unknown, q: { q: string }) => ({ hits: q.q === "rice" ? [{ ...hit, score: 0.96 },
          { ...hit, catalogFoodId: 8, revisionId: 80, description: "Rice, brown", score: 0.6 }] : [],
        queryClass: "generic", autoResolve: null, catalogVersion: "v1" })) as never,
        adviseRoles,
      });
    };
    const adviseRoles = vi.fn(async () => new Map([["ref-70", ADVICE]]));
    const out = await run(adviseRoles);
    expect(adviseRoles).toHaveBeenCalledWith(out.items.map((i) => i.foodRefId));
    expect(out.items.find((i) => i.foodRefId === "ref-70")?.roleAdvice).toEqual(ADVICE);
    expect(out.items.filter((i) => i.roleAdvice)).toHaveLength(1);
    const none = await run(async () => new Map());
    expect(none.items.length).toBeGreaterThan(0); expect(none.items.some((i) => "roleAdvice" in i)).toBe(false);
    const failed = await run(async () => { throw new Error("boom"); });
    expect(failed.items.map((i) => i.foodRefId)).toEqual(none.items.map((i) => i.foodRefId));
    expect(failed.items.some((i) => "roleAdvice" in i)).toBe(false);
    const { proposeDraftSchema } = await import("@/lib/coach/ui-blocks");
    const advice = { ...ADVICE, foodRefId: NEW_FOOD };
    expect(proposeDraftSchema.parse(await run(async () => new Map([["ref-70", advice]]))).items
      .find((i) => i.foodRefId === "ref-70")?.roleAdvice).toEqual(advice);
  });
});
