import { describe, expect, it } from "vitest";
import { dayTypeFor as dt, mealCountFor, resolveSlotTimes as rs, shiftTime, slotListFor as sl } from "./plan";
import { defaultSettings } from "./store";
import { eatenSlotsSchema, itemOverridesSchema } from "./sync/plan-days-schema";
import { logCommitRequestSchema } from "./log/contract";

describe("plan & meal layout", () => {
  it.each([
    ["uses rest when no training weekdays are configured", () =>
      expect([dt("2026-09-07"), dt("2026-09-07", undefined, { trainingWeekdays: [] })]).toEqual(["rest", "rest"])],
    ["uses account weekdays and lets a date override win", () => {
      const s = { trainingWeekdays: [1, 3] };
      expect([dt("2026-09-07", undefined, s), dt("2026-09-09", undefined, s), dt("2026-09-10", undefined, s), dt("2026-09-07", "rest", s)])
        .toEqual(["training-10", "training-10", "rest", "rest"]);
    }],
    ["never gives any account the hard-coded Wednesday fasted session", () => {
      for (let d = 6; d <= 12; d += 1) {
        expect(dt(`2026-09-${String(d).padStart(2, "0")}`, undefined, { trainingWeekdays: [0, 1, 2, 3, 4, 5, 6] })).toBe("training-10");
      }
      for (let w = 0; w < 52; w += 1) {
        const x = new Date(2026, 8, 9 + 7 * w);
        const iso = `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
        expect(dt(iso, undefined, { trainingWeekdays: [3] })).toBe("training-10");
      }
    }],
    ["reads a fasted override saved on a date", () => expect(dt("2026-09-09", "training-7-fasted", { trainingWeekdays: [3] }))
      .toBe("training-7-fasted")],
    ["returns the complete slot list for each day type", () => (["training-10", "training-7-fasted", "rest"] as const)
      .forEach((t) => expect(sl(t)).toEqual(["meal-1", "meal-2", "meal-3"]))],
    ["applies per-slot times and the whole-day shift", () => {
      const times = rs("training-10", { slotTimes: { "meal-1": "12:30" }, shiftMinutes: -90 });
      expect([times.find((s) => s.slot === "meal-1")?.time, times.find((s) => s.slot === "meal-2")?.time]).toEqual(["11:00", "11:00"]);
    }],
    ["shifts and clamps inside one calendar day", () =>
      expect([shiftTime("08:00", 90), shiftTime("00:30", -90), shiftTime("23:30", 90)]).toEqual(["09:30", "00:00", "23:59"])],
    ["derives meal count from training target and accepts an explicit choice", () => {
      const s = defaultSettings();
      const base = mealCountFor(s);
      s.activeTargetProfile = { training: { kcal: 2400, protein: 140, carbs: 280, fat: 80 },
        rest: { kcal: 2000, protein: 140, carbs: 180, fat: 80 } };
      const four = mealCountFor(s);
      s.mealsPerDay = 6;
      expect([base, four, mealCountFor(s)]).toEqual([3, 4, 6]);
    }],
    ["shows only account meal slots and preserves per-slot time overrides", () => {
      const s = { ...defaultSettings(), mealsPerDay: 5, shiftMinutes: 15, slotTimes: { "meal-4": "18:00" } } as const;
      const five = ["meal-1", "meal-2", "meal-3", "meal-4", "meal-5"];
      expect([sl("training-10", s), sl("rest", s), rs("rest", s)]).toEqual([five, five, [
        { slot: "meal-1", time: "07:45" }, { slot: "meal-2", time: "10:45" }, { slot: "meal-3", time: "13:45" },
        { slot: "meal-4", time: "18:15" }, { slot: "meal-5", time: "19:45" },
      ]]);
    }],
    ["accepts the sixth meal in synced marks and a food log", () => expect([
      eatenSlotsSchema.safeParse({ "meal-6": { eaten_at: "2026-09-26T12:00:00Z", changed_at: "2026-09-26T12:00:00Z" } }).success,
      logCommitRequestSchema.safeParse({ entry_id: "00000000-0000-4000-8000-000000000001", eaten_at: "2026-09-26T12:00:00Z",
        tz: "America/Denver", local_date: "2026-09-26", slot: "meal-6", method: "plan", items: [{
          id: "00000000-0000-4000-8000-000000000002", seq: 0,
          food_ref_id: "00000000-0000-4000-8000-000000000003", qty: 1, unit: "cup", grams: 160 }] }).success,
    ]).toEqual([true, true])],
    ["syncs per-date add and remove markers without a meal item", () => {
      const p = itemOverridesSchema.safeParse({ "meal-5": { baseMealId: null, components: [], added: true },
        "meal-6": { baseMealId: null, components: [], removed: true } });
      expect([p.success, p.success && p.data["meal-5"]?.added, p.success && p.data["meal-6"]?.removed]).toEqual([true, true, true]);
    }],
  ])("%s", (_l, run) => run());
});
