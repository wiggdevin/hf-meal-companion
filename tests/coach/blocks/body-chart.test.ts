// The coach draws sleep, steps, water and training from what was recorded, for the signed-in person only.
import { describe, expect, it } from "vitest";
import { runDirectBlockTool } from "@/lib/coach/blocks";
import { bodyChartReply, bodyChartSpan, bodyDaysOf, bodySummary, hydrateBodyChart } from "@/lib/coach/blocks/hydrate-body-chart";
import { bodyChartOf, isBodyTrendCommand } from "@/lib/coach/chart-grammar";
import { BLOCK_REGISTRY } from "@/lib/coach/registry";
import { chartBlockV1Schema, type ChartBlockV1 } from "@/lib/coach/ui-blocks";
import { makeFakeDb, type Row } from "@/tests/coach/_w4c1_db";
import { makeHydrationCtx } from "@/tests/coach/blocks/_w4c1_b2_helpers";

const TODAY = "2026-09-18";
const sample = (user_id: string, type: string, value: number, unit: string, start_time: string, end_time = start_time): Row => ({
  id: `${user_id}:${type}:${start_time}`, user_id, type, value, unit, start_time, end_time, tz: "UTC", device_label: "ring", vendor_sample_id: null, health_sources: { kind: "oura" } });
const night = (user: string, morning: string, minutes: number) => {
  const end = Date.parse(`${morning}T07:00:00.000Z`);
  return sample(user, "sleep_asleep", minutes, "min", new Date(end - (minutes + 20) * 60_000).toISOString(), new Date(end).toISOString());
};
const steps = (user: string, day: string, count: number) => sample(user, "step_count", count, "count", `${day}T12:00:00.000Z`, `${day}T13:00:00.000Z`);
const workout = (user_id: string, start: string, minutes: number, over: Row = {}): Row => ({
  id: `${user_id}:${start}:${String(over.source_id ?? "hand")}`, user_id, deleted_at: null, source_id: null, request_id: null, modality: "strength", title: null, start_time: start,
  end_time: new Date(Date.parse(start) + minutes * 60_000).toISOString(), tz: "UTC", active_kcal: null, distance_m: null, avg_hr_bpm: null, rpe: null, notes: null, rev: 1,
  vendor_workout_id: null, created_at: start, health_sources: null, ...over });
const TABLES: Record<string, Row[]> = {
  health_samples: [night("a", "2026-09-16", 420), night("a", "2026-09-18", 480), night("b", "2026-09-17", 200),
    steps("a", "2026-09-15", 8000), steps("a", "2026-09-17", 11000), steps("a", TODAY, 2500), steps("b", "2026-09-17", 31337),
    sample("a", "sleep_asleep", 40, "min", "2026-09-14T14:00:00.000Z", "2026-09-14T14:40:00.000Z")],
  manual_sleep_logs: [{ id: "m1", user_id: "a", deleted_at: null, local_date: "2026-09-16", start_time: "2026-09-16T23:00:00.000Z", end_time: "2026-09-17T05:30:00.000Z",
    duration_minutes: 390, quality: null, notes: null, rev: 1, created_at: "2026-09-17T06:00:00.000Z", updated_at: "2026-09-17T06:00:00.000Z" }],
  water_log: [{ user_id: "a", local_date: "2026-09-17", cups: 7 }, { user_id: "a", local_date: TODAY, cups: 2 }, { user_id: "b", local_date: "2026-09-17", cups: 13 }],
  health_workouts: [workout("a", "2026-09-17T17:00:00.000Z", 60), workout("a", "2026-09-17T20:00:00.000Z", 20, { modality: "recovery" }), workout("a", "2026-09-01T17:00:00.000Z", 45),
    // The same lift from a watch: one workout, not two.
    workout("a", "2026-09-17T17:02:00.000Z", 58, { source_id: "s1", vendor_workout_id: "v1", health_sources: { kind: "apple_healthkit" } }),
    workout("b", "2026-09-16T17:00:00.000Z", 300)],
  training_import_links: [], user_settings: [{ user_id: "a", diet_prefs: { flags: [], water: { unit: "cups" } } }],
};
const chart = async (args: object, user = "a", tables = TABLES) => {
  const out = await runDirectBlockTool("show_chart", args, makeHydrationCtx("chart-1", { admin: makeFakeDb({ tables }).client, userId: user, date: TODAY, tz: "UTC" }));
  if (out.block) expect(chartBlockV1Schema.safeParse(out.block).success).toBe(true);
  return { block: out.block as ChartBlockV1 | null, data: out.data as Record<string, unknown> };
};

describe("the days of a chart", () => {
  it("puts sleep on the morning it ended, measured or typed, and leaves a nap out", async () => {
    const { block, data } = await chart({ chart: "sleep_trend" });
    expect(block).toMatchObject({ chart: "sleep_trend", days: 14, start: "2026-09-05", end: TODAY, unit: "min", caption: "Sleep, Sep 5 – Sep 18, 2026 (3 nights)",
      series: [{ label: "Sleep", points: [{ x: "2026-09-16", y: 420 }, { x: "2026-09-17", y: 390 }, { x: TODAY, y: 480 }] }] });
    expect(data).toMatchObject({ ok: true, chart: "sleep_trend", summary: "Average 7 h 10 min a night over 3 nights" });
  });
  it("marks today as not over for steps and water, and keeps it out of the average", async () => {
    const walked = await chart({ chart: "steps_trend", days: 7 });
    expect(walked.block?.series[0].points).toEqual([{ x: "2026-09-15", y: 8000 }, { x: "2026-09-17", y: 11000 }, { x: TODAY, y: 2500, partial: true }]);
    expect(walked.data.summary).toBe("Average 9,500 steps a day over 2 days");
    const drunk = await chart({ chart: "water_trend", days: 7 });
    expect([drunk.block?.unit, drunk.block?.partial, drunk.data.summary]).toEqual(["cups", true, "Average 7 cups a day over 1 day"]);
    expect((await chart({ chart: "water_trend" }, "b")).data.summary, "ounces when no unit was picked").toBe("Average 104 oz a day over 1 day");
  });
  it("adds up training, one workout once, in whole weeks", async () => {
    const { block, data } = await chart({ chart: "training_trend" });
    expect([block?.days, block?.start]).toEqual([28, "2026-08-22"]);
    expect(block?.series).toEqual([{ label: "Training", points: [{ x: "2026-09-01", y: 45 }, { x: "2026-09-17", y: 78 }] }, { label: "Workouts", points: [{ x: "2026-09-01", y: 1 }, { x: "2026-09-17", y: 2 }] }]);
    expect(data.summary).toBe("3 workouts, 2 h 3 min in all");
    expect([7, 14, 20, 30, 90].map((days) => bodyChartSpan("training_trend", days))).toEqual([7, 14, 14, 28, 84]);
    expect(bodyChartSpan("sleep_trend", 30)).toBe(30);
  });
  it("says plainly when nothing was recorded, and gives no card", async () => {
    for (const [name, said] of [["sleep_trend", "No sleep was recorded"], ["steps_trend", "No steps were recorded"], ["water_trend", "No water was logged"], ["training_trend", "No workout was recorded"]] as const)
      expect(await chart({ chart: name }, "nobody")).toEqual({ block: null, data: { available: false, message: `${said} in these days.` } });
  });
  it("a read that fails is an error, never an empty chart", async () => {
    const client = makeFakeDb({ tables: TABLES }).client as { from: (table: string) => unknown };
    const broken = { from: (table: string) => table === "water_log" ? { select: () => ({ eq: () => ({ gte: () => ({ lte: async () => ({ data: null, error: new Error("down") }) }) }) }) } : client.from(table) };
    await expect(runDirectBlockTool("show_chart", { chart: "water_trend" }, makeHydrationCtx("chart-1", { admin: broken as never, userId: "a", date: TODAY, tz: "UTC" }))).rejects.toThrow("down");
  });
});

describe("the words", () => {
  const range = { start: "2026-09-12", end: TODAY };
  const said = (name: "steps_trend" | "water_trend" | "sleep_trend", points: { date: string; value: number; partial?: true }[], waterUnit?: "ml") => {
    const block = hydrateBodyChart(name, { id: "c", range, points, waterUnit })!; return bodySummary(name, bodyDaysOf(block), block.unit);
  };
  it("name one, today alone, and minutes under an hour", () => {
    expect(said("steps_trend", [{ date: TODAY, value: 1, partial: true }])).toBe("1 step so far today");
    expect(said("water_trend", [{ date: "2026-09-17", value: 1900 }], "ml")).toBe("Average 1,900 ml a day over 1 day");
    expect(said("sleep_trend", [{ date: "2026-09-17", value: 45 }])).toBe("Average 45 min a night over 1 night");
    expect([bodyChartReply("sleep_trend", false), bodyChartReply("steps_trend", true), bodyChartReply("training_trend", true)])
      .toEqual(["Here is your sleep by night.", "Here are your steps by week (average a day).", "Here is your training by week."]);
  });
  it("leaves out a point outside the range", () => expect(hydrateBodyChart("steps_trend", { id: "c", range, points: [{ date: "2026-09-01", value: 5 }] })).toBeNull());
});

describe("which chart they ask for", () => {
  it.each([
    ["show my sleep this week", "sleep_trend"], ["graph my steps for the last month", "steps_trend"], ["show my water trend", "water_trend"], ["how much water did I drink this week", "water_trend"],
    ["chart my training over the last 8 weeks", "training_trend"], ["a graph of my weight training", "training_trend"], ["how many hours did I train, as a workout chart", "training_trend"],
    ["show my weight trend", null], ["show my calories this week", null], ["what's for dinner", null],
    // For the coach to read: two measures, one day, or the plan.
    ["show my sleep and steps", "unclear"], ["show my weight and my sleep", "unclear"], ["chart my protein on training days", "unclear"], ["show my water today", "unclear"],
    ["show my training this week", "unclear"], ["show my training plan chart", "unclear"], ["show my workouts", "unclear"],
  ])("%s", (text, name) => expect(bodyChartOf(text)).toBe(name));
  it("sends only the measure and the window to the quick reader", () => {
    expect(["show my sleep this week", "chart my steps for the last 30 days", "show me my water trend", "graph my workouts lately"].map(isBodyTrendCommand)).toEqual([true, true, true, true]);
    expect(["show my sleep, i was sick", "how has my sleep been", "show my sleep apnea trend", "i slept badly this week"].map(isBodyTrendCommand)).toEqual([false, false, false, false]);
  });
  it("the tool knows them all", () => {
    const { input } = BLOCK_REGISTRY.find((t) => t.name === "show_chart")!;
    for (const name of ["sleep_trend", "steps_trend", "water_trend", "training_trend"]) expect(input.safeParse({ chart: name, days: 30 }).success).toBe(true);
    expect(input.safeParse({ chart: "mood_trend" }).success).toBe(false);
  });
});
