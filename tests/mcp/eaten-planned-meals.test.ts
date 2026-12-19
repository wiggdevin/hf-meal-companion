/** JA-001: get_today & get_nutrition_totals match phone rules for planned eaten meals in `plan_days`. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { SLOT_LABELS } from "@/lib/meals";
import { resolveDay } from "@/lib/resolve";
import { defaultSettings } from "@/lib/store";
import { planDayFields, planDayProjectionSchema } from "@/lib/sync/plan-days-schema";
import type { DbRow } from "../server/_helpers";
import { MCP_A as A, MCP_AT as AT, MCP_B as B, MCP_PLAN_DATE as DATE, makeScopedMcpAgent, mcpFood as food, planRow } from "./_helpers";

const TICK = { eaten_at: AT, changed_at: AT };
const RECIPE = { ...TICK, consumed: { baseMealId: "recipe:fixture-1", title: "Fixture bowl", components: [food("Fixture bowl", 595)] } };
const eaten = [planRow({ eaten_slots: { "meal-2": RECIPE } })];
const tick = planRow({ eaten_slots: { "meal-2": TICK } });
const log = (slot: string, snapshot: DbRow, date = DATE): DbRow => ({ user_id: A, local_date: date, id: `log-${slot}`,
  slot, eaten_at: AT, note: null, log_items: [{ seq: 0, qty: 1, unit: "g", grams: 100, food_ref_id: "ref",
    nutrition_partial: false, snapshot }] });
const measured = (kcal: number) =>
  ({ energy_kcal: { amount: kcal }, protein: { amount: 10 }, carbohydrate: { amount: 5 }, fat_total: { amount: 2 } });
const call = async (name: string, args: DbRow, rows: Record<string, DbRow[]>, opts = {}) => {
  const out = await makeScopedMcpAgent({ user_settings: [{ user_id: A, time_zone: "UTC" }], ...rows }, opts)(name, args);
  return { isError: out.isError, text: out.text, ...(Array.isArray(out.body) ? { list: out.body } : out.body) };
};
const today = (rows: Record<string, DbRow[]>, opts = {}) => call("get_today", { date: DATE }, rows, opts);
const totals = async (rows: Record<string, DbRow[]>, opts = {}) =>
  (await call("get_nutrition_totals", { from: DATE, to: DATE }, rows, opts)).list[0];
const withViews = (rows: { log_entries: DbRow[]; plan_days?: DbRow[] }): Record<string, DbRow[]> => {
  const snaps = rows.log_entries.flatMap((e) => (e.log_items as DbRow[])
    .map((i) => i.snapshot as Record<string, { amount: number | null }>));
  const view = (code: string) => {
    const vals = snaps.flatMap((s) => s[code]?.amount ?? []);
    return { user_id: A, local_date: DATE, amount: vals.length ? vals.reduce((a, b) => a + b, 0) : null,
      items_with_value: vals.length, items_total: snaps.length };
  };
  return { ...rows, daily_energy: snaps.length ? [view("energy_kcal")] : [],
    daily_totals: ["protein", "carbohydrate", "fat_total"].map((code) => ({ ...view(code), nutrient_code: code })) };
};
const todayTotal = (row: DbRow) => resolveDay({ version: 1, firstOpenedAt: AT, settings: defaultSettings(), foods: {},
  days: { [DATE]: { date: DATE, ...planDayFields(planDayProjectionSchema.parse(row)), extras: [] } } }, DATE).consumed;

describe("JA-001 get_today & get_nutrition_totals", () => {
  afterEach(() => vi.useRealTimers());
  const energy = [{ user_id: A, local_date: DATE, amount: 300, items_with_value: 1, items_total: 1 }];
  const macros = [{ user_id: A, local_date: DATE, nutrient_code: "protein", amount: 10, items_with_value: 1 }];
  const entry = (item: DbRow) => {
    const r = log("meal-1", measured(300));
    return { ...r, log_items: [{ ...(r.log_items as DbRow[])[0], ...item }] };
  };
  const noProt = { energy_kcal: { amount: 100 }, carbohydrate: { amount: 5 }, fat_total: { amount: 2 } };
  const all = ["kcal", "protein", "carbs", "fat"];

  it("matches Today total, untitled/frozen/unticked slots, and eaten recipe flags", async () => {
    const row = planRow({ item_overrides: { "meal-1": { baseMealId: null, components: [food("Eggs", 200), food("Rice", 210.4)] },
      "meal-3": { baseMealId: null, title: "Not eaten", components: [food("Soup", 99)] } },
    eaten_slots: { "meal-1": TICK, "meal-2": RECIPE } });
    const day = await today({ plan_days: [row] });
    expect(day.meals.map((m: DbRow) => m.name).sort()).toEqual(["Fixture bowl", SLOT_LABELS["meal-1"]]);
    expect([Math.round(day.intake.kcal.value), day.intake.protein.value]).toEqual([todayTotal(row).kcal, todayTotal(row).protein]);

    const rec = await today({ plan_days: eaten });
    expect(rec.meals).toEqual([expect.objectContaining({ slot: "meal-2", source: "planned",
      name: "Fixture bowl", kcal: 595, protein: 30, eatenAt: AT })]);
    expect([rec.intake.kcal, rec.totals_exclude_planned_meals]).toEqual([{ value: 595, partial: false }, true]);

    const frozen = await today({ plan_days: [planRow({ item_overrides: {
      "meal-1": { baseMealId: "generated:1", title: "Eggs and rice", components: [food("Eggs", 200), food("Rice", 210)] },
      "meal-3": { baseMealId: null, components: [food("Soup", 99)] } },
    eaten_slots: { "meal-1": TICK, "meal-3": { eaten_at: null, changed_at: AT } } })] });
    expect(frozen.meals).toMatchObject([{ slot: "meal-1", source: "planned", name: "Eggs and rice", kcal: 410 }]);
    expect(frozen.meals).toHaveLength(1);
  });

  it.each([
    ["ticked slot with log", tick, { source: "logged", entry: { id: "log-meal-2" } }],
    ["recipe counted in log", planRow({ item_overrides: { "meal-2": { baseMealId: "recipe:fixture-1",
      title: "Eaten meal (counted in your log)", components: [] } }, eaten_slots: { "meal-2": RECIPE } }), {}],
  ])("counts slot once: %s", async (_, row, match) => {
    const day = await today({ plan_days: [row], log_entries: [log("meal-2", measured(300))] });
    expect(day.meals).toHaveLength(1);
    expect(day.meals[0]).toMatchObject({ slot: "meal-2", ...match });
    expect(day.intake.kcal.value).toBe(300);
  });

  it("handles same_slot_log, unknown nutrition, errors, nutrients, cross-account, and zone fallback", async () => {
    const pair = (slot: string) => ({ plan_days: eaten, log_entries: [log(slot, measured(300))] });
    const [other, same] = [await today(pair("meal-1")), await today(pair("meal-2"))];
    expect([other.intake.kcal.value, same.intake.kcal.value]).toEqual([895, 895]);
    expect(other.meals[1]).not.toHaveProperty("same_slot_log");
    expect(same.meals[1]).toMatchObject({ source: "planned", same_slot_log: true });

    const unk = await today({ plan_days: [tick], log_entries: [log("meal-1", { protein: { amount: 12 } })] });
    expect(unk.meals[0]).toMatchObject({ source: "logged", kcal: null, protein: 12, caveat: "nutrition_unknown",
      entry: { macros: { kcal: null, protein: 12 }, items: [{ macros: { kcal: null } }] } });
    expect(unk.meals[1]).toMatchObject({ slot: "meal-2", source: "planned", kcal: null, protein: null, caveat: "nutrition_unknown" });
    expect([unk.intake.kcal, unk.intake.protein]).toEqual([{ value: null, partial: true }, { value: 12, partial: true }]);

    expect(await today({})).toMatchObject({ meals: [], intake: null });
    const failed = await today({}, { failing: "plan_days" });
    expect(failed).toMatchObject({ isError: true, error: "unavailable" });
    expect(failed.text).not.toContain("secret");
    expect(await today({ plan_days: [planRow({ eaten_slots: { "meal-2": { eaten_at: 7 } } })] }))
      .toMatchObject({ meals: [], planned_meals_unreadable: true });

    const nutr = (nutrient_code: string, n: number) =>
      ({ nutrient_code, amount: n ? 0 : null, items_with_value: n, items_total: 1, coverage: n });
    const nday = await today({ get_daily_totals: [nutr("iron", 0), nutr("sodium", 1)], log_entries: [log("meal-1", measured(300))] });
    expect(nday.totals.nutrients).toEqual([expect.objectContaining({ code: "iron", amount: null, itemsWithValue: 0 }),
      expect.objectContaining({ code: "sodium", amount: 0, itemsWithValue: 1 })]);

    const otherUser = await today(pair("meal-1"), { userId: B });
    expect(otherUser).toMatchObject({ meals: [], intake: null });
    expect(otherUser.text).not.toContain("Fixture bowl");
    expect(await totals(pair("meal-1"), { userId: B })).toMatchObject({ kcal: null });

    const at = (rows: Record<string, DbRow[]>, opts = {}) => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-13T03:00:00Z") });
      return call("get_today", {}, rows, opts);
    };
    const zone = { user_settings: [{ user_id: A, time_zone: "America/Los_Angeles" }] };
    expect(await at(zone)).toMatchObject({ isError: false, date: DATE, zone: "America/Los_Angeles" });
    const zErr = await at(zone, { failing: "user_settings:time_zone" });
    expect(zErr).toMatchObject({ isError: true, error: "unavailable" });
    expect(zErr.text).not.toContain("secret");
    for (const user_settings of [[], [{ user_id: A, time_zone: null }], [{ user_id: A, time_zone: "Mars/Base" }]]) {
      expect(await at({ user_settings })).toMatchObject({ isError: false, date: "2026-12-13", zone: "UTC" });
    }
  });

  it("sums planned meals, requires live same-day logs, rounds once, and flags lower bounds/errors", async () => {
    const added = await totals({ daily_energy: energy, daily_totals: macros,
      log_entries: [log("meal-1", measured(300))], plan_days: eaten });
    expect(added).toMatchObject({ kcal: 895, protein: 40, planned_meals: { count: 1, unknown: 0, kcal: 595 } });
    expect(added).not.toHaveProperty("energy_is_lower_bound");
    expect(await totals({ plan_days: eaten })).toMatchObject({ kcal: 595, protein: 30, carbs: 70, fat: 20, energyCoverage: null });
    const once = await totals({ daily_energy: energy, log_entries: [log("meal-2", measured(300))], plan_days: [tick] });
    expect(once.kcal).toBe(300);
    expect(once).not.toHaveProperty("planned_meals");
    const both = await totals({ daily_energy: energy, log_entries: [log("meal-2", measured(300))],
      plan_days: [planRow({ eaten_slots: { "meal-1": RECIPE, "meal-2": TICK } })] });
    expect(both).toMatchObject({ kcal: 895, planned_meals: { count: 1, unknown: 0, kcal: 595 } });
    expect(both).not.toHaveProperty("energy_is_lower_bound");
    const deleted = { ...log("meal-2", measured(300)), deleted_at: AT };
    expect(await totals({ log_entries: [deleted], plan_days: [tick] }))
      .toMatchObject({ kcal: null, planned_meals: { count: 1, unknown: 1 } });
    expect((await today({ log_entries: [deleted], plan_days: [tick] })).meals)
      .toMatchObject([{ slot: "meal-2", source: "planned", caveat: "nutrition_unknown" }]);
    expect(await totals({ log_entries: [{ ...deleted, log_items: [] }], plan_days: eaten }))
      .not.toHaveProperty("energy_is_lower_bound");
    const next = "2026-12-13";
    const { list: [before, first, second, ...rest] } = await call("get_nutrition_totals", { from: "2026-12-11", to: next }, {
      log_entries: [log("meal-2", measured(300))], daily_energy: energy,
      plan_days: [tick, planRow({ eaten_slots: { "meal-2": TICK, "meal-3": RECIPE } }, next),
        planRow({ eaten_slots: { "meal-1": RECIPE } }, "2026-12-14")],
    });
    expect([rest, before, first, second]).toMatchObject([[], { local_date: "2026-12-11", kcal: null },
      { local_date: DATE, kcal: 300 },
      { local_date: next, kcal: 595, energy_is_lower_bound: true, planned_meals: { count: 2, unknown: 1, kcal: 595 } }]);
    expect(first).not.toHaveProperty("planned_meals");

    const rounded = { log_entries: [], plan_days: [planRow({ item_overrides: {
      "meal-1": { baseMealId: null, components: [food("Eggs", 100.246)] },
      "meal-2": { baseMealId: null, components: [food("Rice", 100.246)] } }, eaten_slots: { "meal-1": TICK, "meal-2": TICK } })] };
    expect((await today(rounded)).intake.kcal.value).toBe(200.49);
    expect(await totals(rounded)).toMatchObject({ kcal: 200.49, planned_meals: { kcal: 200.49 } });
    expect(await totals({ plan_days: [tick], daily_energy: energy, log_entries: [log("meal-1", measured(300))] }))
      .toMatchObject({ kcal: 300, energy_is_lower_bound: true, planned_meals: { count: 1, unknown: 1, kcal: null } });
    const nothing = await totals({ plan_days: [tick] });
    expect(nothing).toMatchObject({ kcal: null, planned_meals: { unknown: 1 } });
    expect(nothing).not.toHaveProperty("energy_is_lower_bound");
    expect(await totals({ log_entries: [log("meal-1", {})], plan_days: eaten }))
      .toMatchObject({ kcal: 595, energy_is_lower_bound: true, macros_are_lower_bound: true });
    expect(await call("get_nutrition_totals", { from: DATE, to: DATE }, {}, { failing: "plan_days" }))
      .toMatchObject({ isError: true, error: "unavailable" });
  });

  it.each<[string, { log_entries: DbRow[]; plan_days?: DbRow[] }, string[]]>([
    ["a fully measured log", { log_entries: [entry({})], plan_days: eaten }, []],
    ["a partly measured recipe", { log_entries: [entry({ nutrition_partial: true })], plan_days: eaten }, all],
    ["a log of unknown mass", { log_entries: [entry({ grams: null })], plan_days: eaten }, all],
    ["empty log beside measured", { plan_days: eaten, log_entries: [entry({}), { ...log("snack", {}), log_items: [] }] }, all],
    ["two logs on ticked slot, one without protein", { plan_days: [tick],
      log_entries: [log("meal-2", measured(300)), { ...log("meal-2", noProt), id: "second" }] }, ["protein"]],
    ["unknown mass without planned meal", { log_entries: [entry({ grams: null })] }, all],
    ["unparseable plan row", { log_entries: [entry({})], plan_days: [planRow({ eaten_slots: { "meal-2": { eaten_at: 7 } } })] }, all],
  ])("names the same lower bounds as get_today: %s", async (_, rows, bounds) => {
    const [day, total] = [await today(withViews(rows)), await totals(withViews(rows))];
    expect(all.filter((k) => day.intake[k].partial)).toEqual(bounds);
    for (const k of all) expect(total[k]).toBe(day.intake[k].value);
    expect({ energy: !!total.energy_is_lower_bound, macros: !!total.macros_are_lower_bound })
      .toEqual({ energy: bounds.includes("kcal"), macros: bounds.some((k) => k !== "kcal") });
  });
});
