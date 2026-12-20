import { describe, expect, it, vi } from "vitest";
import { fakeWithRefs } from "./_taste_helpers";
vi.mock("server-only", () => ({}));
const { dayTotalsWithCaveats } = await import("@/lib/server/day-totals");
const { streamProgress } = await import("@/lib/server/export");
const USER = "u1", empty = { user_settings: [], plan_days: [], target_profiles: [] };
const entry = (id: string, date: string, nutrition_partial: boolean | null, ref = "ref-1") => ({
  id, user_id: USER, local_date: date, deleted_at: null, eaten_at: `${date}T12:00:00Z`,
  log_items: [{ food_ref_id: ref, nutrition_partial }] });
describe("coach get_day / get_week_totals caveats", () => {
  it("flags a day with a recorded partial recipe serving as a lower bound", async () => {
    const c = fakeWithRefs({ log_entries: [entry("e1", "2026-10-01", true), entry("e2", "2026-10-02", false)] });
    const [one, two] = await dayTotalsWithCaveats(c, USER, ["2026-10-01", "2026-10-02"]);
    expect(one).toMatchObject({ energy_is_lower_bound: true, partial_recipe_items: 1 });
    expect(two).not.toHaveProperty("energy_is_lower_bound"); expect(two).not.toHaveProperty("nutrition_unchecked"); });
  it("marks nutrition_unchecked per day when the check could not run", async () => {
    const c = fakeWithRefs({ log_entries: [entry("e1", "2026-10-01", null)] }, "kind");
    const [one, two] = await dayTotalsWithCaveats(c, USER, ["2026-10-01", "2026-10-02"]);
    expect(one).toMatchObject({ nutrition_unchecked: true });
    expect(one).not.toHaveProperty("energy_is_lower_bound"); expect(two).not.toHaveProperty("nutrition_unchecked"); }); });
describe("progress export with an empty-snapshot day", () => {
  it("exports a logged date with no daily_totals row and its partial count", async () => {
    const c = fakeWithRefs({ ...empty, daily_totals: [{ user_id: USER, local_date: "2026-10-01", nutrient_code: "protein",
      amount: 10, items_with_value: 1, items_total: 1, coverage: 1 }],
    log_entries: [entry("e1", "2026-10-01", false), entry("e2", "2026-10-02", true)] });
    const { rows } = await streamProgress(c, USER, { from: "2026-10-01", to: "2026-10-03", limit: 10 });
    expect(rows.map((r) => [r.local_date, r.items_logged, r.partial_recipe_items]))
      .toEqual([["2026-10-01", 1, 0], ["2026-10-02", 1, 1]]);
    expect(rows[1]).toMatchObject({ protein_g: null, energy_kcal: null }); });
  it("closes an open window at the first and last logged dates", async () => {
    const c = fakeWithRefs({ ...empty, daily_totals: [],
      log_entries: [entry("e1", "2026-09-30", true), entry("e2", "2026-10-02", null)] });
    expect((await streamProgress(c, USER, { limit: 10 })).rows.map((r) => r.local_date)).toEqual(["2026-09-30", "2026-10-02"]); }); });
describe("progress export past the 1,000-row cap (review round 10 probe)", () => {
  const day = (i: number) => new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10);
  const CODES = ["energy_kcal", "energy_kcal_calc", "protein", "carbohydrate", "fat_total", "fiber_total", "iron", "calcium",
    "sodium", "potassium", "magnesium", "zinc", "vitamin_c", "vitamin_d", "vitamin_a", "folate", "vitamin_b12",
    "sugars_total", "fat_saturated", "cholesterol"];
  const tables = () => ({ ...empty,
    daily_totals: Array.from({ length: 60 }, (_, i) => CODES.map((code) => ({ user_id: USER, local_date: day(i),
      nutrient_code: code, amount: code === "protein" ? 42 : 1, items_with_value: 1, items_total: 1, coverage: 1 }))).flat(),
    log_entries: Array.from({ length: 60 }, (_, i) => entry(`e${i}`, day(i), false)) });
  it("exports every day's real totals, day 51 included, with no cursor when all fit", async () => {
    const { rows, next_cursor } = await streamProgress(fakeWithRefs(tables()), USER, { from: day(0), to: day(59), limit: 100 });
    expect(rows).toHaveLength(60); expect(rows.every((r) => r.protein_g === 42)).toBe(true);
    expect(rows[50]).toMatchObject({ local_date: day(50), protein_g: 42, items_logged: 1 }); expect(next_cursor).toBeNull(); });
  it("pages by logged dates with a cursor continuing after the first page", async () => {
    const c = fakeWithRefs(tables()), first = await streamProgress(c, USER, { from: day(0), to: day(59), limit: 25 });
    expect(first.rows.map((r) => r.local_date)).toEqual(Array.from({ length: 25 }, (_, i) => day(i)));
    expect(first.next_cursor).not.toBeNull();
    const second = await streamProgress(c, USER, { from: day(0), to: day(59), limit: 25, cursor: first.next_cursor! });
    expect(second.rows[0].local_date).toBe(day(25)); expect(second.rows.every((r) => r.protein_g === 42)).toBe(true); }); });
