// @vitest-environment jsdom
/** "I want 5 meals a day": the coach changes the number that Settings keeps, for every day, and Undo gives the old one back. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeReceipt } from "@/lib/coach/action-receipt";
import type { CoachAction } from "@/lib/coach/actions";
import { applyCoachAction, MAYBE_DONE_REASON, OTHER_ACCOUNT_REASON, resetApplyState, undoCoachAction } from "@/lib/coach/apply-client";
import { bindAccount } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { saveItemOverride } from "@/lib/plan-day-client";
import { resolveDay } from "@/lib/resolve";
import { allOps } from "@/lib/sync/idb";
import { __resetStoreCache, loadStore, saveStore } from "@/lib/store";
import type { Settings } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { F } from "@/tests/helpers/meal-foods";
import { makeReadyStore } from "@/tests/today/_fixtures";
import { STAMP } from "./fixtures/rules-stamp";

vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
const recipes = vi.hoisted(() => vi.fn());
vi.mock("@/lib/recipes/accepted-client", () => ({ loadAcceptedRecipeSelections: recipes }));
vi.mock("@/lib/coach/undo-client", async (o) => ({ ...(await o<object>()), startRecording: vi.fn() }));

const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"], DATE = "2026-12-13", NOW = new Date(`${DATE}T09:00:00Z`);
const FOUR = ["08:00", "11:30", "15:00", "18:30"], FIVE = ["07:30", "10:30", "13:30", "16:30", "19:30"], NOW_FIVE = "Your usual meal times are 07:30, 10:30, 13:30, 16:30 and 19:30 now.", NOW_THREE = "Your usual meal times are 08:00, 12:30 and 18:30 now.";
let h: ReturnType<typeof bindAccount>;
const card = (fields: object) => ({ actionId: crypto.randomUUID(), flagged: [], ...fields }) as unknown as CoachAction;
const action = (count: number) => card({ kind: "set_meal_count", count });
const run = (a: CoachAction, owner = A) => applyCoachAction(a, { owner, rules: STAMP, tz: "UTC", now: NOW });
const takeBack = (a: CoachAction, done: Awaited<ReturnType<typeof run>>) => undoCoachAction(a.actionId, done.status === "applied" ? done.token ?? null : null, { owner: A });
const settings = (over: Partial<Settings>) => saveStore({ ...loadStore(), settings: { ...loadStore().settings, ...over } });
const count = () => loadStore().settings.mealsPerDay ?? null;
/** What Today and every other day show. */
const shown = (date = DATE) => resolveDay(loadStore(), date).slots.map((s) => s.time);
const notices = async (n: number) => { const done = await run(action(n)); return done.status === "applied" ? done.notices ?? [] : done.reason; };
const lastSaved = async () => (await allOps(h)).at(-1);
const plan = async (date: string, slot: string, name: string) => saveItemOverride(date, slot as never,
  { baseMealId: null, title: name, components: resolveDay(loadStore(), date).slots[0].components });
beforeEach(async () => {
  recipes.mockReset().mockResolvedValue([]);
  localStorage.clear(); __resetStoreCache(); resetApplyState(); h = await resetTestAccount(A); globalThis.indexedDB = new IDBFactory();
  saveStore(makeReadyStore([F.eggs, F.oats, F.tuna, F.rice, F.banana, F.oliveOil])); settings({ mealsPerDay: 4, slotTimes: {}, shiftMinutes: 0 });
});
afterEach(() => { delete window.jadasNative; });

describe("the number of meals", () => {
  it("changes for every day, goes to the account as an edit in Settings does, and Undo gives the old one back", async () => {
    expect(shown()).toEqual(FOUR);
    const a = action(5), done = await run(a);
    expect(done).toEqual({ status: "applied", token: { kind: "set_meal_count", previous: 4, written: 5 }, notices: [NOW_FIVE] });
    for (const date of [DATE, "2026-12-14", "2027-03-01"]) expect(shown(date), date).toEqual(FIVE);
    expect(await lastSaved()).toMatchObject({ entity: "user_settings", payload: { meals_per_day: 5 } });
    await takeBack(a, done); expect(shown()).toEqual(FOUR); expect(count()).toBe(4);
    expect(await lastSaved()).toMatchObject({ payload: { meals_per_day: 4 } });
  });
  it("keeps the targets of the day", async () => {
    const kcal = () => resolveDay(loadStore(), DATE).targets?.kcal, before = kcal(); expect(before).toBeGreaterThan(0);
    await run(action(2)); expect(shown()).toHaveLength(2); expect(kcal()).toBe(before);
  });
  it("can be the number that the app chose, which then stays, and Undo lets the app choose again", async () => {
    settings({ mealsPerDay: null }); const now = shown().length, a = action(now), done = await run(a);
    expect(done).toMatchObject({ status: "applied", notices: [`You had ${now} meals a day already. Now it stays that way when your calorie target changes.`] }); expect(count()).toBe(now);
    await takeBack(a, done); expect(count()).toBeNull(); expect(await lastSaved()).toMatchObject({ payload: { meals_per_day: null } });
  });
  it("says when it was set that way already, and offers no Undo for it", async () => {
    expect(await run(action(4))).toEqual({ status: "applied", notices: ["It was set that way already."] }); expect(await allOps(h)).toEqual([]);
  });
  it("lets a time for the new meal follow in the same answer", async () => {
    await run(action(5)); expect(await run(card({ kind: "set_meal_times", times: [{ slot: "meal-5", time: "20:00" }] }))).toMatchObject({ status: "applied" });
    expect(shown()).toEqual([...FIVE.slice(0, 4), "20:00"]);
  });
  it("changes nothing when the phone cannot save it", async () => {
    const outbox = await import("@/lib/sync/outbox"), broken = vi.spyOn(outbox, "mutateUserSettings").mockRejectedValue(new Error("no storage"));
    try { expect((await run(action(5))).status).toBe("failed"); expect(count()).toBe(4); } finally { broken.mockRestore(); }
  });
});

describe("what the card says with it", () => {
  it("names the days that keep a meal of their own, with its time", async () => {
    await plan(DATE, "meal-4", "Salmon bowl"); await plan("2026-12-14", "meal-4", "Tuna pasta");
    const said = await notices(3), at = shown()[3];
    expect(said).toEqual([NOW_THREE, `Today keeps Meal 4 (Salmon bowl), because you changed that day. It is at ${at} now.`, `Tomorrow keeps Meal 4 (Tuna pasta), because you changed that day. It is at ${at} now.`]);
    expect(shown()).toHaveLength(4); expect(shown("2026-12-15")).toHaveLength(3);
  });
  it("counts them when there are many, also after the first week", async () => {
    for (const day of ["13", "14", "15", "16", "17", "22", "27"]) await plan(`2026-12-${day}`, "meal-4", "Salmon bowl");
    expect((await notices(3)).slice(-1)).toEqual(["4 more meals stay on their days like that."]);
  });
  it("names a day after the first week by its date", async () => {
    await plan("2026-12-22", "meal-4", "Salmon bowl");
    expect((await notices(3)).at(-1)).toMatch(/^Tue, Dec 22 keeps Meal 4 \(Salmon bowl\), because you changed that day\. It is at \d\d:\d\d now\.$/);
  });
  it("says the time only when the meal keeps it", async () => {
    await saveItemOverride(DATE, "meal-4" as never, { baseMealId: null, title: "Salmon bowl", components: resolveDay(loadStore(), DATE).slots[0].components, time: "19:15" });
    expect((await notices(3)).at(-1)).toMatch(/^Today keeps Meal 4 \(Salmon bowl\) at 19:15, because you changed that day\.$/);
  });
  it("names a meal of today that they ate already", async () => {
    const store = loadStore(); saveStore({ ...store, days: { ...store.days, [DATE]: { date: DATE, eaten: { "meal-4": `${DATE}T08:30:00Z` } } as never } });
    const said = await notices(3); expect(said).toHaveLength(2); expect(said[1]).toMatch(/^Today keeps Meal 4[^:]*, because you ate it\.$/); expect(shown()).toHaveLength(4);
  });
  it("names the times that today has for itself", async () => {
    await saveItemOverride(DATE, "meal-2" as never, { baseMealId: null, components: [], followPlan: true, time: "13:00" } as never);
    expect(await notices(5)).toEqual([NOW_FIVE, "Today Meal 2 stays at 13:00, the time that it has for this day."]);
    await saveItemOverride(DATE, "meal-3" as never, { baseMealId: null, components: [], followPlan: true, time: "15:10" } as never);
    expect((await notices(6))[1]).toBe("Today keeps the times that it has for this day: Meal 2 at 13:00 and Meal 3 at 15:10.");
  });
  it("names a recipe that they planned, and says when it cannot read those", async () => {
    const line = { foodRefId: "f1", name: "Salmon", grams: 150 };
    recipes.mockResolvedValue([{ id: "r1", localDate: "2026-12-14", slotId: "meal-4", recipeId: "x", recipeRevisionId: "x1", recipeName: "Salmon tray", servingFraction: 1, ingredientSnapshot: [line],
      nutritionSnapshot: Object.fromEntries(["kcal", "protein", "carbs", "fat"].map((key) => [key, { value: 30 }])), exactFitAvailable: true, approximateFitAvailable: true, evidenceIssues: [], planRevision: 1 }]);
    expect((await notices(3)).at(-1)).toMatch(/^Tomorrow keeps Meal 4 \(Salmon tray\), because you planned that dish\. It is at \d\d:\d\d now\.$/); expect(recipes).toHaveBeenCalledWith(DATE, "2027-01-12");
    settings({ mealsPerDay: 4 }); recipes.mockRejectedValue(new Error("offline"));
    expect((await notices(3)).at(-1)).toBe("I could not read the recipes that you planned. A day keeps a meal that has one.");
    settings({ mealsPerDay: 4 }); recipes.mockRejectedValue(new Error("off", { cause: 404 })); expect(await notices(3)).toEqual([NOW_THREE]);
  });
  it("names two meals that are out of order now", async () => {
    settings({ slotTimes: { "meal-4": "20:00" } });
    expect(await notices(5)).toEqual(["Your usual meal times are 07:30, 10:30, 13:30, 20:00 and 19:30 now.", "Meal 5 is at 19:30, and Meal 4 at 20:00. Tell me if one of them should move."]);
  });
  it("tells an iPhone with reminders that they follow later", async () => {
    window.jadasNative = { setMealReminders: vi.fn() } as never;
    expect(await notices(5)).toEqual([NOW_FIVE, "If you use meal reminders on this iPhone, they take the new times when you open Settings."]);
  });
});

describe("Undo and accounts", () => {
  it("leaves a number alone that changed since", async () => {
    const a = action(5), done = await run(a); settings({ mealsPerDay: 6 });
    await expect(takeBack(a, done)).rejects.toThrow("The number of meals changed since, so Undo left it alone."); expect(count()).toBe(6);
  });
  it("is quiet when the person set it back already", async () => {
    const a = action(5), done = await run(a); settings({ mealsPerDay: 4 }); await takeBack(a, done); expect(count()).toBe(4);
  });
  it("does not run again when the page closed while it was saved", async () => {
    const lost = action(5); writeReceipt(h, lost, "pending");
    expect(await run(lost)).toEqual({ status: "failed", reason: MAYBE_DONE_REASON }); expect(count()).toBe(4);
  });
  it("tells an open page of each change, with the new number in the store already", async () => {
    const seen: unknown[] = [], look = () => { seen[seen.length] = count(); }; window.addEventListener(SYNCED_EVENT, look);
    try { const a = action(5), done = await run(a); expect(seen.at(-1)).toBe(5); await takeBack(a, done); expect(seen.at(-1)).toBe(4); }
    finally { window.removeEventListener(SYNCED_EVENT, look); }
  });
  it("writes to no other account", async () => {
    const a = action(5), done = await run(a);
    await resetTestAccount(B); saveStore(makeReadyStore([F.eggs])); settings({ mealsPerDay: 3 });
    expect(await run(action(5))).toMatchObject({ status: "failed", reason: OTHER_ACCOUNT_REASON });
    await expect(takeBack(a, done)).rejects.toThrow(OTHER_ACCOUNT_REASON); expect(count()).toBe(3);
  });
});
