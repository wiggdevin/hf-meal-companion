// @vitest-environment jsdom
/** "I ate lunch": the coach marks the planned meal that Today shows, in the way that Today marks it, and Undo takes the mark off. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { applyCoachAction, OTHER_ACCOUNT_REASON, resetApplyState, undoCoachAction } from "@/lib/coach/apply-client";
import { undoMarkEaten } from "@/lib/coach/apply-eaten";
import { USED_BEFORE } from "@/lib/coach/apply-shared";
import { readShownDay, seenMeal } from "@/lib/coach/shown-day-client";
import { bindAccount } from "@/lib/device/account";
import { saveEatenSlot, saveItemOverride } from "@/lib/plan-day-client";
import { EATEN_LOGGED_NAME } from "@/lib/plan/eaten-estimate";
import { resolveDay } from "@/lib/resolve";
import { __resetStoreCache, getDay, loadStore, saveStore, updateDay } from "@/lib/store";
import { todayResolveInputs } from "@/lib/today/resolve-inputs";
import { deferredKey } from "@/lib/log/deferred-store";
import { allOps, putMeta, putRow } from "@/lib/sync/idb";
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
const FOODS = [F.eggs, F.yogurt, F.oats, F.toast, F.tuna, F.banana, F.rice, F.broccoli, F.oliveOil];
const EATEN = `${DATE}T12:30:00.000Z`, OWN = { baseMealId: null, title: "Tuna toast", components: [{ name: "Tuna", role: "protein" as const, qty: 150, unit: "g" as const, macros: { kcal: 180, protein: 38, carbs: 0, fat: 2 } }] };
let h: ReturnType<typeof bindAccount>, eligible: Set<string>;
/** Today's own way to work out the day, so that the coach and Today cannot differ. */
const today = (date = DATE) => resolveDay(...todayResolveInputs(loadStore(), date, { eligibleFoodIds: eligible, accepted: { date, rows: [] }, recipeAccessEnabled: true, ruleReviewReady: true }).args);
const meal = (slot: SlotId = LUNCH, date = DATE) => today(date).slots.find((s) => s.slot === slot)!;
const plate = (slot?: SlotId, date?: string) => { const { meal: m, components, macros } = meal(slot, date); return { name: m!.name, lines: components.map((c) => `${c.qty} ${c.unit} ${c.name}`), kcal: Math.round(macros.kcal) }; };
const action = (kind: "mark_eaten" | "mark_not_eaten", over: object = {}) => ({ actionId: crypto.randomUUID(), kind, date: DATE, slot: LUNCH, flagged: [], ...over }) as CoachAction;
const run = (a: CoachAction, owner = A, messageId?: string) => applyCoachAction(a, { owner, rules: STAMP, tz: "UTC", ...(messageId ? { messageId } : {}) });
const takeBack = (a: CoachAction, done: Awaited<ReturnType<typeof run>>) => undoCoachAction(a.actionId, done.status === "applied" ? done.token ?? null : null, { owner: A });
const refused = (reason: string) => ({ status: "failed", reason: expect.stringContaining(reason) });
const day = (over: Partial<StoredDay>) => updateDay(DATE, over);
beforeEach(async () => {
  localStorage.clear(); __resetStoreCache(); resetApplyState(); h = await resetTestAccount(A); globalThis.indexedDB = new IDBFactory(); saveStore(makeReadyStore(FOODS)); eligible = new Set(FOODS.map((f) => f.id));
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
  it("marks the meals that they saw, though the app picks the open ones again after each mark", async () => {
    let moved = 0;
    for (let d = 1; d <= 14; d += 1) {
      const date = `2026-11-${String(d).padStart(2, "0")}`, answer = `m-${d}`, [two, three] = [plate(LUNCH, date), plate("meal-3", date)];
      await run(action("mark_eaten", { date, slot: "meal-1" }), A, answer); if (plate(LUNCH, date).name !== two.name || plate("meal-3", date).name !== three.name) moved += 1;
      expect(await run(action("mark_eaten", { date }), A, answer), date).toMatchObject({ notices: [`${two.name}, ${two.kcal} kcal.`] }); await run(action("mark_eaten", { date, slot: "meal-3" }), A, answer);
      expect([plate(LUNCH, date), plate("meal-3", date)], date).toEqual([two, three]);
    }
    expect(moved, "days on which another meal was picked").toBeGreaterThan(3);
  });
  it("marks the meal that the coach saw with the message, also after other food was logged", async () => {
    const shown = (await readShownDay(h, DATE))!.slots.find((s) => s.slot === LUNCH)!, before = plate(), was = { title: shown.title, kcal: shown.macros[0] }; expect(was).toEqual({ title: before.name, kcal: before.kcal });
    day({ extras: [{ id: "e1", foodId: "x", name: "Banana", portionLabel: "1", qty: 1, macros: { kcal: 700, protein: 8, carbs: 150, fat: 3 }, at: EATEN, slot: "snack" } as LoggedFood] }); expect(plate()).not.toEqual(before);
    expect(await run(action("mark_eaten", { was }))).toMatchObject({ status: "applied" }); expect(plate()).toEqual(before);
  });
  it("still knows the meals of an answer when they wrote again before its marks were made", async () => {
    await readShownDay(h, DATE); const before = plate(), was = { title: before.name, kcal: before.kcal }; await run(action("mark_eaten", { slot: "meal-1" }), A, "m-30"); expect(plate()).not.toEqual(before);
    await readShownDay(h, DATE); await run(action("mark_eaten", { was }), A, "m-30"); expect(plate()).toEqual(before);
  });
  it("marks no other meal in a later try", async () => {
    const before = plate(), a = action("mark_eaten", { was: { title: before.name, kcal: before.kcal } }); await readShownDay(h, DATE); mocks.eligible.mockRejectedValueOnce(new Error("offline")); expect(await run(a, A, "m-1")).toMatchObject(refused("I could not read your plan just now"));
    await saveItemOverride(DATE, LUNCH, OWN as never); expect(await run(a, A, "m-1")).toEqual({ status: "failed", reason: `Meal 2 was ${before.name} (${before.kcal} kcal) when you told me, and it is Tuna toast (180 kcal) now. If you ate it, mark it on Today.` }); expect(meal().eaten).toBe(false);
    await saveItemOverride(DATE, LUNCH, null as never); expect(await run(a, A, "m-1")).toMatchObject({ status: "applied" });
  });
  it("keeps the days of an answer apart, and marks nothing that differs from what they saw", async () => {
    const many = Object.values(F), set = new Set(many.map((f) => f.id)); saveStore(makeReadyStore(many)); eligible = set; const dates = ["2026-11-01", "2026-11-03"], before = dates.map((d) => plate(LUNCH, d)); expect(before[0]).not.toEqual(before[1]); for (const slot of ["meal-1", LUNCH]) for (const date of dates) expect(await run(action("mark_eaten", { date, slot }), A, "m-9")).toMatchObject({ status: "applied" }); expect(dates.map((d) => plate(LUNCH, d))).toEqual(before);
    const date = "2026-10-08", { name, kcal } = plate(LUNCH, date); for (const was of [{ title: name, kcal: kcal + 1 }, { title: "Eggs", kcal }]) expect(await run(action("mark_eaten", { date, was }))).toMatchObject(refused("when you told me")); expect(await run(action("mark_eaten", { date, was: { title: name, kcal } })), "with nothing kept of that message").toMatchObject({ status: "applied" });
  });
  it("keeps what one account saw from the next", async () => {
    await readShownDay(h, DATE); expect(seenMeal(h, DATE, LUNCH, null)?.meal?.name).toBe(plate().name); expect(seenMeal(await resetTestAccount(B), DATE, LUNCH, null)).toBeUndefined();
  });
  it("marks nothing in a later try when it cannot tell any more which meal it was", async () => {
    const a = action("mark_eaten"); mocks.eligible.mockRejectedValueOnce(new Error("offline")); await run(a, A, "m-20"); await saveItemOverride(DATE, LUNCH, OWN as never);
    expect(await run(a, A, "m-20")).toEqual({ status: "failed", reason: "I cannot tell any more which meal you had for Meal 2. If it was Tuna toast (180 kcal), mark it on Today." }); expect(meal().eaten).toBe(false);
    const b = action("mark_eaten", { slot: "meal-3" }), food = { id: "e1", foodId: "x", name: "Burger", portionLabel: "1", qty: 1, macros: OWN.components[0].macros, at: EATEN, slot: "meal-3" } as LoggedFood; day({ extras: [food] }); await run(b, A, "m-21"); day({ extras: [] });
    expect(await run(b, A, "m-21"), "the meal of the first try is known").toMatchObject({ status: "applied" });
    await run(b, A, "m-21"); const off = action("mark_not_eaten", { slot: "meal-3" }); mocks.eligible.mockRejectedValueOnce(new Error("offline")); await run(off, A, "m-22"); expect(await run(off, A, "m-22"), "a mark can come off at any time").toMatchObject({ status: "applied" });
  });
  it("saves the portions that they saw when the new ones have the same name and calories", async () => {
    const many = Object.values(F); saveStore(makeReadyStore(many)); eligible = new Set(many.map((f) => f.id)); let twins = 0;
    for (let d = 1; d <= 28; d += 1) {
      const date = `2026-11-${String(d).padStart(2, "0")}`; await readShownDay(h, date); const before = plate(LUNCH, date); await run(action("mark_eaten", { date, slot: "meal-1" }), A, `t-${d}`); const now = plate(LUNCH, date);
      if (now.name === before.name && now.kcal === before.kcal && String(now.lines) !== String(before.lines)) twins += 1; expect(await run(action("mark_eaten", { date, was: { title: before.name, kcal: before.kcal } }), A, `t-${d}`)).toMatchObject({ status: "applied" }); expect(plate(LUNCH, date), date).toEqual(before);
    }
    expect(twins, "days with such a meal").toBeGreaterThan(0);
  });
  it("uses the meals of an answer for that answer alone", async () => {
    const date = "2026-10-03", before = plate(LUNCH, date); await run(action("mark_eaten", { date, slot: "meal-1" }), A, "m-1"); const now = plate(LUNCH, date); expect(now).not.toEqual(before); await run(action("mark_eaten", { date }), A, "m-2"); expect(plate(LUNCH, date)).toEqual(now);
    const other = "2026-11-20"; await run(action("mark_eaten", { date: other, slot: "meal-1" }), A, "m-3"); await saveItemOverride(other, LUNCH, OWN as never); expect(await run(action("mark_eaten", { date: other }), A, "m-3"), "a meal that they made since").toMatchObject({ notices: ["Tuna toast, 180 kcal."] });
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
  it("does not count a meal twice in Undo when other food was logged for it since", async () => {
    const food = (id: string, name: string) => ({ id, foodId: "x", name, portionLabel: "1", qty: 1, macros: OWN.components[0].macros, at: EATEN, slot: LUNCH }) as LoggedFood; await run(action("mark_eaten")); day({ extras: [food("e1", "Banana")] });
    const a = action("mark_not_eaten"), done = await run(a); day({ extras: [food("e1", "Banana"), food("e2", "Burger")] }); await expect(takeBack(a, done)).rejects.toThrow("Your log has Burger for Meal 2 now, so Undo left it alone."); expect(meal().eaten).toBe(false);
    day({ extras: [food("e1", "Banana"), { ...food("e3", "Tea"), slot: "snack" }] }); await takeBack(a, done); expect(meal().eaten).toBe(true);
    const date = "2026-10-09", on = action("mark_eaten", { date }), marked = await run(on); updateDay(date, { extras: [food("e4", "Burger")] }); await takeBack(on, marked); expect(meal(LUNCH, date).eaten, "taking a mark off counts nothing twice").toBe(false);
  });
  it("does not take off a mark that was made after its own", async () => {
    const a = action("mark_eaten"), done = await run(a); await saveEatenSlot(DATE, LUNCH, null, new Date().toISOString()); await saveEatenSlot(DATE, LUNCH, EATEN, new Date(Date.now() + 5).toISOString());
    await expect(takeBack(a, done)).rejects.toThrow("has changed since"); expect(meal().eaten).toBe(true);
  });
});

describe("a meal that it leaves alone", () => {
  const nothing = async (a: CoachAction, reason: string) => { const was = JSON.stringify(getDay(DATE) ?? null), ops = (await allOps(h)).length; expect(await run(a)).toMatchObject(refused(reason)); expect(JSON.stringify(getDay(DATE) ?? null)).toBe(was); expect(await allOps(h)).toHaveLength(ops); };
  it("says that there is no meal, or no mark, to change", async () => {
    await saveItemOverride(DATE, "meal-1", { baseMealId: null, components: [], cleared: true } as never); await nothing(action("mark_eaten", { slot: "meal-1" }), "No meal is planned for Meal 1"); await nothing(action("mark_eaten", { slot: "meal-5" }), "No meal is planned for Meal 5"); 
  });
  it("is done when the meal is as they asked already, with no Undo of a mark that it did not make", async () => {
    expect(await run(action("mark_not_eaten"))).toEqual({ status: "applied", notices: ["Meal 2 was not marked as eaten."] }); day({ eaten: { [LUNCH]: EATEN } }); expect(await run(action("mark_eaten"))).toEqual({ status: "applied", notices: ["Meal 2 was marked as eaten already."] }); expect(getDay(DATE)!.eaten![LUNCH]).toBe(EATEN);
  });
  it("leaves a meal with a mark of the food rules to Today", async () => {
    await saveItemOverride(DATE, LUNCH, { ...OWN, components: [{ ...OWN.components[0], name: F.tuna.name, foodKey: "food:tuna" }] } as never); const store = loadStore(); saveStore({ ...store, foods: { ...store.foods, [F.tuna.id]: { ...F.tuna, status: "avoid" } } });
    await nothing(action("mark_eaten"), "Meal 2 has a mark from your food rules.");
  });
  it("does not count a meal twice when the log has it", async () => {
    day({ extras: [{ id: "e1", foodId: "x", name: "Burger", portionLabel: "1", qty: 1, macros: OWN.components[0].macros, at: EATEN, slot: LUNCH } as LoggedFood] });
    await nothing(action("mark_eaten"), "Your log has Burger for Meal 2 already."); expect(await run(action("mark_eaten", { slot: "meal-3" })), "another meal").toMatchObject({ status: "applied" });
  });
  it.each([
    ["was sent just now", (id: string, slot: SlotId) => putRow(h, "log_entries", id, { id, slot })],
    ["still waits for the network", (id: string, slot: SlotId) => putMeta(h, deferredKey(id), { entryId: id, slot })],
  ])("knows the meal of a log that %s, though its card has no slot yet", async (_name, keep) => {
    const card = (id: string, name: string) => ({ id, foodId: "catalog:1", name, portionLabel: "1", qty: 1, macros: OWN.components[0].macros, at: EATEN }) as LoggedFood; day({ extras: [card("e1", "Burger")] }); await keep("e1", LUNCH);
    await nothing(action("mark_eaten"), "Your log has Burger for Meal 2 already."); expect(await run(action("mark_eaten", { slot: "meal-3" })), "another meal").toMatchObject({ status: "applied" });
    await saveEatenSlot(DATE, LUNCH, EATEN, EATEN); const off = action("mark_not_eaten"), done = await run(off); day({ extras: [{ ...card("e1", "Burger"), slot: LUNCH }] }); await takeBack(off, done); expect(meal().eaten, "the same log, with its slot now").toBe(true);
    const again = action("mark_not_eaten"), taken = await run(again); day({ extras: [{ ...card("e1", "Burger"), slot: LUNCH }, card("e2", "Tea")] }); await keep("e2", LUNCH);
    await expect(takeBack(again, taken)).rejects.toThrow("Your log has Tea for Meal 2 now, so Undo left it alone."); expect(meal().eaten).toBe(false);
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
