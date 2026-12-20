import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Rec } from "./_priors_helpers";

vi.mock("server-only", () => ({}));
const { warmFoodCacheKey } = await import("@/lib/foods/facet-keys");
const { catalogWarmFood } = await import("@/lib/foods/catalog-ingredients");
const { OCCASION_RUBRIC_VERSION: V2, RUBRIC_VERSION: V1 } = await import("@/lib/foods/facet-vocabulary");
const { occasionFacetEvidence } = await import("@/lib/server/occasion-facets");
const { withFacetPrior } = await import("@/lib/meals/facet-affinity");
const { affinity } = await import("@/lib/meals/affinity");
function fakeDb(tables: Record<string, Rec[]>) {
  const reads: string[] = [];
  const from = (t: string) => {
    reads.push(t); let rows = [...(tables[t] ?? [])];
    const ch: Rec = { select: () => ch, or: () => ch, order: () => ch, range: () => ch,
      eq: (c: string, v: unknown) => { rows = rows.filter((r) => r[c] === v); return ch; },
      is: (c: string, v: unknown) => { rows = rows.filter((r) => (r[c] ?? null) === v); return ch; },
      in: (c: string, vs: unknown[]) => { rows = rows.filter((r) => vs.includes(r[c])); return ch; },
      then: (res: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(res) };
    return ch;
  };
  return { client: { from } as unknown as SupabaseClient, reads };
}
const OPEN = { open: true as const, rubricVersion: V2, calibrationId: "cal-1",
  thresholds: { breakfast: 0.6, lunch: 0.5, dinner: 0.5, snack: 0.7 } };
const UF = { id: "food-1", kind: "user_food" as const, userFoodId: "food-1" };
const UR = { id: "food-1", user_id: "user-a", rev: 3, name: "Moi moi", brand: null,
  ingredients_text: "black-eyed peas, pepper, onion", deleted_at: null };
const CF = { id: "catalog:77", kind: "catalog" as const, catalogFoodId: 77 };
const REV = { id: 9001, description: "Congee, plain", brand: null, category: "Cereal Grains",
  prep_state: "cooked", catalog_ingredients: [], catalog_portions: [] };
const fRows = (k: { foodKey: string; inputHash: string }, v: number, p: Record<string, number>): Rec[] =>
  Object.entries(p).map(([f, val]) => ({ food_key: k.foodKey, input_hash: k.inputHash, facet: f, rubric_version: v, p: val,
    judged_at: "2026-10-05T00:00:00.000Z" }));
const uKey = warmFoodCacheKey({ identity: { kind: "user_food", id: "food-1", rev: 3 },
  name: UR.name, brand: null, ingredientsText: UR.ingredients_text }), cKey = warmFoodCacheKey(catalogWarmFood(REV));
describe("occasionFacetEvidence", () => {
  it("abstains without DB reads while shut/unset, and maps v2 rows above threshold", async () => {
    const empty = fakeDb({}), off = { open: false as const, reason: "no stored calibration report" };
    expect(await occasionFacetEvidence(empty.client, "user-a", [UF, CF], { gate: off }))
      .toEqual({ status: "abstain", reason: off.reason, hashPart: "abstain", scores: {}, errors: 0 });
    expect([(await occasionFacetEvidence(empty.client, "user-a", [UF])).status, empty.reads]).toEqual(["abstain", []]);
    const db = fakeDb({ catalog_food_revisions: [REV], user_foods: [UR], food_facets: [
      ...fRows(uKey, V2, { breakfast_fit: 0.8, lunch_fit: 0.9, dinner_fit: 0.3, snack_fit: 0.2 }),
      ...fRows(cKey, V2, { breakfast_fit: 0.95, lunch_fit: 0.1, dinner_fit: 0.1, snack_fit: 0.1 })] });
    const res = await occasionFacetEvidence(db.client, "user-a", [UF, CF],
      { gate: OPEN, activeRevisionsByFood: async () => new Map([[77, [9001]]]) });
    expect(res).toMatchObject({ status: "open", hashPart: "facets:cal-1", errors: 0 });
    const { scores: sc } = res;
    expect([Object.keys(sc["food-1"]).sort(), Object.keys(sc["catalog:77"])]).toEqual([["breakfast", "lunch"], ["breakfast"]]);
    expect(sc["food-1"].breakfast).toBeGreaterThan(0.5);
  });
  it("ignores v1/stale/unowned/deleted rows, feeds ladder below curated, and counts catalog errors", async () => {
    for (const [uid, r, facets] of [
      ["user-a", UR, fRows(uKey, V1, { breakfast_fit: 0.99, lunch_fit: 0.99, dinner_fit: 0.99, snack_fit: 0.99 })],
      ["user-a", UR, fRows({ ...uKey, inputHash: `\\x${"0".repeat(64)}` }, V2, { breakfast_fit: 0.99 })],
      ["user-b", UR, fRows(uKey, V2, { breakfast_fit: 0.9 })],
      ["user-a", { ...UR, deleted_at: "2026-10-01" }, fRows(uKey, V2, { breakfast_fit: 0.9 })],
    ] as const) expect((await occasionFacetEvidence(fakeDb({ user_foods: [r], food_facets: facets }).client, uid, [UF, CF],
      { gate: OPEN, activeRevisionsByFood: async () => new Map() })).scores).toEqual({});
    const { scores } = await occasionFacetEvidence(fakeDb({ user_foods: [UR],
      food_facets: fRows(uKey, V2, { breakfast_fit: 0.8 }) }).client, "user-a", [UF], { gate: OPEN });
    const moi = { id: "food-1", name: "Moi moi", role: "protein" as const, unit: "g" as const,
      perUnit: { protein: 0.07, carbs: 0.1, fat: 0.03 }, status: "eats" as const, updatedAt: "" };
    expect(withFacetPrior(affinity(moi, "breakfast"), scores["food-1"]?.breakfast, "breakfast").source).toBe("facets");
    expect(withFacetPrior(affinity({ ...moi, id: "tuna", name: "Tuna, canned in water" }, "breakfast"), 0.85, "breakfast").source)
      .toBe("curated");
    expect(await occasionFacetEvidence(fakeDb({}).client, "user-a", [CF], { gate: OPEN,
      activeRevisionsByFood: async () => { throw new Error("db down"); } })).toMatchObject({ status: "open", scores: {}, errors: 1 });
  });
});
