import { describe, expect, it, vi } from "vitest";
import type { FoodHit } from "@/lib/coach/executors";
import { armTurn } from "@/lib/server/coach-turn/kit";
import { recordFoodHits } from "@/lib/server/coach-turn/food-evidence";
import type { EvidenceByName } from "@/lib/coach/policy";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { deferred } from "@/tests/coach/_w4c1_helpers";

const { observed } = vi.hoisted(() => ({ observed: { callback: undefined as
  undefined | ((uid: string, hits: readonly FoodHit[]) => void) } }));
vi.mock("@/lib/server/coach-ports", () => ({
  defaultPorts: vi.fn((_c, _a, _n, _clock, opts) => {
    observed.callback = opts.onFoodHits;
    return { searchFoods: async () => [] };
  }),
}));

const food: FoodHit = { name: "Chicken breast, roasted", foodRefId: "resolved-ref", brand: null,
  kcalPer100g: 165, prefStatus: "eats", allergenTags: [], catalogFoodRevisionId: 12 };
const makeKit = (searchFoods = async (): Promise<FoodHit[]> => [food]) =>
  armTurn({ userId: "u1", deps: { ports: { searchFoods } }, now: () => 0,
    req: {}, clock: {}, client: {}, admin: {}, newId: () => "id" } as never,
  { profile: EMPTY_PROFILE, instances: [] } as never);

describe("completed server food evidence ledger", () => {
  it("records resolved facts, holds ambiguity, and filters passive/failed/other/aborted searches", async () => {
    const ev: EvidenceByName = {};
    recordFoodHits(ev, [{ ...food, foodRefId: null }, food]);
    expect(ev[food.name]).toMatchObject({ foodRefId: food.foodRefId, catalogFoodRevisionId: 12,
      allergenTags: [], onEatsList: true, category: null });
    const split: EvidenceByName = {};
    recordFoodHits(split, [food, { ...food, name: food.name.toLowerCase(), foodRefId: "other-ref", prefStatus: "avoid" }]);
    recordFoodHits(split, [food]);
    expect(Object.values(split).every((e) => e.foodRefId === null && e.onAvoidList === true)).toBe(true);

    const own = makeKit(); await own.turnPorts.searchFoods("u1", "chicken", 3);
    expect(own.foodEvidence[food.name]?.foodRefId).toBe(food.foodRefId);
    const passive = makeKit(); await passive.replyPorts.searchFoods("u1", "chicken", 3);
    expect(passive.foodEvidence).toEqual({});
    const failed = makeKit(async () => { throw new Error("unavailable"); });
    await expect(failed.turnPorts.searchFoods("u1", "chicken", 3)).rejects.toThrow("unavailable");
    expect(failed.foodEvidence).toEqual({});
    const other = makeKit(); await other.turnPorts.searchFoods("other", "chicken", 3);
    expect(other.foodEvidence).toEqual({});
    const late = deferred<FoodHit[]>();
    const aborted = makeKit(() => late.promise);
    const pending = aborted.turnPorts.searchFoods("u1", "chicken", 3);
    aborted.turnAbort.abort(); late.resolve([food]); await pending;
    expect(aborted.foodEvidence).toEqual({});
    const viaCb = makeKit(); observed.callback!("u1", [food]);
    expect(viaCb.foodEvidence[food.name]?.foodRefId).toBe(food.foodRefId);
  });
});
