import { expect, it, vi } from "vitest";
const captured = vi.hoisted(() => ({ ports: null as null | Record<string, unknown> }));
vi.mock("@/lib/coach/suggest", () => ({
  suggestOptions: vi.fn(async (_input: unknown, ports: Record<string, unknown>) => { captured.ports = ports; return []; }),
}));
import { occasionAt } from "@/lib/meals/occasion";
import { resolveSlotTimes } from "@/lib/plan";
import { scheduleFieldsFromRow } from "@/lib/plan-schedule";
import { defaultPorts } from "@/lib/server/coach-ports";
import { buildDayContext } from "@/lib/server/day-context";
import { slotClocksFor } from "@/lib/shopping/coverage";
import { seeded } from "../coach/context-fixtures";
const [DAY, TZ] = ["2026-09-15", "America/Denver"];
const settings = (row: Record<string, unknown>) => seeded({ user_settings: [{ meals_per_day: 3, ...row }] });
const profile = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [] } as never;
async function clockFor(row: Record<string, unknown>, slot: string) {
  const admin = settings(row);
  captured.ports = null;
  await defaultPorts(admin, admin, () => "id", { tz: TZ, date: DAY, now: `${DAY}T18:00:00.000Z` }, { profile })
    .suggest("u1", { kind: "meal", count: 3, slot: slot as never });
  return (captured.ports!.slotClock as (id: string) => Promise<string | null>)(slot);
}
it("maps saved slot times and shifts into day context, suggest_options, and planner clocks", async () => {
  expect((await buildDayContext(settings({ slot_times: { "meal-2": "09:30" } }), "u1", DAY, TZ))
    .slots.find((r) => r.slot === "meal-2")?.time).toBe("09:30");
  expect((await buildDayContext(settings({ shift_minutes: 60 }), "u1", DAY, TZ))
    .slots.find((r) => r.slot === "meal-3")?.time).toBe("19:30");
  const c2 = await clockFor({ slot_times: { "meal-2": "09:30" } }, "meal-2");
  expect([c2, occasionAt(c2), await clockFor({}, "meal-6")]).toEqual(["09:30", "breakfast", null]);
  const row = { slot_times: { "meal-1": "09:15" }, shift_minutes: 780 };
  const today = resolveSlotTimes("rest", { mealsPerDay: 3, slotTimes: { "meal-1": "09:15" }, shiftMinutes: 780 })
    .find((s) => s.slot === "meal-1")?.time;
  expect([today, scheduleFieldsFromRow(row).shiftMinutes]).toEqual(["22:15", 780]);
  expect(slotClocksFor({ mealCount: 3, ...scheduleFieldsFromRow(row) }).find((s) => s.slotId === "meal-1"))
    .toMatchObject({ time: today, occasion: "other" });
  expect((await buildDayContext(settings(row), "u1", DAY, TZ)).slots.find((s) => s.slot === "meal-1")?.time).toBe(today);
  expect(slotClocksFor({ mealCount: 3, ...scheduleFieldsFromRow({ shift_minutes: 1500 }) })[0].time)
    .toBe(resolveSlotTimes("rest", { mealsPerDay: 3, slotTimes: {}, shiftMinutes: 1500 })[0].time);
  expect([scheduleFieldsFromRow({ slot_times: { "meal-1": "7am", "meal-2": "09:30", "meal-3": 5 }, shift_minutes: "x" }),
    scheduleFieldsFromRow(null)]).toEqual([{ slotTimes: { "meal-2": "09:30" }, shiftMinutes: 0 }, { slotTimes: {}, shiftMinutes: 0 }]);
});
