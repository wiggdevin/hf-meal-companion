import { describe, expect, it, vi } from "vitest";
import { makeFakeSupabase, type DbRow } from "./_helpers";
vi.mock("server-only", () => ({}));
const { loggedEntries, toDayContext } = await import("@/lib/server/day-context");
const { streamMeals, streamProgress } = await import("@/lib/server/export");
const { flattenMeals } = await import("@/lib/server/export-meals");
const { dayTotals, dayTotalsPrivileged } = await import("@/lib/server/day-totals");
const { runEstimate } = await import("@/lib/server/expenditure");
const { entryMacros, resolveDay } = await import("@/lib/resolve");
const { defaultSettings } = await import("@/lib/store");
const { energyTotal } = await import("@/lib/nutrients/energy");
const { estimateExpenditure } = await import("@/lib/expenditure");
vi.mock("@/lib/expenditure", async (o) => {
  const real = await o<typeof import("@/lib/expenditure")>();
  return { ...real, estimateExpenditure: vi.fn(real.estimateExpenditure) }; });
const U = "u1", D = "2026-10-01";
const nv = (amount: number | null, unit = "kcal") => ({ amount, unit, basis: "per_100g", source: "usda",
  source_version: "2024-10", revision_id: 7 });
const SNAPS = [{ energy_kcal: nv(100), energy_kcal_calc: nv(95), protein: nv(10, "g") },
  { energy_kcal: nv(null), energy_kcal_calc: nv(80), protein: nv(4, "g") }, { protein: nv(5, "g") }];
const ENTRY: DbRow = { id: "e1", user_id: U, local_date: D, eaten_at: `${D}T12:00:00Z`, tz: "UTC", slot: "snack", note: null,
  deleted_at: null, log_items: SNAPS.map((snapshot, i) => ({ seq: i + 1, qty: 100, unit: "g", grams: 100,
    food_ref_id: `r${i + 1}`, food_revision_id: 7, snapshot })) };
const DE: DbRow = { user_id: U, local_date: D, amount: 180, items_with_value: 2, items_total: 3, coverage: 0.6667,
  reported_items: 1, calculated_items: 1 };
const dt = (nutrient_code: string, amount: number, items_with_value: number, coverage: number): DbRow =>
  ({ user_id: U, local_date: D, nutrient_code, amount, items_with_value, items_total: 3, coverage });
const DT = [dt("energy_kcal", 100, 1, 0.3333), dt("energy_kcal_calc", 175, 2, 0.6667), dt("protein", 19, 3, 1)];
const TABLES = { log_entries: [ENTRY], daily_energy: [DE], daily_totals: DT, plan_days: [], target_profiles: [],
  food_refs: SNAPS.map((_, i) => ({ id: `r${i + 1}`, catalog_food_id: null, user_food_id: `f${i + 1}`,
    user_foods: { name: `Food ${i + 1}`, brand: null } })),
  user_settings: [{ user_id: U, sex: "female", birth_year: 1996, height_cm: 165, weight_kg: 60, body_fat_pct: null,
    activity_level: "moderate", time_zone: "UTC" }] };
const fake = (tables: Record<string, DbRow[]> = TABLES, rpcs: Record<string, DbRow[]> = {}) =>
  makeFakeSupabase(tables, { rpc: (name) => ({ data: rpcs[name] ?? [], error: null }) });
const ctxOf = (logged: Awaited<ReturnType<typeof loggedEntries>>) => toDayContext(resolveDay({ version: 1,
  firstOpenedAt: `${D}T00:00:00.000Z`, settings: defaultSettings(), foods: {},
  days: { [D]: { date: D, extras: logged.map(({ entry }) => entry) } } } as never, D), "UTC", logged);
describe("one energy rule across every reader (audit findings 17-19)", () => {
  it("coach items: calculated-only reads 80 kcal and unknown '? kcal'", async () => {
    const logged = await loggedEntries(fake(), U, D), ctx = ctxOf(logged);
    expect((logged[0].entry.items ?? []).map((i) => i.macros.kcal)).toEqual([100, 80, 0]);
    expect(ctx.entries[0].items).toEqual(["100 g Food 1 - 100 kcal 10P 0C 0F",
      "100 g Food 2 - 80 kcal 4P 0C 0F", "100 g Food 3 - ? kcal 5P 0C 0F"]);
    expect(ctx.entries[0].macros.startsWith("180 kcal")).toBe(true); });
  it("meal export: 80 calculated kcal keeps its source, unknown stays blank", async () => {
    const { rows } = await streamMeals(fake(), U, { limit: 100 });
    expect(rows.map((r) => [r.energy_kcal, r.energy_kcal_source])).toEqual([[100, "reported"], [80, "calculated"], [null, null]]);
    expect(flattenMeals([ENTRY as never]).map((r) => r.energy_kcal)).toEqual([100, 80, null]); });
  it("progress export: day energy is the per-item selection, marked mixed", async () => {
    const { rows } = await streamProgress(fake(), U, { limit: 10 }); expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ local_date: D, energy_kcal: 180, energy_kcal_source: "mixed", protein_g: 19 }); });
  it("day totals: energy_kcal is the selected 180 and keeps its place in the list", async () => {
    const c = fake(TABLES, { get_daily_totals: DT, get_daily_energy: [DE] });
    for (const t of [await dayTotals(c, U, D), await dayTotalsPrivileged(c, U, D)]) {
      expect(t.nutrients.find((n) => n.code === "energy_kcal"))
        .toMatchObject({ amount: 180, itemsWithValue: 2, itemsTotal: 3, coverage: 0.6667 });
      expect(t.nutrients.find((n) => n.code === "protein")?.amount).toBe(19); }
    expect((await dayTotals(fake(), U, D)).nutrients.map((n) => n.code)).toEqual(["energy_kcal", "energy_kcal_calc", "protein"]); });
  it("day totals: no usable energy keeps the unmeasured row (coverage 0)", async () => {
    const c = fake({ ...TABLES, daily_totals: [{ ...DT[0], amount: null, items_with_value: 0, coverage: 0 }, ...DT.slice(1)],
      daily_energy: [{ ...DE, amount: null, items_with_value: 0, coverage: 0, reported_items: 0, calculated_items: 0 }] });
    expect((await dayTotals(c, U, D)).nutrients.find((n) => n.code === "energy_kcal"))
      .toMatchObject({ amount: 0, itemsWithValue: 0, coverage: 0 }); });
  it("parity: coach day kcal == sum of entry kcal == export energy == expenditure intake", async () => {
    const c = fake(), logged = await loggedEntries(c, U, D);
    const entryKcal = logged.reduce((s, { entry }) => s + entryMacros(entry).kcal, 0);
    const mealExportKcal = (await streamMeals(c, U, { limit: 100 })).rows.reduce((s, r) => s + (r.energy_kcal ?? 0), 0);
    const progressKcal = (await streamProgress(c, U, { limit: 10 })).rows[0].energy_kcal;
    vi.mocked(estimateExpenditure).mockClear(); await runEstimate(c, U, "2026-10-02", { weighIns: async () => [] });
    const intakeKcal = vi.mocked(estimateExpenditure).mock.calls[0][0].intake[0]?.kcal;
    expect(energyTotal(SNAPS).kcal).toBe(180);
    expect({ coachDayKcal: ctxOf(logged).consumed.kcal, entryKcal, mealExportKcal, progressKcal, intakeKcal })
      .toEqual({ coachDayKcal: 180, entryKcal: 180, mealExportKcal: 180, progressKcal: 180, intakeKcal: 180 }); }); });
