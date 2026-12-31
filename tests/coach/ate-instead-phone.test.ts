// @vitest-environment jsdom
/** "I had a burger instead": the log takes the place of the planned meal, as when it is logged from its card on Today, and Undo gives the plan back. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import { applyCoachAction, resetApplyState, undoCoachAction } from "@/lib/coach/apply-client";
import { inPlaceOfPlan } from "@/lib/coach/apply-instead";
import { isServerUndoable } from "@/lib/coach/undo-types";
import { bindAccount } from "@/lib/device/account";
import type { LogCommitRequest } from "@/lib/log/contract";
import { resetLiveCommits } from "@/lib/log/live-commits";
import { unlogEntry } from "@/lib/log/plan-again";
import { saveEatenSlot, saveItemOverride } from "@/lib/plan-day-client";
import { EATEN_LOGGED_NAME } from "@/lib/plan/eaten-estimate";
import { resolveDay } from "@/lib/resolve";
import { __resetStoreCache, getDay, loadStore, saveStore } from "@/lib/store";
import { allOps } from "@/lib/sync/idb";
import { COUNT_LOG_FAILURE } from "@/lib/today/count-log-once";
import { todayResolveInputs } from "@/lib/today/resolve-inputs";
import type { SlotId } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { F } from "@/tests/helpers/meal-foods";
import { makeReadyStore } from "@/tests/today/_fixtures";
import { STAMP } from "./fixtures/rules-stamp";

const mocks = vi.hoisted(() => ({ eligible: vi.fn(), save: vi.fn(), both: vi.fn(), place: vi.fn(), rows: new Map<string, Record<string, unknown>>() }));
vi.mock("@/lib/foods/eligible-client", () => ({ loadEligibleLocalFoodIds: mocks.eligible }));
vi.mock("@/lib/recipes/accepted-client", () => ({ loadAcceptedRecipeSelections: async () => [] }));
vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/coach/undo-client", async (o) => ({ ...(await o<object>()), startRecording: vi.fn() }));
vi.mock("@/lib/coach/apply-instead", async (o) => { const real = await o<typeof import("@/lib/coach/apply-instead")>(); mocks.place.mockImplementation(real.inPlaceOfPlan); return { ...real, inPlaceOfPlan: mocks.place }; });
vi.mock("@/lib/plan-day-client", async (o) => { const real = await o<typeof import("@/lib/plan-day-client")>(); mocks.save.mockImplementation(real.saveItemOverride); mocks.both.mockImplementation(real.saveSlotAndMark);
  return { ...real, saveItemOverride: mocks.save, saveSlotAndMark: mocks.both }; });
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({
  auth: { getClaims: async () => ({ data: { claims: { sub: "user" } } }), getSession: async () => ({ data: { session: null } }) },
  from: () => ({ select: () => ({ eq: (_c: string, id: string) => ({ maybeSingle: async () => ({ data: mocks.rows.get(id) ?? null, error: null }) }) }) }),
}) }));

const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"], DATE = "2026-12-13", LUNCH = "meal-2" as const;
const FOODS = [F.eggs, F.yogurt, F.oats, F.toast, F.tuna, F.banana, F.rice, F.broccoli, F.oliveOil], eligible = new Set(FOODS.map((f) => f.id));
const OWN = { baseMealId: null, title: "Tuna toast", components: [{ name: "Tuna", role: "protein" as const, qty: 150, unit: "g" as const, macros: { kcal: 180, protein: 38, carbs: 0, fat: 2 } }] };
const BURGER: GroundedActionItem = { name: "Burger", foodRefId: "aaaaaaaa-0000-4000-8000-000000000001", grams: 200, catalogFoodRevisionId: 7, kcalPer100g: 250, proteinPer100g: 13, carbsPer100g: 20, fatPer100g: 12, verdict: "allowed" };
const amount = (value: number, unit = "g") => ({ amount: value, unit, basis: "per_100g", source: "catalog", source_version: "1", revision_id: 7 });
const SNAPSHOT = { energy_kcal: amount(500, "kcal"), protein: amount(26), carbohydrate: amount(40), fat_total: amount(24) };
const SAID = "Meal 2 counts from this log now, not from the plan.";
let h: ReturnType<typeof bindAccount>, online: boolean;
const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (!online) throw new TypeError("Failed to fetch");
  if (!String(input).includes("/api/log/commit")) return new Response("{}", { status: 404 });
  const { items, ...req } = JSON.parse(String(init?.body)) as LogCommitRequest, held = mocks.rows.get(req.entry_id);
  const row = held ?? { ...req, id: req.entry_id, note: null, rev: 1, deleted_at: null, items: items.map((i) => ({ ...i, entry_id: req.entry_id, snapshot: SNAPSHOT })) };
  mocks.rows.set(req.entry_id, row);
  return Response.json({ status: "ok", entry_id: req.entry_id, rev: 1, items: row.items, totals: { local_date: DATE, nutrients: [], micro_coverage_pct: 0 }, ...(held ? { replayed: true } : {}) });
}) as typeof fetch;
/** Today's own way to work out the day, so that the coach and Today cannot differ. */
const today = () => resolveDay(...todayResolveInputs(loadStore(), DATE, { eligibleFoodIds: eligible, accepted: { date: DATE, rows: [] }, recipeAccessEnabled: true, ruleReviewReady: true }).args);
const slotNow = (slot: SlotId = LUNCH) => today().slots.find((s) => s.slot === slot)!;
const plate = () => { const { meal, components, eaten } = slotNow(); return { name: meal?.name, eaten, lines: components.map((c) => `${c.qty} ${c.unit} ${c.name}`) }; };
/** The card still shows the plan's own meal, whatever foods the plan gave it that day. */
const planStands = () => { const now = plate(); expect(now).toMatchObject({ eaten: false }); expect(now.name).not.toBe(EATEN_LOGGED_NAME); expect(now.lines.length).toBeGreaterThan(1); };
const kcal = () => Math.round(today().consumed.kcal), logged = () => (getDay(DATE)?.extras ?? []).map((e) => e.name);
const burger = (over: object = {}) => ({ actionId: crypto.randomUUID(), kind: "log_meal", date: DATE, slot: LUNCH, title: "Burger", at: "12:30", flagged: [], items: [BURGER], instead: true, ...over }) as CoachAction;
const run = (a: CoachAction, owner = A) => applyCoachAction(a, { owner, rules: STAMP, tz: "UTC", fetchImpl });
const tokenOf = (done: Awaited<ReturnType<typeof run>>) => (done.status === "applied" ? done.token ?? null : null);
const takeBack = (a: CoachAction, done: Awaited<ReturnType<typeof run>>) => undoCoachAction(a.actionId, tokenOf(done), { owner: A, fetchImpl });
beforeEach(async () => {
  localStorage.clear(); __resetStoreCache(); resetApplyState(); resetLiveCommits(); mocks.rows.clear(); online = true; h = await resetTestAccount(A); globalThis.indexedDB = new IDBFactory(); saveStore(makeReadyStore(FOODS));
  mocks.eligible.mockReset().mockImplementation(async () => eligible); mocks.save.mockClear(); mocks.both.mockClear();
});

describe("I had a burger instead", () => {
  it("counts the burger and not the planned meal, and Undo gives the plan back", async () => {
    const before = plate(), a = burger(), done = await run(a); expect(before.lines.length).toBeGreaterThan(1);
    expect(done).toMatchObject({ status: "applied", notices: [SAID] }); expect(logged()).toEqual(["Burger"]); expect(plate()).toEqual({ name: EATEN_LOGGED_NAME, eaten: true, lines: [] }); expect(kcal()).toBe(500);
    expect(getDay(DATE)!.itemOverrides![LUNCH]!.baseMealId, "as Today saves it").toMatch(/^suggested:/);
    await takeBack(a, done); expect(plate()).toEqual(before); expect([logged(), kcal(), getDay(DATE)?.itemOverrides?.[LUNCH], getDay(DATE)?.eaten?.[LUNCH]]).toEqual([[], 0, undefined, undefined]);
  });
  it("leaves the plan when the food was on top of it", async () => {
    const done = await run(burger({ instead: undefined })); expect(done).not.toHaveProperty("notices", [SAID]); planStands(); expect(kcal()).toBe(500);
  });
  it("takes the place of a meal that was marked as eaten, and Undo puts that back with its time", async () => {
    await saveItemOverride(DATE, LUNCH, OWN as never); const at = `${DATE}T12:10:00.000Z`; await saveEatenSlot(DATE, LUNCH, at, at); expect(kcal()).toBe(180);
    const a = burger(), done = await run(a); expect(kcal()).toBe(500); await takeBack(a, done); expect(kcal()).toBe(180); expect([plate().name, getDay(DATE)!.eaten![LUNCH]]).toEqual(["Tuna toast", at]);
  });
  it("gives back the meal that the person made", async () => {
    await saveItemOverride(DATE, LUNCH, OWN as never); const a = burger(), done = await run(a); expect(plate().lines).toEqual([]); await takeBack(a, done); expect(plate()).toEqual({ name: "Tuna toast", eaten: false, lines: ["150 g Tuna"] });
  });
  it("gives the meal back too when a drink was in the log next to it before", async () => {
    await saveItemOverride(DATE, LUNCH, OWN as never); const at = `${DATE}T12:10:00.000Z`; await saveEatenSlot(DATE, LUNCH, at, at); await run(burger({ title: "Shake", instead: undefined })); expect(kcal()).toBe(680);
    const a = burger(), done = await run(a); expect(kcal()).toBe(1000); await takeBack(a, done); expect([logged(), plate().name, getDay(DATE)!.eaten![LUNCH], kcal()]).toEqual([["Shake"], "Tuna toast", at, 680]);
    const b = burger(), again = await run(b), c = burger({ title: "Wrap" }); await run(c); await takeBack(b, again); expect(logged()).toEqual(["Shake", "Wrap"]); expect(plate()).toMatchObject({ name: EATEN_LOGGED_NAME, eaten: true });
  });
  it.each([true, undefined])("takes the place of a wrong log that goes in the same answer, and Undo of both gives each back (instead: %s)", async (instead) => {
    const before = plate(); await run(burger()); const right = burger({ title: "Wrap", instead }), wrong = { kind: "delete_entry", actionId: crypto.randomUUID(), flagged: [], entryId: getDay(DATE)!.extras![0].id, what: "Burger" } as CoachAction;
    const gone = await run(wrong), token = tokenOf(gone); expect(plate()).toEqual(before); if (token?.kind !== "delete_entry") throw new Error("not deleted");
    const done = await applyCoachAction(right, { owner: A, rules: STAMP, tz: "UTC", fetchImpl, deleted: [token] }); expect([logged(), kcal(), plate().eaten]).toEqual([["Wrap"], 500, true]);
    await takeBack(right, done); expect(plate()).toEqual(before); await takeBack(wrong, gone); expect([logged(), kcal()]).toEqual([["Burger"], 500]); expect(plate()).toMatchObject({ name: EATEN_LOGGED_NAME, eaten: true });
  });
  it("works with no connection, also when the plan cannot be read", async () => {
    online = false; mocks.eligible.mockRejectedValue(new Error("offline")); const before = plate(), a = burger(), done = await run(a);
    expect(done).toMatchObject({ status: "applied", notices: [SAID] }); expect(plate()).toMatchObject({ eaten: true, lines: [] }); expect(kcal()).toBe(500); await takeBack(a, done); expect(plate()).toEqual(before); expect(logged()).toEqual([]);
  });
});

describe("what stays as it is", () => {
  it("only logs when no meal is planned there", async () => {
    await saveItemOverride(DATE, LUNCH, { baseMealId: null, components: [], cleared: true } as never); const was = getDay(DATE)!.itemOverrides![LUNCH], done = await run(burger());
    expect(done).not.toHaveProperty("notices", [SAID]); expect(getDay(DATE)!.itemOverrides![LUNCH]).toEqual(was); expect(getDay(DATE)?.eaten?.[LUNCH]).toBeUndefined(); expect(kcal()).toBe(500);
  });
  it("only logs for a meal that the day does not have, also when the plan cannot be read", async () => {
    expect(slotNow("meal-6")?.meal ?? null).toBeNull(); expect(tokenOf(await run(burger({ slot: "meal-6" })))).not.toHaveProperty("instead"); expect(getDay(DATE)?.itemOverrides?.["meal-6"]).toBeUndefined(); expect(kcal()).toBe(500);
    mocks.eligible.mockRejectedValue(new Error("offline")); expect(tokenOf(await run(burger({ slot: "meal-6" })))).not.toHaveProperty("instead"); expect([getDay(DATE)?.itemOverrides?.["meal-6"], getDay(DATE)?.eaten?.["meal-6"]]).toEqual([undefined, undefined]);
  });
  it("keeps the first log's place when a second one follows, and Undo of the second leaves it", async () => {
    await run(burger()); const shell = getDay(DATE)!.itemOverrides![LUNCH], b = burger({ title: "Fries" }), second = await run(b); expect(tokenOf(second)).not.toHaveProperty("instead");
    expect(second).toMatchObject({ notices: ["Your log has Burger for Meal 2 too, and that counts as well. Delete it if you did not eat it."] });
    await takeBack(b, second); expect(logged()).toEqual(["Burger"]); expect(getDay(DATE)!.itemOverrides![LUNCH]).toEqual(shell); expect(plate().eaten).toBe(true);
  });
  it("keeps the meal eaten when Undo takes the first of two logs back, and gives the plan back with the last one", async () => {
    const before = plate(), a = burger(), first = await run(a), b = burger({ title: "Wrap" }), second = await run(b);
    await takeBack(a, first); expect(logged()).toEqual(["Wrap"]); expect(plate()).toMatchObject({ name: EATEN_LOGGED_NAME, eaten: true }); expect(kcal()).toBe(500);
    await takeBack(b, second); expect(logged()).toEqual([]); expect(plate()).toEqual(before); expect(kcal()).toBe(0);
  });
  it("gives the plan back when the log is deleted on Today, and the right log can take the place then", async () => {
    const before = plate(); await run(burger()); await unlogEntry(DATE, getDay(DATE)!.extras![0].id, h); expect(plate()).toEqual(before);
    expect(await run(burger({ title: "Wrap" }))).toMatchObject({ notices: [SAID] }); expect(plate()).toMatchObject({ eaten: true, lines: [] });
  });
  it("removes only the log in Undo when the meal changed since", async () => {
    const a = burger(), done = await run(a); await saveItemOverride(DATE, LUNCH, OWN as never); await takeBack(a, done); expect(logged()).toEqual([]); expect(plate()).toMatchObject({ name: "Tuna toast", eaten: true });
  });
  it("does not take off a mark that was made after its own", async () => {
    const a = burger(), done = await run(a), later = `${DATE}T13:15:00.000Z`; await saveEatenSlot(DATE, LUNCH, later, new Date(Date.now() + 5).toISOString()); await takeBack(a, done); expect(getDay(DATE)!.eaten![LUNCH]).toBe(later);
  });
  it("keeps the log and says so when the plan did not save", async () => {
    mocks.both.mockRejectedValueOnce(new Error("full")).mockRejectedValueOnce(new Error("full")); const a = burger(), done = await run(a);
    expect(done).toMatchObject({ status: "applied", notices: [COUNT_LOG_FAILURE] }); expect(tokenOf(done)).not.toHaveProperty("instead"); planStands(); await takeBack(a, done); expect(logged()).toEqual([]);
  });
  it("says so too when that part of the app did not load, and leaves a meal that was changed after it was logged", async () => {
    mocks.place.mockRejectedValueOnce(new Error("chunk")); expect(await run(burger({ slot: "meal-3" }))).toMatchObject({ status: "applied", notices: [COUNT_LOG_FAILURE] }); expect(slotNow("meal-3").eaten).toBe(false);
    const done = { status: "applied" as const, notices: ["This card was used before."] }; expect(await inPlaceOfPlan(DATE, LUNCH, done, h)).toBe(done); expect(plate().eaten).toBe(false);
  });
  it("keeps a skipped meal skipped when the plan cannot be read", async () => {
    const skip = { baseMealId: null, components: OWN.components, cleared: true }; await saveItemOverride(DATE, LUNCH, skip as never); mocks.eligible.mockRejectedValue(new Error("offline")); const done = await run(burger()); expect(tokenOf(done)).not.toHaveProperty("instead"); expect(getDay(DATE)!.itemOverrides![LUNCH]).toMatchObject({ cleared: true });
  });
  it("takes the place of a meal that the person added to the day, also when the plan cannot be read", async () => {
    mocks.eligible.mockRejectedValue(new Error("offline")); await saveItemOverride(DATE, "meal-6", { ...OWN, added: true } as never); expect(tokenOf(await run(burger({ slot: "meal-6" })))).toHaveProperty("instead"); expect(kcal()).toBe(500);
  });
  it("names what was logged for that meal before, and nothing of another meal", async () => {
    await run(burger({ slot: "meal-1", title: "Toast", instead: undefined }));
    await run(burger({ title: "Fries", instead: undefined })); expect(await run(burger())).toMatchObject({ notices: [SAID, "Your log has Fries for Meal 2 too, and that counts as well. Delete it if you did not eat it."] }); expect(kcal()).toBe(1500);
  });
  it("saves the slot and its mark in one write, both ways, so that a failed Undo can be tried again", async () => {
    const before = plate(), a = burger(), ops = async () => (await allOps(h)).filter((o) => o.entity === "plan_days").length, done = await run(a); expect([await ops(), mocks.save.mock.calls.length]).toEqual([1, 0]);
    mocks.both.mockRejectedValueOnce(new Error("full")); await expect(takeBack(a, done)).rejects.toThrow("full"); expect([logged(), plate().name, plate().eaten, kcal()]).toEqual([["Burger"], EATEN_LOGGED_NAME, true, 500]);
    await takeBack(a, done); expect([plate(), logged(), kcal()]).toEqual([before, [], 0]);
  });
  it("keeps both when Undo would bring back a food that is on Avoid now", async () => {
    await saveItemOverride(DATE, LUNCH, { ...OWN, components: [{ ...OWN.components[0], name: F.tuna.name, foodKey: "food:tuna" }] } as never); const a = burger(), done = await run(a), store = loadStore();
    saveStore({ ...store, foods: { ...store.foods, [F.tuna.id]: { ...F.tuna, status: "avoid" } } }); await expect(takeBack(a, done)).rejects.toThrow("on your Avoid list now"); expect(logged()).toEqual(["Burger"]); expect(plate().eaten).toBe(true);
  });
  it("finishes a card whose log was saved before the plan was changed", async () => {
    const a = burger(); await run({ ...a, instead: undefined } as CoachAction); expect(plate().eaten).toBe(false); resetApplyState();
    for (const key of Object.keys(localStorage)) if (key.includes("coach-action")) localStorage.removeItem(key);
    const done = await run(a); expect(done).toMatchObject({ notices: [SAID] }); expect([logged(), kcal()]).toEqual([["Burger"], 500]); await takeBack(a, done); expect([logged(), plate().eaten]).toEqual([[], false]);
  });
  it("writes nothing for another account", async () => {
    expect(await run(burger(), B)).toMatchObject({ status: "failed" }); expect(getDay(DATE)).toBeUndefined();
    const token = { kind: "log_meal", date: DATE, entryId: "e", baseRev: 1 } as const, stale = h; mocks.eligible.mockImplementationOnce(async () => { await resetTestAccount(B); return eligible; });
    expect(await inPlaceOfPlan(DATE, LUNCH, { status: "applied", token }, stale)).toEqual({ status: "applied", token }); expect([getDay(DATE), await allOps(bindAccount(B))]).toEqual([undefined, []]);
  });
  it("is undone on the phone that has the plan, not by the server", async () => {
    const { kind, ...inverse } = tokenOf(await run(burger()))! as { kind: string }; expect(isServerUndoable(kind, inverse as never)).toBe(false); const { instead: _, ...plain } = inverse as Record<string, unknown>; void _; expect(isServerUndoable(kind, plain as never)).toBe(true);
  });
});
