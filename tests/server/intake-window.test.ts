import { describe, expect, it } from "vitest";
import { readIntakeWindow, recentRecordedDates } from "@/lib/server/intake-window";
import { type DbRow, makeQueryBuilder, matchFilter } from "./_helpers";
type Answer = DbRow[] | Error | { rejects: Error } | "hang";
type ReadRec = { table: string; signal: AbortSignal | null; filters: [string, string, unknown][] };
function client(tables: Record<string, Answer>) {
  const reads: ReadRec[] = [];
  const from = (table: string) => {
    const read: ReadRec = { table, signal: null, filters: [] };
    reads.push(read);
    const q = makeQueryBuilder((s) => {
      const [active, val] = [s.filters.filter((f) => ["gte", "lte", "in"].includes(f.op)), tables[table] ?? []];
      read.filters = active.map((f) => [f.op, f.col, f.val]);
      if (val instanceof Error) return { data: null, error: val };
      if (val === "hang") return new Promise((_, rej) => {
        if (read.signal?.aborted) rej(read.signal.reason);
        read.signal?.addEventListener("abort", () => rej(read.signal!.reason), { once: true });
      });
      if (!Array.isArray(val)) return Promise.reject(val.rejects);
      const rows = val.filter((r) => active.every((f) => !(f.col in r) || matchFilter(r, f)));
      return { data: s.mode === "maybeSingle" ? rows[0] ?? null : rows, error: null };
    }, table);
    q.abortSignal = (sig: AbortSignal) => { read.signal = sig; return q; };
    return q;
  };
  return { admin: { from } as never, reads };
}
const PROFILE = { id: "t-1", user_id: "u", effective_from: "2026-09-01", rev: 1, kcal_train: 2200, kcal_rest: 1800,
  authored_by: "user", mode: "grams", protein_g: 120, fat_g: 80, carb_g: 250, protein_pct: null, fat_pct: null, carb_pct: null,
  kcal_min: 1200, protein_g_min: 120, fat_g_min: 50, carb_g_min: 0, goal_rate_bp_week: 0, max_weekly_kcal_step: 150,
  notes: null, target_source: "derived", pin_training_kcal: null, pin_rest_kcal: null, pin_protein_g: null, input_weight_kg: 60,
  training_macros: { kcal: 2200, protein: 120, carbs: 250, fat: 80 }, input_weight_source: "weigh-in",
  rest_macros: { kcal: 1800, protein: 120, carbs: 150, fat: 80 }, input_training_weekdays: [1, 3, 5],
  input_activity_level: "moderate", input_goal: "recomp", formula_name: "profile-energy-v1" };
const [RANGE, LOOKBACK] = [{ from: "2026-09-13", to: "2026-09-19" }, { from: "2026-06-22", to: "2026-09-19", count: 7 }];
const entry = (date: string, protein = 80) => ({ id: `e-${date}`, local_date: date, slot: "meal-1", log_items: [{ seq: 0,
  grams: 100, food_ref_id: `f-${date}`, nutrition_partial: false, snapshot: { energy_kcal_calc: { amount: 1000 },
    protein: { amount: protein }, carbohydrate: { amount: 100 }, fat_total: { amount: 30 } } }] });
const mark = (at: string, consumed?: unknown) => ({ eaten_at: at, changed_at: at, ...(consumed ? { consumed } : {}) });
const dish = (baseMealId: string | null, title: string, macros: { kcal: number; protein: number; carbs: number; fat: number }) =>
  ({ baseMealId, title, components: [{ name: title, qty: 1, unit: "whole", role: "free", macros }] });
const readWin = (admin: never, r: { from: string; to: string } | { dates: string[] } = RANGE,
  opts: { today: string; signal?: AbortSignal } = { today: "2026-09-20" }) => readIntakeWindow(admin, "u", r, opts);
const run = async (t: Record<string, Answer>, r: { from: string; to: string } | { dates: string[] } = RANGE, today = "2026-09-20") => {
  const { admin, reads } = client({ target_profiles: [PROFILE], ...t });
  return { days: await readWin(admin, r, { today }), reads };
};
const dRows = (dates: string[]) => dates.map((d) => entry(d));
const prot = (days: Awaited<ReturnType<typeof readWin>>) =>
  days.map((d: (typeof days)[number]) => [d.date, d.protein]);
describe("readIntakeWindow", () => {
  it("charts recipe-only day as measured and undescribed eaten slot as blank floor", async () => {
    const chili = dish("recipe:chili-0001", "Chili", { kcal: 640, protein: 42, carbs: 55, fat: 21 });
    const { days } = await run({ log_entries: [entry("2026-09-14")], plan_days: [
      { local_date: "2026-09-15", eaten_slots: { "meal-2": mark("2026-09-15T18:00:00Z", chili) } },
      { local_date: "2026-09-16", eaten_slots: { "meal-1": mark("2026-09-16T12:00:00Z") } },
      { local_date: "2026-09-17", eaten_slots: {} }] });
    expect(days.map((d) => d.date)).toEqual(["2026-09-14", "2026-09-15", "2026-09-16"]);
    expect([days[1].protein, days[2].protein, days[0].target?.protein])
      .toEqual([{ value: 42, partial: false }, { value: null, partial: true }, 120]);
  });
  it("marks days at/after today a floor until complete and reads listed dates in one batch", async () => {
    const r1 = run({ log_entries: dRows(["2026-09-18", "2026-09-19", "2026-09-20"]),
      plan_days: [{ local_date: "2026-09-20", day_complete_at: "2026-09-20T21:00:00Z" }] },
    { from: "2026-09-18", to: "2026-09-20" }, "2026-09-19");
    const [a, b] = await Promise.all([r1, run({ log_entries: dRows(["2026-09-10", "2026-09-12", "2026-09-14"]) },
      { dates: ["2026-09-10", "2026-09-14"] }, "2026-09-19")]);
    expect(a.days.map((d) => [d.date, d.kcal.partial])).toEqual([["2026-09-18", false], ["2026-09-19", true], ["2026-09-20", false]]);
    expect([b.days.map((d) => d.date), b.reads.filter((r) => r.table === "log_entries").length,
      b.reads.filter((r) => r.table === "plan_days").length]).toEqual([["2026-09-10", "2026-09-14"], 1, 1]);
    expect(b.reads.find((r) => r.table === "target_profiles")?.filters).toContainEqual(["lte", "effective_from", "2026-09-14"]);
  });
  it.each([["log_entries", ["plan_days"]], ["user_settings", ["log_entries", "plan_days", "target_profiles"]]] as const)(
    "fails on %s error and aborts running reads", async (failing, aborted) => {
      const failure = new Error(`${failing} down`);
      const { admin, reads } = client({ log_entries: "hang", plan_days: "hang", target_profiles: "hang", [failing]: failure });
      await expect(readWin(admin, RANGE, { today: "2026-09-19" })).rejects.toBe(failure);
      for (const t of aborted) expect(reads.find((r) => r.table === t)?.signal?.aborted, t).toBe(true);
    });
  it("binds recipe coverage reads to the signal", async () => {
    const [unrec, caller] = [{ ...entry("2026-09-14"), log_items: [{ ...entry("2026-09-14").log_items[0],
      nutrition_partial: undefined }] }, new AbortController()];
    const { admin, reads } = client({ log_entries: [unrec], target_profiles: [PROFILE], food_refs: "hang" });
    const pending = readWin(admin, RANGE, { today: "2026-09-19", signal: caller.signal });
    await new Promise((r) => setTimeout(r, 0));
    expect(reads.some((r) => r.table === "food_refs")).toBe(true);
    caller.abort(new Error("phone left"));
    await expect(pending).rejects.toThrow("phone left");
    expect(reads.find((r) => r.table === "food_refs")?.signal?.aborted).toBe(true);
  });
  it("counts ritual recipe/hand-edited meal beside slot logs (DATA-3) and empty log as unmeasured", async () => {
    const [coffee, edited] = [dish("recipe:latte-0001", "Latte", { kcal: 120, protein: 6, carbs: 10, fat: 5 }),
      dish(null, "Saved meal", { kcal: 500, protein: 30, carbs: 50, fat: 15 })];
    const plan_days = [{ local_date: "2026-09-14", eaten_slots: { coffee: mark("2026-09-14T08:00:00Z", coffee) } }];
    expect(prot((await run({ log_entries: [{ ...entry("2026-09-14", 8), slot: "coffee" }], plan_days })).days))
      .toEqual([["2026-09-14", { value: 14, partial: false }]]);
    expect((await run({ plan_days })).days[0]?.protein).toEqual({ value: 6, partial: false });
    expect(prot((await run({ log_entries: [entry("2026-09-14", 8)], plan_days: [{ local_date: "2026-09-14",
      eaten_slots: { "meal-1": mark("2026-09-14T12:00:00Z") }, item_overrides: { "meal-1": edited } }] })).days))
      .toEqual([["2026-09-14", { value: 38, partial: false }]]);
    expect((await run({ log_entries: [{ ...entry("2026-09-14"), log_items: [] }] })).days
      .map((d) => [d.kcal, d.protein])).toEqual([[{ value: null, partial: true }, { value: null, partial: true }]]);
  });
  it("stops every read on caller abort and does not start if pre-aborted", async () => {
    const [live, c1, dead, c2] = [client({ log_entries: "hang", plan_days: "hang", target_profiles: "hang" }),
      new AbortController(), client({}), new AbortController()];
    const pending = readWin(live.admin, RANGE, { today: "2026-09-19", signal: c1.signal });
    c1.abort(new Error("phone left"));
    await expect(pending).rejects.toThrow("phone left");
    c2.abort(new Error("gone"));
    await expect(readWin(dead.admin, RANGE, { today: "2026-09-19", signal: c2.signal })).rejects.toThrow("gone");
    expect([live.reads.filter((r) => r.signal).every((r) => r.signal!.aborted), dead.reads]).toEqual([true, []]);
  });
});
describe("recentRecordedDates", () => {
  it("unions logged dates with eaten plan slots and aborts sibling when either rejects", async () => {
    const { admin, reads } = client({
      daily_energy: ["2026-09-18", "2026-09-12", "2026-05-01"].map((local_date) => ({ local_date })),
      plan_days: [{ local_date: "2026-09-15", eaten_slots: { "meal-1": mark("2026-09-15T12:00:00Z") } },
        { local_date: "2026-09-16", eaten_slots: {} }] });
    expect(await recentRecordedDates(admin, "u", LOOKBACK)).toEqual(["2026-09-12", "2026-09-15", "2026-09-18"]);
    expect(reads.find((r) => r.table === "daily_energy")?.filters)
      .toEqual([["gte", "local_date", "2026-06-22"], ["lte", "local_date", "2026-09-19"]]);
    for (const table of ["daily_energy", "plan_days"]) {
      const failure = new Error(`${table} unreachable`);
      const c = client({ daily_energy: "hang", plan_days: "hang", [table]: { rejects: failure } });
      await expect(recentRecordedDates(c.admin, "u", LOOKBACK)).rejects.toBe(failure);
      expect(c.reads.find((r) => r.table !== table)?.signal?.aborted).toBe(true);
    }
  });
});
