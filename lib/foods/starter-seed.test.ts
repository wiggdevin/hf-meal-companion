// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { accountHandle, bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import type { persistStarterSelection } from "./starter-client";
import { remoteHasFoods as readRemoteHistory, seedZeroFoodAccount, type SeedDependencies } from "./starter-seed";
import { EMPTY_RULES, makeFood, targetStore } from "@/tests/helpers/coloc/lib/foods/_harness";

const remoteReads = vi.hoisted(() => ({ tables: [] as string[] }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ from: (t: string) => {
  remoteReads.tables.push(t);
  return { select: () => ({ eq: () => ({ limit: async () =>
    ({ data: t === "user_foods" ? [{ id: "deleted-starter" }] : [], error: null }) }) }) }; } }) }));
afterEach(() => unbindAccount());
function setup() {
  bindAccount(TEST_USER); const [store, marker] = [targetStore(2100, 62), new Map<string, string>()];
  const persist = vi.fn(async (..._a: Parameters<typeof persistStarterSelection>) => 1);
  const remoteHasFoods = vi.fn(async (): Promise<boolean | null> => false);
  const deps: SeedDependencies = { store: () => store, remoteHasFoods, persist,
    storage: { getItem: (k) => marker.get(k) ?? null, setItem: (k, v) => { marker.set(k, v); } } };
  return { store, persist, remoteHasFoods, marker, deps, seed: (r = EMPTY_RULES) => seedZeroFoodAccount(r, [], deps) };
}
describe("zero-food starter seed", () => {
  it.each([
    ["treats soft-deleted server food as history on a second device", async () => {
      bindAccount(TEST_USER); remoteReads.tables.length = 0;
      expect([await readRemoteHistory(accountHandle()), remoteReads.tables]).toEqual([true, ["user_foods", "user_food_prefs"]]); }],
    ["seeds one account once with a visible suggestion note", async () => {
      const { seed, persist, remoteHasFoods } = setup();
      expect([await seed(), await seed(), remoteHasFoods.mock.calls.length, persist.mock.calls.length,
        persist.mock.calls[0]?.[3]]).toEqual([true, false, 1, 1, "suggested"]); }],
    ["fails closed for unreviewed account or uncertain remote rows", async () => {
      const { seed, store, persist, remoteHasFoods } = setup(); store.settings.ruleReviewReady = false;
      expect([await seed(), remoteHasFoods.mock.calls.length]).toEqual([false, 0]);
      store.settings.ruleReviewReady = true;
      for (const r of [null, true]) { remoteHasFoods.mockResolvedValue(r); expect(await seed()).toBe(false); }
      expect(persist).not.toHaveBeenCalled(); }],
  ])("%s", async (_n, fn) => { await fn(); });
  it.each([
    ["never auto-seeds when rules leave no starter", () => setup(), { ...EMPTY_RULES, avoid_food_ref_ids: ["ref-x"] }],
    ["never seeds over current local choices", () => {
      const ctx = setup();
      ctx.store.foods.own = makeFood("own", { name: "My lunch", unit: "g", perUnit: { protein: 1, carbs: 0, fat: 0 } });
      return ctx;
    }, EMPTY_RULES],
  ])("%s", async (_l, build, rules) => {
    const { seed, persist, remoteHasFoods } = build();
    expect([await seed(rules), persist.mock.calls.length, rules === EMPTY_RULES ? remoteHasFoods.mock.calls.length : 0])
      .toEqual([false, 0, 0]);
  });
  it("resumes a partial same-device seed without resetting a reviewed choice", async () => {
    const { seed, deps, store, marker, remoteHasFoods } = setup();
    deps.persist = vi.fn(async (..._a: Parameters<typeof persistStarterSelection>) => {
      if ((deps.persist as ReturnType<typeof vi.fn>).mock.calls.length === 1) {
        store.foods.partial = makeFood("partial", { name: "Chicken breast, roasted",
          perUnit: { protein: 8, carbs: 0, fat: 1 }, status: "avoid" });
        throw new Error("interrupted after first food"); }
      return 1; });
    await expect(seed()).rejects.toThrow(/interrupted/);
    expect([[...marker.values()], await seed(), remoteHasFoods.mock.calls.length, [...marker.values()], store.foods.partial.status])
      .toEqual([["pending"], true, 1, ["complete"], "avoid"]);
  });
});
