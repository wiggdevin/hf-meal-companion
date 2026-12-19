// @vitest-environment jsdom
// Known limits & invariants of Dash plan writes and Undo (real dispatcher, store, fake-indexeddb; ./fixtures/jados-phone.ts).
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acceptedRecipe, act, ahead, applied, apply, chicken, CHICKEN, DATE, freshPhone, held, line, meal, NEXT, onToday,
  openWorld, own, plateToday, server, shown, SLOT, stockedKitchen, undo, undoSays } from "./fixtures/jados-phone";
import { STAMP } from "./fixtures/rules-stamp";
import { storedRecipe } from "./fixtures/skip-undo-meals";
import { findReceipt, readReceipt, writeReceipt } from "@/lib/coach/action-receipt";
import { MAYBE_DONE_REASON, NO_RECEIPT_REASON, resetApplyState } from "@/lib/coach/apply-client";
import type { UndoToken } from "@/lib/coach/apply-shared";
import { AccountChanged, bindAccount, type AccountHandle } from "@/lib/device/account";
import { loadEligibleLocalFoodIds, resetEligibleCache } from "@/lib/foods/eligible-client";
import { saveMealSnapshot, snapshotEpoch } from "@/lib/foods/meal-snapshot-store";
import { setFoodMembership } from "@/lib/foods/prefs-client";
import { foodRulesKey } from "@/lib/foods/rule-marks";
import { foodRulesEpoch, noteFoodRulesChanged, noteRulesToken, recipeVerdictEpoch } from "@/lib/foods/rules-epoch";
import { parseMealSnapshot } from "@/lib/meals/snapshot";
import { shiftTime } from "@/lib/plan";
import * as planDay from "@/lib/plan-day-client";
import { saveItemOverride, saveMealEdit } from "@/lib/plan-day-client";
import { resolveDay } from "@/lib/resolve";
import { loadStore, saveStore } from "@/lib/store";
import * as idb from "@/lib/sync/idb";
import { targetDayType } from "@/lib/targets";
import { nextMealSlot, restoreAddedMeal } from "@/lib/today/meal-actions";
import type { SlotId, SlotOverride } from "@/lib/types";
import { TEST_USER } from "@/tests/helpers/account";

const [BAR, OATS, SOON] = ["Peanut bar", "Oats, dry", "2026-12-31T00:00:00.000Z"];
const realSave = planDay.saveMealEdit;
const berries = { ...chicken, name: "Blueberries, raw", foodRefId: "22222222-2222-4222-8222-222222222222" };
const bar = { ...chicken, name: BAR, foodRefId: "33333333-3333-4333-8333-333333333333" };
const swap = (...dates: string[]) => act("set_slot_meal", { date: undefined, dates, items: [chicken], title: "Chicken" });
const bars = () => own({ [BAR]: "allowed" });
const barBlocked = () => { server.rulesVersion = 5; server.verdicts = { ...server.verdicts, [BAR]: "blocked" }; };
const beforeWrite = (then: () => void) => {
  vi.spyOn(planDay, "saveMealEdit").mockImplementationOnce((...args) => { then(); return realSave(...args); });
};
const fullStorage = (match: string) => {
  const real = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k, v) {
    if (k.includes(match)) throw new DOMException("full", "QuotaExceededError");
    real.call(this, k, v);
  });
};
const avoidNow = (name: string) => setFoodMembership(name, "avoid", { note: null, account: h, supabase: {} as never });
const plate = (rows: { name: string; qty: number }[]) => rows.map((r) => `${r.name} ${r.qty}`);
const addBerries = () => act("add_slot_item", { item: berries });
const skipUndo = async () => { const s = act("skip_slot"); return undoSays(s, await applied(s, STAMP)); };
const undoNewSkip = async (afterSkip: () => Promise<unknown>) => {
  const s = act("skip_slot"); const tok = await applied(s, STAMP); await afterSkip(); return undoSays(s, tok);
};
const mealOf = async (date: string, ...items: string[]) => meal(date, ...items.map((n) => line(n)));
const remBar = () => act("remove_slot_item", { name: BAR });
const editSlot = (patch: Parameters<typeof saveMealEdit>[3]) => saveMealEdit(DATE, SLOT, null, patch);
const barSwap = () => act("set_slot_meal", { date: undefined, dates: [DATE], items: [bar], title: "Bar" });
const resetFresh = async () => { h = await freshPhone(); };

let h: AccountHandle;
beforeEach(resetFresh);
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("the rule that came after the foods were read", () => {
  const ruleAfter = () => { server.onEligible = () => { server.onEligible = null; barBlocked(); }; };
  it("JG-017: restored meal omits a food blocked after foods read", async () => {
    bars(); await saveItemOverride(DATE, SLOT, { baseMealId: null, components: [line(BAR)], removed: true });
    ruleAfter(); await apply(act("restore_slot"), STAMP); expect(shown()).toEqual([]);
  });
  it("JG-017: Undo omits a food blocked after foods read", async () => {
    bars(); await mealOf(DATE, BAR); const a = swap(DATE); const tok = await applied(a, STAMP);
    ruleAfter(); await undoSays(a, tok); expect(shown()).toEqual([`${CHICKEN} 150`]);
  });
  it("JG-017: queued date is checked against its own turn's rules", async () => {
    bars(); for (const d of [DATE, NEXT]) await mealOf(d, BAR);
    const a = swap(DATE, NEXT); const tok = await applied(a, STAMP);
    const release = ahead(DATE); const undone = undoSays(a, tok);
    await vi.waitFor(() => expect(shown(NEXT)).toEqual([`${BAR} 50`]));
    barBlocked(); await release(); await undone; expect(shown(DATE)).toEqual([`${CHICKEN} 150`]);
  });
});

describe("the food a card names, when the rules move on the way", () => {
  it("JG-017: refuses add when blocked while reading foods", async () => {
    stockedKitchen(); own({ [BAR]: "allowed" });
    server.onEligible = () => { server.onEligible = null; barBlocked(); };
    expect(await apply(act("add_slot_item", { item: bar }), STAMP))
      .toMatchObject({ status: "failed", reason: expect.stringContaining("food rules") });
    expect(held()).toBeUndefined();
  });
  it.each([
    ["newer server token", () => {
      server.rulesVersion += 1; noteRulesToken({ rulesVersion: server.rulesVersion, evidenceVersion: 9 }, TEST_USER); }],
    ["local rule change", () => { server.verdicts = { ...server.verdicts, [BAR]: "blocked" }; noteFoodRulesChanged(2, TEST_USER); }],
  ])("JG-017: refuses add/set on %s before write", async (_label, mutate) => {
    for (const a of [act("add_slot_item", { item: bar }), barSwap()]) {
      await mealOf(DATE, OATS); const stamp = { ...STAMP, rulesVersion: server.rulesVersion }; beforeWrite(mutate);
      expect(await apply(a, stamp)).toMatchObject({ status: "failed", reason: expect.stringContaining("food rules") });
      expect(shown()).toEqual([`${OATS} 50`]);
    }
  });
  it("JG-017: refuses dated rule starting before write, control writes while stamp stands", async () => {
    await mealOf(DATE, OATS); server.boundary = SOON;
    beforeWrite(() => { vi.spyOn(Date, "now").mockReturnValue(Date.parse(SOON)); });
    expect(await apply(act("add_slot_item", { item: bar }), { ...STAMP, ruleBoundaryAt: SOON })).toMatchObject({ status: "failed" });
    expect(shown()).toEqual([`${OATS} 50`]);
    vi.restoreAllMocks(); await resetFresh(); await mealOf(DATE, OATS); server.boundary = SOON;
    await applied(act("add_slot_item", { item: bar }), { ...STAMP, ruleBoundaryAt: SOON });
    expect(shown()).toEqual([`${OATS} 50`, `${BAR} 150`]);
  });
});

describe("the verified foods stop counting on the way", () => {
  it("JG-022: re-reads meal when revoked once; refuses when revoked every read", async () => {
    stockedKitchen(); const before = await onToday(h); resetEligibleCache(); let asked = 0;
    server.onEligible = () => { asked += 1; if (asked === 1) noteFoodRulesChanged(); };
    await applied(addBerries(), STAMP);
    expect(await onToday(h)).toEqual([...before, "Blueberries, raw"]); expect(asked).toBeGreaterThan(1);
    await resetFresh(); stockedKitchen(); server.onEligible = () => noteFoodRulesChanged();
    expect(await apply(addBerries(), STAMP))
      .toMatchObject({ status: "failed", reason: expect.stringContaining("can’t check your food rules") });
    expect(held()).toBeUndefined();
  });
  it.each([
    ["local rule change", () => noteFoodRulesChanged()],
    ["dated rule start", () => { vi.spyOn(Date, "now").mockReturnValue(Date.parse(SOON)); }],
  ])("JG-022: leaves generated meal alone on %s before write", async (_what, then) => {
    stockedKitchen(); server.boundary = SOON; const [first] = await onToday(h); beforeWrite(then);
    expect(await apply(act("remove_slot_item", { name: first }), STAMP)).toMatchObject({ status: "failed" });
    expect(held()).toBeUndefined();
  });
});

describe("a rules check that cannot be made holds", () => {
  const heldMsg = "I can’t check your food rules right now, so Undo left Meal 1 alone. Connect and try again.";
  const swapped = async () => { bars(); await mealOf(DATE, BAR); const a = swap(DATE); return [a, await applied(a, STAMP)] as const; };
  it("holds when rules move every read; retries when moved once", async () => {
    const [a, tok] = await swapped(); server.onRules = () => { server.rulesVersion += 1; };
    expect(await undoSays(a, tok)).toBe(heldMsg); expect(shown()).toEqual([`${CHICKEN} 150`]);
    server.onRules = null; server.onEligible = () => { server.onEligible = null; server.rulesVersion = 5; };
    expect(await undoSays(a, tok)).toBe("undone"); expect(shown()).toEqual([`${BAR} 50`]);
  });
  it("does not substitute an earlier snapshot offline, and refuses account switch", async () => {
    const [a, tok] = await swapped();
    const eligible = { eligibleRefIds: [`ref-${BAR}`], eligibleCatalogFoodIds: [], eligibleFoodIds: [],
      rulesRevision: 1, preferenceFlags: [], excluded: [] };
    const snap = parseMealSnapshot({ schemaVersion: 2, rankingVersion: "o2.1", accountId: TEST_USER,
      computedAt: new Date().toISOString(), inputsHash: "h", foods: {}, eligible })!;
    expect(snap).not.toBeNull(); await saveMealSnapshot(h, snap, eligible as never, await snapshotEpoch(h));
    server.onEligible = () => { throw new TypeError("offline"); };
    expect([...await loadEligibleLocalFoodIds(h, loadStore().foods)]).toEqual([`own-${BAR}`]);
    expect(await undoSays(a, tok)).toBe(heldMsg); expect(shown()).toEqual([`${CHICKEN} 150`]);
    const before = (await idb.allOps(h)).length;
    server.onEligible = () => { bindAccount("99999999-9999-4999-8999-999999999999"); };
    await expect(undo(a, tok)).rejects.toBeInstanceOf(AccountChanged);
    expect(await idb.allOps(bindAccount(TEST_USER))).toHaveLength(before);
  });
});

describe("what the rules check lets back", () => {
  const recipe = (over: object) => ({ ...storedRecipe, ...over }) as SlotOverride;
  const rk = () => foodRulesKey(loadStore().settings);
  it.each([
    ["JG-018: blocked mark from older epoch", { ruleIngredients: ["Peanuts, raw"], ruleMarkEpoch: -1,
      ruleMark: { verdict: "blocked", reason: "holds an allergen" } }],
    ["JG-018: recipe ingredient on Avoid", { ruleIngredients: ["Peanuts, raw"], ruleMarkEpoch: 0, ruleMark: null }],
    ["control: current blocked mark", { ruleIngredients: ["Peanuts, raw"], ruleMarkEpoch: 0, current: true,
      ruleMark: { verdict: "blocked", reason: "holds an allergen" } }],
  ] as const)("%s stays away on Undo", async (_label, cfg) => {
    const over: Record<string, unknown> = { ruleIngredients: cfg.ruleIngredients, ruleMarkRulesKey: rk(),
      ruleMarkEpoch: foodRulesEpoch() + cfg.ruleMarkEpoch, ruleMark: cfg.ruleMark };
    if ("current" in cfg) over.ruleMarkVerdictEpoch = recipeVerdictEpoch();
    await saveItemOverride(DATE, SLOT, recipe(over));
    const msg = cfg.ruleMark === null
      ? await undoNewSkip(async () => { await avoidNow("Peanuts, raw"); expect(Object.values(loadStore().foods)).toEqual([]); })
      : await skipUndo();
    if ("current" in cfg) expect(msg).toContain("goes against your food rules");
    expect(shown()).toEqual([]);
  });
  it("allows ingredientless recipe until something is on Avoid", async () => {
    await saveItemOverride(DATE, SLOT, recipe({ ruleIngredients: undefined, ruleMarkEpoch: foodRulesEpoch(),
      ruleMarkRulesKey: rk(), ruleMark: null }));
    expect(await skipUndo()).toBe("undone"); expect(shown()).toEqual(["Green bowl 1"]);
    expect(await undoNewSkip(() => avoidNow("Peanuts, raw"))).toContain("can’t check Green bowl");
    expect(shown()).toEqual([]);
  });
  it("controls: Avoid line, unchecked Shrimp breaded, and JG-018 Shrimp cooked sibling", async () => {
    await mealOf(DATE, "Peanuts, raw");
    expect(await undoNewSkip(() => avoidNow("Peanuts, raw"))).toContain("Peanuts, raw is on your Avoid list");
    expect(shown()).toEqual([]);
    await mealOf(DATE, "Shrimp, breaded");
    expect(await undoNewSkip(async () => { server.rulesVersion = 5; })).toContain("I can’t check Shrimp, breaded");
    expect(shown()).toEqual([]);
    own({ "Shrimp, cooked": "allowed" }); await mealOf(DATE, "Shrimp, breaded");
    await undoNewSkip(async () => { server.rulesVersion = 5; }); expect(shown()).toEqual([]);
  });
});

describe("one card, one write", () => {
  it("JG-021: unsettled swap does not replay over edit; add runs once with full storage", async () => {
    const a = swap(DATE); await applied(a, STAMP); writeReceipt(h, a, "pending");
    for (const k of Object.keys(localStorage)) {
      if (k.includes(`coach-action:${a.actionId}`) && !k.endsWith(":receipt")) localStorage.removeItem(k);
    }
    resetApplyState(); expect(readReceipt(h, a)).toBe("pending");
    await mealOf(DATE, "My own soup"); await apply(a, STAMP); expect(shown()).toEqual(["My own soup 50"]);
    await resetFresh(); await mealOf(DATE, OATS); fullStorage("coach-action");
    const add = addBerries(); await applied(add, STAMP); resetApplyState(); await apply(add, STAMP);
    expect(shown()).toEqual([`${OATS} 50`, "Blueberries, raw 150"]);
  });
  it("JG-021: partial series does not replay; rolled-back series can retry", async () => {
    bars(); for (const d of [DATE, NEXT]) await mealOf(d, BAR);
    const a = swap(DATE, NEXT);
    server.onRules = () => {
      if (!shown(DATE)[0]?.startsWith(CHICKEN)) return;
      server.onRules = null; server.rulesVersion = 5; server.verdicts = { [BAR]: "unknown" };
    };
    const r = await apply(a, STAMP); server.verdicts = { [BAR]: "allowed" };
    expect(r).toMatchObject({ status: "failed", reason: expect.stringContaining(`These dates were not put back: ${DATE}.`) });
    expect([shown(DATE), shown(NEXT)]).toEqual([[`${CHICKEN} 150`], [`${BAR} 50`]]);
    await mealOf(DATE, "My own soup");
    expect(await apply(a, { ...STAMP, rulesVersion: 5 })).toEqual({ status: "failed", reason: MAYBE_DONE_REASON });
    expect([shown(DATE), shown(NEXT)]).toEqual([["My own soup 50"], [`${BAR} 50`]]);

    await resetFresh(); bars(); server.verdicts = { ...server.verdicts, [OATS]: "allowed" }; own({ [OATS]: "allowed" });
    for (const d of [DATE, NEXT]) await mealOf(d, OATS);
    const a2 = swap(DATE, NEXT);
    server.onRules = () => { if (shown(DATE)[0]?.startsWith(CHICKEN)) { server.onRules = null; server.rulesVersion = 5; } };
    expect(await apply(a2, STAMP)).toMatchObject({ status: "failed" });
    expect([shown(DATE), shown(NEXT)]).toEqual([[`${OATS} 50`], [`${OATS} 50`]]);
    await applied(a2, { ...STAMP, rulesVersion: 5 });
    expect([shown(DATE), shown(NEXT)]).toEqual([[`${CHICKEN} 150`], [`${CHICKEN} 150`]]);
  });
  it("keeps undone state under full storage, retries refused writes, and writes nothing with no receipt store", async () => {
    await mealOf(DATE, OATS); fullStorage("coach-");
    const add = addBerries(); await undo(add, await applied(add, STAMP));
    resetApplyState(); await apply(add, STAMP); expect(shown()).toEqual([`${OATS} 50`]);
    for (const [full, ver] of [[false, 4], [true, 5]] as const) {
      vi.restoreAllMocks(); await resetFresh(); server.rulesVersion = ver;
      noteRulesToken({ rulesVersion: ver, evidenceVersion: 9 }, TEST_USER);
      if (full) fullStorage("coach-");
      await mealOf(DATE, OATS); const a = addBerries();
      const release = ahead(); const first = apply(a, { ...STAMP, rulesVersion: ver });
      try {
        await vi.waitFor(async () => expect(await findReceipt(h, a)).toBe("pending"));
        server.rulesVersion = ver + 1;
      } finally { await release(); }
      expect(await first).toMatchObject({ status: "failed" }); expect(shown()).toEqual([`${OATS} 50`]);
      await applied(a, { ...STAMP, rulesVersion: ver + 1 });
      expect(shown()).toEqual([`${OATS} 50`, "Blueberries, raw 150"]);
    }
    vi.restoreAllMocks(); await resetFresh(); await mealOf(DATE, OATS); fullStorage("coach-");
    vi.spyOn(idb, "putMeta").mockRejectedValue(new Error("QuotaExceededError"));
    expect(await apply(addBerries(), STAMP)).toEqual({ status: "failed", reason: NO_RECEIPT_REASON });
    expect(shown()).toEqual([`${OATS} 50`]);
  });
  it.each(["set_slot_meal", "set_slot_item", "move_slot", "skip_slot", "restore_slot"])(
    "%s with pending receipt leaves meal alone", async (kind) => {
      const a = { ...swap(DATE), kind, item: chicken, time: "09:00" } as ReturnType<typeof act>;
      writeReceipt(h, a, "pending"); await mealOf(DATE, "My own soup");
      expect(await apply(a, STAMP)).toEqual({ status: "failed", reason: MAYBE_DONE_REASON });
      expect(shown()).toEqual(["My own soup 50"]);
    });
});

describe("the meals Dash can change", () => {
  it.each([["closed", stockedKitchen], ["open", openWorld]] as const)(
    "JG-022: add keeps generated meal lines (%s world)", async (_w, stock) => {
      stock(); const before = await onToday(h); expect(before.length).toBeGreaterThan(0);
      await applied(addBerries(), STAMP); expect(await onToday(h)).toEqual([...before, "Blueberries, raw"]);
    });
  it.fails("JG-022: a food added to an accepted recipe keeps the recipe", async () => {
    const rec = acceptedRecipe("Green bowl", "Spinach, raw");
    expect(await onToday(h, [rec])).toEqual(["Green bowl"]);
    await applied(addBerries(), STAMP); expect(await onToday(h, [rec])).toEqual(["Green bowl", "Blueberries, raw"]);
  });
  it("leaves accepted recipe or unavailable recipe check alone; allows retry after clear", async () => {
    stockedKitchen(); server.recipes = [acceptedRecipe("Green bowl", "Spinach, raw")]; const add = addBerries();
    expect(await apply(add, STAMP)).toMatchObject({ status: "failed", reason: expect.stringContaining("a recipe you planned") });
    server.recipes = "down";
    expect(await apply(add, STAMP)).toMatchObject({ status: "failed", reason: expect.stringContaining("nothing was saved") });
    expect(held()).toBeUndefined(); server.recipes = []; await applied(add, STAMP);
  });
  it("JG-022: preserves time-adjusted and adjacent-recipe-adjusted generated meal lines", async () => {
    stockedKitchen(); const usual = plate(await plateToday(h)); await editSlot({ planned: [], time: "20:00" });
    const before = plate(await plateToday(h)); expect(before).not.toEqual(usual);
    const add = addBerries(); const tok = await applied(add, STAMP);
    expect(shown()).toEqual([...before, "Blueberries, raw 150"]); expect(held()?.time).toBe("20:00");
    expect(await undoSays(add, tok)).toBe("undone"); expect(plate(await plateToday(h))).toEqual(before);
    expect(held()?.time).toBe("20:00");
    await resetFresh(); stockedKitchen(); const u2 = plate(await plateToday(h));
    const recs = [{ ...acceptedRecipe("Green bowl", "Spinach, raw"), slotId: "meal-2" as SlotId }];
    const b2 = plate(await plateToday(h, recs)); expect(b2).not.toEqual(u2);
    server.recipes = recs; await applied(addBerries(), STAMP); expect(shown()).toEqual([...b2, "Blueberries, raw 150"]);
  });
  it("JG-022: stalled recipe response frees date again", async () => {
    await mealOf(DATE, OATS); server.recipes = "stalled";
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    try {
      const add = apply(addBerries(), STAMP);
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/api/recipes/plan"), expect.anything()));
      const theirs = mealOf(DATE, "My own soup"); await vi.advanceTimersByTimeAsync(7_000);
      await vi.waitFor(() => expect(shown()).toEqual(["My own soup 50"]));
      await Promise.all([add, theirs]); expect(shown()).toEqual(["My own soup 50"]);
    } finally { vi.useRealTimers(); }
  });
  it("supports offline own removal, refuses offline generated add, and undoes generated edits in any order", async () => {
    await mealOf(DATE, OATS, BAR); vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    await applied(remBar(), null); expect(shown()).toEqual([`${OATS} 50`]);
    await resetFresh(); stockedKitchen(); server.onEligible = () => { throw new TypeError("offline"); };
    expect(await apply(addBerries(), STAMP)).toMatchObject({ status: "failed" }); expect(held()).toBeUndefined();
    await resetFresh(); stockedKitchen(); const before = await onToday(h);
    for (const a of [act("remove_slot_item", { name: before[0] }), addBerries(),
      act("set_slot_item", { name: before[0], grams: 40, foodRefId: "r", verdict: "allowed" })]) {
      const tok = await applied(a, STAMP); expect(held()?.followPlan).toBeUndefined();
      expect(await undoSays(a, tok)).toBe("undone"); expect(await onToday(h)).toEqual(before);
      expect(held()).toMatchObject({ followPlan: true });
    }
    const [a1, a2] = [addBerries(), act("add_slot_item", { item: chicken })];
    const [t1, t2] = [await applied(a1, STAMP), await applied(a2, STAMP)];
    expect(await undoSays(a1, t1)).toBe("undone"); expect(await onToday(h)).toEqual([...before, CHICKEN]);
    expect(await undoSays(a2, t2)).toBe("undone"); expect(await onToday(h)).toEqual(before);
  });
  it("adds to an own meal saved during eligible read, and JG-023 skips an added meal", async () => {
    stockedKitchen();
    server.onEligible = () => {
      server.onEligible = null; const s = loadStore();
      saveStore({ ...s, days: { ...s.days, [DATE]: { date: DATE, itemOverrides: {
        [SLOT]: { baseMealId: null, components: [line("My own soup")] } } } } });
    };
    await applied(addBerries(), STAMP); expect(shown()).toEqual(["My own soup 50", "Blueberries, raw 150"]);
    const s = loadStore(); const slot = nextMealSlot(s, DATE, targetDayType(DATE, undefined, s.settings)) as SlotId;
    await saveItemOverride(DATE, slot, restoreAddedMeal(undefined, "20:30"));
    await saveMealEdit(DATE, slot, null, { planned: [], components: [line(OATS)] });
    expect(await apply(act("skip_slot", { slot }), STAMP)).toMatchObject({ status: "applied" });
    expect(held(DATE, slot)).toMatchObject({ added: true, cleared: true });
  });
});

describe("a later day on meals the plan makes", () => {
  const times = async () => resolveDay(loadStore(), DATE, 0, await loadEligibleLocalFoodIds(h, loadStore().foods)).slots.map((r) => r.time);
  const shift = (minutes = 30) => act("shift_schedule", { slot: undefined, minutes, scope: "all" });
  it.each([["closed", stockedKitchen], ["open", openWorld]] as const)(
    "shifts generated meals and undoes them (%s world)", async (_w, stock) => {
      stock(); const [foods, before] = [await onToday(h), await times()]; expect(foods.length).toBeGreaterThan(0);
      const a = shift(); const tok = await applied(a, null);
      expect(await times()).toEqual(before.map((t) => shiftTime(t, 30)));
      expect(held()).toMatchObject({ followPlan: true }); expect(await onToday(h)).toEqual(foods);
      expect(await undoSays(a, tok)).toBe("undone"); expect(await times()).toEqual(before); expect(held()).toBeUndefined();
    });
  it("says so and writes nothing when no meal is left to move", async () => {
    for (const { slot } of resolveDay(loadStore(), DATE).slots) {
      await saveItemOverride(DATE, slot, { baseMealId: null, components: [], removed: true });
    }
    const before = JSON.stringify(loadStore().days[DATE]);
    expect(await apply(shift(), null)).toMatchObject({ status: "failed", reason: expect.stringContaining("nothing changed") });
    expect(JSON.stringify(loadStore().days[DATE])).toBe(before);
  });
});

describe("an edit made after the action survives its Undo", () => {
  const shAct = () => act("shift_schedule", { slot: undefined, minutes: 30, scope: "all" });
  const mvAct = () => act("move_slot", { time: "09:00" });
  it("JG-024: preserves later time/title/foods and older move tokens across move and shift Undo", async () => {
    await mealOf(DATE, OATS); let [a, tok] = [mvAct(), null as unknown as UndoToken]; tok = await applied(a, null);
    await editSlot({ planned: [], time: "10:30" }); await undoSays(a, tok); expect(held()?.time).toBe("10:30");

    await resetFresh(); await mealOf(DATE, OATS); a = shAct(); tok = await applied(a, null);
    await editSlot({ components: null, planned: [], title: null }); await editSlot({ planned: [], title: "Brunch" });
    await undo(a, tok); expect(held()).toMatchObject({ title: "Brunch" });

    await resetFresh(); await mealOf(DATE, OATS); a = mvAct();
    const { time: _t, ...older } = await applied(a, null) as Extract<UndoToken, { kind: "move_slot" }>; void _t;
    expect(await undoSays(a, older as UndoToken)).toBe("undone");
    expect(held()?.time).toBeUndefined(); expect(shown()).toEqual([`${OATS} 50`]);

    await resetFresh(); await mealOf(DATE, OATS); a = mvAct(); tok = await applied(a, null);
    await editSlot({ planned: [], components: [line("My own soup")] });
    expect(await undoSays(a, tok)).toBe("undone");
    expect(held()?.time).toBeUndefined(); expect(shown()).toEqual(["My own soup 50"]);

    await resetFresh(); await mealOf(DATE, OATS); a = shAct(); tok = await applied(a, null);
    await editSlot({ planned: [], time: "10:40" });
    expect(await undoSays(a, tok)).toContain("got another time since");
    expect(held()?.time).toBe("10:40"); expect(held(DATE, "meal-2" as SlotId)).toBeUndefined();
  });
  it.fails("JG-024: an older swap's Undo keeps a name given to the meal since", async () => {
    await mealOf(DATE, OATS); const a = swap(DATE);
    const tok = structuredClone(await applied(a, STAMP)) as Extract<UndoToken, { kind: "set_slot_meal" }>;
    if (!("dates" in tok)) throw new Error("not a series token");
    for (const row of tok.dates as { mutationId?: unknown; title?: unknown }[]) { delete row.mutationId; delete row.title; }
    await editSlot({ planned: [], title: "Sunday chicken" }); await undoSays(a, tok);
    expect(held()).toMatchObject({ title: "Sunday chicken" });
  });
  it("JG-024: handles removed-line Undo across replacement, resize, skip, plan reset, and empty meal", async () => {
    own({ [OATS]: "allowed", [BAR]: "allowed" }); await mealOf(DATE, OATS, BAR);
    let rem = remBar(); let tok = await applied(rem, STAMP);
    await mealOf(DATE, "Salmon, cooked", "White rice, cooked"); await undoSays(rem, tok);
    expect(shown()).toEqual(["Salmon, cooked 50", "White rice, cooked 50"]);
    await mealOf(DATE, OATS, BAR); rem = remBar(); tok = await applied(rem, STAMP);
    await meal(DATE, line(OATS, 80), line("Salmon, cooked"));
    expect(await undoSays(rem, tok)).toBe("undone"); expect(shown()).toEqual([`${OATS} 80`, `${BAR} 50`, "Salmon, cooked 50"]);
    for (const change of [() => meal(DATE, line(OATS, 80), line(BAR)),
      () => saveItemOverride(DATE, SLOT, { baseMealId: null, components: [line(OATS)], removed: true }),
      () => editSlot({ planned: [line(OATS)], components: null })]) {
      await mealOf(DATE, OATS, BAR); rem = remBar(); tok = await applied(rem, STAMP);
      await change(); const before = held();
      expect(await undoSays(rem, tok)).toMatch(/has changed since Peanut bar was removed|No Meal 1 was found/);
      expect(held()).toEqual(before);
    }
    for (const next of [false, true]) {
      await mealOf(DATE, BAR); rem = remBar(); tok = await applied(rem, STAMP);
      if (next) await mealOf(DATE, "Salmon, cooked");
      await undoSays(rem, tok); expect(shown()).toEqual(next ? ["Salmon, cooked 50"] : [`${BAR} 50`]);
    }
  });
  describe("two lines of one meal, both removed", () => {
    const both = async () => {
      own({ [OATS]: "allowed", [BAR]: "allowed" }); await mealOf(DATE, OATS, BAR);
      const cards = [act("remove_slot_item", { name: OATS }), remBar()];
      const tokens = [await applied(cards[0], STAMP), await applied(cards[1], STAMP)];
      expect(shown()).toEqual([]); return (i: number) => undoSays(cards[i], tokens[i]);
    };
    it.each([[0, 1], [1, 0]])("JG-024: each comes back, card %i first", async (first, second) => {
      const undoCard = await both();
      expect(await undoCard(first)).toBe("undone"); expect(shown()).toEqual([[`${OATS} 50`, `${BAR} 50`][first]]);
      expect(await undoCard(second)).toBe("undone"); expect(shown().sort()).toEqual([`${OATS} 50`, `${BAR} 50`]);
    });
    it("JG-024: rejects replaced meal even once empty, and leaves emptied meal alone if storage full", async () => {
      const undoCard = await both(); await mealOf(DATE, "Salmon, cooked");
      for (const i of [0, 1]) expect(await undoCard(i)).toMatch(/has changed since/);
      expect(shown()).toEqual(["Salmon, cooked 50"]);
      await applied(act("remove_slot_item", { name: "Salmon, cooked" }), STAMP);
      for (const i of [0, 1]) expect(await undoCard(i)).toMatch(/has changed since/); expect(shown()).toEqual([]);
      await resetFresh(); fullStorage("coach-line"); const undoFull = await both();
      expect(await undoFull(0)).toMatch(/has changed since/); expect(await undoFull(1)).toBe("undone");
      expect(shown()).toEqual([`${BAR} 50`]);
    });
  });
});
