import { describe, expect, it } from "vitest";
import { ruleId } from "@/lib/policy/profiles/types";
import { hydrateResolvedTool, runDirectBlockTool, type BlockHydrationContext } from "@/lib/coach/blocks";
import { hydrateChart, rangeLabel, trendByWeek, trendDays, type NutritionChartRow } from "@/lib/coach/blocks/hydrate-chart";
import { hydrateComparison } from "@/lib/coach/blocks/hydrate-comparison";
import { hydrateFoodIdeas } from "@/lib/coach/blocks/hydrate-food-ideas";
import { hydrateFoodSearch } from "@/lib/coach/blocks/hydrate-food-search";
import { hydrateQuickReplies } from "@/lib/coach/blocks/quick-replies";
import { chartBlockV1Schema, uiBlockSchema, uiBlockV1Schema } from "@/lib/coach/ui-blocks";
import type { CoachContext } from "@/lib/server/coach-context";
import { makeFakeDb } from "@/tests/coach/_w4c1_db";
import { eligibleRecipe, makeHydrationCtx, makeIdea } from "@/tests/coach/blocks/_w4c1_b2_helpers";
import { INVALID_CHART_BLOCKS, VALID_TREND } from "@/tests/fixtures/coach-chart-blocks";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";

const consumed = { protein: 72, carbs: 140, fat: 38, kcal: 1300 };
const targets = { protein: 135, carbs: 240, fat: 70, kcal: 2200 };
const TARGET = { kcal: 2000, protein: 135, carbs: 240, fat: 70 };
type Values = Partial<Record<"kcal" | "protein" | "carbs" | "fat", number | null>>;
const nrow = (date: string, v: Values, p: Partial<Record<keyof Values, boolean>> = {},
  target: NutritionChartRow["target"] = TARGET): NutritionChartRow => {
  const at = (k: keyof Values, fb: number) => ({ value: k in v ? v[k]! : fb, partial: p[k] === true });
  return { date, kcal: at("kcal", 1500), protein: at("protein", 100), carbs: at("carbs", 200), fat: at("fat", 60), target };
};
const pts = (obj: Record<string, number>) => Object.entries(obj).map(([x, y]) => ({ x, y }));

describe("chart block hydration", () => {
  it("hydrates weight_trend, macros_today, and kcal_week (zero, blank, floor)", () => {
    expect(hydrateChart({ chart: "weight_trend", days: 30 }, { id: "chart-1", weightUnit: "lb",
      weightRows: [{ localDate: "2026-09-18", bodyMassKg: 57.6 }, { localDate: "2026-09-19", bodyMassKg: 58 }] })).toEqual({
      kind: "chart", v: 1, id: "chart-1", chart: "weight_trend", days: 30, unit: "lb", caption: "Weight over the last 30 days",
      series: [{ label: "Weight", points: [{ x: "2026-09-18", y: 127 }, { x: "2026-09-19", y: 127.9 }] }],
    });
    expect(hydrateChart({ chart: "macros_today" }, { id: "chart-2", day: { consumed, targets } })).toEqual({
      kind: "chart", v: 1, id: "chart-2", chart: "macros_today", unit: "g / kcal", caption: "Today's macros and calories",
      series: [{ label: "Consumed", points: pts(consumed) }, { label: "Target", points: pts(targets) }],
    });
    const r = { start: "2026-09-10", end: "2026-09-19" }, w = { start: "2026-09-13", end: "2026-09-19" };
    const exact = hydrateChart({ chart: "kcal_week" }, { id: "chart-3", range: r,
      nutritionRows: [nrow("2026-09-10", { kcal: 0 }), nrow("2026-09-19", { kcal: 1400.456 })] });
    expect(exact).toMatchObject({ chart: "kcal_week", days: 10, ...r, unit: "kcal",
      caption: "Calories, Sep 10 – Sep 19, 2026 (2 logged days)" });
    const part = hydrateChart({ chart: "kcal_week", days: 7 }, { id: "c", range: w, nutritionRows: [
      nrow("2026-09-18", { kcal: null }, { kcal: true }), nrow("2026-09-19", { kcal: 1500 }, { kcal: true })] });
    const fl = hydrateChart({ chart: "kcal_week", days: 7 }, { id: "c", range: w, nutritionRows: [
      nrow("2026-09-18", { kcal: 1499.996 }, { kcal: true }), nrow("2026-09-19", { kcal: 1499.996 })] });
    expect([exact?.series[0].points, part?.series[0].points, part?.series[1].points, part?.partial, part?.days, fl?.series[0].points])
      .toEqual([[{ x: "2026-09-10", y: 0 }, { x: "2026-09-19", y: 1400.46 }],
        [{ x: "2026-09-18", y: null, partial: true }, { x: "2026-09-19", y: 1500, partial: true }],
        [{ x: "2026-09-19", y: 2000 }], true, 7,
        [{ x: "2026-09-18", y: 1499.996, partial: true }, { x: "2026-09-19", y: 1500 }]]);
    for (const b of [exact, part]) expect(chartBlockV1Schema.safeParse(b).success).toBe(true);
  });

  it("formats range labels, clamps windows, and charts macros_trend with weekly threshold", () => {
    expect([rangeLabel("2025-12-20", "2026-01-02"), rangeLabel("2026-09-19", "2026-09-19")])
      .toEqual(["Dec 20, 2025 – Jan 2, 2026", "Sep 19, 2026"]);
    for (const [d, exp] of [[undefined, 14], [30, 30], [3, 7], [365, 90], [Number.NaN, 14]] as const) expect(trendDays(d, 14)).toBe(exp);
    const r = { start: "2026-09-06", end: "2026-09-19" };
    const block = hydrateChart({ chart: "macros_trend", days: 14, focus: "carbs" }, { id: "chart-6", range: r, nutritionRows: [
      nrow("2026-09-10", { protein: 70, carbs: 150, fat: 50 }, {}, null),
      nrow("2026-09-19", { protein: 90.044, carbs: 180, fat: 60 }),
    ] });
    expect(block).toEqual({
      kind: "chart", v: 1, id: "chart-6", chart: "macros_trend", days: 14, unit: "g", ...r, focus: "carbs",
      caption: "Protein, carbs and fat, Sep 6 – Sep 19, 2026 (2 logged days)",
      series: [["Protein", 70, 90.04, 135], ["Carbs", 150, 180, 240], ["Fat", 50, 60, 70]].flatMap(([l, a, b, t]) => [
        { label: l, points: [{ x: "2026-09-10", y: a }, { x: "2026-09-19", y: b }] },
        { label: `${l} target`, points: [{ x: "2026-09-19", y: t }] },
      ]),
    });
    const part = hydrateChart({ chart: "macros_trend" }, { id: "c", nutritionRows: [
      nrow("2026-09-18", { protein: 80, carbs: null, fat: 20 }, { carbs: true, fat: true }),
      nrow("2026-09-19", { protein: 90, carbs: 150, fat: 50 })] });
    expect(part).toMatchObject({ days: 14, ...r, partial: true });
    const parsed = chartBlockV1Schema.parse(part);
    const byL = (l: string) => parsed.series.find((s) => s.label === l)?.points;
    const whole = hydrateChart({ chart: "macros_trend" }, { id: "c", nutritionRows: [nrow("2026-09-19", {})] });
    const rows = Array.from({ length: 20 }, (_, i) => nrow(`2026-08-${String(i + 1).padStart(2, "0")}`, {}));
    expect([byL("Carbs")?.[0], byL("Carbs target")?.map((p) => p.x), byL("Fat")?.[0],
      chartBlockV1Schema.safeParse(block).success, whole && "partial" in whole,
      trendByWeek(hydrateChart({ chart: "macros_trend", days: 30 }, { id: "c", nutritionRows: rows })!),
      trendByWeek(hydrateChart({ chart: "macros_trend" }, { id: "c", nutritionRows: rows.slice(0, 14) })!)])
      .toEqual([{ x: "2026-09-18", y: null, partial: true }, ["2026-09-19"],
        { x: "2026-09-18", y: 20, partial: true }, true, false, true, false]);
  });

  it("handles empty sources, macros_today partial flag, and weight_trend unit", async () => {
    for (const [chart, input] of [
      ["weight_trend", { id: "e", weightRows: [], weightUnit: "kg" }], ["macros_trend", { id: "e", nutritionRows: [] }],
      ["macros_today", { id: "e" }], ["kcal_week", { id: "e", nutritionRows: [] }],
    ] as const) expect(hydrateChart({ chart }, input)).toBeNull();
    const macros = (dayOver: Record<string, unknown>) => runDirectBlockTool("show_chart", { chart: "macros_today" },
      makeHydrationCtx("chart-1", { date: "2026-09-14", tz: "UTC",
        context: { day: { date: "2026-09-14", consumed, targets, consumedPartial: false, ...dayOver } } as unknown as CoachContext }));
    expect(hydrateChart({ chart: "macros_today" }, { id: "c", day: { consumed, targets } })).not.toHaveProperty("partial");
    expect(chartBlockV1Schema.parse(hydrateChart({ chart: "macros_today" },
      { id: "c", day: { consumed, targets, partial: true } })).partial).toBe(true);
    const p = await macros({ consumedPartial: true }), whole = (await macros({})).block;
    const unch = (await macros({ nutritionUnchecked: true })).block;
    expect([p.block?.kind === "chart" && p.block.partial, JSON.stringify(p.data).includes("partial"),
      unch?.kind === "chart" && "partial" in unch, whole?.kind, whole && "partial" in whole])
      .toEqual([true, false, true, "chart", false]);
    const chartUnit = async (stored: string | null, kg: number[], weightUnit?: "lb" | "kg") => {
      const admin = makeFakeDb({ filterAnswer: false, answer: (q) => ({ error: null, data: q.table === "user_settings"
        ? (stored === null ? [] : [{ weight_unit: stored }]) : kg.map((value, i) => ({ value, unit: "kg",
          start_time: `2026-09-${String(10 + i).padStart(2, "0")}T08:00:00Z`,
          end_time: `2026-09-${String(10 + i).padStart(2, "0")}T08:00:00Z`, tz: "UTC",
          device_label: "scale", vendor_sample_id: `s${i}`, health_sources: { kind: "manual" } })) }),
      }).client as BlockHydrationContext["admin"];
      const { block } = await runDirectBlockTool("show_chart", { chart: "weight_trend", days: 7 },
        makeHydrationCtx("chart-1", { admin, date: "2026-09-14", tz: "UTC", ...(weightUnit ? { weightUnit } : {}) }));
      return block?.kind === "chart" ? { unit: block.unit, first: block.series[0].points[0].y } : null;
    };
    expect([await chartUnit("kg", [60, 60.4]), await chartUnit("lb", [60, 60.4]),
      (await chartUnit(null, [60, 60.4]))?.unit, (await chartUnit("lb", [60], "kg"))?.unit])
      .toEqual([{ unit: "kg", first: 60 }, { unit: "lb", first: 132.3 }, "lb", "kg"]);
  });
});

describe("chart block schema on replay", () => {
  it("accepts valid trends, legacy kcal_week without range, and 90-day boundary", () => {
    expect([chartBlockV1Schema.safeParse(VALID_TREND).success, uiBlockSchema.safeParse(VALID_TREND).success,
      chartBlockV1Schema.safeParse({ kind: "chart", v: 1, id: "old", chart: "kcal_week", days: 3, unit: "kcal",
        caption: "Calories over 3 logged days", series: [{ label: "Consumed", points: [{ x: "2026-09-17", y: 1500 }] },
          { label: "Target", points: [{ x: "2026-09-17", y: 2000 }] }] }).success,
      chartBlockV1Schema.safeParse({ ...VALID_TREND, days: 90, start: "2026-06-22",
        series: [{ label: "Protein", points: [{ x: "2026-06-22", y: 1 }, { x: "2026-09-19", y: 2 }] }] }).success,
    ]).toEqual([true, true, true, true]);
  });
  it.each(INVALID_CHART_BLOCKS)("refuses %s", (_, block) => expect(uiBlockSchema.safeParse(block).success).toBe(false));
});
const hit = (i: number, over: Record<string, unknown> = {}) => ({
  foodRefId: `ref-${i}`, catalogFoodRevisionId: 70 + i, name: `Rice ${i}`, brand: null,
  kcalPer100g: 130, prefStatus: null, allergenTags: [], category: [], ...over,
});
const idea = makeIdea("Chicken breast", "food-chicken", { wish: "rice bowl", items: [
  { name: "Chicken breast", foodRefId: "food-chicken", catalogFoodRevisionId: 71, grams: 120, kcalPer100g: 165,
    proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6, macros: { kcal: 198, protein: 37.2, carbs: 0, fat: 4.3 }, verdict: "allowed" },
  { name: "Avocado", foodRefId: "food-avocado", catalogFoodRevisionId: 72, grams: 50, kcalPer100g: 160,
    proteinPer100g: 2, carbsPer100g: 8.5, fatPer100g: 14.7, macros: { kcal: 80, protein: 1, carbs: 4.3, fat: 7.4 },
    verdict: "allowed", addedFor: "fat" },
] });
const opt = (kcal: number, protein: number, carbs: number, fat: number) => ({ totals: { kcal, protein, carbs, fat } });
const metric = (kcal: string, protein: string, carbs: string, fat: string) => ({ type: "metric_row", items: [
  { label: "kcal", value: kcal }, { label: "protein", value: protein }, { label: "carbs", value: carbs }, { label: "fat", value: fat },
] });
const fs = (id: string, args: Record<string, unknown>, rows: ReturnType<typeof hit>[], p = TEST_PROFILE) =>
  hydrateFoodSearch(id, args as Parameters<typeof hydrateFoodSearch>[1], rows, p);
describe("block hydration (search, ideas, comparison, replies, recipes)", () => {
  it("hydrates food_search with bans, truncation, model-result stripping, and intent gating", () => {
    expect(fs("search-1", { query: "cheese", intent: "avoid", limit: 10 },
      [hit(1, { name: "Cheese", prefStatus: "eats", allergenTags: ["dairy"] })])).toEqual({
      kind: "food_search", v: 1, id: "search-1", query: "cheese", intent: "avoid", truncated: false,
      results: [{ foodRefId: "ref-1", revisionId: "71", name: "Cheese", kcalPer100g: 130, status: "eats", blocked: true }],
    });
    const profile = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], profileRules: {
      asOf: new Date("2026-11-15T08:14:23Z"), items: [{ id: ruleId("p", "pork"), profileId: "p", facet: "pork" as const,
        strength: "never" as const, hardBasis: "religious" as const, evidenceStrength: null,
        confirmation: "confirmed" as const, expiresAt: null }],
    } };
    const trimmed = fs("search-2", { query: "rice", intent: "browse", limit: 2 }, [hit(1), hit(2), hit(3)]);
    const fake = { query: "rice", intent: "eats", limit: 2, results: [{ foodRefId: "model", revisionId: "model", name: "Invented" }] };
    expect([fs("review", { query: "pork", intent: "avoid" }, [hit(1, { name: "Pork chop" })], profile)?.results[0].blocked,
      trimmed?.results.map((r) => r.name), trimmed?.truncated, fs("search-3", fake, [hit(1)])?.results,
      fs("search-4", { query: "x", intent: "browse" }, [hit(1, { foodRefId: null })])]).toEqual([
      true, ["Rice 1", "Rice 2"], true,
      [{ foodRefId: "ref-1", revisionId: "71", name: "Rice 1", kcalPer100g: 130, status: "neutral", blocked: false }], null,
    ]);
    const ctx = makeHydrationCtx("search-5");
    expect(hydrateResolvedTool("search_foods", { query: "rice", intent: "browse" }, [hit(1)], ctx)).toMatchObject({
      block: { kind: "food_search", intent: "log" },
      data: { ok: true, block: "food_search", matches: 1, names: ["Rice 1"], statusCounts: { eats: 0, avoid: 0, neutral: 1 } },
    });
    for (const args of [{ query: "rice", intent: "lookup" }, { query: "rice" }]) {
      expect(hydrateResolvedTool("search_foods", args, [hit(1)], ctx))
        .toMatchObject({ block: null, data: [expect.objectContaining({ name: "Rice 1" })] });
    }
  });
  it("wraps food_ideas, rejects empty/malformed, and compares options / sanitizes quick replies", () => {
    expect([hydrateFoodIdeas("ideas-1", [idea]), hydrateFoodIdeas("ideas-1", []), hydrateFoodIdeas("ideas-1", [{ wish: "x" }])])
      .toEqual([{ kind: "food_ideas", v: 1, id: "ideas-1", ideas: [idea] }, null, null]);
    for (const name of ["suggest_options", "compose_meal"]) {
      const h = hydrateResolvedTool(name, {}, name === "compose_meal" ? idea : [idea], makeHydrationCtx("ideas-2"));
      expect([h.block, h.data]).toMatchObject([{ kind: "food_ideas", ideas: [idea] }, { ok: true, block: "food_ideas",
        ideas: [{ wish: "rice bowl", slot: "meal-2", itemNames: ["Chicken breast", "Avocado"],
          composerAdded: [{ name: "Avocado", for: "fat" }], fitsTarget: true }] }]);
    }
    expect([hydrateComparison("b", []), hydrateComparison("b", [opt(500, 30, 40, 15)])]).toEqual([null, null]);
    const cmp = hydrateComparison("block-d", [opt(520, 32, 44, 18), opt(610, 40, 50, 20)]);
    expect([uiBlockV1Schema.safeParse(cmp).success, cmp]).toEqual([true,
      { kind: "ui", v: 1, id: "block-d", root: { type: "card", title: "Compare", children: [
        { type: "text", variant: "eyebrow", text: "Option 1" }, metric("520", "32g", "44g", "18g"),
        { type: "text", variant: "eyebrow", text: "Option 2" }, metric("610", "40g", "50g", "20g"),
      ] } }]);
    const text = JSON.stringify(hydrateComparison("b", Array.from({ length: 6 }, (_, i) => opt(500 + i, 30.4, 40.6, 15))));
    expect([text.match(/Option \d/g), text.includes('"value":"41g"')]).toEqual([["Option 1", "Option 2", "Option 3", "Option 4"], true]);
    expect([hydrateQuickReplies("quick-1", ["  Show me today  ", "Show\nme today", "https://example.test",
      "Plan tomorrow with a deliberately very long answer suffix", "No thanks"]),
    hydrateQuickReplies("quick-1", ["Same", " same ", "www.example.test"])]).toEqual([
      { kind: "quick_replies", v: 1, id: "quick-1",
        options: ["Show me today", "Plan tomorrow with a deliberately very l", "No thanks"] }, null,
    ]);
  });
  it("handles recipe_results exactMatch, legacy parse, and malformed nested cards", () => {
    const recipe = eligibleRecipe(), ctx = makeHydrationCtx("recipe-block", { date: "2026-09-27" });
    const hydrate = (exactMatch?: boolean) => hydrateResolvedTool("suggest_options", { kind: "recipe" },
      { candidates: [recipe], noResultReasons: [], ...(exactMatch === undefined ? {} : { exactMatch }) }, ctx);
    const res = hydrate();
    expect([res.block, res.data]).toMatchObject([{ kind: "recipe_results", recipes: [recipe] },
      { block: "recipe_results", recipes: [{ id: recipe.recipeId, name: recipe.name }] }]);
    const badFlag = uiBlockSchema.safeParse({ kind: "recipe_results", v: 1, id: "s", limitations: [], recipes: [], exactMatch: "no" });
    const badCards = uiBlockSchema.safeParse({ kind: "recipe_results", v: 1, id: "saved", limitations: [], recipes: [
      { ...recipe, ingredients: [{}] }, { ...recipe, source: {} },
      { ...recipe, publicationState: "published", nutritionPerServing: { kcal: {} } },
    ] });
    expect(["exactMatch" in (res.block ?? {}), "exactMatch" in (res.data as object), uiBlockSchema.safeParse(res.block).success,
      uiBlockSchema.safeParse({ kind: "recipe_results", v: 1, id: "saved", limitations: [], recipes: [recipe] }).success,
      badFlag.success && badFlag.data.kind === "recipe_results" ? badFlag.data.exactMatch : null,
      badCards.success && badCards.data.kind === "recipe_results" ? badCards.data.recipes : null])
      .toEqual([false, false, true, true, undefined, []]);
    for (const exactMatch of [true, false]) {
      const r = hydrate(exactMatch), p = uiBlockSchema.safeParse(r.block);
      expect([r.block, r.data]).toMatchObject([{ kind: "recipe_results", exactMatch }, { block: "recipe_results", exactMatch }]);
      expect(p.success && p.data.kind === "recipe_results" && p.data.exactMatch).toBe(exactMatch);
    }
  });
});
