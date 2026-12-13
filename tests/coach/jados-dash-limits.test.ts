// @vitest-environment jsdom
/**
 * Known limits of Dash's plan writes and their Undo on the phone: each `it.fails` states the correct
 * behaviour and one line on why it does not hold yet. Real dispatcher, real day store, real outbox
 * (fake-indexeddb); the server is a stand-in (./fixtures/jados-phone.ts).
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acceptedRecipe, act, ahead, applied, apply, chicken, CHICKEN, DATE, freshPhone, held, line, meal, NEXT, onToday,
  openWorld, own, plateToday, server, shown, SLOT, stockedKitchen, undo, undoSays } from "./fixtures/jados-phone";
import { STAMP } from "./fixtures/rules-stamp";
import { storedRecipe } from "./fixtures/skip-undo-meals";
import type { CoachAction } from "@/lib/coach/actions";
import { findReceipt, readReceipt, writeReceipt } from "@/lib/coach/action-receipt";
import { MAYBE_DONE_REASON, NO_RECEIPT_REASON, resetApplyState } from "@/lib/coach/apply-client";
import type { UndoToken } from "@/lib/coach/apply-shared";
import { AccountChanged, bindAccount, type AccountHandle } from "@/lib/device/account";
import { saveMealSnapshot, snapshotEpoch } from "@/lib/foods/meal-snapshot-store";
import { setFoodMembership } from "@/lib/foods/prefs-client";
import { foodRulesKey } from "@/lib/foods/rule-marks";
import { foodRulesEpoch, noteFoodRulesChanged, noteRulesToken, recipeVerdictEpoch } from "@/lib/foods/rules-epoch";
import * as planDay from "@/lib/plan-day-client";
import { saveItemOverride, saveMealEdit } from "@/lib/plan-day-client";
import { loadEligibleLocalFoodIds, resetEligibleCache } from "@/lib/foods/eligible-client";
import { parseMealSnapshot } from "@/lib/meals/snapshot";
import { shiftTime } from "@/lib/plan";
import { resolveDay } from "@/lib/resolve";
import { loadStore, saveStore } from "@/lib/store";
import * as idb from "@/lib/sync/idb";
import { allOps } from "@/lib/sync/idb";
import { nextMealSlot, restoreAddedMeal } from "@/lib/today/meal-actions";
import { targetDayType } from "@/lib/targets";
import type { SlotId, SlotOverride } from "@/lib/types";
import { TEST_USER } from "@/tests/helpers/account";

const BAR = "Peanut bar";
const realSave = planDay.saveMealEdit;
const berries = { ...chicken, name: "Blueberries, raw", foodRefId: "22222222-2222-4222-8222-222222222222" };
const swap = (...dates: string[]) => act("set_slot_meal", { date: undefined, dates, items: [chicken], title: "Chicken" });
const bars = (): void => own({ [BAR]: "allowed" });
/** A rule saved elsewhere: the server blocks the bar from now on. */
const barBlocked = (): void => { server.rulesVersion = 5; server.verdicts = { ...server.verdicts, [BAR]: "blocked" }; };

/** `then` runs after the write's last check and before its own transaction. */
const beforeTheWrite = (then: () => void): void => {
  vi.spyOn(planDay, "saveMealEdit").mockImplementationOnce((...args) => { then(); return realSave(...args); });
};

let h: AccountHandle;
beforeEach(async () => { h = await freshPhone(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("the rule that came after the foods were read", () => {
  const ruleAfterFoods = () => { server.onEligible = () => { server.onEligible = null; barBlocked(); }; };
  // The foods count only when the rules were the same before and after they were read.
  it("JG-017: a restored meal has no food that was blocked just after the foods were read", async () => {
    bars();
    await saveItemOverride(DATE, SLOT, { baseMealId: null, components: [line(BAR)], removed: true });
    ruleAfterFoods();
    await apply(act("restore_slot"), STAMP);
    expect(shown()).toEqual([]);
  });
  // The same read order on an Undo.
  it("JG-017: an Undo brings back no food that was blocked just after the foods were read", async () => {
    bars();
    await meal(DATE, line(BAR));
    const action = swap(DATE);
    const token = await applied(action, STAMP);
    ruleAfterFoods();
    await undoSays(action, token);
    expect(shown()).toEqual([`${CHICKEN} 150`]);
  });
  // Each date asks for the rules in its own turn, and reads the foods again when they moved.
  it("JG-017: a date that waited in the queue is checked against the rules of its own turn", async () => {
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

describe("the food a card names, when the rules move on the way", () => {
  const SOON = "2026-12-31T00:00:00.000Z";
  const bar = { ...chicken, name: BAR, foodRefId: "33333333-3333-4333-8333-333333333333" };
  it("JG-017: it is not added when a rule blocks it while the meal's foods are read", async () => {
    stockedKitchen();
    own({ [BAR]: "allowed" });
    server.onEligible = () => { server.onEligible = null; barBlocked(); };
    expect(await apply(act("add_slot_item", { item: bar }), STAMP))
      .toMatchObject({ status: "failed", reason: expect.stringContaining("food rules") });
    expect(held()).toBeUndefined();
  });
  it("JG-017: it is not written when this phone hears of newer rules after the last check", async () => {
    for (const action of [act("add_slot_item", { item: bar }), act("set_slot_meal", { date: undefined, dates: [DATE], items: [bar], title: "Bar" })]) {
      await meal(DATE, line("Oats, dry"));
      const stamp = { ...STAMP, rulesVersion: server.rulesVersion };
      beforeTheWrite(() => {
        server.rulesVersion += 1;
        noteRulesToken({ rulesVersion: server.rulesVersion, evidenceVersion: 9 }, TEST_USER);
      });
      expect(await apply(action, stamp)).toMatchObject({ status: "failed", reason: expect.stringContaining("food rules") });
      expect(shown()).toEqual(["Oats, dry 50"]);
    }
  });
  // The server's counters as this phone knows them have not moved yet.
  it("JG-017: it is not written when a rule is changed on this phone after the last check", async () => {
    for (const action of [act("add_slot_item", { item: bar }), act("set_slot_meal", { date: undefined, dates: [DATE], items: [bar], title: "Bar" })]) {
      await meal(DATE, line("Oats, dry"));
      beforeTheWrite(() => {
        server.verdicts = { ...server.verdicts, [BAR]: "blocked" };
        noteFoodRulesChanged(2, TEST_USER);
      });
      expect(await apply(action, STAMP)).toMatchObject({ status: "failed", reason: expect.stringContaining("food rules") });
      expect(shown()).toEqual(["Oats, dry 50"]);
    }
  });
  it("JG-017: it is not written when a dated rule starts after the last check", async () => {
    await meal(DATE, line("Oats, dry"));
    server.boundary = SOON;
    beforeTheWrite(() => { vi.spyOn(Date, "now").mockReturnValue(Date.parse(SOON)); });
    expect(await apply(act("add_slot_item", { item: bar }), { ...STAMP, ruleBoundaryAt: SOON })).toMatchObject({ status: "failed" });
    expect(shown()).toEqual(["Oats, dry 50"]);
  });
  it("control: it is written while its stamp still stands", async () => {
    await meal(DATE, line("Oats, dry"));
    server.boundary = SOON;
    await applied(act("add_slot_item", { item: bar }), { ...STAMP, ruleBoundaryAt: SOON });
    expect(shown()).toEqual(["Oats, dry 50", `${BAR} 150`]);
  });
});

describe("the verified foods stop counting on the way", () => {
  const SOON = "2026-12-31T00:00:00.000Z";
  // The set is revoked as it arrives: nothing the server counts has moved.
  it("JG-022: a meal is read again, never written as the added food alone", async () => {
    stockedKitchen();
    const before = await onToday(h);
    resetEligibleCache();
    let asked = 0;
    server.onEligible = () => { asked += 1; if (asked === 1) noteFoodRulesChanged(); };
    await applied(act("add_slot_item", { item: berries }), STAMP);
    const reads = asked;
    expect(await onToday(h)).toEqual([...before, "Blueberries, raw"]);
    expect(reads).toBeGreaterThan(1);
  });
  it("JG-022: foods that are revoked on every read change nothing", async () => {
    stockedKitchen();
    server.onEligible = () => noteFoodRulesChanged();
    expect(await apply(act("add_slot_item", { item: berries }), STAMP))
      .toMatchObject({ status: "failed", reason: expect.stringContaining("can’t check your food rules") });
    expect(held()).toBeUndefined();
  });
  it.each([
    ["a rule changed on this phone", () => noteFoodRulesChanged()],
    ["a dated rule starts", () => { vi.spyOn(Date, "now").mockReturnValue(Date.parse(SOON)); }],
  ])("JG-022: a generated meal is left alone when %s just before the write", async (_what, then) => {
    stockedKitchen();
    server.boundary = SOON;
    const [first] = await onToday(h);
    beforeTheWrite(then);
    expect(await apply(act("remove_slot_item", { name: first }), STAMP)).toMatchObject({ status: "failed" });
    expect(held()).toBeUndefined();
  });
});

describe("a rules check that cannot be made holds", () => {
  const held = "I can’t check your food rules right now, so Undo left Meal 1 alone. Connect and try again.";
  const swapped = async () => {
    bars();
    await meal(DATE, line(BAR));
    const action = swap(DATE);
    return [action, await applied(action, STAMP)] as const;
  };
  it("rules that move on every read bring nothing back", async () => {
    const [action, token] = await swapped();
    server.onRules = () => { server.rulesVersion += 1; };
    expect(await undoSays(action, token)).toBe(held);
    expect(shown()).toEqual([`${CHICKEN} 150`]);
  });
  it("a rule that moved once is read again, and an allowed food comes back", async () => {
    const [action, token] = await swapped();
    server.onEligible = () => { server.onEligible = null; server.rulesVersion = 5; };
    expect(await undoSays(action, token)).toBe("undone");
    expect(shown()).toEqual([`${BAR} 50`]);
  });
  it("the stored answer of an earlier day does not stand in for the foods of now", async () => {
    const [action, token] = await swapped();
    const eligible = { eligibleRefIds: [`ref-${BAR}`], eligibleCatalogFoodIds: [], eligibleFoodIds: [], rulesRevision: 1,
      preferenceFlags: [], excluded: [] };
    const snapshot = { schemaVersion: 2, rankingVersion: "o2.1", accountId: TEST_USER, computedAt: new Date().toISOString(),
      inputsHash: "h", foods: {} };
    expect(parseMealSnapshot({ ...snapshot, eligible })).not.toBeNull();
    await saveMealSnapshot(h, parseMealSnapshot({ ...snapshot, eligible })!, eligible as never, await snapshotEpoch(h));
    server.onEligible = () => { throw new TypeError("offline"); };
    expect([...await loadEligibleLocalFoodIds(h, loadStore().foods)]).toEqual([`own-${BAR}`]);
    expect(await undoSays(action, token)).toBe(held);
    expect(shown()).toEqual([`${CHICKEN} 150`]);
  });
  it("another account signed in meanwhile gets no write", async () => {
    const [action, token] = await swapped();
    const before = (await allOps(h)).length;
    server.onEligible = () => { bindAccount("99999999-9999-4999-8999-999999999999"); };
    await expect(undo(action, token)).rejects.toBeInstanceOf(AccountChanged);
    expect(await allOps(bindAccount(TEST_USER))).toHaveLength(before); // no Undo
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
  // A recipe's one line is its title; its ingredients are checked against every mark this phone holds.
  it("JG-018: an Undo brings back no recipe with an ingredient on Avoid that the Foods list lacks", async () => {
    await saveItemOverride(DATE, SLOT, recipe({ ruleIngredients: ["Peanuts, raw"], ruleMarkEpoch: foodRulesEpoch(),
      ruleMarkRulesKey: foodRulesKey(loadStore().settings), ruleMark: null }));
    const skip = act("skip_slot");
    const token = await applied(skip, STAMP);
    await setFoodMembership("Peanuts, raw", "avoid", { note: null, account: h, supabase: {} as never });
    expect(Object.values(loadStore().foods)).toEqual([]);
    await undoSays(skip, token);
    expect(shown()).toEqual([]);
  });
  it("an Undo brings back a recipe that names no ingredients only while nothing is on Avoid", async () => {
    await saveItemOverride(DATE, SLOT, recipe({ ruleIngredients: undefined, ruleMarkEpoch: foodRulesEpoch(),
      ruleMarkRulesKey: foodRulesKey(loadStore().settings), ruleMark: null }));
    const skip = act("skip_slot");
    await undo(skip, await applied(skip, STAMP));
    expect(shown()).toEqual(["Green bowl 1"]);
    const again = act("skip_slot");
    const token = await applied(again, STAMP);
    await setFoodMembership("Peanuts, raw", "avoid", { note: null, account: h, supabase: {} as never });
    expect(await undoSays(again, token)).toContain("can’t check Green bowl");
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
  // A cleared food speaks for its own name, not for its name family.
  it("JG-018: a cleared \"Shrimp, cooked\" does not clear \"Shrimp, breaded\"", async () => {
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
  // The receipt says the card may have run, so it does not run again.
  it("JG-021: a swap whose receipt never settled does not replay over the person's edit", async () => {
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
  // localStorage takes neither the receipt nor the recall, so the receipt is in IndexedDB.
  it("JG-021: an add runs once when the phone cannot store its receipt", async () => {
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
  const storageFull = () => {
    const real = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      if (key.includes("coach-")) throw new DOMException("full", "QuotaExceededError");
      real.call(this, key, value);
    });
  };
  // The rules move at the series' second date, then nothing can be put back.
  const halfWay = async (action: CoachAction) => {
    server.onRules = () => { if (shown(DATE)[0]?.startsWith(CHICKEN)) { server.onRules = null; server.rulesVersion = 5; server.verdicts = { [BAR]: "unknown" }; } };
    const result = await apply(action, STAMP);
    server.verdicts = { [BAR]: "allowed" };
    return result;
  };
  it("JG-021: a series that left a date written does not run again over the person's edit", async () => {
    bars();
    for (const date of [DATE, NEXT]) await meal(date, line(BAR));
    const action = swap(DATE, NEXT);
    expect(await halfWay(action)).toMatchObject({ status: "failed",
      reason: expect.stringContaining(`These dates were not put back: ${DATE}.`) });
    expect([shown(DATE), shown(NEXT)]).toEqual([[`${CHICKEN} 150`], [`${BAR} 50`]]);
    await meal(DATE, line("My own soup"));
    expect(await apply(action, { ...STAMP, rulesVersion: 5 })).toEqual({ status: "failed", reason: MAYBE_DONE_REASON });
    expect([shown(DATE), shown(NEXT)]).toEqual([["My own soup 50"], [`${BAR} 50`]]);
  });
  it("control: a series whose dates all went back can run again", async () => {
    bars();
    server.verdicts = { ...server.verdicts, "Oats, dry": "allowed" };
    own({ "Oats, dry": "allowed" });
    for (const date of [DATE, NEXT]) await meal(date, line("Oats, dry"));
    const action = swap(DATE, NEXT);
    server.onRules = () => { if (shown(DATE)[0]?.startsWith(CHICKEN)) { server.onRules = null; server.rulesVersion = 5; } };
    expect(await apply(action, STAMP)).toMatchObject({ status: "failed" });
    expect([shown(DATE), shown(NEXT)]).toEqual([["Oats, dry 50"], ["Oats, dry 50"]]);
    await applied(action, { ...STAMP, rulesVersion: 5 });
    expect([shown(DATE), shown(NEXT)]).toEqual([[`${CHICKEN} 150`], [`${CHICKEN} 150`]]);
  });
  it("a card that was undone does not come back when the phone cannot store its notes", async () => {
    await meal(DATE, line("Oats, dry"));
    storageFull();
    const add = act("add_slot_item", { item: berries });
    await undo(add, await applied(add, STAMP));
    resetApplyState();
    await apply(add, STAMP);
    expect(shown()).toEqual(["Oats, dry 50"]);
  });
  it("a write that was refused on the way can be tried again, with and without room in localStorage", async () => {
    for (const [full, version] of [[false, 4], [true, 5]] as const) {
      if (full) storageFull();
      await meal(DATE, line("Oats, dry"));
      const add = act("add_slot_item", { item: berries });
      const release = ahead();
      const first = apply(add, { ...STAMP, rulesVersion: version });
      await vi.waitFor(async () => expect(await findReceipt(h, add)).toBe("pending"));
      server.rulesVersion = version + 1; // moved while the write waited for its turn
      await release();
      expect(await first).toMatchObject({ status: "failed" });
      expect(shown()).toEqual(["Oats, dry 50"]);
      await applied(add, { ...STAMP, rulesVersion: version + 1 });
      expect(shown()).toEqual(["Oats, dry 50", "Blueberries, raw 150"]);
    }
  });
  it("nothing is written when the phone can store the receipt in neither place", async () => {
    await meal(DATE, line("Oats, dry"));
    storageFull();
    vi.spyOn(idb, "putMeta").mockRejectedValue(new Error("QuotaExceededError"));
    expect(await apply(act("add_slot_item", { item: berries }), STAMP))
      .toEqual({ status: "failed", reason: NO_RECEIPT_REASON });
    expect(shown()).toEqual(["Oats, dry 50"]);
  });
  it.each(["set_slot_meal", "set_slot_item", "move_slot", "skip_slot", "restore_slot"])(
    "%s whose receipt never settled leaves the meal as it is now", async (kind) => {
      const action = { ...swap(DATE), kind, item: chicken, time: "09:00" } as ReturnType<typeof act>;
      writeReceipt(h, action, "pending");
      await meal(DATE, line("My own soup"));
      expect(await apply(action, STAMP)).toEqual({ status: "failed", reason: MAYBE_DONE_REASON });
      expect(shown()).toEqual(["My own soup 50"]);
    });
});

describe("the meals Dash can change", () => {
  // Dash resolves the meal with the eligible foods, as Today does.
  it("JG-022: a food added to a generated meal keeps its other lines (closed food world)", async () => {
    stockedKitchen();
    const before = await onToday(h);
    expect(before.length).toBeGreaterThan(0);
    await applied(act("add_slot_item", { item: berries }), STAMP);
    expect(await onToday(h)).toEqual([...before, "Blueberries, raw"]);
  });
  // The same in an open food world.
  it("JG-022: a food added to a generated meal keeps its other lines (open food world)", async () => {
    openWorld();
    const before = await onToday(h);
    expect(before.length).toBeGreaterThan(0);
    await applied(act("add_slot_item", { item: berries }), STAMP);
    expect(await onToday(h)).toEqual([...before, "Blueberries, raw"]);
  });
  // Dash sees the recipe and leaves the meal alone. To add to it, Undo must also bring the recipe back:
  // the write an Undo makes is newer than the recipe's, and a newer write hides it (accepted-overlay.ts).
  it.fails("JG-022: a food added to an accepted recipe keeps the recipe", async () => {
    const recipe = acceptedRecipe("Green bowl", "Spinach, raw");
    expect(await onToday(h, [recipe])).toEqual(["Green bowl"]);
    await applied(act("add_slot_item", { item: berries }), STAMP);
    expect(await onToday(h, [recipe])).toEqual(["Green bowl", "Blueberries, raw"]);
  });
  it("a recipe accepted for the meal is left alone, also when nobody can say if there is one", async () => {
    stockedKitchen();
    server.recipes = [acceptedRecipe("Green bowl", "Spinach, raw")];
    const add = act("add_slot_item", { item: berries });
    expect(await apply(add, STAMP)).toMatchObject({ status: "failed", reason: expect.stringContaining("a recipe you planned") });
    server.recipes = "down";
    expect(await apply(add, STAMP)).toMatchObject({ status: "failed", reason: expect.stringContaining("nothing was saved") });
    expect(held()).toBeUndefined();
    server.recipes = [];
    await applied(add, STAMP); // a later tap
  });
  const plate = (rows: { name: string; qty: number }[]) => rows.map(({ name, qty }) => `${name} ${qty}`);
  // The plan sizes a meal by the clock and by the rest of the day, so both count for the lines that stay.
  it("JG-022: a food added to a generated meal at another time keeps the meal of that time", async () => {
    stockedKitchen();
    const usual = plate(await plateToday(h));
    await saveMealEdit(DATE, SLOT, null, { planned: [], time: "20:00" });
    const before = plate(await plateToday(h));
    expect(before).not.toEqual(usual);
    const add = act("add_slot_item", { item: berries });
    const token = await applied(add, STAMP);
    expect(shown()).toEqual([...before, "Blueberries, raw 150"]);
    expect(held()?.time).toBe("20:00");
    expect(await undoSays(add, token)).toBe("undone");
    expect(plate(await plateToday(h))).toEqual(before);
    expect(held()?.time).toBe("20:00");
  });
  it("JG-022: a food added to a generated meal keeps its amounts beside a recipe accepted for another meal", async () => {
    stockedKitchen();
    const usual = plate(await plateToday(h));
    const recipes = [{ ...acceptedRecipe("Green bowl", "Spinach, raw"), slotId: "meal-2" as SlotId }];
    const before = plate(await plateToday(h, recipes));
    expect(before).not.toEqual(usual);
    server.recipes = recipes;
    await applied(act("add_slot_item", { item: berries }), STAMP);
    expect(shown()).toEqual([...before, "Blueberries, raw 150"]);
  });
  it("JG-022: a recipe answer whose body never comes frees the date again", async () => {
    await meal(DATE, line("Oats, dry"));
    server.recipes = "stalled";
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    try {
      const add = apply(act("add_slot_item", { item: berries }), STAMP);
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/api/recipes/plan"), expect.anything()));
      const theirs = meal(DATE, line("My own soup"));
      await vi.advanceTimersByTimeAsync(7_000);
      await vi.waitFor(() => expect(shown()).toEqual(["My own soup 50"]));
      await Promise.all([add, theirs]);
      expect(shown()).toEqual(["My own soup 50"]);
    } finally { vi.useRealTimers(); }
  });
  it("a line is removed from a meal of the person's own while offline", async () => {
    await meal(DATE, line("Oats, dry"), line(BAR));
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    await applied(act("remove_slot_item", { name: BAR }), null);
    expect(shown()).toEqual(["Oats, dry 50"]);
  });
  it("an add to a generated meal writes nothing offline", async () => {
    stockedKitchen();
    server.onEligible = () => { throw new TypeError("offline"); };
    expect(await apply(act("add_slot_item", { item: berries }), STAMP)).toMatchObject({ status: "failed" });
    expect(held()).toBeUndefined();
  });
  it("a generated meal's line can be removed or resized, and each Undo brings the plan's meal back", async () => {
    stockedKitchen();
    const before = await onToday(h);
    for (const action of [act("remove_slot_item", { name: before[0] }), act("add_slot_item", { item: berries }),
      act("set_slot_item", { name: before[0], grams: 40, foodRefId: "r", verdict: "allowed" })]) {
      const token = await applied(action, STAMP);
      expect(held()).toMatchObject({ components: expect.arrayContaining([expect.anything()]) });
      expect(held()?.followPlan).toBeUndefined();
      expect(await undoSays(action, token)).toBe("undone");
      expect(await onToday(h)).toEqual(before);
      expect(held()).toMatchObject({ followPlan: true });
    }
  });
  it("two adds to a generated meal are undone in any order", async () => {
    stockedKitchen();
    const before = await onToday(h);
    const [first, second] = [act("add_slot_item", { item: berries }), act("add_slot_item", { item: chicken })];
    const [a, b] = [await applied(first, STAMP), await applied(second, STAMP)];
    expect(await undoSays(first, a)).toBe("undone");
    expect(await onToday(h)).toEqual([...before, CHICKEN]);
    expect(await undoSays(second, b)).toBe("undone");
    expect(await onToday(h)).toEqual(before);
  });
  it("a meal of the person's own, saved while the foods are read, is what the food is added to", async () => {
    stockedKitchen();
    server.onEligible = () => {
      server.onEligible = null;
      const store = loadStore();
      saveStore({ ...store, days: { ...store.days, [DATE]: { date: DATE, itemOverrides: {
        [SLOT]: { baseMealId: null, components: [line("My own soup")] } } } } });
    };
    await applied(act("add_slot_item", { item: berries }), STAMP);
    expect(shown()).toEqual(["My own soup 50", "Blueberries, raw 150"]);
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
  // A token from before `title` existed (2026-12-13) speaks for the lines only. It cannot tell the name
  // Dash gave from the person's: to keep every name would leave Dash's on the meal that comes back, and
  // to refuse would end Undo for every older card that has a dish name.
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
  // It goes back only while the slot still has a line the removal left.
  it("JG-024: a removed line does not come back into another meal", async () => {
    own({ "Oats, dry": "allowed", [BAR]: "allowed" });
    await meal(DATE, line("Oats, dry"), line(BAR));
    const remove = act("remove_slot_item", { name: BAR });
    const token = await applied(remove, STAMP);
    await meal(DATE, line("Salmon, cooked"), line("White rice, cooked"));
    await undoSays(remove, token);
    expect(shown()).toEqual(["Salmon, cooked 50", "White rice, cooked 50"]);
  });
  it("a removed line comes back beside the lines the person resized or added since", async () => {
    own({ "Oats, dry": "allowed", [BAR]: "allowed" });
    await meal(DATE, line("Oats, dry"), line(BAR));
    const remove = act("remove_slot_item", { name: BAR });
    const token = await applied(remove, STAMP);
    await meal(DATE, line("Oats, dry", 80), line("Salmon, cooked"));
    expect(await undoSays(remove, token)).toBe("undone");
    expect(shown()).toEqual(["Oats, dry 80", `${BAR} 50`, "Salmon, cooked 50"]);
  });
  it("a removed line does not come back twice, into a skipped meal, or into the plan's own meal", async () => {
    own({ "Oats, dry": "allowed", [BAR]: "allowed" });
    const since: (() => Promise<unknown>)[] = [
      () => meal(DATE, line("Oats, dry", 80), line(BAR)),
      () => saveItemOverride(DATE, SLOT, { baseMealId: null, components: [line("Oats, dry")], removed: true }),
      () => saveMealEdit(DATE, SLOT, null, { planned: [line("Oats, dry")], components: null }),
    ];
    for (const change of since) {
      await meal(DATE, line("Oats, dry"), line(BAR));
      const remove = act("remove_slot_item", { name: BAR });
      const token = await applied(remove, STAMP);
      await change();
      const before = held();
      expect(await undoSays(remove, token)).toMatch(/has changed since Peanut bar was removed|No Meal 1 was found/);
      expect(held()).toEqual(before);
    }
  });
  it("the only line of a meal comes back while the meal is still empty, not into the next one", async () => {
    own({ [BAR]: "allowed" });
    for (const next of [false, true]) {
      await meal(DATE, line(BAR));
      const remove = act("remove_slot_item", { name: BAR });
      const token = await applied(remove, STAMP);
      if (next) await meal(DATE, line("Salmon, cooked"));
      await undoSays(remove, token);
      expect(shown()).toEqual(next ? ["Salmon, cooked 50"] : [`${BAR} 50`]);
    }
  });
  describe("two lines of one meal, both removed", () => {
    const OATS = "Oats, dry";
    const both = async () => {
      own({ [OATS]: "allowed", [BAR]: "allowed" });
      await meal(DATE, line(OATS), line(BAR));
      const cards = [act("remove_slot_item", { name: OATS }), act("remove_slot_item", { name: BAR })];
      const tokens = [await applied(cards[0], STAMP), await applied(cards[1], STAMP)];
      expect(shown()).toEqual([]);
      return (i: number) => undoSays(cards[i], tokens[i]);
    };
    it.each([[0, 1], [1, 0]])("JG-024: each comes back, card %i first", async (first, second) => {
      const undoCard = await both();
      expect(await undoCard(first)).toBe("undone");
      expect(shown()).toEqual([[`${OATS} 50`, `${BAR} 50`][first]]);
      expect(await undoCard(second)).toBe("undone");
      expect(shown().sort()).toEqual([`${OATS} 50`, `${BAR} 50`]);
    });
    it("JG-024: neither comes back into a meal that replaced theirs, also once that one is empty", async () => {
      const undoCard = await both();
      await meal(DATE, line("Salmon, cooked"));
      for (const i of [0, 1]) expect(await undoCard(i)).toMatch(/has changed since/);
      expect(shown()).toEqual(["Salmon, cooked 50"]);
      await applied(act("remove_slot_item", { name: "Salmon, cooked" }), STAMP);
      for (const i of [0, 1]) expect(await undoCard(i)).toMatch(/has changed since/);
      expect(shown()).toEqual([]);
    });
    it("without room on the phone for the note of it, an emptied meal is left alone", async () => {
      const real = Storage.prototype.setItem;
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
        if (key.includes("coach-line")) throw new DOMException("full", "QuotaExceededError");
        real.call(this, key, value);
      });
      const undoCard = await both();
      expect(await undoCard(0)).toMatch(/has changed since/);
      expect(await undoCard(1)).toBe("undone");
      expect(shown()).toEqual([`${BAR} 50`]);
    });
  });
});
