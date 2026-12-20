/** W012: export reads past the 1,000-row cap, uses each date's target revision, and validates cursors first. */
import { describe, expect, it, vi } from "vitest";
import type { TargetProfile } from "@/lib/api-types";
import { inSizesOf, makeExportDb, type DbRow } from "./_helpers";

vi.mock("server-only", () => ({}));
const { decodeCursor, encodeCursor, encodeTextCursor, streamFavorites, streamMeals, streamRecipes, streamWater }
  = await import("@/lib/server/export");
const { loadDayTypeOverrides, loadTargetProfiles, profileForDate } = await import("@/lib/server/export-targets");
const { decodeCursor: decodeUndoCursor } = await import("@/lib/server/coach-undo");
const { IN_CHUNK_SIZE } = await import("@/lib/server/paged-read");
const MAX_ROWS = 1000, USER = "00000000-0000-4000-8000-0000000000aa";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const day = (n: number) => new Date(Date.UTC(2020, 0, 1) + n * 86_400_000).toISOString().slice(0, 10);
const fakeDb = (tables: Record<string, DbRow[]>) => makeExportDb(tables, { orCols: ["local_date", "eaten_at", "id"] });
const entries = (n: number): DbRow[] => Array.from({ length: n }, (_, i) => ({
  id: uuid(i + 1), user_id: USER, local_date: day(Math.floor(i / 2)),
  eaten_at: `${day(Math.floor(i / 2))}T${i % 2 ? "18" : "08"}:00:00.000Z`, tz: "UTC", slot: "meal-1", note: null, deleted_at: null,
  log_items: [{ seq: 1, qty: 1, unit: "g", grams: 100, food_ref_id: uuid(90_000),
    food_revision_id: null, snapshot: {}, nutrition_partial: false }],
}));
const REFS: DbRow[] = [{ id: uuid(90_000), catalog_food_id: null, user_food_id: uuid(90_001),
  user_foods: { name: "Oats", brand: null } }];
const profile = (rev: number, effective_from: string, weekdays: number[], weightKg: number) => ({
  id: uuid(70_000 + rev), user_id: USER, effective_from, rev, kcal_train: 2200, kcal_rest: 2000, authored_by: "user",
  mode: "grams", protein_g: 120, fat_g: 70, carb_g: 200, protein_pct: null, fat_pct: null, carb_pct: null,
  kcal_min: 1200, protein_g_min: 100, fat_g_min: 40, carb_g_min: 0, goal_rate_bp_week: 0, max_weekly_kcal_step: 150,
  notes: null, target_source: "derived", training_macros: { kcal: 2200, protein: 120, carbs: 250, fat: 70 },
  rest_macros: { kcal: 2000, protein: 120, carbs: 200, fat: 70 }, pin_training_kcal: null, pin_rest_kcal: null,
  pin_protein_g: null, input_weight_kg: weightKg, input_weight_source: "weigh-in", input_training_weekdays: weekdays,
  input_activity_level: "moderate", input_goal: "recomp", formula_name: "profile-energy-v1",
}) as TargetProfile as unknown as DbRow;
describe("row cap, target revisions, and cursor validation (W012)", () => {
  it("streams 1,001 meals, pages past 2,500, and sets a cursor at exact limit 1,000", async () => {
    const db1 = fakeDb({ log_entries: entries(1001), food_refs: REFS });
    const page = await streamMeals(db1.client, USER, { limit: 5000 });
    expect([page.rows.length, new Set(page.rows.map((r) => r.entry_id)).size, page.next_cursor]).toEqual([1001, 1001, null]);
    for (const c of db1.calls.filter((c) => c.table === "log_entries")) expect(c.limit).toBeLessThanOrEqual(MAX_ROWS);
    const { client } = fakeDb({ log_entries: entries(2601), food_refs: REFS });
    const p1 = await streamMeals(client, USER, { limit: 2500 });
    expect([p1.rows.length, p1.next_cursor !== null]).toEqual([2500, true]);
    const p2 = await streamMeals(client, USER, { limit: 2500, cursor: p1.next_cursor! });
    expect([p2.rows.length, p2.next_cursor, new Set([...p1.rows, ...p2.rows].map((r) => r.entry_id)).size]).toEqual([101, null, 2601]);
    const exact = await streamMeals(fakeDb({ log_entries: entries(1001), food_refs: REFS }).client, USER, { limit: 1000 });
    expect([exact.rows.length, exact.next_cursor !== null]).toEqual([1000, true]);
  });
  it("streams 1,001 recipes, water days, and favorites with chunked .in() lookups", async () => {
    const recipes = Array.from({ length: 1001 }, (_, i) => ({
      id: uuid(i + 1), user_id: USER, name: `Recipe ${i}`, servings: 1, deleted_at: null,
      recipe_revisions: [{ id: uuid(50_000 + i), rev: 1, created_at: "2026-01-01T00:00:00Z", nutrients_per_serving: {},
        recipe_items: [{ seq: 1, grams: 10, food_ref_id: uuid(90_000) }] }] }));
    const rPage = await streamRecipes(fakeDb({ recipes, food_refs: REFS }).client, USER, { limit: 5000 });
    expect([new Set(rPage.rows.map((r) => r.recipe_id)).size, rPage.next_cursor]).toEqual([1001, null]);
    const water = Array.from({ length: 1001 }, (_, i) => ({ user_id: USER, local_date: day(i), cups: 4 }));
    const wDb = fakeDb({ water_log: water, user_settings: [{ user_id: USER }],
      plan_days: [{ user_id: USER, local_date: day(1000), day_type_override: "training-10" }] });
    const wPage = await streamWater(wDb.client, USER, { limit: 5000 });
    expect([wPage.rows.length, wPage.rows.at(-1)!.local_date, wPage.next_cursor]).toEqual([1001, day(1000), null]);
    expect(wPage.rows.at(-1)!.goal).toBe(wPage.rows.at(-1)!.goal_training_cups);
    const wSizes = inSizesOf(wDb.calls, "plan_days");
    expect([Math.max(...wSizes) <= IN_CHUNK_SIZE, wSizes.reduce((a, b) => a + b, 0)]).toEqual([true, 1001]);
    const favs = Array.from({ length: 1001 }, (_, i) => ({
      user_id: USER, food_ref_id: uuid(i + 1), sort: i, created_at: "2026-01-01T00:00:00Z", deleted_at: null }));
    const refs = favs.map((f) => ({ id: f.food_ref_id, catalog_food_id: null, user_food_id: null,
      user_foods: { name: `Food ${f.food_ref_id}` } }));
    const fDb = fakeDb({ favorites_foods: favs, favorites_recipes: [], favorites_meals: [], food_refs: refs });
    const fPage = await streamFavorites(fDb.client, USER, { limit: 5000 });
    expect([fPage.rows.length, fPage.rows.every((r) => r.name.startsWith("Food "))]).toEqual([1001, true]);
    expect(Math.max(...inSizesOf(fDb.calls, "food_refs"))).toBeLessThanOrEqual(IN_CHUNK_SIZE);
  });
  it("reads 1,001 revisions, chunks 1,100 overrides, and scopes water goals per revision", async () => {
    const rows = Array.from({ length: 1001 }, (_, i) => profile(i + 1, day(i), [1], 60));
    const loaded = await loadTargetProfiles(fakeDb({ target_profiles: rows }).client, USER, day(2000));
    expect([loaded.length, profileForDate(loaded, day(1500))?.rev]).toEqual([1001, 1001]);
    const dates = Array.from({ length: 1100 }, (_, i) => day(i));
    const oDb = fakeDb({ plan_days: dates.map((d) => ({ user_id: USER, local_date: d, day_type_override: "rest" })) });
    expect((await loadDayTypeOverrides(oDb.client, USER, dates)).size).toBe(1100);
    expect(Math.max(...inSizesOf(oDb.calls, "plan_days"))).toBeLessThanOrEqual(IN_CHUNK_SIZE);
    const wDb = fakeDb({
      water_log: ["2026-08-03", "2026-08-04", "2026-09-07", "2026-09-08"].map((d) => ({ user_id: USER, local_date: d, cups: 4 })),
      user_settings: [{ user_id: USER, training_weekdays: [2], weight_kg: 90 }],
      target_profiles: [profile(1, "2026-08-01", [1], 60), profile(2, "2026-09-01", [2], 90)] });
    const goal = Object.fromEntries((await streamWater(wDb.client, USER, { limit: 50 })).rows.map((r) => [r.local_date, r.goal]));
    expect(goal).toEqual({ "2026-08-03": 12, "2026-08-04": 10, "2026-09-07": 15, "2026-09-08": 17 });
  });
  const raw = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const good = { local_date: "2026-09-17", eaten_at: "2026-09-18T02:30:00.000Z", id: uuid(11) };
  it.each([
    ["a non-date local_date", { ...good, local_date: "x" }], ["an impossible date", { ...good, local_date: "2026-02-30" }],
    ["or() grammar in local_date", { ...good, local_date: "x),y" }], ["a free-text eaten_at", { ...good, eaten_at: "z" }],
    ["or() grammar in id", { ...good, id: "z),and(local_date.gte.1900-01-01" }],
  ])("rejects %s with a 422 before any query runs", async (_name, cursor) => {
    expect(() => decodeCursor(raw(cursor))).toThrow(/malformed cursor/);
    const { client, calls } = fakeDb({ log_entries: entries(3), food_refs: REFS });
    await expect(streamMeals(client, USER, { limit: 10, cursor: raw(cursor) })).rejects.toMatchObject({ status: 422 });
    expect(calls.filter((c) => c.table === "log_entries")).toHaveLength(0);
  });
  it("validates round-trip cursors, mismatched stream cursors, coach-undo, and fetchUpTo errors", async () => {
    const pg = { ...good, eaten_at: "2026-09-18T02:30:00.123456+00:00" };
    expect([decodeCursor(encodeCursor(good)), decodeCursor(encodeCursor(pg))]).toEqual([good, pg]);
    expect(decodeCursor(raw({ local_date: "2026-09-17", eaten_at: "", id: "" })).local_date).toBe("2026-09-17");
    const { client, calls } = fakeDb({ log_entries: entries(3), food_refs: REFS });
    const progressShape = raw({ local_date: "2026-09-17", eaten_at: "", id: "" });
    await expect(streamMeals(client, USER, { limit: 10, cursor: progressShape })).rejects.toMatchObject({ status: 422 });
    await expect(streamRecipes(client, USER, { limit: 10, cursor: encodeTextCursor("abc") })).rejects.toMatchObject({ status: 422 });
    await expect(streamWater(client, USER, { limit: 10, cursor: encodeTextCursor("2026-13-45") }))
      .rejects.toMatchObject({ status: 422 });
    expect(calls.filter((c) => c.table === "recipes" || c.table === "water_log")).toHaveLength(0);
    expect([decodeUndoCursor(`2026-10-01T12:00:00.123456+00:00,${uuid(1)}`) !== null,
      decodeUndoCursor(`Thu, 01 Jan 2026 00:00:00 GMT,${uuid(1)}`),
      decodeUndoCursor(`2026-10-01,${uuid(1)}`)]).toEqual([true, null, null]);
    const { fetchUpTo } = await import("@/lib/server/paged-read");
    let n = 0;
    await expect(fetchUpTo<number>(2500, async (_a, sz) =>
      ++n === 1 ? { data: Array.from({ length: sz }, (_, i) => i), error: null } : { data: null, error: { message: "boom" } }))
      .rejects.toThrow("boom");
    expect(n).toBe(2);
  });
});
