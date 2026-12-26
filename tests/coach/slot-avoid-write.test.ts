// @vitest-environment jsdom
/**
 * JG-002 / JG-003: no Dash write or Undo puts an avoided food onto a meal, and an account change
 * while a plan write waits writes nothing for the next account.
 */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { STAMP } from "./fixtures/rules-stamp";
import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import type { FoodComponent, SlotId, SlotOverride, Store } from "@/lib/types";

const rules = vi.hoisted(() => ({ read: null as null | (() => Promise<unknown>), reads: 0 }));
const NOW_RULES = { token: { rulesVersion: 4, evidenceVersion: 9 }, world: "open", ruleBoundaryAt: null };
vi.mock("@/lib/foods/world/rules-version-client", () => ({
  readRulesState: async (h: AccountHandle) => {
    rules.reads += 1;
    const now = (rules.read ? await rules.read() : NOW_RULES) as typeof NOW_RULES | null;
    if (now) noteRulesToken(now.token, h.userId);
    return now;
  },
}));

import { applyCoachAction, resetApplyState, undoCoachAction } from "@/lib/coach/apply-client";
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { noteRulesToken, resetFoodRulesMemoryForTests } from "@/lib/foods/rules-epoch";
import { saveItemOverride, savePlanDay } from "@/lib/plan-day-client";
import { serializePlanDay } from "@/lib/sync/plan-day-queue";
import { defaultStore, loadStore, saveStore, __resetStoreCache } from "@/lib/store";
import { allOps, putRow } from "@/lib/sync/idb";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";

const OTHER_USER = "22222222-2222-4222-8222-222222222222";
const [DATE, NEXT, SLOT] = ["2026-10-12", "2026-10-13", "meal-1" as SlotId];
const DAY = { kcal: 2000, protein: 150, carbs: 200, fat: 66 };
const [RICE, EGG, CHICKEN] = ["Rice, white, cooked", "Egg, boiled", "Chicken breast, cooked"];
const line = (name: string, qty = 50): FoodComponent => ({ name, qty, unit: "g", role: "free",
  macros: { kcal: qty, protein: 5, carbs: 5, fat: 1 } });
const chicken: GroundedActionItem = { name: CHICKEN, foodRefId: "11111111-1111-4111-8111-111111111111",
  grams: 150, catalogFoodRevisionId: 7, kcalPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 4, verdict: "allowed" };

let h: AccountHandle; let n = 0;
const shown = (date = DATE): string[] => {
  const held = loadStore().days[date]?.itemOverrides?.[SLOT] as SlotOverride | undefined;
  return !held || held.cleared || held.followPlan ? [] : held.components.map((r) => `${r.name} ${r.qty}`);
};
const avoid = (name: string) => {
  const s = loadStore();
  saveStore({ ...s, foods: { ...s.foods, [`avoid-${name}`]: { id: `avoid-${name}`, name, role: "carb", unit: "g",
    perUnit: { protein: 0, carbs: 0, fat: 0 }, status: "avoid", updatedAt: "2026-10-12T00:00:00Z" } } as Store["foods"] });
};
const meal = (...components: FoodComponent[]) => saveItemOverride(DATE, SLOT, { baseMealId: null, components });
const fetchImpl = (async () => Response.json({ error: "not_found" }, { status: 404 })) as typeof fetch;
const apply = (action: CoachAction) => applyCoachAction(action, { owner: TEST_USER, rules: STAMP, tz: "UTC", now: new Date(`${DATE}T08:00:00Z`), fetchImpl, confirmed: true });
const applied = async (action: CoachAction) => {
  const r = await apply(action); if (r.status !== "applied") throw new Error(`not applied: ${r.reason}`); return r.token;
};
const undo = (a: CoachAction, t: Awaited<ReturnType<typeof applied>>, f = fetchImpl) =>
  undoCoachAction(a.actionId, t, { owner: TEST_USER, fetchImpl: f });
const ops = async () => (await allOps(h)).length;
const slotAct = (kind: string, rest: object): CoachAction =>
  ({ kind, actionId: `card-${n += 1}`, date: DATE, slot: SLOT, flagged: [], ...rest }) as unknown as CoachAction;
const resize = (name: string, grams: number) => slotAct("set_slot_item", { name, grams, verdict: "allowed",
  foodRefId: "22222222-2222-4222-8222-222222222222" });
const [remove, add] = [(name: string) => slotAct("remove_slot_item", { name }), () => slotAct("add_slot_item", { item: chicken })];
const swap = (dates?: string[]) => slotAct("set_slot_meal", { items: [chicken], ...(dates ? { dates } : {}) });

beforeEach(async () => {
  h = await resetTestAccount(); resetApplyState(); resetFoodRulesMemoryForTests();
  globalThis.indexedDB = new IDBFactory(); localStorage.clear(); __resetStoreCache();
  const s = defaultStore();
  saveStore({ ...s, foods: {}, days: {}, settings: { ...s.settings, trainingWeekdays: [], ruleReviewReady: true,
    activeTargetProfile: { revision: 1, training: DAY, rest: DAY,
      pins: { trainingKcal: null, restKcal: null, proteinG: null } } } as Store["settings"] });
  rules.read = null; rules.reads = 0; vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("Avoid and rules guards on writes and Undo", () => {
  it.each([["more", 100], ["less", 20]])("refuses resizing an avoided line to %s", async (_how, grams) => {
    await meal(line(RICE), line(EGG)); avoid(RICE); const before = await ops();
    expect(await apply(resize(RICE, grams))).toMatchObject({ status: "failed",
      reason: `${RICE} is on your Avoid list, so nothing was saved.` });
    expect([shown(), await ops()]).toEqual([[`${RICE} 50`, `${EGG} 50`], before]);
  });
  it("refuses restoring an avoided meal, allows edits beside it and removal, and allows safe Undo", async () => {
    await saveItemOverride(DATE, SLOT, { baseMealId: null, removed: true, components: [line(RICE)] }); avoid(RICE);
    expect(await apply(slotAct("restore_slot", {}))).toMatchObject({ status: "failed",
      reason: `${RICE} is on your Avoid list, so nothing was saved.` });
    expect(loadStore().days[DATE]?.itemOverrides?.[SLOT]?.removed).toBe(true);
    await meal(line(RICE), line(EGG)); await applied(resize(EGG, 80)); await applied(add());
    expect(shown()).toEqual([`${RICE} 50`, `${EGG} 80`, `${CHICKEN} 150`]);
    await applied(remove(RICE)); expect(shown()).toEqual([`${EGG} 80`, `${CHICKEN} 150`]);
    await meal(line(EGG)); const first = add(); const tok = await applied(first); avoid(CHICKEN);
    await undo(first, tok); expect(shown()).toEqual([`${EGG} 50`]);
  });
  it.each<[string, () => CoachAction, string[], boolean]>([
    ["a removal", () => remove(RICE), [`${EGG} 50`], false], ["a whole-meal swap", () => swap(), [`${CHICKEN} 150`], true],
    ["a skip", () => slotAct("skip_slot", {}), [], true], ["a resize", () => resize(RICE, 80), [`${RICE} 80`, `${EGG} 50`], false],
  ])("refuses Undo for %s, leaving the meal unchanged", async (_n, make, after, beforeServer) => {
    await meal(line(RICE), line(EGG)); const action = make(); const tok = await applied(action);
    expect(shown()).toEqual(after); avoid(RICE); const before = await ops(); const srv = vi.fn(fetchImpl);
    await expect(undo(action, tok, srv as typeof fetch)).rejects.toThrow(new RegExp(`${RICE} is on your Avoid list now`));
    if (beforeServer) expect(srv).not.toHaveBeenCalled();
    expect([shown(), await ops()]).toEqual([after, before]);
  });
  it.each<[string, () => Promise<unknown>, RegExp, number | null]>([
    ["Avoid mark on date 2", async () => { if (rules.reads === 3) avoid(CHICKEN); return NOW_RULES; }, /Avoid list/, 3],
    ["rules move between dates", async () => rules.reads <= 2 ? NOW_RULES
      : { ...NOW_RULES, token: { rulesVersion: 5, evidenceVersion: 9 } }, /changed since/, null],
  ])("stops a two-date series on %s and rolls back date 1", async (_l, read, reason, reads) => {
    rules.read = read; const result = await apply(swap([DATE, NEXT]));
    if (reads !== null) expect(rules.reads).toBe(reads);
    expect(result).toMatchObject({ status: "failed", reason: expect.stringMatching(reason) });
    expect([...shown(DATE), ...shown(NEXT)]).toEqual([]);
  });
  it.each<[string, () => void | Promise<void>]>([["by name", () => avoid(CHICKEN)],
    ["by synced row", () => putRow(h, "user_food_prefs", chicken.foodRefId, { food_ref_id: chicken.foodRefId, status: "avoid", rev: 1 })],
  ])("refuses when queued behind another write and marked %s", async (_h, mark) => {
    let release!: () => void; const ahead = serializePlanDay(DATE, () => new Promise<void>((r) => { release = r; }));
    const work = apply(add()); await vi.waitFor(() => expect(rules.reads).toBe(1));
    await new Promise((r) => setTimeout(r, 20)); await mark(); release(); await ahead;
    expect(await work).toMatchObject({ status: "failed", reason: expect.stringContaining("Avoid list") });
    expect(shown()).toEqual([]); await savePlanDay(DATE, { floorDay: true });
    expect(loadStore().days[DATE]?.floorDay).toBe(true);
  });
  it("writes nothing for the next account after an account switch mid-wait", async () => {
    let release!: () => void; rules.read = () => new Promise((r) => { release = () => r(NOW_RULES); });
    const work = apply(add()); await vi.waitFor(() => expect(rules.reads).toBe(1));
    unbindAccount(); const next = bindAccount(OTHER_USER); release();
    expect([(await work).status, await allOps(next), shown()]).toEqual(["failed", [], []]);
  });
});
