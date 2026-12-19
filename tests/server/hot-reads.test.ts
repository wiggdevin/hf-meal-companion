import { beforeEach, expect, it, vi } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { type DbRow, makeFakeSupabase } from "./_helpers";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/constraints", () => ({ getRuleReviewStatus: vi.fn(async () => ({ required: false })) }));
vi.mock("@/lib/server/policy-profile", () => ({
  readPolicyProfile: vi.fn(async () => ({ profile: EMPTY_PROFILE, rev: 1, instances: [] })),
}));
const state = vi.hoisted(() => ({ tables: {} as Record<string, DbRow[]>, failOnRead: {} as Record<string, number>,
  reads: {} as Record<string, number>, longestIn: {} as Record<string, number> }));
const fake = () => makeFakeSupabase(state.tables, { cap: 1000, onQuery: (s) => {
  if (s.mode === "maybeSingle") return { data: null, error: null };
  state.reads[s.table] = (state.reads[s.table] ?? 0) + 1;
  for (const f of s.filters) {
    if (f.op === "in") state.longestIn[s.table] = Math.max(state.longestIn[s.table] ?? 0, (f.val as unknown[]).length);
  }
  return state.failOnRead[s.table] === state.reads[s.table] ? { data: null, error: { message: "synthetic outage" } } : undefined;
} });
vi.mock("@/lib/server/admin", () => ({ adminClient: () => fake() }));
const [{ IN_CHUNK_SIZE, fetchByKeyChunks }, { foodsFor }, { eligibleFoods }, { OCCASION_FACETS },
  { facetRubricVersion }, { warmFoodCacheKey }] = await Promise.all([
  import("@/lib/server/paged-read"), import("@/lib/server/day-context"), import("@/lib/server/eligible-foods"),
  import("@/lib/foods/facet-vocabulary"), import("@/lib/foods/facets"), import("@/lib/foods/facet-keys"),
]);
const USER = "account";
const pad = (n: number) => String(n).padStart(5, "0");
const chunked = (...ts: string[]) => ts.forEach((t) => expect(state.longestIn[t]).toBeLessThanOrEqual(IN_CHUNK_SIZE));
beforeEach(() => Object.assign(state, { tables: {}, failOnRead: {}, reads: {}, longestIn: {} }));
function seedFoods(live: number, deleted = 0): void {
  const ids = Array.from({ length: live + deleted }, (_, i) => `ee-${pad(i)}`);
  const food = (id: string, i: number) => ({ id: `uf-${id}`, user_id: USER, name: `Food ${id}`, per_100g: null,
    created_at: "2026-10-01T00:00:00Z", rev: 1, kind: "custom", deleted_at: i >= live ? "2026-10-02T00:00:00Z" : null });
  state.tables.user_foods = ids.map(food);
  state.tables.food_refs = ids.map((id, i) => ({ id, kind: "user", catalog_food_id: null,
    user_food_id: `uf-${id}`, user_foods: food(id, i) }));
  state.tables.user_food_prefs = ids.map((id) => ({ user_id: USER, food_ref_id: id, status: "eats", role: null }));
  state.tables.food_facets = ids.flatMap((id) => {
    const key = warmFoodCacheKey({ identity: { kind: "user_food", id: `uf-${id}`, rev: 1 }, name: `Food ${id}` });
    return (["human_food", ...OCCASION_FACETS] as const).map((facet) => ({ food_key: key.foodKey, input_hash: key.inputHash,
      facet, rubric_version: facetRubricVersion(facet), p: 0.99, judged_at: "2026-10-01T00:00:00Z" }));
  });
}
it("fetchByKeyChunks reads in bounded chunks and rejects on failed chunk", async () => {
  state.tables.t = Array.from({ length: 400 }, (_, i) => ({ id: pad(i) }));
  const ids = state.tables.t.map((r) => r.id as string);
  const run = () => fetchByKeyChunks<string, DbRow>(ids, (b) => fake().from("t").select("id").in("id", b));
  expect(await run()).toHaveLength(400); chunked("t");
  state.reads = {}; state.failOnRead.t = 3;
  await expect(run()).rejects.toThrow(/outage/);
});
it("foodsFor returns live foods past 1,000, skips soft-deleted, and rejects on chunk failure", async () => {
  seedFoods(1500, 200);
  const foods = await foodsFor(fake(), USER);
  expect([Object.keys(foods).length, Object.values(foods).every((f) => f.status === "eats"), foods["uf-ee-01600"]])
    .toEqual([1500, true, undefined]);
  chunked("food_refs", "user_food_prefs");
  seedFoods(1500);
  for (const [table, read] of [["user_foods", 2], ["user_food_prefs", 4]] as const) {
    state.reads = {}; state.failOnRead = { [table]: read };
    await expect(foodsFor(fake(), USER)).rejects.toThrow(/outage/);
  }
});
it("eligibleFoods chunks 1,500 Eats, rejects on food_refs failure, and fails closed on evidence failure", async () => {
  seedFoods(1500);
  const ok = await eligibleFoods(fake(), USER);
  expect([ok.excluded, ok.eligibleRefIds.length, ok.eligibleFoodIds.length]).toEqual([[], 1500, 1500]);
  chunked("food_refs", "user_food_prefs");
  state.reads = {}; state.failOnRead = { food_refs: 5 };
  await expect(eligibleFoods(fake(), USER)).rejects.toThrow(/outage/);
  state.reads = {}; state.failOnRead = { food_refs: 14 };
  const closed = await eligibleFoods(fake(), USER);
  expect([closed.eligibleRefIds, closed.excluded.length, closed.excluded.every((r) => r.verdict === "unknown")])
    .toEqual([[], 1500, true]);
});
