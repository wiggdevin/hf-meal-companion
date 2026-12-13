// @vitest-environment jsdom
/**
 * Known limits of Dash's plan writes and their Undo on the phone: each `it.fails` states the correct
 * behaviour and one line on why it does not hold yet. Real dispatcher, real day store, real outbox
 * (fake-indexeddb); the server is a stand-in (./fixtures/jados-phone.ts).
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acceptedRecipe, act, ahead, applied, apply, chicken, CHICKEN, DATE, freshPhone, held, line, meal, NEXT, onToday,
  openWorld, own, server, shown, SLOT, stockedKitchen, undo, undoSays } from "./fixtures/jados-phone";
import { STAMP } from "./fixtures/rules-stamp";
import { storedRecipe } from "./fixtures/skip-undo-meals";
import { readReceipt, writeReceipt } from "@/lib/coach/action-receipt";
import { resetApplyState } from "@/lib/coach/apply-client";
import type { UndoToken } from "@/lib/coach/apply-shared";
import type { AccountHandle } from "@/lib/device/account";
import { setFoodMembership } from "@/lib/foods/prefs-client";
import { foodRulesKey } from "@/lib/foods/rule-marks";
import { foodRulesEpoch, recipeVerdictEpoch } from "@/lib/foods/rules-epoch";
import { saveItemOverride, saveMealEdit } from "@/lib/plan-day-client";
import { loadEligibleLocalFoodIds } from "@/lib/foods/eligible-client";
import { shiftTime } from "@/lib/plan";
import { resolveDay } from "@/lib/resolve";
import { loadStore } from "@/lib/store";
import { nextMealSlot, restoreAddedMeal } from "@/lib/today/meal-actions";
import { targetDayType } from "@/lib/targets";
import type { SlotId, SlotOverride } from "@/lib/types";

const BAR = "Peanut bar";
const berries = { ...chicken, name: "Blueberries, raw", foodRefId: "22222222-2222-4222-8222-222222222222" };
const swap = (...dates: string[]) => act("set_slot_meal", { date: undefined, dates, items: [chicken], title: "Chicken" });
const bars = (): void => own({ [BAR]: "allowed" });
/** A rule saved elsewhere: the server blocks the bar from now on. */
const barBlocked = (): void => { server.rulesVersion = 5; server.verdicts = { ...server.verdicts, [BAR]: "blocked" }; };

let h: AccountHandle;
beforeEach(async () => { h = await freshPhone(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("the rule that came after the foods were read", () => {
  const ruleAfterFoods = () => { server.onEligible = () => { server.onEligible = null; barBlocked(); }; };
  // The eligible foods are read before the rules revision, and the newer revision does not void them.
  it.fails("JG-017: a restored meal has no food that was blocked just after the foods were read", async () => {
    bars();
    await saveItemOverride(DATE, SLOT, { baseMealId: null, components: [line(BAR)], removed: true });
    ruleAfterFoods();
    await apply(act("restore_slot"), STAMP);
    expect(shown()).toEqual([]);
  });
  // The same read order on an Undo.
  it.fails("JG-017: an Undo brings back no food that was blocked just after the foods were read", async () => {
    bars();
    await meal(DATE, line(BAR));
    const action = swap(DATE);
    const token = await applied(action, STAMP);
    ruleAfterFoods();
    await undoSays(action, token);
    expect(shown()).toEqual([`${CHICKEN} 150`]);
  });
  // One read serves the whole series (evidenceOnce), however long a date waits.
  it.fails("JG-017: a date that waited in the queue is checked against the rules of its own turn", async () => {
    bars();
    for (const date of [DATE, NEXT]) await meal(date, line(BAR));
    const action = swap(DATE, NEXT);
    const token = await applied(action, STAMP);
    const release = ahead(DATE); // the second date to go back waits behind another write
    const undone = undoSays(action, token);
    await vi.waitFor(() => expect(shown(NEXT)).toEqual([`${BAR} 50`]));
    barBlocked();
    await release();
    await undone;
    expect(shown(DATE)).toEqual([`${CHICKEN} 150`]);
  });
});

describe("what the rules check lets back", () => {
  const recipe = (over: object) => ({ ...storedRecipe, ...over }) as SlotOverride;
  // A blocked mark of an older rules epoch counts as unknown, and other unknown food passes under the same rules.
  it("JG-018: an Undo under the same rules brings back no recipe that was marked blocked", async () => {
    await saveItemOverride(DATE, SLOT, recipe({ ruleIngredients: ["Peanuts, raw"], ruleMarkEpoch: foodRulesEpoch() - 1,
      ruleMarkRulesKey: foodRulesKey(loadStore().settings), ruleMark: { verdict: "blocked", reason: "holds an allergen" } }));
    const skip = act("skip_slot");
    await undoSays(skip, await applied(skip, STAMP));
    expect(shown()).toEqual([]);
  });
  // The Avoid check reads the recipe's title; its ingredients are looked up in the Foods map only.
  it.fails("JG-018: an Undo brings back no recipe with an ingredient on Avoid that the Foods list lacks", async () => {
    await saveItemOverride(DATE, SLOT, recipe({ ruleIngredients: ["Peanuts, raw"], ruleMarkEpoch: foodRulesEpoch(),
      ruleMarkRulesKey: foodRulesKey(loadStore().settings), ruleMark: null }));
    const skip = act("skip_slot");
    const token = await applied(skip, STAMP);
    await setFoodMembership("Peanuts, raw", "avoid", { note: null, account: h, supabase: {} as never });
    expect(Object.values(loadStore().foods)).toEqual([]);
    await undoSays(skip, token);
    expect(shown()).toEqual([]);
  });
  it("control: the recipe stays away when its blocked mark is of the rules of now", async () => {
    await saveItemOverride(DATE, SLOT, recipe({ ruleIngredients: ["Peanuts, raw"], ruleMarkEpoch: foodRulesEpoch(),
      ruleMarkVerdictEpoch: recipeVerdictEpoch(),
      ruleMarkRulesKey: foodRulesKey(loadStore().settings), ruleMark: { verdict: "blocked", reason: "holds an allergen" } }));
    const skip = act("skip_slot");
    expect(await undoSays(skip, await applied(skip, STAMP))).toContain("goes against your food rules");
    expect(shown()).toEqual([]);
  });
  it("control: the same Avoid mark holds back the food as a line of its own", async () => {
    await meal(DATE, line("Peanuts, raw"));
    const skip = act("skip_slot");
    const token = await applied(skip, STAMP);
    await setFoodMembership("Peanuts, raw", "avoid", { note: null, account: h, supabase: {} as never });
    expect(await undoSays(skip, token)).toContain("Peanuts, raw is on your Avoid list");
    expect(shown()).toEqual([]);
  });
  it("control: \"Shrimp, breaded\" stays away when no shrimp is cleared", async () => {
    await meal(DATE, line("Shrimp, breaded"));
    const skip = act("skip_slot");
    const token = await applied(skip, STAMP);
    server.rulesVersion = 5;
    expect(await undoSays(skip, token)).toContain("I can’t check Shrimp, breaded");
    expect(shown()).toEqual([]);
  });
  // A cleared food speaks for every food of its name family.
  it.fails("JG-018: a cleared \"Shrimp, cooked\" does not clear \"Shrimp, breaded\"", async () => {
    own({ "Shrimp, cooked": "allowed" });
    await meal(DATE, line("Shrimp, breaded"));
    const skip = act("skip_slot");
    const token = await applied(skip, STAMP);
    server.rulesVersion = 5; // a rule changed, so only a checked food may come back
    await undoSays(skip, token);
    expect(shown()).toEqual([]);
  });
});

describe("one card, one write", () => {
  // A pending receipt lets the card run again, and the swap does not look at what changed since.
  it.fails("JG-021: a swap whose receipt never settled does not replay over the person's edit", async () => {
    const action = swap(DATE);
    await applied(action, STAMP);
    // The app closed between the write and the note that it is done.
    writeReceipt(h, action, "pending");
    for (const key of Object.keys(localStorage)) {
      if (key.includes(`coach-action:${action.actionId}`) && !key.endsWith(":receipt")) localStorage.removeItem(key);
    }
    resetApplyState();
    expect(readReceipt(h, action)).toBe("pending");
    await meal(DATE, line("My own soup"));
    await apply(action, STAMP);
    expect(shown()).toEqual(["My own soup 50"]);
  });
  // With no receipt and no recall nothing knows the card ran, and an added line has no id of its own.
  it.fails("JG-021: an add runs once when the phone cannot store its receipt", async () => {
    await meal(DATE, line("Oats, dry"));
    const real = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      if (key.includes("coach-action")) throw new DOMException("full", "QuotaExceededError");
      real.call(this, key, value);
    });
    const add = act("add_slot_item", { item: berries });
    await applied(add, STAMP);
    resetApplyState(); // the app was opened again
    await apply(add, STAMP);
    expect(shown()).toEqual(["Oats, dry 50", "Blueberries, raw 150"]);
  });
});

describe("the meals Dash can change", () => {
  // Dash resolves the day without the eligible foods, so a generated meal has no lines to keep.
  it.fails("JG-022: a food added to a generated meal keeps its other lines (closed food world)", async () => {
    stockedKitchen();
    const before = await onToday(h);
    expect(before.length).toBeGreaterThan(0);
    await applied(act("add_slot_item", { item: berries }), STAMP);
    expect(await onToday(h)).toEqual([...before, "Blueberries, raw"]);
  });
  // The same in an open food world.
  it.fails("JG-022: a food added to a generated meal keeps its other lines (open food world)", async () => {
    openWorld();
    const before = await onToday(h);
    expect(before.length).toBeGreaterThan(0);
    await applied(act("add_slot_item", { item: berries }), STAMP);
    expect(await onToday(h)).toEqual([...before, "Blueberries, raw"]);
  });
  // An accepted recipe is laid over the day on Today only, so Dash does not see it.
  it.fails("JG-022: a food added to an accepted recipe keeps the recipe", async () => {
    const recipe = acceptedRecipe("Green bowl", "Spinach, raw");
    expect(await onToday(h, [recipe])).toEqual(["Green bowl"]);
    await applied(act("add_slot_item", { item: berries }), STAMP);
    expect(await onToday(h, [recipe])).toEqual(["Green bowl", "Blueberries, raw"]);
  });
  // slotContext finds planned slots only, so the meal \"was not found\".
  it("JG-023: a meal the person added can be skipped", async () => {
    const store = loadStore();
    const slot = nextMealSlot(store, DATE, targetDayType(DATE, undefined, store.settings)) as SlotId;
    await saveItemOverride(DATE, slot, restoreAddedMeal(undefined, "20:30"));
    await saveMealEdit(DATE, slot, null, { planned: [], components: [line("Oats, dry")] });
    expect(held(DATE, slot)).toMatchObject({ added: true });
    const skip = act("skip_slot", { slot });
    expect(await apply(skip, STAMP)).toMatchObject({ status: "applied" });
    expect(held(DATE, slot)).toMatchObject({ added: true, cleared: true });
  });
});

describe("a later day on meals the plan makes", () => {
  const times = async () => {
    const set = await loadEligibleLocalFoodIds(h, loadStore().foods);
    return resolveDay(loadStore(), DATE, 0, set).slots.map((row) => row.time);
  };
  const shift = (minutes = 30) => act("shift_schedule", { slot: undefined, minutes, scope: "all" });
  it.each([["closed", stockedKitchen], ["open", openWorld]] as const)(
    "a shift moves generated meals and their Undo moves them back (%s food world)", async (_world, stock) => {
      stock();
      const [foods, before] = [await onToday(h), await times()];
      expect(foods.length).toBeGreaterThan(0);
      const action = shift();
      const token = await applied(action, null);
      expect(await times()).toEqual(before.map((time) => shiftTime(time, 30)));
      expect(held()).toMatchObject({ followPlan: true });
      expect(await onToday(h)).toEqual(foods);
      expect(await undoSays(action, token)).toBe("undone");
      expect(await times()).toEqual(before);
      expect(held()).toBeUndefined();
    });
  it("a day with no meal left to move says so and writes nothing", async () => {
    const store = loadStore();
    for (const { slot } of resolveDay(store, DATE).slots) {
      await saveItemOverride(DATE, slot, { baseMealId: null, components: [], removed: true });
    }
    const before = JSON.stringify(loadStore().days[DATE]);
    expect(await apply(shift(), null)).toMatchObject({ status: "failed", reason: expect.stringContaining("nothing changed") });
    expect(JSON.stringify(loadStore().days[DATE])).toBe(before);
  });
});

describe("an edit made after the action survives its Undo", () => {
  // Only the time Dash wrote goes back.
  it("JG-024: a move's Undo keeps a time set by hand since", async () => {
    await meal(DATE, line("Oats, dry"));
    const move = act("move_slot", { time: "09:00" });
    const token = await applied(move, null);
    await saveMealEdit(DATE, SLOT, null, { planned: [], time: "10:30" });
    await undoSays(move, token);
    expect(held()?.time).toBe("10:30");
  });
  // The shift's Undo takes the time back and nothing else.
  it("JG-024: a shift's Undo keeps a name given to the meal since", async () => {
    await meal(DATE, line("Oats, dry"));
    const shift = act("shift_schedule", { slot: undefined, minutes: 30, scope: "all" });
    const token = await applied(shift, null);
    expect(held()?.time).toBeTruthy();
    // Back to the plan's own meal, under a name of their own.
    await saveMealEdit(DATE, SLOT, null, { components: null, planned: [], title: null });
    await saveMealEdit(DATE, SLOT, null, { planned: [], title: "Brunch" });
    expect(held()).toMatchObject({ followPlan: true, title: "Brunch" });
    await undo(shift, token);
    expect(held()).toMatchObject({ title: "Brunch" });
  });
  it("a move saved before its token held the time is still undone", async () => {
    await meal(DATE, line("Oats, dry"));
    const move = act("move_slot", { time: "09:00" });
    const token = await applied(move, null) as Extract<UndoToken, { kind: "move_slot" }>;
    const { time: _time, ...older } = token;
    void _time;
    expect(await undoSays(move, older as UndoToken)).toBe("undone");
    expect(held()?.time).toBeUndefined();
    expect(shown()).toEqual(["Oats, dry 50"]);
  });
  it("a move's Undo keeps the foods changed since", async () => {
    await meal(DATE, line("Oats, dry"));
    const move = act("move_slot", { time: "09:00" });
    const token = await applied(move, null);
    await saveMealEdit(DATE, SLOT, null, { planned: [], components: [line("My own soup")] });
    expect(await undoSays(move, token)).toBe("undone");
    expect(held()?.time).toBeUndefined();
    expect(shown()).toEqual(["My own soup 50"]);
  });
  it("a shift's Undo leaves one meal's later time alone, says so, and puts the others back", async () => {
    const shift = act("shift_schedule", { slot: undefined, minutes: 30, scope: "all" });
    await meal(DATE, line("Oats, dry"));
    const token = await applied(shift, null);
    await saveMealEdit(DATE, SLOT, null, { planned: [], time: "10:40" });
    expect(await undoSays(shift, token)).toContain("got another time since");
    expect(held()?.time).toBe("10:40");
    expect(held(DATE, "meal-2" as SlotId)).toBeUndefined();
  });
  // A token from before `title` existed speaks for the lines only.
  it.fails("JG-024: an older swap's Undo keeps a name given to the meal since", async () => {
    await meal(DATE, line("Oats, dry"));
    const action = swap(DATE);
    const token = structuredClone(await applied(action, STAMP)) as Extract<UndoToken, { kind: "set_slot_meal" }>;
    if (!("dates" in token)) throw new Error("not a series token");
    for (const row of token.dates as { mutationId?: unknown; title?: unknown }[]) { delete row.mutationId; delete row.title; }
    await saveMealEdit(DATE, SLOT, null, { planned: [], title: "Sunday chicken" });
    await undoSays(action, token);
    expect(held()).toMatchObject({ title: "Sunday chicken" });
  });
  // A removed line goes back at its index, whatever meal is there now.
  it.fails("JG-024: a removed line does not come back into another meal", async () => {
    own({ "Oats, dry": "allowed", [BAR]: "allowed" });
    await meal(DATE, line("Oats, dry"), line(BAR));
    const remove = act("remove_slot_item", { name: BAR });
    const token = await applied(remove, STAMP);
    await meal(DATE, line("Salmon, cooked"), line("White rice, cooked"));
    await undoSays(remove, token);
    expect(shown()).toEqual(["Salmon, cooked 50", "White rice, cooked 50"]);
  });
});
