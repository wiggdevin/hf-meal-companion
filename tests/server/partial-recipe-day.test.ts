import { describe, expect, it, vi } from "vitest";
import { fakeWithRefs } from "./_taste_helpers";
import type { DbRow } from "./_helpers";
vi.mock("server-only", () => ({}));
const { partialRecipeCoverageByRef, partialRecipeItemsByDate, ID_BATCH } = await import("@/lib/server/log-recipe-coverage");
const { loggedEntries, toDayContext } = await import("@/lib/server/day-context");
const { renderCoachContext } = await import("@/lib/server/coach-context");
const { resolveDay } = await import("@/lib/resolve");
const { defaultSettings } = await import("@/lib/store");
const DATE = "2026-10-01";
const rt = { food_refs: [{ id: "ref-partial", user_food_id: "recipe-partial" }, { id: "ref-plain", user_food_id: null }],
  recipes: [{ id: "recipe-partial", user_id: "u1", rev: 1,
    recipe_revisions: [{ rev: 1, nutrients_per_serving: { energy_kcal: 50, coverage: 0.5 } }] }] };
const done = { ...rt, recipes: [{ id: "recipe-partial", rev: 2, user_id: "u1",
  recipe_revisions: [{ rev: 2, nutrients_per_serving: { coverage: 1 } }] }] };
const logE = (id: string, log_items: DbRow[], extra: DbRow = {}) => ({ id, user_id: "u1", local_date: DATE,
  deleted_at: null, eaten_at: `${DATE}T12:00:00Z`, slot: "snack", note: null, log_items, ...extra });
const item = (nutrition_partial: boolean | null, food_ref_id = "ref-partial") =>
  ({ seq: 0, grams: 100, food_ref_id, snapshot: {}, nutrition_partial });
const render = (day: ReturnType<typeof toDayContext>) => renderCoachContext({ now: `${DATE}T15:00:00.000Z`, tz: "UTC",
  date: DATE, day, lists: { eats: [], avoid: [], eatsMore: 0, avoidMore: 0 }, recipes: [], recipesMore: 0, profile: null } as never);
const dayE = (id: string, kcal: number, nutritionPartial?: true) => ({ id, foodId: "meal", name: id, qty: 1, grams: 100,
  portionLabel: "100 g", at: `${DATE}T12:00:00Z`, macros: { kcal, protein: 10, carbs: 10, fat: 5 },
  ...(nutritionPartial ? { nutritionPartial } : {}) });
describe("progress export partial count past the row cap", () => {
  it("counts a partial serving after the first 1,000 entries", async () => {
    const e = (local_date: string, ref: string) => ({ user_id: "u1", local_date, deleted_at: null,
      log_items: [{ food_ref_id: ref }] });
    const log_entries = [...Array.from({ length: 700 }, () => e(DATE, "ref-plain")),
      ...Array.from({ length: 700 }, () => e("2026-10-02", "ref-plain")),
      e("2026-10-02", "ref-partial"), e("2026-10-02", "ref-partial")];
    expect(await partialRecipeItemsByDate(fakeWithRefs({ ...rt, log_entries }), "u1", DATE, "2026-10-02"))
      .toEqual(new Map([["2026-10-02", 2]])); }); });
describe("ref lookups", () => {
  it("read ids in batches, never one unbounded .in()", async () => {
    const refs = Array.from({ length: ID_BATCH * 2 + 50 }, (_, i) => `ref-${i}`), inSizes: number[] = [];
    const c = fakeWithRefs({ recipes: rt.recipes,
      food_refs: [...refs.map((id) => ({ id, user_food_id: null })), ...rt.food_refs] }, undefined, inSizes);
    expect(await partialRecipeCoverageByRef(c, [...refs, "ref-partial"])).toEqual(new Map([["ref-partial", 0.5]]));
    expect(Math.max(...inSizes)).toBeLessThanOrEqual(ID_BATCH); }); });
describe("coach day text with a partly measured recipe serving", () => {
  const ctx = (extras: ReturnType<typeof dayE>[]) => toDayContext(resolveDay({ version: 1,
    firstOpenedAt: `${DATE}T00:00:00.000Z`, settings: defaultSettings(), foods: {},
    days: { [DATE]: { date: DATE, extras } } } as never, DATE), "UTC", []);
  it("says at least for the eaten total and the partial entry", () => {
    const day = ctx([dayE("Stew", 50, true), dayE("Apple", 95)]);
    expect(day.consumedPartial).toBe(true); expect(day.entries[0]).toMatchObject({ partial: true });
    expect(day.entries[0].macros.startsWith("at least ")).toBe(true); expect(day.entries[1].macros.startsWith("at least")).toBe(false);
    expect(render(day)).toContain('"eaten_so_far":"at least 145 kcal'); });
  it("keeps the plain wording on a fully measured day", () => {
    const day = ctx([dayE("Apple", 95)]); expect(day.consumedPartial).toBe(false);
    expect(render(day)).toContain('"eaten_so_far":"95 kcal'); expect(day.stillToEat.startsWith("at most")).toBe(false); }); });
describe("server readers use the recorded flag (round 3)", () => {
  it("progress counts a serving recorded partial although its recipe was completed since", async () => {
    const c = fakeWithRefs({ ...done, log_entries: [logE("e1", [item(true)]), logE("e2", [item(false)])] });
    expect(await partialRecipeItemsByDate(c, "u1", DATE, DATE)).toEqual(new Map([[DATE, 1]])); });
  it("the coach's logged entries carry the recorded mark", async () => {
    const c = fakeWithRefs({ ...done, catalog_food_revisions: [], user_foods: [],
      log_entries: [logE("e1", [item(true)]), logE("e2", [item(false)], { eaten_at: `${DATE}T13:00:00Z` })] });
    expect((await loggedEntries(c, "u1", DATE)).map(({ entry }) => entry.nutritionPartial)).toEqual([true, undefined]); });
  it("says at most for what is left, and flags remaining as an upper bound", () => {
    const day = toDayContext({ date: DATE, dayType: "rest", slots: [], targets: { kcal: 2000, protein: 120, carbs: 200, fat: 60 },
      consumed: { kcal: 500, protein: 20, carbs: 50, fat: 20 },
      extras: [{ ...dayE("Stew", 500, true), id: "e1", macros: { kcal: 500, protein: 20, carbs: 50, fat: 20 } }] } as never,
    "UTC", []);
    const left = "at most 1500 kcal left, at most 100 g protein, at most 150 g carbs, at most 40 g fat";
    expect(day.stillToEat.startsWith(left)).toBe(true); const text = render(day);
    expect(text).toContain('"remaining_is_upper_bound":true');
    expect(text).toContain('"still_to_eat":"at most 1500 kcal left'); }); });
describe("owner scope and food_refs read failures", () => {
  it("never judges another account's recipe", async () => {
    const c = fakeWithRefs({ food_refs: rt.food_refs, recipes: [{ id: "recipe-partial", rev: 1,
      user_id: "someone-else", recipe_revisions: [{ rev: 1, nutrients_per_serving: { coverage: 0.5 } }] }] });
    expect(await partialRecipeCoverageByRef(c, ["ref-partial"], "u1")).toEqual(new Map());
    expect(await partialRecipeCoverageByRef(c, ["ref-partial"], "someone-else")).toEqual(new Map([["ref-partial", 0.5]])); });
  it.each([["kind", undefined], ["all", "(unknown food)"]] as const)(
    "food_refs failure (%s) marks no entry partial and flags day unchecked", async (mode, name) => {
      const c = fakeWithRefs({ log_entries: [logE("e1", [item(null, "ref-plain")])],
        catalog_food_revisions: [], user_foods: [] }, mode);
      let unchecked = false; const logged = await loggedEntries(c, "u1", DATE, () => { unchecked = true; });
      expect(unchecked).toBe(true); expect(logged).toHaveLength(1);
      expect(logged[0].entry.nutritionPartial).toBeUndefined();
      if (name) expect(logged[0].entry.items?.[0].name).toBe(name); }); });
