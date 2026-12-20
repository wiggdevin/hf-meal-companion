import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetStoreCache, getDay, loadStore, setOnSave, updateDay } from "@/lib/store";
import { resolveDay } from "@/lib/resolve";
import { saveEatenSlot, saveItemOverride, saveMealEdit, saveRecipeEatenSlot, saveSlotNote, saveSwap, toggleFloorDay }
  from "@/lib/plan-day-client";
import { allOps, deleteOp, getRow, putRow } from "./idb";
import { saveDayComplete } from "@/lib/plan-day-mark";
import { restoreCachedPlanDays } from "./plan-cache";
import { applyPulledPlanDay } from "./plan-days";
import { eatenRecipeSnapshot } from "@/lib/recipes/eaten-snapshot";
import { withAcceptedRecipeSelections } from "@/lib/recipes/accepted-overlay";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import { pullChanges } from "./client";
import type { ChangeRow } from "./types";
import type { AccountHandle } from "@/lib/device/account";
import type { ConsumedRecipeSnapshot } from "@/lib/types";
import { freshAccount, pageFn } from "@/tests/helpers/coloc-sync-harness";

vi.mock("@/lib/sync/food-refs", () => ({ loadAccountFoodSnapshot: async () => ({ foods: [], prefs: [], refs: [] }) }));
let h: AccountHandle;
const date = "2026-09-14";
const [EATEN, T1, T2] = ["09:00", "12:00", "13:00"].map((hm) => `2026-09-15T${hm}:00Z`);
const override = { baseMealId: "coffee-latte", components: [], followPlan: true, time: "13:15", title: "Afternoon latte" };
const change = (rev = 1, cur: Record<string, unknown> = {}, rowOver: Partial<ChangeRow> = {}): ChangeRow => ({
  seq: rev, rev, entity: "plan_days", entity_key: date, op: "update", at: T1,
  current: { local_date: date, rev, day_type_override: "rest", floor_day: false, swaps: {},
    slot_notes: { coffee: "Later today" }, item_overrides: { coffee: override },
    eaten_slots: { coffee: { eaten_at: EATEN, changed_at: EATEN } }, updated_at: T1, ...cur }, ...rowOver,
});
const pull = (...changes: ChangeRow[]) =>
  pullChanges(h, 0, { fetchFn: pageFn({ changes, next_cursor: changes.at(-1)?.seq ?? 0, has_more: false }) });
const day = () => getDay(date);
const getPlan = () => getRow(h, "plan_days", date);
const lastPayload = async () => (await allOps(h)).at(-1)?.payload;
const slotOf = (sels: AcceptedRecipeSelection[], id = "meal-3") =>
  resolveDay(withAcceptedRecipeSelections(loadStore(), sels), date).slots.find((s) => s.slot === id);
const reloadPlan = async (row?: Record<string, unknown>) => {
  for (const op of await allOps(h)) await deleteOp(h, op.op_id);
  if (row) await putRow(h, "plan_days", date, row);
  __resetStoreCache(); return restoreCachedPlanDays(h);
};
const tofu = (name: string, qty: number, kcal: number, protein: number, fat: number) =>
  [{ name, role: "protein" as const, qty, unit: "oz" as const, macros: { kcal, protein, carbs: 3, fat } }];
const markAt = (consumed?: unknown) => ({ eaten_at: T1, changed_at: T1, history_epoch: crypto.randomUUID(), consumed });
const undoneAt = () => ({ eaten_at: null, changed_at: T2, history_epoch: crypto.randomUUID() });
const res = (body: unknown, status = 200) => Response.json(body, { status });
const mut = (s: keyof NonNullable<NonNullable<ReturnType<typeof day>>["itemOverrides"]>) => day()?.itemOverrides?.[s]?.mutationId;
const staleSel = () => res({ error: "accepted_plan_changed" }, 409);

beforeEach(async () => { h = await freshAccount(); __resetStoreCache(); });
afterEach(() => { setOnSave(null); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe("plan_days pull reaches Today", () => {
  it("projects another device's time, note and day type into the resolved day", async () => {
    const onSave = vi.fn(); setOnSave(onSave); await pull(change());
    const resolved = resolveDay(loadStore(), date); const coffee = resolved.slots.find((s) => s.slot === "coffee");
    expect([day()?.itemOverrides?.coffee, coffee?.components.map((i) => i.name), resolved.consumed.kcal])
      .toEqual([override, ["Espresso", "Oat milk"], 125]);
    expect(coffee).toMatchObject({ time: "13:15", note: "Later today", meal: { name: "Afternoon latte" } });
    expect(onSave).not.toHaveBeenCalled();
  });
  it("projects server eaten marks while preserving extras and water", async () => {
    updateDay(date, { eaten: { coffee: `${date}T12:00:00Z` }, waterMl: 480, weightLb: 140, gut: "good", extras: [] });
    await pull(change());
    expect(day()).toMatchObject({ eaten: { coffee: EATEN }, waterMl: 480, weightLb: 140, gut: "good", extras: [] });
  });
  it("marks a day fully logged, keeps mark on other writes, and clears it", async () => {
    await saveDayComplete(date, true); const marked = day()?.dayCompleteAt;
    expect(marked).toMatch(/^\d{4}-\d{2}-\d{2}T/); expect(await lastPayload()).toMatchObject({ day_complete_at: marked });
    await toggleFloorDay(date);
    expect([await lastPayload(), day()?.dayCompleteAt]).toEqual([expect.not.objectContaining({ day_complete_at: marked }), marked]);
    await saveDayComplete(date, false);
    expect([await lastPayload(), day()?.dayCompleteAt]).toEqual([expect.objectContaining({ day_complete_at: null }), undefined]);
  });
  it("projects a server mark and leaves local mark alone when column is absent", async () => {
    await pull(change(1, { day_complete_at: `${date}T21:00:00Z` })); expect(day()?.dayCompleteAt).toBe(`${date}T21:00:00Z`);
    await pull(change(2)); expect(day()?.dayCompleteAt).toBe(`${date}T21:00:00Z`);
    await pull(change(3, { day_complete_at: null })); expect(day()?.dayCompleteAt).toBeUndefined();
  });
  it("queues a complete eaten map before projecting a tick and keeps an untick tombstone", async () => {
    await saveEatenSlot(date, "meal-1", T1, T1);
    expect([day()?.eaten, (await getPlan())?.eaten_slots]).toEqual([{ "meal-1": T1 }, { "meal-1": { eaten_at: T1, changed_at: T1 } }]);
    await saveEatenSlot(date, "meal-1", null, T2);
    expect([day()?.eaten, (await getPlan())?.eaten_slots]).toEqual([{}, { "meal-1": { eaten_at: null, changed_at: T2 } }]);
  });
  it("keeps actual recipe history separate from the accepted plan through reload and untick", async () => {
    const selected = { id: "accepted", localDate: date, slotId: "meal-3", recipeId: "recipe", recipeRevisionId: "recipe-v1",
      recipeName: "Stew", servingFraction: 1.7847, ingredientSnapshot: [], exactFitAvailable: false,
      approximateFitAvailable: true, evidenceIssues: [], planRevision: 1,
      nutritionSnapshot: Object.fromEntries(Object.entries({ kcal: 593.9928, protein: 40, carbs: 70, fat: 12 })
        .map(([k, value]) => [k, { value, status: "estimated", sourceRevisionId: null }])) } as AcceptedRecipeSelection;
    const mark = markAt({ baseMealId: "recipe:recipe-v1", title: "Stew", components: [eatenRecipeSnapshot(selected, 0.25)] });
    const serverRow = { user_id: h.userId, local_date: date, rev: 1, item_overrides: {}, eaten_slots: { "meal-3": mark } };
    let finish!: (r: Response) => void;
    const fetcher = vi.fn((_i: RequestInfo | URL, _init?: RequestInit) => new Promise<Response>((r) => { finish = r; }));
    vi.stubGlobal("fetch", fetcher);
    const saving = saveRecipeEatenSlot(date, "meal-3", selected, 0.25, crypto.randomUUID());
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    expect([day()?.eaten?.["meal-3"], await getPlan(), (await allOps(h)).length]).toEqual([undefined, undefined, 0]);
    finish(res({ row: serverRow })); await saving;
    const first = await getPlan();
    expect(first).toMatchObject({ item_overrides: {},
      eaten_slots: { "meal-3": { consumed: { components: [{ macros: { kcal: expect.closeTo(83.2, 1) } }] } } } });
    expect(slotOf([])?.macros.kcal).toBeCloseTo(83.2, 1);
    expect(await reloadPlan({ ...first, user_id: h.userId })).toBe(1);
    expect(resolveDay(withAcceptedRecipeSelections(loadStore(), [selected]), date).consumed.kcal).toBe(83);
    fetcher.mockImplementationOnce(async () => staleSel());
    await expect(saveRecipeEatenSlot(date, "meal-3", selected, 0.25, crypto.randomUUID())).rejects.toThrow(/meal changed/);
    await expect(saveEatenSlot(date, "meal-3", "2026-09-15T12:30:00Z", "2026-09-15T12:30:00Z")).rejects.toThrow(/already logged/);
    expect(await getPlan()).toMatchObject({ eaten_slots: { "meal-3": { consumed: mark.consumed } } });
    const undone = undoneAt();
    fetcher.mockImplementationOnce(async () => res({ row: { ...serverRow, rev: 2, eaten_slots: { "meal-3": undone } } }));
    await saveEatenSlot(date, "meal-3", null, T2);
    expect(fetcher.mock.calls.at(-1)?.[1]).toMatchObject({ method: "DELETE" });
    expect(await getPlan()).toMatchObject({ eaten_slots: { "meal-3": undone }, item_overrides: {} });
    expect(await reloadPlan()).toBe(1); const planned = slotOf([selected]);
    expect([planned?.eaten, planned?.macros.kcal, planned?.components[0].qty]).toEqual([false, 593.9928, 1.7847]);
  });
  it("leaves no optimistic intake or queued op when server rejects a stale selection", async () => {
    const selected = { id: crypto.randomUUID(), localDate: date, slotId: "meal-3", planRevision: 1 } as AcceptedRecipeSelection;
    vi.stubGlobal("fetch", vi.fn(async () => staleSel()));
    await expect(saveRecipeEatenSlot(date, "meal-3", selected, 0.25, crypto.randomUUID())).rejects.toThrow(/meal changed/);
    expect([day()?.eaten?.["meal-3"], await getPlan(), (await allOps(h)).length]).toEqual([undefined, undefined, 0]);
  });
  it("retries a timed-out recipe undo with one request id and no optimistic untick", async () => {
    const consumed: ConsumedRecipeSnapshot = { baseMealId: "recipe:revision-1", title: "Stew",
      components: [{ name: "Stew", qty: 0.25, unit: "whole", role: "free", macros: { kcal: 83, protein: 5, carbs: 9, fat: 2 } }] };
    const row = { user_id: h.userId, local_date: date, rev: 2, eaten_slots: { "meal-3": markAt(consumed) }, item_overrides: {} };
    await putRow(h, "plan_days", date, row);
    updateDay(date, { eaten: { "meal-3": T1 }, consumedSlots: { "meal-3": consumed } });
    const undone = undoneAt();
    const fetcher = vi.fn().mockRejectedValueOnce(new Error("transport"))
      .mockResolvedValueOnce(res({ row: { ...row, rev: 3, eaten_slots: { "meal-3": undone } } }));
    vi.stubGlobal("fetch", fetcher);
    await expect(saveEatenSlot(date, "meal-3", null, T2)).rejects.toThrow();
    expect([(await getPlan())?.eaten_slots, day()?.eaten?.["meal-3"], (await allOps(h)).length]).toEqual([row.eaten_slots, T1, 0]);
    await saveEatenSlot(date, "meal-3", null, T2);
    const ids = fetcher.mock.calls.map((c) => JSON.parse(c[1].body as string).requestId);
    expect([ids[0] === ids[1], day()?.eaten?.["meal-3"], (await getPlan())?.eaten_slots])
      .toEqual([true, undefined, { "meal-3": undone }]);
  });
  it("gives new identical clears and swap-clears distinct slot intent without marking notes or time", async () => {
    const clear = { baseMealId: "old-meal", components: [], cleared: true };
    await saveItemOverride(date, "meal-1", clear); const first = mut("meal-1");
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    await saveSlotNote(date, "meal-1", "Later");
    await saveMealEdit(date, "meal-1", "old-meal", { planned: [], time: "13:15" });
    expect(mut("meal-1")).toBe(first);
    await saveItemOverride(date, "meal-1", clear); const second = mut("meal-1");
    await saveSwap(date, "meal-2", "another-meal"); const swapped = mut("meal-2");
    await saveSwap(date, "meal-2", null); const cleared = day()?.itemOverrides?.["meal-2"];
    expect([second !== first, cleared?.mutationId !== swapped]).toEqual([true, true]);
    expect(cleared).toMatchObject({ followPlan: true, mutationId: expect.any(String) });
    expect((await getPlan())?.item_overrides)
      .toMatchObject({ "meal-1": { mutationId: second }, "meal-2": { mutationId: cleared?.mutationId } });
  });
  it("stores the generated meal snapshot with its eaten tick in one plan row", async () => {
    const components = tofu("Tofu, firm", 5, 140, 14, 7);
    await saveEatenSlot(date, "meal-1", T1, T1, { baseMealId: `suggested:${date}:meal-1`, title: "Tofu meal", components });
    expect([day()?.itemOverrides?.["meal-1"]?.components, await getPlan()]).toEqual([components,
      expect.objectContaining({ item_overrides: { "meal-1": expect.objectContaining({ components }) },
        eaten_slots: { "meal-1": expect.objectContaining({ eaten_at: T1 }) } })]);
  });
  it("freezes a time-only generated meal but preserves an explicitly cleared slot", async () => {
    const components = tofu("Tofu", 4, 120, 13, 6);
    await saveItemOverride(date, "meal-1", { baseMealId: null, components: [], followPlan: true, time: "13:15" });
    await saveEatenSlot(date, "meal-1", T1, T1, { baseMealId: "suggested:meal-1", title: "Tofu bowl", components });
    expect(day()?.itemOverrides?.["meal-1"]).toMatchObject({ time: "13:15", components, title: "Tofu bowl" });
    expect(day()?.itemOverrides?.["meal-1"]?.followPlan).toBeUndefined();
    await saveItemOverride(date, "meal-2", { baseMealId: null, components: [], cleared: true });
    await saveEatenSlot(date, "meal-2", T1, T1, { baseMealId: "suggested:meal-2", title: "Unsafe", components });
    expect(day()?.itemOverrides?.["meal-2"]).toMatchObject({ components: [], cleared: true });
  });
  it("keeps a pending local edit when an older server row arrives", async () => {
    const local = { ...override, time: "14:30" };
    await saveItemOverride(date, "coffee", local); const mirror = await getPlan(); await pull(change());
    expect([day()?.itemOverrides?.coffee, await getPlan()]).toEqual([local, mirror]);
  });
  it("clears a remote override while retaining the server's eaten mark", async () => {
    await pull(change()); updateDay(date, { eaten: { coffee: `${date}T12:00:00Z` } });
    await pull(change(2, { item_overrides: {}, slot_notes: {} }));
    expect(day()).toMatchObject({ itemOverrides: {}, notes: {}, eaten: { coffee: EATEN } });
  });
  it("clears only plan fields when the normalized row is deleted", async () => {
    await pull(change()); updateDay(date, { waterMl: 240 }); await pull(change(2, {}, { current: null, op: "delete" }));
    expect([await getPlan(), day()]).toEqual([undefined, expect.objectContaining({ itemOverrides: {}, notes: {}, waterMl: 240 })]);
  });
  it("does not replay an older revision over the current day", async () => {
    await pull(change(3)); await pull(change(2, { item_overrides: {} })); expect(day()?.itemOverrides?.coffee).toEqual(override);
  });
  it("quarantines malformed nested data before it can crash Today", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await pull(change(1, { item_overrides: { coffee: { ...override, components: "not a list" } } }));
    expect([day(), await getPlan()]).toEqual([undefined, undefined]); expect(warn).toHaveBeenCalledOnce();
  });
  it("serializes a remote note projection before a concurrent local time edit snapshots its row", async () => {
    updateDay(date, { notes: {} });
    await Promise.all([applyPulledPlanDay(h, change()), saveMealEdit(date, "meal-1", "lunch", { planned: [], time: "13:00" })]);
    expect([day()?.notes?.coffee, (await getPlan())?.slot_notes]).toEqual(["Later today", { coffee: "Later today" }]);
    expect(await lastPayload()).not.toHaveProperty("slot_notes");
  });
});
