import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComposedMeal } from "@/lib/coach/compose";
import { uiBlockSchema } from "@/lib/coach/ui-blocks";
import { REVISION_ROW } from "../context-fixtures";
import { makeFakeDb, runFakeTurn, savedAssistant, type FakeQuery, type Write } from "../_w4c1_db";

const req0 = {
  threadId: null, messageId: "3f1b1a2c-0000-4000-8000-000000000010",
  text: "What would you ask next?", now: "2026-09-19T10:00:00-06:00", tz: "America/Denver",
};
const TARGET = { ...REVISION_ROW, id: "target-1", user_id: "user-1", rev: 1 };
const sample = (value: number, d = "2026-09-19") => ({
  value, unit: "kg", start_time: `${d}T08:00:00.000Z`, end_time: `${d}T08:00:00.000Z`,
  tz: "America/Denver", device_label: null, vendor_sample_id: `sample-${d}`, health_sources: { kind: "device" },
});
type EntryVals = { kcal?: number; protein?: number; carbs?: number; fat?: number | null; partial?: boolean };
const entry = (d: string, v: EntryVals = {}) => ({
  id: `entry-${d}`, local_date: d, eaten_at: `${d}T18:00:00.000Z`, slot: "meal-1", note: null,
  log_items: [{ seq: 0, grams: 100, food_ref_id: `food-${d}`, nutrition_partial: v.partial ?? false, snapshot: {
    energy_kcal_calc: { amount: v.kcal ?? (d === "2026-09-19" ? 1400 : 1250) },
    protein: { amount: v.protein ?? 80 }, carbohydrate: { amount: v.carbs ?? 150 },
    ...(v.fat === null ? {} : { fat_total: { amount: v.fat ?? 45 } }),
  } }],
});
const rows = (entries: ReturnType<typeof entry>[], profiles: unknown[] = [TARGET], plans: Record<string, unknown>[] = []) =>
  (q: FakeQuery) => ({
    error: null,
    data: q.table === "target_profiles" ? profiles
      : q.table === "log_entries" ? entries
        : q.table === "plan_days" ? plans
          : q.table === "daily_energy" && q.columns === "local_date"
            ? [...entries].sort((a, b) => b.local_date.localeCompare(a.local_date)).map(({ local_date }) => ({ local_date }))
            : [],
  });
const foodHit = (i: number) => ({
  foodRefId: `food-${i}`, catalogFoodRevisionId: i + 1, name: `Food ${i}`,
  brand: null, kcalPer100g: 100 + i, prefStatus: null, allergenTags: [], category: [],
});
const composedMeal: ComposedMeal = {
  wish: "chicken rice bowl", slot: "meal-2",
  items: [
    { name: "Chicken breast", foodRefId: "food-chicken", catalogFoodRevisionId: 71, grams: 120,
      kcalPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6,
      macros: { kcal: 198, protein: 37.2, carbs: 0, fat: 4.3 }, verdict: "allowed" },
    { name: "Avocado", foodRefId: "food-avocado", catalogFoodRevisionId: 72, grams: 50,
      kcalPer100g: 160, proteinPer100g: 2, carbsPer100g: 8.5, fatPer100g: 14.7,
      macros: { kcal: 80, protein: 1, carbs: 4.3, fat: 7.4 }, verdict: "allowed", addedFor: "fat" },
  ],
  totals: { kcal: 278, protein: 38.2, carbs: 4.3, fat: 11.7 },
  target: { kcal: 300, protein: 40, carbs: 5, fat: 12 }, flagged: [], fitsTarget: true,
};
const intent = (chart: string, days?: number) => ({
  intent: "show_chart", confidence: 0.98, args: { chart, ...(days ? { days } : {}) },
  argConfidence: { chart: 1, ...(days ? { days: 1 } : {}) }, raw: {},
});
const toolCallsOf = (w: Write[]) => savedAssistant(w)!.tool_calls as { calls: { result?: unknown }[]; blocks: unknown[] };
const daysBack = (end: string, n: number) => Array.from({ length: n }, (_, i) =>
  new Date(Date.parse(`${end}T12:00:00.000Z`) - i * 86_400_000).toISOString().slice(0, 10));
const toolThen = (calls: { name: string; args: Record<string, unknown> }[], text: string) =>
  vi.fn().mockResolvedValueOnce({ kind: "tool", calls }).mockResolvedValueOnce({ kind: "final", text });
const pts = (b: unknown, label: string) => {
  const block = b as { kind?: string; series: { label: string; points: { x: string; y: number | null; partial?: boolean }[] }[] };
  return (block.kind === "chart" ? block.series : []).find((r) => r.label === label)?.points;
};

async function run(opts: {
  answer?: (q: FakeQuery) => { data: unknown[]; error: unknown };
  req?: Partial<typeof req0>; generate?: ReturnType<typeof vi.fn>;
  intent?: unknown; ports?: Record<string, unknown>; signal?: AbortSignal;
}) {
  const db = makeFakeDb({ answer: opts.answer });
  const generate = opts.generate ?? vi.fn();
  const result = await runFakeTurn(db.client, "user-1", { ...req0, ...opts.req }, {
    generate: generate as never, classifyIntent: vi.fn().mockResolvedValue(opts.intent ?? null) as never,
    ...(opts.ports ? { ports: opts.ports } : {}), ...(opts.signal ? { signal: opts.signal } : {}),
  });
  return { ...db, result, generate, block: result.messages.at(-1)?.blocks?.[0] };
}

describe("server block persistence", () => {
  beforeEach(() => vi.stubEnv("COACH_ENABLED", "1"));
  afterEach(() => vi.unstubAllEnvs());

  it("validates and persists hydrated blocks on the assistant message", async () => {
    const generate = toolThen([{ name: "quick_replies", args: { options: ["Show today", "Plan tomorrow"] } }], "Which would help?");
    const { result, writes } = await run({ generate });
    const { blocks } = toolCallsOf(writes);
    expect(blocks).toHaveLength(1);
    expect(uiBlockSchema.parse(blocks[0])).toMatchObject({ kind: "quick_replies", options: ["Show today", "Plan tomorrow"] });
    expect(blocks.some((b) => uiBlockSchema.parse(b).kind === "next_action_chip")).toBe(false);
    expect(result.messages.at(-1)?.blocks).toEqual(
      blocks.map((b) => ({ ...(b as object), provenance: { ai: true, source: "model", purpose: "coach" } })));
    expect(result.provenance).toEqual({ ai: true, source: "model", purpose: "coach" });
    expect(writes.map((w) => w.table)).not.toEqual(
      expect.arrayContaining(["health_samples", "log_entries", "plan_days", "user_food_prefs", "user_settings"]));
  });

  it.each([
    ["invalid tool args", [{ name: "quick_replies", args: { options: ["Only one"] } }], undefined,
      "Tell me what you prefer.", "invalid_arguments"],
    ["hydration failure", [{ name: "show_chart", args: { chart: "weight_trend", days: 30 } }],
      ({ table }: FakeQuery) => ({ data: [], error: table === "health_samples" ? { message: "read failed" } : null }),
      "I could not load that chart right now.", null],
  ])("degrades %s cleanly without persisting invalid blocks", async (_label, calls, answer, reply, errTag) => {
    const { result, writes } = await run({ generate: toolThen(calls, reply), answer });
    expect(result).toMatchObject({ messages: [{ role: "user" }, { role: "assistant", content: reply }] });
    expect(toolCallsOf(writes).blocks).toEqual([]);
    if (errTag) expect(JSON.stringify(toolCallsOf(writes))).toContain(errTag);
  });

  it("hydrates weight history without writing the series into the model transcript", async () => {
    const generate = toolThen([{ name: "show_chart", args: { chart: "weight_trend", days: 30 } }], "Here is your weight trend.");
    const { result, writes, block } = await run({
      answer: ({ table }) => ({ data: table === "health_samples" ? [sample(57.6, "2026-09-18"), sample(58)] : [], error: null }),
      req: { text: "Show my weight trend" }, generate,
    });
    const transcript = (generate.mock.calls[1][0] as { payload: { parts: { text: string }[] } }).payload.parts[0].text;
    expect(transcript).toContain('"block":"chart"');
    expect(transcript).toContain('"points":2');
    expect(transcript).not.toContain('"series"');
    expect(transcript).not.toMatch(/127(?:\.0|\.9)?/);
    expect(block).toMatchObject({ kind: "chart", chart: "weight_trend", series: [{ points: expect.any(Array) }] });
    expect(result.messages.at(-1)?.blocks).toHaveLength(1);
    expect(JSON.stringify(toolCallsOf(writes).calls)).not.toContain("127");
  });

  it.each([[11, true], [10, false]] as const)("returns ten of %i food-search hits (truncated=%s)", async (n, truncated) => {
    const hits = Array.from({ length: n }, (_, i) => foodHit(i + 1));
    const searchFoods = vi.fn(async (_u: string, _q: string, lim: number) => hits.slice(0, lim));
    const { writes } = await run({
      generate: toolThen([{ name: "search_foods", args: { query: "food", intent: "browse", limit: 10 } }], "Here are the matches."),
      ports: { searchFoods },
    });
    expect(searchFoods).toHaveBeenCalledWith("user-1", "food", 11);
    const { blocks } = toolCallsOf(writes);
    const b = uiBlockSchema.parse(blocks[0]);
    expect(b).toMatchObject({ kind: "food_search", truncated });
    expect(b.kind === "food_search" ? b.results : []).toHaveLength(10);
    expect(blocks).toHaveLength(1);
  });

  it("persists named food-idea acknowledgement separately from the full block", async () => {
    const { writes } = await run({
      generate: toolThen([{ name: "compose_meal", args: { wish: "chicken rice bowl", slot: "meal-2" } }], "Here is the meal."),
      ports: { compose: async () => composedMeal },
    });
    const tc = toolCallsOf(writes);
    expect(tc.calls[0].result).toEqual({
      ok: true, block: "food_ideas", ideas: [{
        wish: "chicken rice bowl", slot: "meal-2", itemNames: ["Chicken breast", "Avocado"],
        composerAdded: [{ name: "Avocado", for: "fat" }], fitsTarget: true,
      }],
    });
    expect(JSON.stringify(tc.calls[0].result)).not.toMatch(/"(?:totals|target|kcal)"\s*:/i);
    expect(uiBlockSchema.parse(tc.blocks[0])).toMatchObject({
      kind: "food_ideas", ideas: [{
        items: [{ name: "Chicken breast", grams: 120 }, { name: "Avocado", grams: 50 }],
        totals: composedMeal.totals, target: composedMeal.target,
      }],
    });
    expect(tc.blocks).toHaveLength(2);
    expect(uiBlockSchema.parse(tc.blocks[1])).toMatchObject({ kind: "next_action_chip", action: "pick_suggestion" });
  });

  it.each([["show my weight trend", "weight_trend"], ["how am I doing this week", "kcal_week"]] as const)(
    "fast-paths %s to a hydrated block without calling Gemini", async (text, chart) => {
      const nr = rows([entry("2026-09-10"), entry("2026-09-19")]);
      const { result, generate, block } = await run({
        answer: (q) => q.table === "health_samples" ? { data: [sample(58)], error: null } : nr(q),
        req: { text }, intent: intent(chart),
      });
      expect(generate).not.toHaveBeenCalled();
      expect(result).toMatchObject({ fastPath: true, toolsUsed: ["show_chart"] });
      expect(block).toMatchObject({ kind: "chart", chart });
      if (chart === "kcal_week") {
        expect(block).toMatchObject({
          days: 10, start: "2026-09-10", end: "2026-09-19", partial: true,
          caption: "Calories, Sep 10 – Sep 19, 2026 (2 logged days)",
        });
        expect((block as { series: { points: unknown[] }[] }).series[0].points).toEqual([
          { x: "2026-09-10", y: 1250 }, { x: "2026-09-19", y: 1400, partial: true },
        ]);
      }
    });

  it("bounds the logged-date query and renders the latest seven of forty logged days", async () => {
    const dates = daysBack("2026-09-19", 40);
    const { block, queries } = await run({
      answer: rows(dates.map((d) => entry(d))), req: { text: "How am I doing this week?" }, intent: intent("kcal_week"),
    });
    expect(queries.filter((q) => q.columns === "local_date")).toEqual([expect.objectContaining({
      table: "daily_energy", equals: { user_id: expect.any(String) }, gte: { local_date: "2026-06-22" },
      lte: { local_date: "2026-09-19" }, limit: 7, orders: [{ column: "local_date", ascending: false }],
    })]);
    const entryReads = queries.filter((q) => q.table === "log_entries");
    expect(entryReads).toHaveLength(1);
    expect(entryReads[0].in?.local_date).toEqual(dates.slice(0, 7).reverse());
    expect(block).toMatchObject({ kind: "chart", chart: "kcal_week", days: 7, start: "2026-09-13" });
    expect((block as { series: { points: unknown[] }[] }).series[0].points).toHaveLength(7);
  });

  it("fast-paths a two-week macros trend in one bounded read per table", async () => {
    const { result, block, queries } = await run({
      answer: rows([entry("2026-09-10"), entry("2026-09-19")]),
      req: { text: "show my macros over the last 2 weeks" }, intent: intent("macros_trend", 14),
    });
    for (const t of ["log_entries", "plan_days"]) {
      expect(queries.filter((q) => q.table === t && q.gte?.local_date !== undefined))
        .toEqual([expect.objectContaining({ gte: { local_date: "2026-09-06" }, lte: { local_date: "2026-09-19" } })]);
    }
    expect(queries.filter((q) => q.table === "daily_energy" && q.columns === "local_date")).toEqual([]);
    expect(result).toMatchObject({ fastPath: true, toolsUsed: ["show_chart"] });
    expect(block).toMatchObject({ kind: "chart", chart: "macros_trend", days: 14, unit: "g", start: "2026-09-06", end: "2026-09-19" });
    expect(pts(block, "Protein")).toEqual([{ x: "2026-09-10", y: 80 }, { x: "2026-09-19", y: 80, partial: true }]);
    expect(pts(block, "Protein target")?.map((p) => p.x)).toEqual(["2026-09-10", "2026-09-19"]);
  });

  it("charts bounds around local midnight, follows target revisions and replays the saved block", async () => {
    const rev = (id: string, d: string, r: number, p: number) => ({ ...TARGET, id, effective_from: d, rev: r, protein_g: p,
      training_macros: { kcal: 2200, protein: p, carbs: 250, fat: 80 }, rest_macros: { kcal: 1800, protein: p, carbs: 150, fat: 80 } });
    const entries = ["2026-09-05", "2026-09-06", "2026-09-11", "2026-09-12", "2026-09-19", "2026-09-20"].map((d) => entry(d));
    const { block, writes, queries } = await run({
      answer: rows(entries, [TARGET, rev("target-2", "2026-09-12", 2, 140), rev("target-3", "2026-09-25", 3, 999)]),
      req: { now: "2026-09-19T23:30:00-06:00", text: "protein over 2 weeks" }, intent: intent("macros_trend", 14),
    });
    expect(block).toMatchObject({ chart: "macros_trend", start: "2026-09-06", end: "2026-09-19" });
    expect(pts(block, "Protein")?.map((p) => p.x)).toEqual(["2026-09-06", "2026-09-11", "2026-09-12", "2026-09-19"]);
    expect(pts(block, "Protein target")?.map((p) => p.y)).toEqual([120, 120, 140, 140]);
    expect(queries.find((q) => q.table === "target_profiles")?.lte).toEqual({ effective_from: "2026-09-19" });
    expect(uiBlockSchema.parse(toolCallsOf(writes).blocks[0])).toEqual(block);
  });

  it("charts unmeasured fat as blank, partial days and today as floors", async () => {
    const { block } = await run({
      answer: rows([
        entry("2026-09-15", { fat: null }), entry("2026-09-16", { protein: 90, partial: true }),
        entry("2026-09-17", { protein: 0, fat: 0 }), entry("2026-09-19", { protein: 30 }),
      ], [TARGET], [{ local_date: "2026-09-18", eaten_slots: [], day_complete_at: null }]),
      req: { text: "macros this week" }, intent: intent("macros_trend", 7),
    });
    expect(block).toMatchObject({ chart: "macros_trend", partial: true });
    expect(pts(block, "Fat")).toEqual([
      { x: "2026-09-15", y: null, partial: true }, { x: "2026-09-16", y: 45, partial: true },
      { x: "2026-09-17", y: 0 }, { x: "2026-09-19", y: 45, partial: true },
    ]);
    expect(pts(block, "Protein")).toEqual([
      { x: "2026-09-15", y: 80 }, { x: "2026-09-16", y: 90, partial: true },
      { x: "2026-09-17", y: 0 }, { x: "2026-09-19", y: 30, partial: true },
    ]);
    expect(pts(block, "Fat target")?.map((p) => p.x)).toEqual(["2026-09-16", "2026-09-17", "2026-09-19"]);
  });

  it("hands the model only chart name and point count, never values or dates", async () => {
    const dates = ["2026-09-08", "2026-09-10", "2026-09-12", "2026-09-14", "2026-09-16"];
    const vals = dates.map((_, i) => ({
      kcal: 1611.37 + i * 101.13, protein: 61.37 + i * 7.11, carbs: 141.29 + i * 9.17, fat: 37.43 + i * 3.19, partial: i === 2,
    }));
    const generate = vi.fn()
      .mockResolvedValueOnce({ kind: "tool", calls: [{ name: "show_chart", args: { chart: "macros_trend", days: 30 } }] })
      .mockResolvedValueOnce({ kind: "tool", calls: [{ name: "show_chart", args: { chart: "macros_trend", days: 14 } }] })
      .mockResolvedValueOnce({ kind: "final", text: "Here is your month." });
    const { block, writes } = await run({
      answer: rows(dates.map((d, i) => entry(d, vals[i]))), req: { text: "how did my month go" }, generate,
    });
    expect(block).toMatchObject({ kind: "chart", chart: "macros_trend", days: 30, partial: true });
    const afterChart = JSON.stringify(generate.mock.calls.slice(1));
    expect(afterChart).toContain('\\"chart\\":\\"macros_trend\\"');
    expect(afterChart).toContain('\\"points\\":30');
    const tc = toolCallsOf(writes);
    expect(tc.blocks).toHaveLength(1);
    const toolResults = JSON.stringify(tc.calls.map((c) => c.result));
    const leaks = [...dates, "Sep 8", "Sep 16", "Protein target", "Carbs target", "partial",
      ...vals.flatMap((d) => [d.kcal, d.protein, d.carbs, d.fat]).map((v) => String(Math.round(v * 100) / 100))];
    for (const leak of leaks) {
      expect(afterChart, leak).not.toContain(leak);
      expect(toolResults, leak).not.toContain(leak);
    }
  });

  it("gives the reply's one block slot to a chart over an earlier non-chart block", async () => {
    const generate = toolThen([
      { name: "quick_replies", args: { options: ["Calories", "Protein"] } },
      { name: "show_chart", args: { chart: "kcal_week", days: 14 } },
    ], "Here you go.");
    const { result } = await run({ answer: rows([entry("2026-09-10"), entry("2026-09-18")]), req: { text: "how am I eating" }, generate });
    expect(result.messages.at(-1)?.blocks).toEqual([expect.objectContaining({ kind: "chart", chart: "kcal_week", days: 14 })]);
  });

  it.each([
    [14, "kcal_week", "Here are your calories by logged day."],
    [30, "kcal_week", "Here are your calories by week (daily averages)."],
    [30, "macros_trend", "Here are your protein, carbs and fat by week (daily averages)."],
  ] as const)("fast-path copy for a %i-day %s names how it is grouped", async (days, chart, copy) => {
    const { result } = await run({
      answer: rows(daysBack("2026-09-18", 20).map((d) => entry(d))), req: { text: "calories trend" }, intent: intent(chart, days),
    });
    expect(result).toMatchObject({ fastPath: true });
    expect(result.messages.at(-1)?.content).toBe(copy);
  });

  it("stops chart reads when the caller's signal aborts, and still finishes the turn", async () => {
    const gone = new AbortController();
    gone.abort(new Error("phone left"));
    const { result, queries } = await run({
      answer: rows([entry("2026-09-18")]), req: { text: "macros trend" }, intent: intent("macros_trend", 14), signal: gone.signal,
    });
    expect(result.messages.at(-1)?.blocks ?? []).toEqual([]);
    expect(queries.filter((q) => q.table === "log_entries" && q.gte)).toEqual([]);
  });
});
