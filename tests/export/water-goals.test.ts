/** T6 finding 3: exported water `goal` honors `plan_days.day_type_override` via `streamWater`. */
import { describe, expect, it, vi } from "vitest";
import { makeExportDb } from "./_helpers";

vi.mock("server-only", () => ({}));
const { dayTypeOverrides, waterGoalsFor } = await import("@/lib/server/export-water");
const { streamWater } = await import("@/lib/server/export");
// Monday (1) trains: 2026-09-14 is training, 2026-09-15 (Tue) is rest.
const SETTINGS = { water_goal_cups: 10, water_goal_cups_training: 12, water_goal_cups_rest: 9, training_weekdays: [1] };
describe("exported water goals and streamWater", () => {
  it("uses weekday defaults, honors locked day types, and falls back to legacy/8", () => {
    const empty = dayTypeOverrides([]), g0 = waterGoalsFor(SETTINGS, empty);
    expect([g0.forDate("2026-09-15"), g0.forDate("2026-09-14"), g0.goal_training_cups, g0.goal_rest_cups]).toEqual([9, 12, 12, 9]);
    const ov = dayTypeOverrides([{ local_date: "2026-09-15", day_type_override: "training-10" },
      { local_date: "2026-09-14", day_type_override: "rest" }, { local_date: "2026-09-16", day_type_override: null }]);
    const g1 = waterGoalsFor(SETTINGS, ov);
    expect([g1.forDate("2026-09-15"), g1.forDate("2026-09-14"), g1.forDate("2026-09-16"), ov.has("2026-09-16")])
      .toEqual([12, 9, 9, false]);
    expect([waterGoalsFor({ water_goal_cups: 11 }, empty).forDate("2026-09-15"),
      waterGoalsFor({}, empty).forDate("2026-09-15"), waterGoalsFor(null, empty).goal_training_cups]).toEqual([11, 8, 8]);
  });
  it("reports the locked day's goal and both day-type goals, or rest when Monday is locked rest", async () => {
    const db = (cups: [number, number], lockDate: string, override: string) => makeExportDb({
      user_settings: [{ user_id: "u1", ...SETTINGS }],
      water_log: [{ user_id: "u1", local_date: "2026-09-14", cups: cups[0] },
        { user_id: "u1", local_date: "2026-09-15", cups: cups[1] }],
      plan_days: [{ user_id: "u1", local_date: lockDate, day_type_override: override }] });
    const { client, calls } = db([4, 6], "2026-09-15", "training-10"), page = await streamWater(client, "u1", { limit: 50 });
    const inCalls = calls.flatMap((c) => c.filters.filter((f) => f.op === "in")
      .map((f) => ({ table: c.table, column: f.col, values: f.val })));
    expect([inCalls, page.rows, page.next_cursor]).toEqual([
      [{ table: "plan_days", column: "local_date", values: ["2026-09-14", "2026-09-15"] }],
      [{ local_date: "2026-09-14", cups: 4, goal: 12, goal_training_cups: 12, goal_rest_cups: 9 },
        { local_date: "2026-09-15", cups: 6, goal: 12, goal_training_cups: 12, goal_rest_cups: 9 }], null]);
    expect((await streamWater(db([3, 3], "2026-09-14", "rest").client, "u1", { limit: 50 })).rows.map((r) => r.goal))
      .toEqual([9, 9]);
  });
});
