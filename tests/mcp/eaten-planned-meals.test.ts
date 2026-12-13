/**
 * JA-001: a connected agent reads what Today shows. An eaten planned meal lives in `plan_days`, not
 * in `log_entries`; the day's log and its planned meals are each counted by the phone's own rule
 * (lib/plan/eaten-estimate.ts). Synthetic rows over the real MCP registry and a fake PostgREST that
 * applies the filters each query really sends.
 */
import { createClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerTools } from "@/lib/mcp/registry";
import { SLOT_LABELS } from "@/lib/meals";
import { resolveDay } from "@/lib/resolve";
import { defaultSettings } from "@/lib/store";
import { planDayFields, planDayProjectionSchema } from "@/lib/sync/plan-days-schema";
import type { LoggedFood } from "@/lib/types";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DATE = "2026-12-12";
const AT = "2026-12-12T18:00:00.000Z";
type Row = Record<string, unknown>;
type Handler = (input: Row) => Promise<{ isError?: boolean; content: { text: string }[] }>;

const food = (name: string, kcal: number) => ({ name, qty: 1, unit: "whole", role: "free",
  macros: { kcal, protein: 30, carbs: 70, fat: 20 } });
const RECIPE = { eaten_at: AT, changed_at: AT,
  consumed: { baseMealId: "recipe:fixture-1", title: "Fixture bowl", components: [food("Fixture bowl", 595)] } };
const TICK = { eaten_at: AT, changed_at: AT };
const UNTICKED = { eaten_at: null, changed_at: AT };
const plan = (fields: Row, date = DATE): Row => ({ user_id: A, local_date: date, rev: 3, floor_day: false,
  swaps: {}, slot_notes: {}, item_overrides: {}, eaten_slots: {}, ...fields });
const log = (slot: string, snapshot: Row, date = DATE): Row => ({ user_id: A, local_date: date, id: `log-${slot}`,
  slot, eaten_at: AT, note: null, log_items: [{ seq: 0, qty: 1, unit: "g", grams: 100, food_ref_id: "ref",
    nutrition_partial: false, snapshot }] });
const measured = (kcal: number) => ({ energy_kcal: { amount: kcal }, protein: { amount: 10 },
  carbohydrate: { amount: 5 }, fat_total: { amount: 2 } });

/** The row filters a PostgREST query sends. A fixture that leaves a column out is not filtered by it. */
function matches(row: Row, query: URLSearchParams): boolean {
  return [...query].every(([column, filter]) => {
    if (filter === "is.null") return (row[column] ?? null) === null;
    const [, test, operand] = /^(eq|gte|lte|in)\.(.*)$/.exec(filter) ?? [];
    if (!test || row[column] === undefined) return true;
    const value = String(row[column]);
    if (test === "in") return operand.slice(1, -1).split(",").includes(value);
    return test === "eq" ? value === operand : test === "gte" ? value >= operand : value <= operand;
  });
}

/** `failing`: a table whose read fails, or `table:select` for one read of it only. */
function agent(rows: Record<string, Row[]>, { userId = A, failing = "" } = {}) {
  const handlers = new Map<string, Handler>();
  const unscoped: string[] = [];
  const all: Record<string, Row[]> = { user_settings: [{ user_id: A, time_zone: "UTC" }], ...rows };
  const db = createClient("https://example.test", "fixture", { global: { fetch: async (url, init) => {
    const { pathname, searchParams } = new URL(String(url));
    const table = pathname.split("/").at(-1)!;
    if (pathname.includes("/rpc/")) return Response.json(all[table] ?? []);
    if (failing === table || failing === `${table}:${searchParams.get("select")}`) return Response.json({ message: "secret database detail" }, { status: 400 });
    // `food_refs` names are read by id; every account table must carry the account's own filter.
    if (table !== "food_refs" && searchParams.get("user_id") !== `eq.${userId}`) unscoped.push(table);
    const found = (all[table] ?? []).filter((row) => matches(row, searchParams));
    const single = new Headers(init?.headers).get("accept")?.includes("vnd.pgrst.object");
    return Response.json(single ? found[0] ?? null : found);
  } } });
  registerTools({ registerTool(name: string, _: unknown, handler: Handler) { handlers.set(name, handler); } } as never,
    { admin: db, userId });
  return async (name: string, args: Row) => {
    const answer = await handlers.get(name)!(args);
    expect(unscoped).toEqual([]);
    return { isError: !!answer.isError, text: answer.content[0].text, ...JSON.parse(answer.content[0].text) };
  };
}
const today = (rows: Record<string, Row[]>, opts = {}) => agent(rows, opts)("get_today", { date: DATE });
const totals = async (rows: Record<string, Row[]>, opts = {}) => {
  const { text } = await agent(rows, opts)("get_nutrition_totals", { from: DATE, to: DATE });
  return JSON.parse(text)[0];
};

/** The rows `daily_energy` and `daily_totals` hold for these logs (count and sum per measured item). */
function withViews(rows: { log_entries: Row[]; plan_days?: Row[] }): Record<string, Row[]> {
  const snapshots = rows.log_entries.flatMap((entry) => (entry.log_items as Row[])
    .map((item) => item.snapshot as Record<string, { amount: number | null }>));
  const view = (code: string) => {
    const amounts = snapshots.flatMap((snapshot) => snapshot[code]?.amount ?? []);
    return { user_id: A, local_date: DATE, amount: amounts.length > 0 ? amounts.reduce((a, b) => a + b, 0) : null,
      items_with_value: amounts.length, items_total: snapshots.length };
  };
  return { ...rows, daily_energy: snapshots.length > 0 ? [view("energy_kcal")] : [],
    daily_totals: ["protein", "carbohydrate", "fat_total"].map((code) => ({ ...view(code), nutrient_code: code })) };
}

/** Today's own total for the same stored rows (lib/resolve.ts), the figure the agent must match. */
function todayTotal(row: Row, extras: LoggedFood[] = []) {
  const day = { date: DATE, ...planDayFields(planDayProjectionSchema.parse(row)), extras };
  return resolveDay({ version: 1, firstOpenedAt: AT, settings: defaultSettings(), days: { [DATE]: day }, foods: {} }, DATE).consumed;
}

describe("JA-001 get_today", () => {
  it("matches Today's total, and names an untitled plate by its slot as Today does", async () => {
    const row = plan({ item_overrides: {
      "meal-1": { baseMealId: null, components: [food("Eggs", 200), food("Rice", 210.4)] },
      "meal-3": { baseMealId: null, title: "Not eaten", components: [food("Soup", 99)] } },
    eaten_slots: { "meal-1": TICK, "meal-2": RECIPE } });
    const day = await today({ plan_days: [row] });
    expect(day.meals.map((meal: Row) => meal.name).sort()).toEqual(["Fixture bowl", SLOT_LABELS["meal-1"]]);
    expect(Math.round(day.intake.kcal.value)).toBe(todayTotal(row).kcal);
    expect(day.intake.protein.value).toBe(todayTotal(row).protein);
  });

  it("lists an eaten recipe with its slot, name and energy, marked planned", async () => {
    const day = await today({ plan_days: [plan({ eaten_slots: { "meal-2": RECIPE } })] });
    expect(day.meals).toEqual([expect.objectContaining({ slot: "meal-2", source: "planned",
      name: "Fixture bowl", kcal: 595, protein: 30, eatenAt: AT })]);
    expect(day.intake.kcal).toEqual({ value: 595, partial: false });
    expect(day.totals_exclude_planned_meals).toBe(true);
  });

  it("lists a ticked plate that was frozen into the slot, and skips one that was unticked", async () => {
    const item_overrides = { "meal-1": { baseMealId: "generated:1", title: "Eggs and rice",
      components: [food("Eggs", 200), food("Rice", 210)] }, "meal-3": { baseMealId: null, components: [food("Soup", 99)] } };
    const day = await today({ plan_days: [plan({ item_overrides,
      eaten_slots: { "meal-1": TICK, "meal-3": UNTICKED } })] });
    expect(day.meals).toMatchObject([{ slot: "meal-1", source: "planned", name: "Eggs and rice", kcal: 410 }]);
    expect(day.meals).toHaveLength(1);
  });

  it("counts a ticked slot once when a log is its record", async () => {
    const day = await today({ plan_days: [plan({ eaten_slots: { "meal-2": TICK } })],
      log_entries: [log("meal-2", measured(300))] });
    expect(day.meals).toMatchObject([{ slot: "meal-2", source: "logged", entry: { id: "log-meal-2" } }]);
    expect(day.meals).toHaveLength(1);
    expect(day.intake.kcal).toEqual({ value: 300, partial: false });
  });

  it("drops the recipe once its slot was filed as counted in the log", async () => {
    const shell = { baseMealId: "recipe:fixture-1", title: "Eaten meal (counted in your log)", components: [] };
    const day = await today({ plan_days: [plan({ item_overrides: { "meal-2": shell }, eaten_slots: { "meal-2": RECIPE } })],
      log_entries: [log("meal-2", measured(300))] });
    expect(day.meals).toHaveLength(1);
    expect(day.intake.kcal.value).toBe(300);
  });

  it("adds a log in another slot, and says so when a recipe shares its slot with a log", async () => {
    const rows = (slot: string) => ({ plan_days: [plan({ eaten_slots: { "meal-2": RECIPE } })],
      log_entries: [log(slot, measured(300))] });
    const other = await today(rows("meal-1"));
    expect(other.intake.kcal.value).toBe(895);
    expect(other.meals[1]).not.toHaveProperty("same_slot_log");
    // Today adds both: the log can be a side. Only "counted in your log" (above) makes it one record.
    const same = await today(rows("meal-2"));
    expect(same.intake.kcal.value).toBe(895);
    expect(same.meals[1]).toMatchObject({ source: "planned", same_slot_log: true });
  });

  it("keeps an undescribed meal and an unmeasured log unknown, never 0", async () => {
    const day = await today({ plan_days: [plan({ eaten_slots: { "meal-2": TICK } })],
      log_entries: [log("meal-1", { protein: { amount: 12 } })] });
    expect(day.meals[0]).toMatchObject({ source: "logged", kcal: null, protein: 12, caveat: "nutrition_unknown",
      entry: { macros: { kcal: null, protein: 12 }, items: [{ macros: { kcal: null } }] } });
    expect(day.meals[1]).toMatchObject({ slot: "meal-2", source: "planned", kcal: null, protein: null,
      caveat: "nutrition_unknown" });
    expect(day.intake.kcal).toEqual({ value: null, partial: true });
    expect(day.intake.protein).toEqual({ value: 12, partial: true });
  });

  it("answers an empty day as empty", async () => {
    expect(await today({})).toMatchObject({ meals: [], intake: null });
  });

  it("fails as unavailable when the plan cannot be read, and flags a row it cannot parse", async () => {
    const failed = await today({}, { failing: "plan_days" });
    expect(failed).toMatchObject({ isError: true, error: "unavailable" });
    expect(failed.text).not.toContain("secret");
    expect(await today({ plan_days: [plan({ eaten_slots: { "meal-2": { eaten_at: 7 } } })] }))
      .toMatchObject({ meals: [], planned_meals_unreadable: true });
  });

  it("reports a nutrient no item measured as null, and keeps a measured zero", async () => {
    const row = (nutrient_code: string, items_with_value: number) =>
      ({ nutrient_code, amount: items_with_value ? 0 : null, items_with_value, items_total: 1, coverage: items_with_value });
    const day = await today({ get_daily_totals: [row("iron", 0), row("sodium", 1)], log_entries: [log("meal-1", measured(300))] });
    expect(day.totals.nutrients).toEqual([expect.objectContaining({ code: "iron", amount: null, itemsWithValue: 0 }),
      expect.objectContaining({ code: "sodium", amount: 0, itemsWithValue: 1 })]);
  });

  it("never shows another account's meals", async () => {
    const rows = { plan_days: [plan({ eaten_slots: { "meal-2": RECIPE } })], log_entries: [log("meal-1", measured(300))] };
    const day = await today(rows, { userId: B });
    expect(day).toMatchObject({ meals: [], intake: null });
    expect(day.text).not.toContain("Fixture bowl");
    expect(await totals(rows, { userId: B })).toMatchObject({ kcal: null });
  });
});

describe("JA-001 get_nutrition_totals", () => {
  const energy = [{ user_id: A, local_date: DATE, amount: 300, items_with_value: 1, items_total: 1 }];
  const macros = [{ user_id: A, local_date: DATE, nutrient_code: "protein", amount: 10, items_with_value: 1 }];

  it("adds eaten planned meals to the logged totals", async () => {
    const day = await totals({ daily_energy: energy, daily_totals: macros, log_entries: [log("meal-1", measured(300))],
      plan_days: [plan({ eaten_slots: { "meal-2": RECIPE } })] });
    expect(day).toMatchObject({ kcal: 895, protein: 40, planned_meals: { count: 1, unknown: 0, kcal: 595 } });
    expect(day).not.toHaveProperty("energy_is_lower_bound");
  });

  it("reports a day whose only food was a planned meal", async () => {
    expect(await totals({ plan_days: [plan({ eaten_slots: { "meal-2": RECIPE } })] }))
      .toMatchObject({ kcal: 595, protein: 30, carbs: 70, fat: 20, energyCoverage: null });
  });

  it("counts a slot once when a log is its record", async () => {
    const day = await totals({ daily_energy: energy, log_entries: [log("meal-2", measured(300))],
      plan_days: [plan({ eaten_slots: { "meal-2": TICK } })] });
    expect(day.kcal).toBe(300);
    expect(day).not.toHaveProperty("planned_meals");
    // Beside it, a described plate in another slot is added, and is the only planned meal.
    const both = await totals({ daily_energy: energy, log_entries: [log("meal-2", measured(300))],
      plan_days: [plan({ eaten_slots: { "meal-1": RECIPE, "meal-2": TICK } })] });
    expect(both).toMatchObject({ kcal: 895, planned_meals: { count: 1, unknown: 0, kcal: 595 } });
    expect(both).not.toHaveProperty("energy_is_lower_bound");
  });

  it("lets only a live log of the same date be a tick's record", async () => {
    const tick = plan({ eaten_slots: { "meal-2": TICK } });
    const deleted = { ...log("meal-2", measured(300)), deleted_at: AT };
    expect(await totals({ log_entries: [deleted], plan_days: [tick] }))
      .toMatchObject({ kcal: null, planned_meals: { count: 1, unknown: 1 } });
    expect((await today({ log_entries: [deleted], plan_days: [tick] })).meals)
      .toMatchObject([{ slot: "meal-2", source: "planned", caveat: "nutrition_unknown" }]);
    expect(await totals({ log_entries: [{ ...deleted, log_items: [] }], plan_days: [plan({ eaten_slots: { "meal-2": RECIPE } })] }))
      .not.toHaveProperty("energy_is_lower_bound");

    const next = "2026-12-13";
    const { text } = await agent({ log_entries: [log("meal-2", measured(300))], daily_energy: energy,
      plan_days: [tick, plan({ eaten_slots: { "meal-2": TICK, "meal-3": RECIPE } }, next),
        plan({ eaten_slots: { "meal-1": RECIPE } }, "2026-12-14")] })("get_nutrition_totals", { from: "2026-12-11", to: next });
    const [before, first, second, ...rest] = JSON.parse(text);
    expect(rest).toEqual([]);
    expect(before).toMatchObject({ local_date: "2026-12-11", kcal: null });
    expect(first).toMatchObject({ local_date: DATE, kcal: 300 });
    expect(first).not.toHaveProperty("planned_meals");
    expect(second).toMatchObject({ local_date: next, kcal: 595, energy_is_lower_bound: true,
      planned_meals: { count: 2, unknown: 1, kcal: 595 } });
  });

  const eaten = [plan({ eaten_slots: { "meal-2": RECIPE } })];
  const entry = (item: Row) => {
    const row = log("meal-1", measured(300));
    return { ...row, log_items: [{ ...(row.log_items as Row[])[0], ...item }] };
  };
  const noProtein = { energy_kcal: { amount: 100 }, carbohydrate: { amount: 5 }, fat_total: { amount: 2 } };
  const all = ["kcal", "protein", "carbs", "fat"];
  it.each<[string, { log_entries: Row[]; plan_days?: Row[] }, string[]]>([
    ["a fully measured log", { log_entries: [entry({})], plan_days: eaten }, []],
    ["a partly measured recipe", { log_entries: [entry({ nutrition_partial: true })], plan_days: eaten }, all],
    ["a log of unknown mass", { log_entries: [entry({ grams: null })], plan_days: eaten }, all],
    ["an empty log beside a measured one", { plan_days: eaten,
      log_entries: [entry({}), { ...log("snack", {}), log_items: [] }] }, all],
    ["two logs on a ticked slot, one without protein", { plan_days: [plan({ eaten_slots: { "meal-2": TICK } })],
      log_entries: [log("meal-2", measured(300)), { ...log("meal-2", noProtein), id: "second" }] }, ["protein"]],
    ["a log of unknown mass on a day with no planned meal", { log_entries: [entry({ grams: null })] }, all],
    ["a plan row that does not parse", { log_entries: [entry({})],
      plan_days: [plan({ eaten_slots: { "meal-2": { eaten_at: 7 } } })] }, all],
  ])("names the same lower bounds as get_today: %s", async (_, rows, bounds) => {
    const day = await today(withViews(rows));
    const total = await totals(withViews(rows));
    expect(all.filter((key) => day.intake[key].partial)).toEqual(bounds);
    for (const key of all) expect(total[key]).toBe(day.intake[key].value);
    expect({ energy: !!total.energy_is_lower_bound, macros: !!total.macros_are_lower_bound })
      .toEqual({ energy: bounds.includes("kcal"), macros: bounds.some((key) => key !== "kcal") });
  });

  it("rounds a day's sum once, as get_today does", async () => {
    const rows = { log_entries: [], plan_days: [plan({ item_overrides: {
      "meal-1": { baseMealId: null, components: [food("Eggs", 100.246)] },
      "meal-2": { baseMealId: null, components: [food("Rice", 100.246)] } }, eaten_slots: { "meal-1": TICK, "meal-2": TICK } })] };
    expect((await today(rows)).intake.kcal.value).toBe(200.49);
    expect(await totals(rows)).toMatchObject({ kcal: 200.49, planned_meals: { kcal: 200.49 } });
  });

  it("says a day is a lower bound when an eaten meal or the log has no known energy", async () => {
    const undescribed = { plan_days: [plan({ eaten_slots: { "meal-2": TICK } })] };
    expect(await totals({ ...undescribed, daily_energy: energy, log_entries: [log("meal-1", measured(300))] }))
      .toMatchObject({ kcal: 300, energy_is_lower_bound: true, planned_meals: { count: 1, unknown: 1, kcal: null } });
    const nothing = await totals(undescribed);
    expect(nothing).toMatchObject({ kcal: null, planned_meals: { unknown: 1 } });
    expect(nothing).not.toHaveProperty("energy_is_lower_bound");
    expect(await totals({ log_entries: [log("meal-1", {})], plan_days: [plan({ eaten_slots: { "meal-2": RECIPE } })] }))
      .toMatchObject({ kcal: 595, energy_is_lower_bound: true, macros_are_lower_bound: true });
  });

  it("fails as unavailable when the plan cannot be read", async () => {
    const answer = await agent({}, { failing: "plan_days" })("get_nutrition_totals", { from: DATE, to: DATE });
    expect(answer).toMatchObject({ isError: true, error: "unavailable" });
  });
});

describe("the day get_today means without a date", () => {
  afterEach(() => { vi.useRealTimers(); });
  const at = (rows: Record<string, Row[]>, opts = {}) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-13T03:00:00Z") });
    return agent(rows, opts)("get_today", {});
  };

  it("is the account's own day, and an error when its zone cannot be read", async () => {
    const zone = { user_settings: [{ user_id: A, time_zone: "America/Los_Angeles" }] };
    expect(await at(zone)).toMatchObject({ isError: false, date: DATE, zone: "America/Los_Angeles" });
    const failed = await at(zone, { failing: "user_settings:time_zone" });
    expect(failed).toMatchObject({ isError: true, error: "unavailable" });
    expect(failed.text).not.toContain("secret");
  });

  it("keeps the UTC fallback for an account with no zone or an invalid one", async () => {
    for (const user_settings of [[], [{ user_id: A, time_zone: null }], [{ user_id: A, time_zone: "Mars/Base" }]]) {
      expect(await at({ user_settings })).toMatchObject({ isError: false, date: "2026-12-13", zone: "UTC" });
    }
  });
});
