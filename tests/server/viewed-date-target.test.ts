import { expect, it, vi } from "vitest";
import type { CoachTurnRequest } from "@/lib/coach/types";
import { suggestionTarget } from "@/lib/server/coach-ports";
import { accountClock, buildDayContext } from "@/lib/server/day-context";
import { MONDAY, REVISION_ROW, seeded, withTargets } from "../coach/context-fixtures";
const [TZ, TUESDAY, NOW] = ["America/Denver", "2026-09-15", Date.parse("2026-10-03T18:00:00.000Z")];
const turn = (d: string) => ({ threadId: null, messageId: "m1", text: "Suggest three meal options", surface: "plan",
  now: new Date(`${d}T12:00:00-06:00`).toISOString(), tz: TZ }) as unknown as CoachTurnRequest;
it("uses the turn's date, day type, target, and planning share (counting outside logs once)", async () => {
  expect([accountClock(turn(TUESDAY), NOW).date, accountClock(turn(MONDAY), NOW).date]).toEqual([TUESDAY, MONDAY]);
  const admin = seeded();
  const monday = withTargets(await buildDayContext(admin, "u1", MONDAY, TZ));
  const tuesday = withTargets(await buildDayContext(admin, "u1", TUESDAY, TZ, "meal-3"));
  expect(monday.dayType).not.toBe("rest");
  expect([monday.targets.kcal, tuesday.dayType, tuesday.targets.kcal]).toEqual([2200, "rest", 1800]);
  const target = await suggestionTarget(admin, "u1",
    { kind: "meal", count: 3, slot: "meal-3", fitRemaining: true }, accountClock(turn(TUESDAY), NOW));
  expect(tuesday.planningTarget).toBeDefined();
  expect(target!.kcal).toBeCloseTo(Math.min(tuesday.planningTarget!.kcal, tuesday.remaining.kcal), 5);
  expect(target!.kcal).toBeLessThan(1800);
  const open = tuesday.slots.filter((s) => s.slot.startsWith("meal-") && s.state !== "eaten");
  expect(tuesday.planningTarget!.kcal * open.length).toBeCloseTo(tuesday.remaining.kcal, 0);
});
it("re-plans an already-planned meal into the sheet share and keeps 4-meal revision east of UTC", async () => {
  const override = { baseMealId: null, title: "Whey protein shake",
    components: [{ name: "whey", qty: 62, unit: "g", role: "free", macros: { kcal: 544, protein: 55, carbs: 33, fat: 21 } }] };
  const admin = seeded({ plan_days: [{ day_type_override: null, floor_day: false, swaps: {}, slot_notes: {}, eaten_slots: {},
    item_overrides: { "meal-1": override } }], log_entries: [] });
  const day = withTargets(await buildDayContext(admin, "u1", TUESDAY, TZ, "meal-1"));
  const meals = day.slots.filter((s) => s.slot.startsWith("meal-")).length;
  expect(day.planningTarget!.kcal).toBeCloseTo(1800 / meals, 5);
  expect((await suggestionTarget(admin, "u1",
    { kind: "meal", count: 3, slot: "meal-1", fitRemaining: true }, { tz: TZ, date: TUESDAY }))!.kcal)
    .toBeCloseTo(1800 / meals, 5);
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-10-10T20:00:00.000Z"));
    const east = seeded({ target_profiles: [{ ...REVISION_ROW, effective_from: "2026-10-11" }], plan_days: [], log_entries: [] });
    const slots = withTargets(await buildDayContext(east, "u1", "2026-10-11", "Pacific/Auckland"))
      .slots.filter((s) => s.slot.startsWith("meal-"));
    expect([slots.map((s) => s.slot), slots.map((s) => s.time)])
      .toEqual([["meal-1", "meal-2", "meal-3", "meal-4"], ["08:00", "11:30", "15:00", "18:30"]]);
  } finally { vi.useRealTimers(); }
});
