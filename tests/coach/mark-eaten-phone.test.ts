// @vitest-environment jsdom
/** "I ate lunch": the coach marks the planned meal that Today shows, in the way that Today marks it, and Undo takes the mark off. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { applyCoachAction, OTHER_ACCOUNT_REASON, resetApplyState, undoCoachAction } from "@/lib/coach/apply-client";
import { undoMarkEaten } from "@/lib/coach/apply-eaten";
import { USED_BEFORE } from "@/lib/coach/apply-shared";
import { bindAccount } from "@/lib/device/account";
import { saveEatenSlot, saveItemOverride } from "@/lib/plan-day-client";
import { EATEN_LOGGED_NAME } from "@/lib/plan/eaten-estimate";
import { resolveDay } from "@/lib/resolve";
import { __resetStoreCache, getDay, loadStore, saveStore, updateDay } from "@/lib/store";
import { todayResolveInputs } from "@/lib/today/resolve-inputs";
import { allOps } from "@/lib/sync/idb";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import type { LoggedFood, SlotId, StoredDay } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { F } from "@/tests/helpers/meal-foods";
import { makeReadyStore } from "@/tests/today/_fixtures";
import { STAMP } from "./fixtures/rules-stamp";

const mocks = vi.hoisted(() => ({ eligible: vi.fn(), recipes: vi.fn() }));
vi.mock("@/lib/foods/eligible-client", () => ({ loadEligibleLocalFoodIds: mocks.eligible }));
vi.mock("@/lib/recipes/accepted-client", () => ({ loadAcceptedRecipeSelections: mocks.recipes }));
vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/coach/undo-client", async (o) => ({ ...(await o<object>()), startRecording: vi.fn() }));

const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"], DATE = "2026-12-13", LUNCH = "meal-2" as const;
const FOODS = [F.eggs, F.yogurt, F.oats, F.toast, F.tuna, F.banana, F.rice, F.broccoli, F.oliveOil], eligible = new Set(FOODS.map((f) => f.id));
const EATEN = `${DATE}T12:30:00.000Z`, OWN = { baseMealId: null, title: "Tuna toast", components: [{ name: "Tuna", role: "protein" as const, qty: 150, unit: "g" as const, macros: { kcal: 180, protein: 38, carbs: 0, fat: 2 } }] };
let h: ReturnType<typeof bindAccount>;
/** Today's own way to work out the day, so that the coach and Today cannot differ. */
const today = (date = DATE) => resolveDay(...todayResolveInputs(loadStore(), date, { eligibleFoodIds: eligible, accepted: { date, rows: [] }, recipeAccessEnabled: true, ruleReviewReady: true }).args);
const meal = (slot: SlotId = LUNCH, date = DATE) => today(date).slots.find((s) => s.slot === slot)!;
const plate = (slot?: SlotId) => { const { meal: m, components, macros } = meal(slot); return { name: m!.name, lines: components.map((c) => `${c.qty} ${c.unit} ${c.name}`), kcal: Math.round(macros.kcal) }; };
const action = (kind: "mark_eaten" | "mark_not_eaten", over: object = {}) => ({ actionId: crypto.randomUUID(), kind, date: DATE, slot: LUNCH, flagged: [], ...over }) as CoachAction;
const run = (a: CoachAction, owner = A) => applyCoachAction(a, { owner, rules: STAMP, tz: "UTC" });
const takeBack = (a: CoachAction, done: Awaited<ReturnType<typeof run>>) => undoCoachAction(a.actionId, done.status === "applied" ? done.token ?? null : null, { owner: A });
const refused = (reason: string) => ({ status: "failed", reason: expect.stringContaining(reason) });
const day = (over: Partial<StoredDay>) => updateDay(DATE, over);
beforeEach(async () => {
  localStorage.clear(); __resetStoreCache(); resetApplyState(); h = await resetTestAccount(A); saveStore(makeReadyStore(FOODS));
  for (const m of [mocks.eligible, mocks.recipes]) m.mockReset(); mocks.eligible.mockImplementation(async () => eligible); mocks.recipes.mockResolvedValue([]);
});

describe("I ate lunch", () => {
  it("marks the meal that Today shows, keeps it as it was, and Undo gives the plan back", async () => {
    const before = plate(), a = action("mark_eaten"), done = await run(a); expect(before.lines.length).toBeGreaterThan(1);
    expect(done).toMatchObject({ status: "applied", notices: [`${before.name}, ${before.kcal} kcal.`] }); expect(meal().eaten).toBe(true); expect(plate()).toEqual(before);
    expect(today().consumed.kcal).toBeCloseTo(meal().macros.kcal, 5); expect((await allOps(h)).at(-1)).toMatchObject({ entity: "plan_days", entity_id: DATE, payload: { eaten_slots: { [LUNCH]: { eaten_at: getDay(DATE)!.eaten![LUNCH] } } } });
    saveStore({ ...loadStore(), foods: { [F.eggs.id]: { ...F.eggs } } }); expect(plate(), "a later change of the foods").toEqual(before);
    expect(await run(a), "the same card again").toMatchObject({ status: "applied" }); expect(getDay(DATE)!.eaten![LUNCH]).toBeTruthy();
    await takeBack(a, done); expect(getDay(DATE)?.eaten?.[LUNCH]).toBeUndefined(); expect(getDay(DATE)?.itemOverrides?.[LUNCH]).toBeUndefined(); expect(today().consumed.kcal).toBe(0);
  });
  it("marks only that meal, each with an Undo of its own", async () => {
    const [one, two] = [action("mark_eaten", { slot: "meal-1" }), action("mark_eaten")], [first] = [await run(one), await run(two)];
    await takeBack(one, first); expect([meal("meal-1").eaten, meal().eaten, meal("meal-3").eaten]).toEqual([false, true, false]);
  });
  it("keeps a meal that the person made, with the mark and without it", async () => {
    await saveItemOverride(DATE, LUNCH, OWN as never); const a = action("mark_eaten"), done = await run(a); expect(done).toMatchObject({ notices: ["Tuna toast, 180 kcal."] });
    expect(meal()).toMatchObject({ eaten: true, meal: { name: "Tuna toast" } }); await takeBack(a, done); expect(meal()).toMatchObject({ eaten: false, meal: { name: "Tuna toast" } });
  });
  it("takes the mark off, and Undo puts the same meal back with its time", async () => {
    const before = plate(); await run(action("mark_eaten")); const at = getDay(DATE)!.eaten![LUNCH], a = action("mark_not_eaten"), done = await run(a);
    expect(done).toMatchObject({ status: "applied", notices: [`${before.name}, ${before.kcal} kcal.`] }); expect(meal().eaten).toBe(false);
    saveStore({ ...loadStore(), foods: { [F.eggs.id]: { ...F.eggs } } }); await takeBack(a, done); expect(plate()).toEqual(before); expect(Date.parse(getDay(DATE)!.eaten![LUNCH]!)).toBe(Date.parse(at!));
  });
  it("leaves it alone in Undo when it changed since", async () => {
    const a = action("mark_eaten"), done = await run(a); await saveEatenSlot(DATE, LUNCH, null, new Date().toISOString()); await expect(takeBack(a, done), "off already").resolves.toEqual({ already: true });
    await saveEatenSlot(DATE, LUNCH, EATEN, EATEN); await run(action("mark_eaten", { slot: "meal-1" })); expect(getDay(DATE)!.eaten![LUNCH]).toBe(EATEN);
    const off = action("mark_not_eaten"), gone = await run(off); await saveItemOverride(DATE, LUNCH, OWN as never);
    await expect(takeBack(off, gone), "another meal since").rejects.toThrow("Meal 2 has changed since"); expect(meal()).toMatchObject({ eaten: false, meal: { name: "Tuna toast" } });
    await saveEatenSlot(DATE, LUNCH, EATEN, EATEN); const again = action("mark_not_eaten"), taken = await run(again), later = `${DATE}T13:15:00.000Z`; await saveEatenSlot(DATE, LUNCH, later, new Date(Date.now() + 5).toISOString());
    await expect(takeBack(again, taken), "marked again since").rejects.toThrow("Meal 2 has changed since"); expect(getDay(DATE)!.eaten![LUNCH]).toBe(later);
  });
  it("does not take off a mark that was made after its own", async () => {
    const a = action("mark_eaten"), done = await run(a); await saveEatenSlot(DATE, LUNCH, null, new Date().toISOString()); await saveEatenSlot(DATE, LUNCH, EATEN, new Date(Date.now() + 5).toISOString());
    await expect(takeBack(a, done)).rejects.toThrow("has changed since"); expect(meal().eaten).toBe(true);
  });
});

describe("a meal that it leaves alone", () => {
  const nothing = async (a: CoachAction, reason: string) => { const was = JSON.stringify(getDay(DATE) ?? null), ops = (await allOps(h)).length; expect(await run(a)).toMatchObject(refused(reason)); expect(JSON.stringify(getDay(DATE) ?? null)).toBe(was); expect(await allOps(h)).toHaveLength(ops); };
  it("says that there is no meal, or no mark, to change", async () => {
    await saveItemOverride(DATE, "meal-1", { baseMealId: null, components: [], cleared: true } as never); await nothing(action("mark_eaten", { slot: "meal-1" }), "No meal is planned for Meal 1"); await nothing(action("mark_eaten", { slot: "meal-5" }), "No meal is planned for Meal 5"); await nothing(action("mark_not_eaten"), "Meal 2 is not marked as eaten.");
    day({ eaten: { [LUNCH]: EATEN } }); await nothing(action("mark_eaten"), "Meal 2 is marked as eaten already.");
  });
  it("leaves a meal with a mark of the food rules to Today", async () => {
    await saveItemOverride(DATE, LUNCH, { ...OWN, components: [{ ...OWN.components[0], name: F.tuna.name, foodKey: "food:tuna" }] } as never); const store = loadStore(); saveStore({ ...store, foods: { ...store.foods, [F.tuna.id]: { ...F.tuna, status: "avoid" } } });
    await nothing(action("mark_eaten"), "Meal 2 has a mark from your food rules.");
  });
  it("does not count a meal twice when the log has it", async () => {
    day({ extras: [{ id: "e1", foodId: "x", name: "Burger", portionLabel: "1", qty: 1, macros: OWN.components[0].macros, at: EATEN, slot: LUNCH } as LoggedFood] });
    await nothing(action("mark_eaten"), "Your log has Burger for Meal 2 already."); expect(await run(action("mark_eaten", { slot: "meal-3" })), "another meal").toMatchObject({ status: "applied" });
  });
  it("does not take the mark off a meal that counts from the log", async () => {
    day({ eaten: { [LUNCH]: EATEN }, itemOverrides: { [LUNCH]: { baseMealId: null, components: [], title: EATEN_LOGGED_NAME } } }); await nothing(action("mark_not_eaten"), "Meal 2 counts from what you logged");
    day({ itemOverrides: {}, consumedSlots: { [LUNCH]: { baseMealId: "recipe:r", components: OWN.components, macros: OWN.components[0].macros, title: "Bowl" } as never } }); await nothing(action("mark_not_eaten"), "Meal 2 counts from what you logged");
  });
  it("leaves a planned recipe to Today, where the servings are asked", async () => {
    const recipe = { id: "s1", localDate: DATE, slotId: LUNCH, recipeId: "r", recipeRevisionId: "v1", recipeName: "Rice bowl", servingFraction: 1, evidenceIssues: [], planRevision: 1, exactFitAvailable: true, approximateFitAvailable: true,
      ingredientSnapshot: [], nutritionSnapshot: { kcal: { value: 500 }, protein: { value: 30 }, carbs: { value: 60 }, fat: { value: 12 } } } as unknown as AcceptedRecipeSelection;
    mocks.recipes.mockResolvedValue([recipe]); await nothing(action("mark_eaten"), "Meal 2 is a recipe that you planned."); expect(await run(action("mark_eaten", { slot: "meal-1" }))).toMatchObject({ status: "applied" });
  });
  it("does not guess when the food rules or the recipes cannot be read", async () => {
    mocks.eligible.mockRejectedValueOnce(new Error("offline")); await nothing(action("mark_eaten"), "I could not read your plan just now"); mocks.recipes.mockRejectedValueOnce(new Error("down")); await nothing(action("mark_eaten"), "I could not read your plan just now");
    mocks.recipes.mockRejectedValueOnce(new Error("off", { cause: 404 })); expect(await run(action("mark_eaten")), "recipes are off for this account").toMatchObject({ status: "applied" });
  });
  it("writes nothing for another account, and nothing twice when the mark is gone from this phone", async () => {
    expect(await run(action("mark_eaten"), B)).toMatchObject({ status: "failed", reason: OTHER_ACCOUNT_REASON }); expect(getDay(DATE)).toBeUndefined();
    mocks.eligible.mockImplementationOnce(async () => { await resetTestAccount(B); return eligible; }); expect(await run(action("mark_eaten")), "the account changed while the plan was read").toMatchObject({ status: "failed" }); expect([getDay(DATE), await allOps(bindAccount(B))]).toEqual([undefined, []]);
    const stale = h; await expect(undoMarkEaten({ kind: "mark_eaten", date: DATE, slot: LUNCH, eatenAt: EATEN, left: "null" }, stale)).rejects.toThrow(); h = await resetTestAccount(A); saveStore(makeReadyStore(FOODS));
    const a = action("mark_eaten"); await run(a); await saveEatenSlot(DATE, LUNCH, null, new Date().toISOString()); resetApplyState();
    for (const key of Object.keys(localStorage)) if (key.includes("coach-action") && !key.endsWith(":receipt")) localStorage.removeItem(key);
    expect(await run(a)).toMatchObject({ notices: [USED_BEFORE] }); expect(meal().eaten).toBe(false);
  });
});
