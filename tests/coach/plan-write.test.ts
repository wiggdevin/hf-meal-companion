// @vitest-environment jsdom
/**
 * JG-002, JG-003: every Dash plan write is worked out and checked in its date's own turn
 * (lib/coach/plan-write.ts). Real dispatcher, appliers, plan-day client, eligible client, store and
 * IndexedDB (fake). Only the server's answers are stand-ins: the rules version and the verified foods.
 */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STAMP } from "./fixtures/rules-stamp";
import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import { applyCoachAction, resetApplyState, undoCoachAction } from "@/lib/coach/apply-client";
import type { AccountHandle } from "@/lib/device/account";
import { saveItemOverride, saveMealEdit, saveSlotNote } from "@/lib/plan-day-client";
import { resetFoodRulesMemoryForTests } from "@/lib/foods/rules-epoch";
import { FOOD_PREF_REFS_KEY } from "@/lib/foods/prefs-client";
import { defaultStore, loadStore, saveStore, __resetStoreCache } from "@/lib/store";
import { allOps, putRow } from "@/lib/sync/idb";
import { serializePlanDay } from "@/lib/sync/plan-day-queue";
import type { FoodComponent, SlotId, SlotOverride, Store } from "@/lib/types";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";

const DATE = "2026-10-12";
const NEXT = "2026-10-13";
const SLOT = "meal-1" as SlotId;
const DAY = { kcal: 2000, protein: 150, carbs: 200, fat: 66 };
const RICE = "Rice, white, cooked";
const EGG = "Egg, boiled";
const CHICKEN = "Chicken breast, cooked";
const NUTS = "Peanuts, roasted";
const RICE_REF = "22222222-2222-4222-8222-222222222222";

/** The server's answers now. `verdicts`: what the verified foods say of the account's own foods. */
const server = { rulesVersion: 4, offline: false, failRules: null as null | (() => void),
  verdicts: {} as Record<string, "allowed" | "blocked" | "unknown"> };

const line = (name: string, qty = 50): FoodComponent => ({ name, qty, unit: "g", role: "free",
  macros: { kcal: qty, protein: 5, carbs: 5, fat: 1 } });
const item = (name: string, ref: string): GroundedActionItem => ({ name, foodRefId: ref, grams: 150,
  catalogFoodRevisionId: 7, kcalPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 4,
  verdict: "allowed" });
const chicken = item(CHICKEN, "11111111-1111-4111-8111-111111111111");
const salmon = item("Salmon, baked", "33333333-3333-4333-8333-333333333333");

let h: AccountHandle;
let n = 0;
const act = (kind: string, rest: object = {}): CoachAction =>
  ({ kind, actionId: `plan-${n += 1}`, date: DATE, slot: SLOT, flagged: [], ...rest }) as unknown as CoachAction;
const resize = (name: string, grams: number) => act("set_slot_item", { name, grams, foodRefId: RICE_REF, verdict: "allowed" });
const remove = (name: string) => act("remove_slot_item", { name });
const add = (food = chicken) => act("add_slot_item", { item: food });
const swap = (dates?: string[]) => act("set_slot_meal", { items: [chicken], ...(dates ? { dates } : {}) });

const held = (date = DATE) => loadStore().days[date]?.itemOverrides?.[SLOT] as SlotOverride | undefined;
const shown = (date = DATE): string[] => {
  const override = held(date);
  return !override || override.cleared || override.removed || override.followPlan ? []
    : override.components.map((row) => `${row.name} ${row.qty}`);
};
const meal = (date: string, ...components: FoodComponent[]) =>
  saveItemOverride(date, SLOT, { baseMealId: null, components });
const apply = (action: CoachAction) => applyCoachAction(action, { owner: TEST_USER, rules: STAMP, tz: "UTC", fetchImpl: noRecord });
async function applied(action: CoachAction) {
  const result = await apply(action);
  if (result.status !== "applied") throw new Error(`not applied: ${result.reason}`);
  return result.token;
}
const undo = (action: CoachAction, token: Awaited<ReturnType<typeof applied>>) =>
  undoCoachAction(action.actionId, token, { owner: TEST_USER, fetchImpl: noRecord });
const noRecord = (async () => Response.json({ error: "not_found" }, { status: 404 })) as typeof fetch;
const ops = async () => (await allOps(h)).length;

/** Own foods, all on Favored, with the verdict the server gives each one. */
function own(verdicts: typeof server.verdicts): void {
  server.verdicts = verdicts;
  const store = loadStore();
  const foods = Object.fromEntries(Object.keys(verdicts).map((name) => [`own-${name}`, { id: `own-${name}`, name,
    role: "carb", unit: "g", perUnit: { protein: 0, carbs: 0, fat: 0 }, status: "eats", updatedAt: "2026-10-12T00:00:00Z" }]));
  saveStore({ ...store, foods: foods as Store["foods"] });
  localStorage.setItem(FOOD_PREF_REFS_KEY, JSON.stringify({ [TEST_USER]: Object.fromEntries(
    Object.keys(verdicts).map((name) => [`own-${name}`, { userRefId: `ref-${name}` }])) }));
}
function avoid(name: string): void {
  const store = loadStore();
  saveStore({ ...store, foods: { ...store.foods, [`avoid-${name}`]: { id: `avoid-${name}`, name,
    role: "carb", unit: "g", perUnit: { protein: 0, carbs: 0, fat: 0 }, status: "avoid",
    updatedAt: "2026-10-12T00:00:00Z" } } as Store["foods"] });
}
/** A rule or allergy changed: the server counts up and judges the food anew. */
function ruleChange(name: string, verdict: "blocked" | "unknown" | "allowed"): void {
  server.rulesVersion += 1;
  server.verdicts = { ...server.verdicts, [name]: verdict };
}
/** Holds the date's queue until released. */
function ahead(date = DATE) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const done = serializePlanDay(date, () => gate);
  return { release: () => { release(); return done; } };
}
const soon = () => new Promise((resolve) => setTimeout(resolve, 30));

beforeEach(async () => {
  h = await resetTestAccount();
  resetApplyState();
  resetFoodRulesMemoryForTests();
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
  __resetStoreCache();
  const store = defaultStore();
  saveStore({ ...store, foods: {}, days: {}, settings: { ...store.settings, trainingWeekdays: [],
    dietPrefs: { flags: [] }, ruleReviewReady: true, activeTargetProfile: { revision: 1, training: DAY, rest: DAY,
      pins: { trainingKcal: null, restKcal: null, proteinG: null } } } as unknown as Store["settings"] });
  Object.assign(server, { rulesVersion: 4, offline: false, failRules: null, verdicts: {} });
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    if (server.offline) throw new TypeError("offline");
    if (input.startsWith("/api/foods/rules-version")) {
      server.failRules?.();
      return Response.json({ rulesVersion: server.rulesVersion, evidenceVersion: 9, world: "closed", ruleBoundaryAt: null });
    }
    if (input.startsWith("/api/foods/eligible")) {
      const names = Object.entries(server.verdicts);
      return Response.json({ eligibleRefIds: names.filter(([, v]) => v === "allowed").map(([name]) => `ref-${name}`), eligibleCatalogFoodIds: [], rulesRevision: 1, preferenceFlags: [],
        eligibleFoodIds: [],
        excluded: names.filter(([, v]) => v !== "allowed").map(([name, verdict]) => ({ refId: `ref-${name}`, name,
          verdict, reason: "holds an allergen" })) });
    }
    return Response.json({ error: "not_found" }, { status: 404 });
  }));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("1. a series that stops half-way", () => {
  /** The rules answer that stops the series at its second date, after `then` ran. */
  const stopAtNext = (then: () => void) => {
    server.failRules = () => { if (shown(DATE)[0]?.startsWith("Chicken")) { server.failRules = null; then(); } };
  };

  it("puts the first date back when nothing else changed", async () => {
    own({ [RICE]: "allowed" });
    await meal(DATE, line(RICE));
    await saveItemOverride(NEXT, SLOT, { baseMealId: null, components: [line(EGG)] });
    stopAtNext(() => avoid(CHICKEN));
    expect(await apply(swap([DATE, NEXT]))).toEqual({ status: "failed",
      reason: "Chicken breast, cooked is on your Avoid list, so nothing was saved." });
    expect([shown(DATE), shown(NEXT)]).toEqual([[`${RICE} 50`], [`${EGG} 50`]]);
  });

  it("leaves a date whose earlier food is on Avoid now, and names it", async () => {
    own({ [RICE]: "allowed" });
    await meal(DATE, line(RICE));
    stopAtNext(() => { avoid(RICE); avoid(CHICKEN); });
    const result = await apply(swap([DATE, NEXT]));
    expect(result).toEqual({ status: "failed", reason: "Chicken breast, cooked is on your Avoid list."
      + " These dates were not put back: 2026-10-12." });
    expect(shown(DATE)).toEqual([`${CHICKEN} 150`]);
  });

  it("leaves a date that holds a newer meal, and names it", async () => {
    own({ [RICE]: "allowed" });
    await meal(DATE, line(RICE));
    let newer: Promise<unknown> = Promise.resolve();
    // The person plans another meal on the first date while the second one is being checked.
    stopAtNext(() => { newer = meal(DATE, line(EGG, 90)); avoid(CHICKEN); });
    const result = await apply(swap([DATE, NEXT]));
    await newer;
    expect(result).toMatchObject({ status: "failed", reason: expect.stringContaining("These dates were not put back: 2026-10-12.") });
    expect(shown(DATE)).toEqual([`${EGG} 90`]);
  });
});

describe("3. a meal brought back after the rules changed", () => {
  it("is not restored when a food on it is blocked now", async () => {
    own({ [NUTS]: "allowed" });
    await saveItemOverride(DATE, SLOT, { baseMealId: null, removed: true, components: [line(NUTS)] });
    ruleChange(NUTS, "blocked");
    const before = await ops();
    const result = await applyCoachAction(act("restore_slot"), { owner: TEST_USER, tz: "UTC", fetchImpl: noRecord,
      rules: { ...STAMP, rulesVersion: 5 } });
    expect(result).toEqual({ status: "failed",
      reason: "Peanuts, roasted goes against your food rules now, so nothing was saved." });
    expect(held()?.removed).toBe(true);
    expect(await ops()).toBe(before);
  });

  it("is restored when its foods are still allowed", async () => {
    own({ [NUTS]: "allowed" });
    await saveItemOverride(DATE, SLOT, { baseMealId: null, removed: true, components: [line(NUTS)] });
    await applied(act("restore_slot"));
    expect(shown()).toEqual([`${NUTS} 50`]);
  });

  it.each<[string, () => CoachAction, string[]]>([
    ["a skip", () => act("skip_slot"), []],
    ["a swap", () => swap(), [`${CHICKEN} 150`]],
    ["a removed line", () => remove(NUTS), [`${EGG} 50`]],
    ["a line made smaller", () => resize(NUTS, 20), [`${NUTS} 20`, `${EGG} 50`]],
  ])("is not brought back by the Undo of %s", async (_name, make, after) => {
    own({ [NUTS]: "allowed", [EGG]: "allowed" });
    await meal(DATE, line(NUTS), line(EGG));
    const action = make();
    const token = await applied(action);
    ruleChange(NUTS, "blocked");
    const before = await ops();
    await expect(undo(action, token)).rejects.toThrow(
      "Peanuts, roasted goes against your food rules now, so Undo left Meal 1 alone.");
    expect(shown()).toEqual(after);
    expect(await ops()).toBe(before);
  });

  it("stays away when the rules moved and nobody can say if the food still fits, or offline", async () => {
    await meal(DATE, line(NUTS));
    const action = act("skip_slot");
    const token = await applied(action);
    server.rulesVersion += 1;
    await expect(undo(action, token)).rejects.toThrow(
      "I can’t check Peanuts, roasted against your food rules, so Undo left Meal 1 alone.");
    server.offline = true;
    await expect(undo(action, token)).rejects.toThrow(
      "I can’t check your food rules right now, so Undo left Meal 1 alone. Connect and try again.");
    expect(held()?.cleared).toBe(true);
  });

  it("comes back under unchanged rules, also a food that is not in the person's own list", async () => {
    await meal(DATE, line(NUTS));
    for (const make of [() => act("skip_slot"), () => swap(), () => resize(NUTS, 20)]) {
      const action = make();
      await undo(action, await applied(action));
      expect(shown()).toEqual([`${NUTS} 50`]);
    }
  });
});

describe("4. a resize that waits for its turn", () => {
  it("sees an Avoid mark that arrived for the same food meanwhile", async () => {
    own({ [RICE]: "allowed" });
    await meal(DATE, line(RICE));
    const gate = ahead();
    const work = apply(resize(RICE, 120));
    await soon();
    // Another device's mark, pulled by sync: the row names the food, the phone's own list does not yet.
    await putRow(h, "user_food_prefs", RICE_REF, { food_ref_id: RICE_REF, status: "avoid", rev: 1 });
    await gate.release();
    expect(await work).toEqual({ status: "failed", reason: "Rice, white, cooked is on your Avoid list, so nothing was saved." });
    expect(shown()).toEqual([`${RICE} 50`]);
  });

  it("never makes a blocked line larger on the word of another food", async () => {
    own({ [RICE]: "blocked" });
    await meal(DATE, line(RICE));
    expect(await apply(resize("rice", 120))).toMatchObject({ status: "failed" });
    expect(shown()).toEqual([`${RICE} 50`]);
  });
});

describe("9. two changes of one meal at the same time", () => {
  it("keeps both added foods", async () => {
    await meal(DATE, line(EGG));
    const results = await Promise.all([apply(add(chicken)), apply(add(salmon))]);
    expect(results.map((result) => result.status)).toEqual(["applied", "applied"]);
    expect(shown().sort()).toEqual([`${CHICKEN} 150`, `${EGG} 50`, "Salmon, baked 150"]);
  });

  it("keeps a hand edit that was being saved when the card was tapped", async () => {
    await meal(DATE, line(EGG));
    const gate = ahead();
    const hand = saveMealEdit(DATE, SLOT, null, { planned: [], components: [line(EGG, 90)], title: "Eggs" });
    const card = apply(add());
    await soon();
    await gate.release();
    await Promise.all([hand, card]);
    expect(shown()).toEqual([`${EGG} 90`, `${CHICKEN} 150`]);
    expect(held()?.title).toBe("Eggs");
  });

  it("shifts the day around a time that was being saved", async () => {
    await meal(DATE, line(EGG));
    const gate = ahead();
    const hand = saveMealEdit(DATE, SLOT, null, { planned: [], components: [line(EGG, 90)], time: "09:00" });
    const card = apply(act("shift_schedule", { minutes: 30, scope: "all" }));
    await soon();
    await gate.release();
    await Promise.all([hand, card]);
    expect(shown()).toEqual([`${EGG} 90`]);
  });
});

describe("10. an Undo after the meal was renamed", () => {
  const rename = async (title: string) => {
    const now = held()!;
    await saveMealEdit(DATE, SLOT, now.baseMealId, { planned: [], title });
  };

  it("leaves a renamed swap alone, and says so", async () => {
    own({ [EGG]: "allowed" });
    await meal(DATE, line(EGG));
    const action = swap();
    const token = await applied(action);
    await rename("Sunday lunch");
    await expect(undo(action, token)).rejects.toThrow("Meal 1 has changed since, so Undo left it alone.");
    expect([held()?.title, ...shown()]).toEqual(["Sunday lunch", `${CHICKEN} 150`]);
  });

  it("takes an added line back and keeps the new name", async () => {
    own({ [EGG]: "allowed" });
    await saveMealEdit(DATE, SLOT, null, { planned: [], title: "Lunch" });
    const action = add();
    const token = await applied(action);
    await rename("Sunday lunch");
    await undo(action, token);
    expect(held()?.title).toBe("Sunday lunch");
    expect(shown()).toEqual([]);
  });

  it("still undoes a swap whose time moved or whose note changed", async () => {
    own({ [EGG]: "allowed" });
    await meal(DATE, line(EGG));
    const action = swap();
    const token = await applied(action);
    await saveMealEdit(DATE, SLOT, null, { planned: [], time: "13:15" });
    await saveSlotNote(DATE, SLOT, "late lunch");
    await undo(action, token);
    expect(shown()).toEqual([`${EGG} 50`]);
    expect(held()?.time).toBe("13:15");
  });
});

describe("a change under unchanged rules", () => {
  it.each<[string, () => CoachAction, string[]]>([
    ["set_slot_meal", () => swap(), [`${CHICKEN} 150`]],
    ["set_slot_meal", () => swap([DATE, NEXT]), [`${CHICKEN} 150`]],
    ["set_slot_item", () => resize(RICE, 80), [`${RICE} 80`, `${EGG} 50`]],
    ["add_slot_item", () => add(), [`${RICE} 50`, `${EGG} 50`, `${CHICKEN} 150`]],
    ["remove_slot_item", () => remove(RICE), [`${EGG} 50`]],
    ["move_slot", () => act("move_slot", { time: "19:30" }), [`${RICE} 50`, `${EGG} 50`]],
    ["shift_schedule", () => act("shift_schedule", { scope: "all", minutes: 30 }), [`${RICE} 50`, `${EGG} 50`]],
    ["skip_slot", () => act("skip_slot"), []],
  ])("applies %s at the first tap, with nothing to confirm", async (_kind, make, after) => {
    own({ [RICE]: "allowed", [EGG]: "allowed" });
    await meal(DATE, line(RICE), line(EGG));
    await applied(make());
    expect(shown()).toEqual(after);
  });

  it("applies restore_slot at the first tap, with nothing to confirm", async () => {
    own({ [RICE]: "allowed" });
    await meal(DATE, line(RICE));
    await applied(act("skip_slot"));
    await applied(act("restore_slot"));
    expect(held()?.cleared).not.toBe(true);
  });
});

describe("a meal the person added beside the plan", () => {
  const ADDED = "meal-6" as SlotId;
  const added = () => loadStore().days[DATE]?.itemOverrides?.[ADDED];

  it("is skipped like any other, though the plan has no such meal", async () => {
    own({ [RICE]: "allowed" });
    await saveItemOverride(DATE, ADDED, { baseMealId: null, components: [line(RICE)], added: true } as SlotOverride);
    await applied(act("skip_slot", { slot: ADDED }));
    expect(added()?.cleared).toBe(true);
  });
});
