// @vitest-environment jsdom
/**
 * JG-002: no Dash write, and no Dash Undo, puts a line on a meal whose food is on Avoid at the
 * moment of the write. Real dispatcher, appliers, plan-day client, store and IndexedDB (fake); only
 * the server's rules answer and the Undo route are stand-ins.
 *
 * What counts is what the slot will SHOW: a resized line, a meal brought back and an Undo count
 * like a new food. Taking a food away always passes, and so does a change beside a line that was
 * already there.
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
    if (now) noteRulesToken(now.token, h.userId); // as the real one does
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
const DATE = "2026-10-12";
const NEXT = "2026-10-13";
const SLOT = "meal-1" as SlotId;
const DAY = { kcal: 2000, protein: 150, carbs: 200, fat: 66 };

const line = (name: string, qty = 50): FoodComponent => ({ name, qty, unit: "g", role: "free",
  macros: { kcal: qty, protein: 5, carbs: 5, fat: 1 } });
const item = (name: string, ref: string): GroundedActionItem => ({ name, foodRefId: ref, grams: 150,
  catalogFoodRevisionId: 7, kcalPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 4,
  verdict: "allowed" });
const chicken = item("Chicken breast, cooked", "11111111-1111-4111-8111-111111111111");

let h: AccountHandle;
const shown = (date = DATE): string[] => {
  const held = loadStore().days[date]?.itemOverrides?.[SLOT] as SlotOverride | undefined;
  return !held || held.cleared || held.followPlan ? [] : held.components.map((row) => `${row.name} ${row.qty}`);
};
/** The person marks a food Avoid on this phone, now. */
function avoid(name: string): void {
  const store = loadStore();
  saveStore({ ...store, foods: { ...store.foods, [`avoid-${name}`]: { id: `avoid-${name}`, name,
    role: "carb", unit: "g", perUnit: { protein: 0, carbs: 0, fat: 0 }, status: "avoid",
    updatedAt: "2026-10-12T00:00:00Z" } } as Store["foods"] });
}
const meal = (...components: FoodComponent[]) =>
  saveItemOverride(DATE, SLOT, { baseMealId: null, components });
/** No record on the server: Undo uses this phone's token. */
const fetchImpl = (async () => Response.json({ error: "not_found" }, { status: 404 })) as typeof fetch;
const apply = (action: CoachAction, owner = TEST_USER) =>
  applyCoachAction(action, { owner, rules: STAMP, tz: "UTC", fetchImpl });
async function applied(action: CoachAction) {
  const result = await apply(action);
  if (result.status !== "applied") throw new Error(`not applied: ${result.reason}`);
  return result.token;
}
const undo = (action: CoachAction, token: Awaited<ReturnType<typeof applied>>) =>
  undoCoachAction(action.actionId, token, { owner: TEST_USER, fetchImpl });
const ops = async () => (await allOps(h)).length;

let n = 0;
const slotAction = (kind: string, rest: object): CoachAction =>
  ({ kind, actionId: `card-${n += 1}`, date: DATE, slot: SLOT, flagged: [], ...rest }) as unknown as CoachAction;
const resize = (name: string, grams: number) => slotAction("set_slot_item", { name, grams,
  verdict: "allowed", foodRefId: "22222222-2222-4222-8222-222222222222" });
const remove = (name: string) => slotAction("remove_slot_item", { name });
const add = () => slotAction("add_slot_item", { item: chicken });
const swap = (dates?: string[]) => slotAction("set_slot_meal", { items: [chicken], ...(dates ? { dates } : {}) });

beforeEach(async () => {
  h = await resetTestAccount();
  resetApplyState();
  resetFoodRulesMemoryForTests();
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
  __resetStoreCache();
  const store = defaultStore();
  saveStore({ ...store, foods: {}, days: {}, settings: { ...store.settings, trainingWeekdays: [],
    ruleReviewReady: true, activeTargetProfile: { revision: 1, training: DAY, rest: DAY,
      pins: { trainingKcal: null, restKcal: null, proteinG: null } } } as Store["settings"] });
  rules.read = null;
  rules.reads = 0;
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("a write that leaves an avoided food on the meal", () => {
  it.each([["more", 100], ["less", 20]])("refuses to resize an avoided line to %s", async (_how, grams) => {
    await meal(line("Rice, white, cooked"), line("Egg, boiled"));
    avoid("Rice, white, cooked");
    const before = await ops();
    expect(await apply(resize("Rice, white, cooked", grams))).toMatchObject({ status: "failed",
      reason: "Rice, white, cooked is on your Avoid list, so nothing was saved." });
    expect(shown()).toEqual(["Rice, white, cooked 50", "Egg, boiled 50"]);
    expect(await ops()).toBe(before);
  });

  it("refuses to bring back a removed meal that holds an avoided food", async () => {
    await saveItemOverride(DATE, SLOT, { baseMealId: null, removed: true, components: [line("Rice, white, cooked")] });
    avoid("Rice, white, cooked");
    expect(await apply(slotAction("restore_slot", {}))).toMatchObject({ status: "failed",
      reason: "Rice, white, cooked is on your Avoid list, so nothing was saved." });
    expect(loadStore().days[DATE]?.itemOverrides?.[SLOT]?.removed).toBe(true);
  });

  it("always lets an avoided food be taken away, and other foods change beside it", async () => {
    await meal(line("Rice, white, cooked"), line("Egg, boiled"));
    avoid("Rice, white, cooked");
    await applied(resize("Egg, boiled", 80));
    await applied(add());
    expect(shown()).toEqual(["Rice, white, cooked 50", "Egg, boiled 80", "Chicken breast, cooked 150"]);
    await applied(remove("Rice, white, cooked"));
    expect(shown()).toEqual(["Egg, boiled 80", "Chicken breast, cooked 150"]);
  });
});

describe("an Undo that would bring back a food that is on Avoid now", () => {
  it.each<[string, () => CoachAction, string[]]>([
    ["a removal", () => remove("Rice, white, cooked"), ["Egg, boiled 50"]],
    ["a whole-meal swap", () => swap(), ["Chicken breast, cooked 150"]],
    ["a skip", () => slotAction("skip_slot", {}), []],
    ["a resize", () => resize("Rice, white, cooked", 80), ["Rice, white, cooked 80", "Egg, boiled 50"]],
  ])("refuses for %s, says why, and leaves the meal as it is", async (_name, make, after) => {
    await meal(line("Rice, white, cooked"), line("Egg, boiled"));
    const action = make();
    const token = await applied(action);
    expect(shown()).toEqual(after);
    avoid("Rice, white, cooked");
    const before = await ops();
    await expect(undo(action, token)).rejects.toThrow(/Rice, white, cooked is on your Avoid list now/);
    expect(shown()).toEqual(after);
    expect(await ops()).toBe(before);
  });

  it("asks before the server performs it", async () => {
    await meal(line("Rice, white, cooked"));
    const action = swap();
    const token = await applied(action);
    avoid("Rice, white, cooked");
    const server = vi.fn(fetchImpl);
    await expect(undoCoachAction(action.actionId, token, { owner: TEST_USER, fetchImpl: server as typeof fetch }))
      .rejects.toThrow(/Avoid list/);
    expect(server).not.toHaveBeenCalled();
  });

  it("still undoes an added food, and a swap whose earlier foods are fine", async () => {
    await meal(line("Egg, boiled"));
    const first = add();
    const firstToken = await applied(first);
    avoid("Chicken breast, cooked");
    await undo(first, firstToken);
    expect(shown()).toEqual(["Egg, boiled 50"]);
  });
});

describe("a mark made while the apply is running (JG-002)", () => {
  it("stops a two-date series at the next date and puts the first one back", async () => {
    // One read before the queue, then one for each date in its turn.
    rules.read = async () => {
      if (rules.reads === 3) avoid("Chicken breast, cooked");
      return NOW_RULES;
    };
    const result = await apply(swap([DATE, NEXT]));
    expect(rules.reads).toBe(3);
    expect(result).toMatchObject({ status: "failed", reason: expect.stringContaining("Avoid list") });
    expect([...shown(DATE), ...shown(NEXT)]).toEqual([]);
  });

  it("stops a two-date series when the rules move between its dates", async () => {
    rules.read = async () => rules.reads <= 2 ? NOW_RULES
      : { ...NOW_RULES, token: { rulesVersion: 5, evidenceVersion: 9 } };
    const result = await apply(swap([DATE, NEXT]));
    expect(result).toMatchObject({ status: "failed", reason: expect.stringMatching(/changed since/) });
    expect([...shown(DATE), ...shown(NEXT)]).toEqual([]);
  });

  it.each<[string, () => void | Promise<void>]>([
    ["by name", () => avoid("Chicken breast, cooked")],
    ["by the food's synced row", () => putRow(h, "user_food_prefs", chicken.foodRefId,
      { food_ref_id: chicken.foodRefId, status: "avoid", rev: 1 })],
  ])("refuses when the write waited behind another one and the mark came %s", async (_how, mark) => {
    // Another write of the same date is in its queue; the mark lands as it finishes.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });

    const ahead = serializePlanDay(DATE, () => gate);
    const work = apply(add());
    await vi.waitFor(() => expect(rules.reads).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    await mark();
    release();
    await ahead;
    expect(await work).toMatchObject({ status: "failed", reason: expect.stringContaining("Avoid list") });
    expect(shown()).toEqual([]);
    // The date's queue still works after the refusal.
    await savePlanDay(DATE, { floorDay: true });
    expect(loadStore().days[DATE]?.floorDay).toBe(true);
  });
});

describe("an account change while a plan write waits (JG-003)", () => {
  it("writes nothing for the next account", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    rules.read = async () => { await gate; return NOW_RULES; };
    const work = apply(add());
    await vi.waitFor(() => expect(rules.reads).toBe(1));
    unbindAccount();
    const next = bindAccount(OTHER_USER);
    release();
    expect((await work).status).toBe("failed");
    expect(await allOps(next)).toEqual([]);
    expect(shown()).toEqual([]);
  });
});
