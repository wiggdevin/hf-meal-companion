// @vitest-environment jsdom
// JG-002/JG-003: Dash plan writes run and re-check in their date's queue turn (lib/coach/plan-write.ts).
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, ahead, applied as phoneApplied, apply as phoneApply, chicken, CHICKEN, DATE, freshPhone, held, line,
  meal, NEXT, noRecord, own, server, shown, SLOT, undo as phoneUndo } from "./fixtures/jados-phone";
import { STAMP } from "./fixtures/rules-stamp";
import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import { applyCoachAction } from "@/lib/coach/apply-client";
import type { AccountHandle } from "@/lib/device/account";
import { saveEatenSlot, saveItemOverride, saveMealEdit, saveSlotNote } from "@/lib/plan-day-client";
import { loadStore, saveStore } from "@/lib/store";
import { allOps, putRow } from "@/lib/sync/idb";
import type { SlotId, SlotOverride, Store } from "@/lib/types";
import { TEST_USER } from "@/tests/helpers/account";

const [RICE, EGG, NUTS] = ["Rice, white, cooked", "Egg, boiled", "Peanuts, roasted"];
const RICE_REF = "22222222-2222-4222-8222-222222222222";
const salmon: GroundedActionItem = { ...chicken, name: "Salmon, baked", foodRefId: "33333333-3333-4333-8333-333333333333" };

const resize = (name: string, grams: number) => act("set_slot_item", { name, grams, foodRefId: RICE_REF, verdict: "allowed" });
const remove = (name: string) => act("remove_slot_item", { name });
const add = (food = chicken) => act("add_slot_item", { item: food });
const swap = (dates?: string[]) => act("set_slot_meal", { items: [chicken], ...(dates ? { dates } : {}) });
const apply = (action: CoachAction) => phoneApply(action, STAMP);
const applied = (action: CoachAction) => phoneApplied(action, STAMP);
const undo = (action: CoachAction, token: Awaited<ReturnType<typeof applied>>) => phoneUndo(action, token);
const ops = async () => (await allOps(h)).length;
const soon = () => new Promise((r) => setTimeout(r, 30));
const avoid = (name: string) => {
  const s = loadStore();
  saveStore({ ...s, foods: { ...s.foods, [`avoid-${name}`]: { id: `avoid-${name}`, name, role: "carb", unit: "g",
    perUnit: { protein: 0, carbs: 0, fat: 0 }, status: "avoid", updatedAt: "2026-10-12T00:00:00Z" } } as Store["foods"] });
};
const ruleChange = (name: string, verdict: "blocked" | "unknown" | "allowed") => {
  server.rulesVersion += 1;
  server.verdicts = { ...server.verdicts, [name]: verdict };
};

let h: AccountHandle;
beforeEach(async () => { h = await freshPhone(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("1. a series that stops half-way", () => {
  const stopAtNext = (then: () => void) => {
    server.onRules = () => { if (shown(DATE)[0]?.startsWith("Chicken")) { server.onRules = null; then(); } };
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
    expect(await apply(swap([DATE, NEXT]))).toEqual({ status: "failed",
      reason: "Chicken breast, cooked is on your Avoid list. These dates were not put back: 2026-10-12." });
    expect(shown(DATE)).toEqual([`${CHICKEN} 150`]);
  });
  it("leaves a date that holds a newer meal, and names it", async () => {
    own({ [RICE]: "allowed" });
    await meal(DATE, line(RICE));
    let newer: Promise<unknown> = Promise.resolve();
    stopAtNext(() => { newer = meal(DATE, line(EGG, 90)); avoid(CHICKEN); });
    const res = await apply(swap([DATE, NEXT]));
    await newer;
    expect(res).toMatchObject({ status: "failed", reason: expect.stringContaining("These dates were not put back: 2026-10-12.") });
    expect(shown(DATE)).toEqual([`${EGG} 90`]);
  });
});

describe("2. a series that waited for its tap", () => {
  const LAST = "2026-10-14", late = (action: CoachAction, today: string) => phoneApply(action, STAMP, today);
  it("leaves the days that are over and the meals that they had, says so, and Undo takes back the rest only", async () => {
    own({ [RICE]: "allowed" }); for (const date of [DATE, NEXT, LAST]) await meal(date, line(RICE));
    await saveEatenSlot(NEXT, SLOT, `${NEXT}T07:30:00.000Z`, `${NEXT}T07:30:00.000Z`);
    const action = swap([DATE, NEXT, LAST]), done = await late(action, NEXT);
    expect(done).toMatchObject({ status: "applied", notices: ["1 of 3 days changed. The others are over, or you had Meal 1 already."] });
    expect([DATE, NEXT, LAST].map((d) => shown(d))).toEqual([[`${RICE} 50`], [`${RICE} 50`], [`${CHICKEN} 150`]]);
    if (done.status === "applied" && done.token) await undo(action, done.token);
    expect([DATE, NEXT, LAST].map((d) => shown(d))).toEqual([[`${RICE} 50`], [`${RICE} 50`], [`${RICE} 50`]]);
  });
  it("changes nothing when no day is left, and today is one of the days", async () => {
    await meal(DATE, line(RICE)); const before = await ops();
    expect(await late(swap([DATE, NEXT]), LAST)).toEqual({ status: "failed", reason: "These days are over, or you had Meal 1 already, so nothing changed. Ask for it again with new dates." });
    expect([shown(DATE), await ops()]).toEqual([[`${RICE} 50`], before]);
    const all = await late(swap([DATE, NEXT]), DATE); expect(all.status).toBe("applied"); expect(all).not.toHaveProperty("notices");
  });
  it("is not asked of one day: that one applies at once, as they said it", async () => {
    await saveEatenSlot(DATE, SLOT, `${DATE}T07:30:00.000Z`, `${DATE}T07:30:00.000Z`);
    expect((await late(swap([DATE]), NEXT)).status).toBe("applied"); expect(shown(DATE)).toEqual([`${CHICKEN} 150`]);
  });
});

describe("3. a meal brought back after the rules changed", () => {
  it("refuses restore when blocked and restores when still allowed", async () => {
    own({ [NUTS]: "allowed" });
    await saveItemOverride(DATE, SLOT, { baseMealId: null, removed: true, components: [line(NUTS)] });
    ruleChange(NUTS, "blocked");
    const before = await ops();
    expect(await applyCoachAction(act("restore_slot"), { owner: TEST_USER, tz: "UTC", fetchImpl: noRecord,
      rules: { ...STAMP, rulesVersion: 5 } })).toEqual({ status: "failed",
      reason: "Peanuts, roasted goes against your food rules now, so nothing was saved." });
    expect(held()?.removed).toBe(true);
    expect(await ops()).toBe(before);
    ruleChange(NUTS, "allowed");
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
    await expect(undo(action, token)).rejects.toThrow("Peanuts, roasted goes against your food rules now, so Undo left Meal 1 alone.");
    expect(shown()).toEqual(after);
    expect(await ops()).toBe(before);
  });

  it("stays away when rules moved with unknown food or offline, and returns under unchanged rules", async () => {
    await meal(DATE, line(NUTS));
    const action = act("skip_slot");
    const token = await applied(action);
    server.rulesVersion += 1;
    await expect(undo(action, token)).rejects.toThrow("I can’t check Peanuts, roasted against your food rules, so Undo left Meal 1 alone.");
    const offline = () => { throw new TypeError("offline"); };
    server.onRules = offline; server.onEligible = offline;
    await expect(undo(action, token)).rejects.toThrow("I can’t check your food rules right now, so Undo left Meal 1 alone. Connect and try again.");
    expect(held()?.cleared).toBe(true);
  });
  it("comes back under unchanged rules, also when not in own list", async () => {
    await meal(DATE, line(NUTS));
    for (const make of [() => act("skip_slot"), () => swap(), () => resize(NUTS, 20)]) {
      const a = make();
      await undo(a, await applied(a));
      expect(shown()).toEqual([`${NUTS} 50`]);
    }
  });
});

describe("4. queued resize & 9. concurrent meal changes", () => {
  it("sees an Avoid mark pulled while waiting and never resizes a blocked food via alias", async () => {
    own({ [RICE]: "allowed" });
    await meal(DATE, line(RICE));
    const release = ahead();
    const work = apply(resize(RICE, 120));
    await soon();
    await putRow(h, "user_food_prefs", RICE_REF, { food_ref_id: RICE_REF, status: "avoid", rev: 1 });
    await release();
    expect(await work).toEqual({ status: "failed", reason: "Rice, white, cooked is on your Avoid list, so nothing was saved." });
    expect(shown()).toEqual([`${RICE} 50`]);
    server.verdicts = { [RICE]: "blocked" };
    expect(await apply(resize("rice", 120))).toMatchObject({ status: "failed" });
    expect(shown()).toEqual([`${RICE} 50`]);
  });

  it("keeps both added foods, hand edit while queued, and shifts around a pending time edit", async () => {
    await meal(DATE, line(EGG));
    const both = await Promise.all([apply(add(chicken)), apply(add(salmon))]);
    expect(both.map((r) => r.status)).toEqual(["applied", "applied"]);
    expect(shown().sort()).toEqual([`${CHICKEN} 150`, `${EGG} 50`, "Salmon, baked 150"]);

    await meal(DATE, line(EGG));
    let release = ahead();
    let hand = saveMealEdit(DATE, SLOT, null, { planned: [], components: [line(EGG, 90)], title: "Eggs" });
    let card = apply(add());
    await soon(); await release(); await Promise.all([hand, card]);
    expect(shown()).toEqual([`${EGG} 90`, `${CHICKEN} 150`]);
    expect(held()?.title).toBe("Eggs");

    await meal(DATE, line(EGG));
    release = ahead();
    hand = saveMealEdit(DATE, SLOT, null, { planned: [], components: [line(EGG, 90)], time: "09:00" });
    card = apply(act("shift_schedule", { minutes: 30, scope: "all" }));
    await soon(); await release(); await Promise.all([hand, card]);
    expect(shown()).toEqual([`${EGG} 90`]);
  });
});

describe("10. Undo after rename, unchanged-rules matrix, and added meal skip", () => {
  const rename = async (title: string) => saveMealEdit(DATE, SLOT, held()!.baseMealId, { planned: [], title });
  it("leaves a renamed swap alone and says so", async () => {
    own({ [EGG]: "allowed" });
    await meal(DATE, line(EGG));
    const sw = swap();
    const swTok = await applied(sw);
    await rename("Sunday lunch");
    await expect(undo(sw, swTok)).rejects.toThrow("Meal 1 has changed since, so Undo left it alone.");
    expect([held()?.title, ...shown()]).toEqual(["Sunday lunch", `${CHICKEN} 150`]);
  });
  it("takes an added line back while keeping the new name", async () => {
    own({ [EGG]: "allowed" });
    await saveMealEdit(DATE, SLOT, null, { planned: [], title: "Lunch" });
    const ad = add();
    const adTok = await applied(ad);
    await rename("Sunday lunch");
    await undo(ad, adTok);
    expect([held()?.title, ...shown()]).toEqual(["Sunday lunch"]);
  });
  it("undoes a swap whose time moved or note changed", async () => {
    own({ [EGG]: "allowed" });
    await meal(DATE, line(EGG));
    const sw2 = swap();
    const sw2Tok = await applied(sw2);
    await saveMealEdit(DATE, SLOT, null, { planned: [], time: "13:15" });
    await saveSlotNote(DATE, SLOT, "late lunch");
    await undo(sw2, sw2Tok);
    expect(shown()).toEqual([`${EGG} 50`]);
    expect(held()?.time).toBe("13:15");
  });

  it.each<[string, () => CoachAction, string[]]>([
    ["set_slot_meal", () => swap(), [`${CHICKEN} 150`]],
    ["set_slot_meal", () => swap([DATE, NEXT]), [`${CHICKEN} 150`]],
    ["set_slot_item", () => resize(RICE, 80), [`${RICE} 80`, `${EGG} 50`]],
    ["add_slot_item", () => add(), [`${RICE} 50`, `${EGG} 50`, `${CHICKEN} 150`]],
    ["remove_slot_item", () => remove(RICE), [`${EGG} 50`]],
    ["move_slot", () => act("move_slot", { time: "19:30" }), [`${RICE} 50`, `${EGG} 50`]],
    ["shift_schedule", () => act("shift_schedule", { scope: "all", minutes: 30 }), [`${RICE} 50`, `${EGG} 50`]],
    ["skip_slot", () => act("skip_slot"), []],
  ])("applies %s at first tap", async (_kind, make, after) => {
    own({ [RICE]: "allowed", [EGG]: "allowed" });
    await meal(DATE, line(RICE), line(EGG));
    await applied(make());
    expect(shown()).toEqual(after);
  });

  it("applies restore_slot at first tap and skips a meal added beside the plan", async () => {
    own({ [RICE]: "allowed" });
    await meal(DATE, line(RICE));
    await applied(act("skip_slot"));
    await applied(act("restore_slot"));
    expect(held()?.cleared).not.toBe(true);
    const addedSlot = "meal-6" as SlotId;
    await saveItemOverride(DATE, addedSlot, { baseMealId: null, components: [line(RICE)], added: true } as SlotOverride);
    await applied(act("skip_slot", { slot: addedSlot }));
    expect(held(DATE, addedSlot)?.cleared).toBe(true);
  });
});
