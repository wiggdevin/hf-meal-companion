import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { saveItemOverride, saveMealEdit, saveSwap, toggleFloorDay } from "@/lib/plan-day-client";
import { getDay, updateDay } from "@/lib/store";
import { allOps, getRow } from "@/lib/sync/idb";
import * as outbox from "@/lib/sync/outbox";
import type { SlotId } from "@/lib/types";
import { resetLocalPlanState, WHOLE_MILK } from "./_store";

let h: AccountHandle;
const DATE = "2026-09-14", NEXT = "2026-09-15";
const reset = async () => { h = await resetLocalPlanState(); };
const lastPayload = async () => (await allOps(h)).at(-1)?.payload as Record<string, unknown> | undefined;
const ovOf = (slot: SlotId, date = DATE) => getDay(date)?.itemOverrides?.[slot];
const editC = (patch: Parameters<typeof saveMealEdit>[3], date = DATE) => saveMealEdit(date, "coffee", "coffee-latte", patch);
const editM = (patch: Parameters<typeof saveMealEdit>[3], base: string | null = "breakfast", date = DATE) =>
  saveMealEdit(date, "meal-1", base, patch);
beforeEach(reset);

describe("saveItemOverride and sibling plan-day writes", () => {
  it("isolates slots, clears one slot, and preserves overrides across Floor Day and swaps", async () => {
    await saveItemOverride(DATE, "coffee", { baseMealId: "coffee-latte", components: [WHOLE_MILK] });
    expect((await lastPayload())?.item_overrides).toMatchObject({
      coffee: { baseMealId: "coffee-latte", components: [WHOLE_MILK], mutationId: expect.any(String) } });
    await saveItemOverride(DATE, "meal-1", { baseMealId: "m1", components: [] });
    expect(Object.keys((await lastPayload())?.item_overrides as Record<string, unknown>).sort()).toEqual(["coffee", "meal-1"]);
    await saveItemOverride(DATE, "coffee", null);
    expect(Object.keys((await lastPayload())?.item_overrides as Record<string, unknown>)).toEqual(["meal-1"]);

    await reset();
    await saveItemOverride(DATE, "coffee", { baseMealId: "coffee-latte", components: [WHOLE_MILK] });
    await toggleFloorDay(DATE);
    expect(await lastPayload()).not.toHaveProperty("item_overrides");
    expect((await getRow(h, "plan_days", DATE))?.item_overrides).toMatchObject({
      coffee: { baseMealId: "coffee-latte", components: [WHOLE_MILK], mutationId: expect.any(String) } });
    await saveSwap(DATE, "meal-1", "some-meal-id");
    expect((await lastPayload())?.item_overrides).toMatchObject({
      coffee: { baseMealId: "coffee-latte", components: [WHOLE_MILK], mutationId: expect.any(String) },
      "meal-1": { baseMealId: null, components: [], followPlan: true, mutationId: expect.any(String) } });
  });
});

describe("saveMealEdit", () => {
  it("handles cleared slots, titles, plan returns, 80-char caps and per-date isolation", async () => {
    await saveItemOverride(DATE, "meal-1", { baseMealId: null, components: [], cleared: true });
    await editM({ planned: [], time: "13:15" }, null);
    expect(ovOf("meal-1")?.cleared).toBe(true);
    await editM({ planned: [], components: [WHOLE_MILK] }, null);
    expect(ovOf("meal-1")).toMatchObject({ components: [WHOLE_MILK] });
    expect(ovOf("meal-1")).not.toHaveProperty("cleared");
    expect((await lastPayload())?.item_overrides).toMatchObject({ "meal-1": { components: [WHOLE_MILK], time: "13:15" } });
    await editM({ planned: [], components: [WHOLE_MILK], title: "Eggs on toast" });
    expect(ovOf("meal-1")).toMatchObject({ title: "Eggs on toast", components: [WHOLE_MILK] });
    expect((await lastPayload())?.item_overrides).toMatchObject({ "meal-1": { title: "Eggs on toast", components: [WHOLE_MILK] } });
    await editM({ planned: [WHOLE_MILK], components: [WHOLE_MILK], title: "Previous swap" }, "suggested:meal-1");
    await editM({ planned: [WHOLE_MILK], components: null }, "suggested:meal-1");
    expect(ovOf("meal-1")).toMatchObject({ baseMealId: "suggested:meal-1", components: [WHOLE_MILK],
      followPlan: true, mutationId: expect.any(String) });
    expect(ovOf("meal-1")).not.toHaveProperty("title");
    expect((await lastPayload())?.item_overrides).toMatchObject({ "meal-1": { followPlan: true, mutationId: expect.any(String) } });
    await editM({ planned: [], components: [WHOLE_MILK], title: "Existing title" });
    await editM({ planned: [], title: " \n\t " });
    expect(ovOf("meal-1")).not.toHaveProperty("title");
    await editM({ planned: [], title: `  ${"x".repeat(90)}  ` });
    expect(ovOf("meal-1")?.title).toBe("x".repeat(80));
    expect((await lastPayload())?.item_overrides).toMatchObject({ "meal-1": { title: "x".repeat(80) } });
    await editM({ planned: [], components: [WHOLE_MILK], title: "Series title" }, "breakfast", NEXT);
    await editM({ planned: [], components: [], title: "Later edit" });
    expect([ovOf("meal-1")?.title, ovOf("meal-1", NEXT)?.title]).toEqual(["Later edit", "Series title"]);
  });
  it("persists portions/note/time atomically and preserves sibling slots, dates and fields", async () => {
    await editC({ planned: [], components: [WHOLE_MILK], note: "  Felt comfortable  ", time: "13:15" });
    const ops = await allOps(h);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ entity: "plan_days", entity_id: DATE, payload: {
      local_date: DATE, slot_notes: { coffee: "Felt comfortable" },
      item_overrides: { coffee: { baseMealId: "coffee-latte", components: [WHOLE_MILK], time: "13:15" } } } });
    expect(await getRow(h, "plan_days", DATE)).toMatchObject(ops[0].payload);
    await reset();
    await editM({ planned: [], components: [], note: "Lunch note", time: "14:00" }, "lunch");
    await editC({ planned: [], note: "Tomorrow", time: "09:00" }, NEXT);
    const otherDate = structuredClone(getDay(NEXT));
    await editC({ planned: [WHOLE_MILK], time: "08:15" });
    expect(ovOf("coffee")).toEqual({ baseMealId: "coffee-latte", components: [WHOLE_MILK], followPlan: true, time: "08:15" });
    expect(ovOf("meal-1")).toMatchObject({ baseMealId: "lunch", components: [], time: "14:00" });
    expect([getDay(DATE)?.notes, getDay(NEXT)]).toEqual([{ "meal-1": "Lunch note" }, otherDate]);
    expect(await lastPayload()).not.toHaveProperty("slot_notes");
    expect((await getRow(h, "plan_days", DATE))?.slot_notes).toEqual(getDay(DATE)?.notes);
    await editC({ planned: [], components: [WHOLE_MILK], note: "Earlier note" });
    await editC({ planned: [], time: "09:45" });
    expect([ovOf("coffee"), getDay(DATE)?.notes?.coffee])
      .toEqual([expect.objectContaining({ components: [WHOLE_MILK], time: "09:45" }), "Earlier note"]);
    await editC({ planned: [], components: null, note: "  " });
    expect([ovOf("coffee"), getDay(DATE)?.notes?.coffee])
      .toEqual([expect.objectContaining({ components: [], followPlan: true, time: "09:45" }), undefined]);
    await editC({ planned: [], components: [WHOLE_MILK], time: "09:45" });
    await editC({ planned: [], time: null });
    expect(ovOf("coffee")).toMatchObject({ components: [WHOLE_MILK], mutationId: expect.any(String) });
    expect(ovOf("coffee")?.time).toBeUndefined();
  });
  it.each(["24:00", "12:60", "9:15", "", "-1:00"])("rejects invalid time %s", async (time) => {
    await editC({ planned: [], note: "Keep me", time: "08:00" });
    const before = structuredClone(getDay(DATE)), opsBefore = await allOps(h);
    await expect(editC({ planned: [], components: [WHOLE_MILK], note: "Must not land", time }))
      .rejects.toThrow("valid meal time");
    expect([getDay(DATE), await allOps(h)]).toEqual([before, opsBefore]);
  });
  it("rolls back on enqueue failure, serializes concurrent writes and keeps legacy updatedAt", async () => {
    await editC({ planned: [], note: "Existing", time: "08:00" });
    const before = structuredClone(getDay(DATE)), opsBefore = await allOps(h);
    const spy = vi.spyOn(outbox, "enqueueWithRow").mockRejectedValueOnce(new Error("Disk unavailable"));
    await expect(editC({ planned: [], components: [WHOLE_MILK], note: "Replacement", time: "10:15" }))
      .rejects.toThrow("Disk unavailable");
    spy.mockRestore(); expect([getDay(DATE), await allOps(h)]).toEqual([before, opsBefore]);
    await reset();
    const failSpy = vi.spyOn(outbox, "enqueueWithRow").mockRejectedValueOnce(new Error("Disk unavailable"));
    const settled = await Promise.allSettled([editC({ planned: [], time: "08:15" }),
      editM({ planned: [], time: "13:00" }, "lunch")]);
    failSpy.mockRestore();
    expect([settled.map((r) => r.status), Object.keys(getDay(DATE)?.itemOverrides ?? {}),
      (await allOps(h)).map((op) => [op.kind, op.base_rev])])
      .toEqual([["rejected", "fulfilled"], ["meal-1"], [["create", null]]]);
    await reset();
    await Promise.all([editC({ planned: [], time: "08:15", note: "Coffee" }),
      editM({ planned: [], time: "13:00", note: "Lunch" }, "lunch")]);
    const day = getDay(DATE)!, ops = await allOps(h);
    expect([Object.keys(day.itemOverrides ?? {}).sort(), day.notes, ops.map((op) => [op.kind, op.base_rev])])
      .toEqual([["coffee", "meal-1"], { coffee: "Coffee", "meal-1": "Lunch" }, [["create", null], ["update", 1]]]);
    expect(ops[1].payload.item_overrides).toEqual(day.itemOverrides);
    expect(await getRow(h, "plan_days", DATE)).toMatchObject({ rev: 2, item_overrides: day.itemOverrides });
    await Promise.all([toggleFloorDay(DATE), toggleFloorDay(DATE),
      saveSwap(DATE, "meal-1", "lunch"), saveSwap(DATE, "meal-2", "dinner")]);
    expect(getDay(DATE)).toMatchObject({ floorDay: false, swaps: { "meal-1": "lunch", "meal-2": "dinner" } });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-09-14T10:00:00Z")); updateDay(DATE, { gut: "good" });
      vi.setSystemTime(new Date("2026-09-14T10:10:00Z")); await editC({ planned: [], time: "08:15" });
      expect(getDay(DATE)?.updatedAt).toBe("2026-09-14T10:00:00.000Z");
    } finally { vi.useRealTimers(); }
  });
});
