/** skip_slot, restore_slot, and shift_schedule apply/undo guards. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { STAMP } from "./fixtures/rules-stamp";
import { expectAppliedToken, stubLocalStorage } from "./_w4c1_helpers";
import type { CoachAction } from "@/lib/coach/actions";
import type { ResolvedDay, ResolvedSlot, SlotId, SlotOverride, Store } from "@/lib/types";

const fake = vi.hoisted(() => ({ store: null as unknown as Store, writes: [] as { date: string; slot: string; override: unknown }[],
  resolveDay: vi.fn(), savePlanDay: vi.fn() }));
vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/store", async (orig) => ({ ...(await orig<typeof import("@/lib/store")>()), loadStore: () => fake.store }));
vi.mock("@/lib/resolve", async (orig) => {
  const real = await orig<typeof import("@/lib/resolve")>();
  fake.resolveDay.mockImplementation(real.resolveDay);
  return { ...real, resolveDay: fake.resolveDay };
});
vi.mock("@/lib/plan-day-client", () => ({
  savePlanDay: fake.savePlanDay,
  saveItemOverride: vi.fn(async (date: string, slot: SlotId, override: SlotOverride | null) => {
    fake.writes.push({ date, slot, override });
    const day = fake.store.days[date] ?? { date };
    const itemOverrides = { ...(day.itemOverrides ?? {}) };
    if (override === null) delete itemOverrides[slot];
    else itemOverrides[slot] = { ...override, mutationId: `m${fake.writes.length}` };
    fake.store = { ...fake.store, days: { ...fake.store.days, [date]: { ...day, itemOverrides } } };
    return fake.store.days[date];
  }),
}));

import { applyCoachAction, undoCoachAction } from "@/lib/coach/apply-client";
import { USED_BEFORE } from "@/lib/coach/apply-shared";
import { applyShiftSchedule, undoShiftSchedule } from "@/lib/coach/apply-schedule";
import { applyRestoreSlot, applySkipSlot, slotState, undoSkipSlot } from "@/lib/coach/apply-skip";
import { applyBindingFor } from "@/lib/coach/actions/apply";
import { coachActionSchema, groundedCoachActionSchema } from "@/lib/coach/actions";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { plannedSlotIds, scaledSlotTarget } from "@/lib/resolve";
import { defaultStore } from "@/lib/store";
import { TEST_USER } from "@/tests/helpers/account";

vi.stubGlobal("navigator", { onLine: false });

const DATE = "2026-10-03";
const S_DATE = "2026-09-21";
const DAY = { kcal: 2000, protein: 150, carbs: 200, fat: 66 };
const times = ["08:00", "10:30", "13:00", "16:30", "19:30"];
const mealSlots = ["meal-1", "meal-2", "meal-3", "meal-4", "meal-5"] as const;
const skipAct = (kind: "skip_slot" | "restore_slot", slot: string) => ({ kind, date: DATE, slot, actionId: "a1", flagged: [] }) as never;
const shiftAct = (scope: "all" | "remaining", minutes: number, actionId = "shift-1") =>
  ({ kind: "shift_schedule", actionId, flagged: [], date: S_DATE, minutes, scope }) as Extract<CoachAction, { kind: "shift_schedule" }>;
const slotOf = (slot: keyof NonNullable<Store["days"][string]["itemOverrides"]>) => fake.store.days[DATE].itemOverrides?.[slot];
const applied = (res: { status: string; token?: unknown }) => {
  if (res.status !== "applied") throw new Error(`expected applied, got ${res.status}`);
  return res.token as never;
};
const shiftStore = (itemOverrides: Partial<Store["days"][string]["itemOverrides"]> = {}): Store => ({
  firstOpenedAt: "2026-09-01T00:00:00.000Z", foods: {}, version: 1,
  settings: { slotTimes: Object.fromEntries(mealSlots.map((s, i) => [s, times[i]])), mealsPerDay: 5, shiftMinutes: 0,
    trainingKcal: null, restKcal: null, proteinG: null, proteinLocked: true, changedAt: null, trainingWeekdays: [1, 3, 4, 5] },
  days: { [S_DATE]: { date: S_DATE, eaten: { "meal-1": `${S_DATE}T08:00:00.000Z`, "meal-2": `${S_DATE}T10:30:00.000Z` },
    itemOverrides } },
});
const shiftDay = (): ResolvedDay => ({
  date: S_DATE, dayType: "training-10", isFloorDay: false, waterCups: 0, extras: [],
  targets: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, consumed: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
  slots: mealSlots.map((slot, i): ResolvedSlot => ({
    slot, time: times[i], label: slot, eaten: i < 2, eatenAt: i < 2 ? `${S_DATE}T${times[i]}:00.000Z` : undefined,
    meal: { id: `meal-${i}`, name: slot, slot, components: [], macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
      prepMinutes: 0, tags: [] }, components: [], macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
  })),
});

beforeEach(() => {
  unbindAccount(); bindAccount(TEST_USER); vi.clearAllMocks(); stubLocalStorage();
  const s = defaultStore();
  s.settings = { ...s.settings, trainingWeekdays: [], ruleReviewReady: true, activeTargetProfile: {
    revision: 1, training: DAY, rest: DAY, pins: { trainingKcal: null, restKcal: null, proteinG: null } } } as Store["settings"];
  fake.store = s; fake.writes = []; fake.savePlanDay.mockResolvedValue({ date: S_DATE });
});

describe("skip_slot, restore_slot & shift_schedule", () => {
  it("parses, clears/rebalances open meals, refuses eaten meals, and guards undo", async () => {
    expect([coachActionSchema.safeParse({ kind: "skip_slot", date: DATE, slot: "meal-5" }).success,
      coachActionSchema.safeParse({ kind: "skip_slot", date: DATE, slot: "coffee" }).success,
      groundedCoachActionSchema.safeParse({ kind: "restore_slot", date: DATE, slot: "meal-2", actionId: "a1", flagged: [] }).success,
      Boolean(applyBindingFor("skip_slot")), Boolean(applyBindingFor("restore_slot"))]).toEqual([true, false, true, true, true]);
    const slots = plannedSlotIds(fake.store, DATE, "rest");
    const [s0, s1, s2] = slots;
    const last = slots.at(-1)!;
    expect((await applySkipSlot(skipAct("skip_slot", last))).status).toBe("applied");
    expect(fake.writes).toEqual([{ date: DATE, slot: last, override: { baseMealId: null, components: [], cleared: true } }]);
    expect(scaledSlotTarget(fake.store, DATE, "rest", s0)?.kcal).toBeCloseTo(DAY.kcal / (slots.length - 1), 5);
    fake.writes = []; fake.store.days[DATE] = { date: DATE, eaten: { [s0]: `${DATE}T08:00:00Z` } };
    expect(await applySkipSlot(skipAct("skip_slot", s0))).toMatchObject({ status: "failed" });
    expect(fake.writes).toHaveLength(0);

    const time: SlotOverride = { baseMealId: "m1", components: [], followPlan: true, time: "13:15" };
    fake.store.days[DATE] = { date: DATE, itemOverrides: { [s1]: time } };
    const t1 = applied(await applySkipSlot(skipAct("skip_slot", s1)));
    expect(slotOf(s1)).toMatchObject({ cleared: true, time: "13:15" });
    await undoSkipSlot(t1);
    expect(slotOf(s1)).toMatchObject(time); expect(slotOf(s1)?.cleared).toBeUndefined();
    const t2 = applied(await applySkipSlot(skipAct("skip_slot", s1)));
    fake.store.days[DATE].itemOverrides![s1] = { baseMealId: null, components: [], title: "Later" };
    await expect(undoSkipSlot(t2)).rejects.toThrow("has changed since");
    fake.store.days[DATE] = { date: DATE, itemOverrides: { [s1]: { ...time } } };
    const t3 = applied(await applySkipSlot(skipAct("skip_slot", s1)));
    fake.store.days[DATE].itemOverrides![s1] = Object.fromEntries(Object.entries({ ...slotOf(s1)! }).reverse()) as SlotOverride;
    await undoSkipSlot(t3); expect(slotOf(s1)).toMatchObject(time);
    const mutable: SlotOverride = { ...time }; fake.store.days[DATE] = { date: DATE, itemOverrides: { [s1]: mutable } };
    const t4 = applied(await applySkipSlot(skipAct("skip_slot", s1))) as { previous: SlotOverride };
    mutable.cleared = true; mutable.time = "20:00"; expect(t4.previous).toEqual(time);

    const base: SlotOverride = { baseMealId: "m1", components: [], cleared: true };
    expect(slotState(base)).toBe(slotState({ cleared: true, components: [], baseMealId: "m1" }));
    expect(slotState({ ...base, mutationId: "a" })).not.toBe(slotState({ ...base, mutationId: "b" }));
    expect([slotState(base) === slotState({ ...base, title: "Later" }), slotState(null) === slotState(base)]).toEqual([false, false]);
    fake.store.days[DATE] = { date: DATE };
    const firstSkip = applied(await applySkipSlot(skipAct("skip_slot", s1)));
    applied(await applyRestoreSlot(skipAct("restore_slot", s1))); applied(await applySkipSlot(skipAct("skip_slot", s1)));
    const secondSkip = slotOf(s1);
    await expect(undoSkipSlot(firstSkip)).rejects.toThrow("has changed since");
    expect(slotOf(s1)).toEqual(secondSkip);
    applied(await applySkipSlot(skipAct("skip_slot", s2)));
    const firstRestore = applied(await applyRestoreSlot(skipAct("restore_slot", s2)));
    expect(slotOf(s2)).toMatchObject({ followPlan: true, components: [] });
    expect(typeof slotOf(s2)?.mutationId).toBe("string");
    await undoSkipSlot(firstRestore); expect(slotOf(s2)).toMatchObject({ cleared: true });
    const r1 = applied(await applyRestoreSlot(skipAct("restore_slot", s2)));
    applied(await applySkipSlot(skipAct("skip_slot", s2))); applied(await applyRestoreSlot(skipAct("restore_slot", s2)));
    const latest = slotOf(s2);
    await expect(undoSkipSlot(r1)).rejects.toThrow("has changed since");
    expect(slotOf(s2)).toEqual(latest);
    expect(await applyRestoreSlot(skipAct("restore_slot", s0))).toMatchObject({ status: "failed" });
  });

  it("shifts remaining/all slots, clamps at 23:59, undoes prior times, and stays idempotent", async () => {
    fake.resolveDay.mockReturnValue(shiftDay()); fake.store = shiftStore();
    const res = await applyShiftSchedule(shiftAct("remaining", 30));
    const rem = fake.savePlanDay.mock.calls[0][1].itemOverrides;
    expect(rem).toMatchObject({ "meal-3": { time: "13:30" }, "meal-4": { time: "17:00" }, "meal-5": { time: "20:00" } });
    expect([rem["meal-1"], rem["meal-2"]]).toEqual([undefined, undefined]);
    expect(res).toMatchObject({ status: "applied", token: { kind: "shift_schedule" } });
    fake.savePlanDay.mockClear(); await applyShiftSchedule(shiftAct("all", -60));
    const all = fake.savePlanDay.mock.calls[0][1].itemOverrides;
    expect(mealSlots.map((s) => [s, all[s].time])).toEqual([
      ["meal-1", "07:00"], ["meal-2", "09:30"], ["meal-3", "12:00"], ["meal-4", "15:30"], ["meal-5", "18:30"],
    ]);
    fake.savePlanDay.mockClear(); const late = shiftStore(); late.settings.slotTimes["meal-5"] = "23:45"; fake.store = late;
    await applyShiftSchedule(shiftAct("all", 30));
    expect(fake.savePlanDay.mock.calls[0][1].itemOverrides["meal-5"].time).toBe("23:59");
    const prior = { "meal-4": { baseMealId: "meal-3", components: [], followPlan: true, time: "17:15" } };
    fake.store = shiftStore(prior);
    const token = expectAppliedToken(await applyShiftSchedule(shiftAct("all", 30)), "shift_schedule");
    const moved = fake.savePlanDay.mock.lastCall![1].itemOverrides; fake.savePlanDay.mockClear();
    expect(await undoShiftSchedule(token), "nothing is moved here").toEqual({ already: true }); expect(fake.savePlanDay).not.toHaveBeenCalled();
    fake.store = shiftStore(moved); await undoShiftSchedule(token);
    expect(fake.savePlanDay.mock.calls[0][1].itemOverrides).toEqual(prior);
    fake.savePlanDay.mockClear(); const opts = { owner: TEST_USER, rules: STAMP, tz: "UTC" };
    const first = await applyCoachAction(shiftAct("remaining", 30, "same-id"), opts);
    expect(await applyCoachAction(shiftAct("remaining", 30, "same-id"), opts)).toEqual({ ...first, notices: [USED_BEFORE] });
    expect(fake.savePlanDay).toHaveBeenCalledTimes(1);
    if (first.status === "applied") await undoCoachAction("same-id", first.token);
  });
});
