import type { SupabaseClient } from "@supabase/supabase-js";
import { vi } from "vitest";
import type { TargetProfile } from "@/lib/api-types";
import { defaultSettings } from "@/lib/store";
import type { Settings } from "@/lib/types";
import { adminFake } from "@/tests/helpers/admin-fake";

export type Row = Record<string, unknown>;
export const [USER, TODAY, WEEKDAYS] = ["40707946-0000-4000-8000-000000000001", "2026-10-03", [1, 3, 4, 5]];
export const [UID_A, UID_B] = ["00000000-0000-4000-8000-000000000010", "00000000-0000-4000-8000-000000000011"];
export const [REV_1, REV_2] = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"];

export const baseProfile = (over: Partial<TargetProfile> = {}): TargetProfile => ({
  id: REV_1, user_id: UID_A, effective_from: "2026-09-19", rev: 4, kcal_train: 1900, kcal_rest: 1700,
  authored_by: "user", mode: "grams", protein_g: 120, fat_g: 70, carb_g: 200,
  protein_pct: null, fat_pct: null, carb_pct: null, kcal_min: 1200, protein_g_min: 100, fat_g_min: 40, carb_g_min: 0,
  goal_rate_bp_week: 0, max_weekly_kcal_step: 150, notes: null, target_source: "derived",
  training_macros: { kcal: 1900, protein: 120, carbs: 200, fat: 70 },
  rest_macros: { kcal: 1700, protein: 120, carbs: 160, fat: 66 },
  pin_training_kcal: null, pin_rest_kcal: null, pin_protein_g: null,
  input_weight_kg: 60, input_weight_source: "weigh-in", input_training_weekdays: [1],
  input_activity_level: "moderate", input_goal: "recomp", formula_name: "profile-energy-v1", ...over,
});
export const authProfile: TargetProfile = {
  id: "p1", user_id: "u1", effective_from: "2026-09-01", rev: 1, kcal_train: 2200, kcal_rest: 1750,
  authored_by: "user", mode: "grams", protein_g: 135, fat_g: 85, carb_g: 200,
  protein_pct: null, fat_pct: null, carb_pct: null, kcal_min: 1650, protein_g_min: 135, fat_g_min: 50, carb_g_min: 100,
  goal_rate_bp_week: 0, max_weekly_kcal_step: 150, notes: null,
};
export const staleTarget = (over: Partial<TargetProfile> = {}): TargetProfile => baseProfile({
  id: "t5", user_id: USER, effective_from: "2026-09-22", rev: 5, kcal_train: 2104, kcal_rest: 1888,
  protein_g: 145, fat_g: 56, carb_g: 255, protein_g_min: 145, fat_g_min: 50, carb_g_min: 100,
  kcal_min_source: "legacy_default", input_weight_kg: 72.575, input_weight_source: "onboarding",
  training_macros: { kcal: 2104, protein: 145, carbs: 255, fat: 56 },
  rest_macros: { kcal: 1888, protein: 145, carbs: 201, fat: 56 }, input_training_weekdays: WEEKDAYS, ...over,
});
export const completeSettings = (over: Partial<Settings> = {}): Settings => ({
  ...defaultSettings(), sex: "female", birthYear: 1996, heightCm: 165, weightKg: 60,
  activityLevel: "moderate", goal: "recomp", trainingWeekdays: WEEKDAYS, ...over,
});
export const settingsRow = (over: Row = {}): Row => ({
  user_id: USER, rev: 7, time_zone: "America/Denver", height_cm: 170.2, height_unit: "ft_in", weight_unit: "lb",
  birth_year: 1968, sex: "female", body_fat_pct: "32", body_fat_source: null, body_fat_measured_on: null,
  weight_kg: "72.575", activity_level: "moderate", goal: "recomp", goal_rate_bp_week: null, training_weekdays: WEEKDAYS,
  onboarded_at: "2026-09-22T11:12:00Z", meals_per_day: null, training_kcal: null, rest_kcal: null, protein_g: null, ...over,
});
export const sampleRevision = (over: Row = {}) => ({
  id: "00000000-0000-4000-8000-000000000020", revision: 2, source: "derived" as const, effectiveFrom: "2026-09-19",
  training: { kcal: 2100, protein: 120, carbs: 228, fat: 80 }, rest: { kcal: 1800, protein: 120, carbs: 153, fat: 80 },
  pins: { trainingKcal: null, restKcal: null, proteinG: null },
  inputs: { effectiveDate: "2026-09-19", weightKg: 60, weightSource: "weigh-in" as const, trainingWeekdays: WEEKDAYS,
    activity: "moderate" as const, goal: "recomp" as const, formulaName: "profile-energy-v1" }, ...over,
});
export const sentRow = (rpc: { mock: { calls: unknown[][] } }): Row =>
  (rpc.mock.calls.at(-1)?.[1] as { p_row: Row }).p_row;
export const stubLocalStorage = () => {
  const cells = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => cells.get(k) ?? null,
    setItem: (k: string, v: string) => { cells.set(k, v); }, removeItem: (k: string) => { cells.delete(k); } });
  return cells;
};
export const activeOn = (targets: TargetProfile[], date: string): TargetProfile | null =>
  [...targets].filter((t) => t.effective_from <= date)
    .sort((a, b) => a.effective_from === b.effective_from ? b.rev - a.rev : a.effective_from < b.effective_from ? 1 : -1)[0] ?? null;

function queryFrom(sourceOf: (table: string) => Row[], filterEq = true) {
  return (table: string) => {
    const filters: Array<(r: Row) => boolean> = [];
    const orders: Array<[string, boolean]> = [];
    let limit = Infinity;
    const rows = () => sourceOf(table).filter((r) => filters.every((f) => f(r))).sort((a, b) => {
      for (const [k, asc] of orders) if (a[k] !== b[k]) return (String(a[k]) < String(b[k]) ? -1 : 1) * (asc ? 1 : -1);
      return 0;
    }).slice(0, limit);
    const b = {
      select: () => b, in: () => b, is: () => b,
      eq: (k: string, v: unknown) => { if (filterEq) filters.push((r) => r[k] === v); return b; },
      lte: (k: string, v: unknown) => { filters.push((r) => String(r[k]) <= String(v)); return b; },
      gt: (k: string, v: unknown) => { filters.push((r) => String(r[k]) > String(v)); return b; },
      order: (k: string, o?: { ascending?: boolean }) => { orders.push([k, o?.ascending ?? true]); return b; },
      limit: (n: number) => { limit = n; return b; },
      range: (from: number) => { if (from > 0) limit = 0; return b; },
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (res: (v: { data: Row[]; error: null }) => unknown) => Promise.resolve({ data: rows(), error: null }).then(res),
    };
    return b;
  };
}
export function tableClient(
  tables: Record<string, unknown[]>, rpc: ReturnType<typeof vi.fn> = vi.fn(async () => ({ data: null, error: null })), filterEq = true,
) {
  const client = { from: queryFrom((t) => (tables[t] ?? []) as Row[], filterEq), rpc } as unknown as SupabaseClient;
  adminFake.client = client;
  return { client, rpc };
}
export type Fake = {
  client: SupabaseClient; targets: TargetProfile[]; writes: Row[]; conflicts: number; settings: { row: Row | null };
  beforeWrite?: (attempt: number) => void; afterWrite?: (count: number) => void;
};
export function fakeClient(
  row: Row | null, targets: TargetProfile[], weighIns: Row[] = [], tables: Record<string, Row[]> = {},
): Fake {
  const fake: Fake = { client: null as unknown as SupabaseClient, targets, writes: [], conflicts: 0, settings: { row } };
  let attempts = 0;
  const from = queryFrom((t) => t === "user_settings" ? (fake.settings.row ? [fake.settings.row] : [])
    : t === "target_profiles" ? fake.targets as unknown as Row[] : t === "weigh_ins" ? weighIns : tables[t] ?? []);
  const rpc = async (name: string, args: { p_user_id: string; p_row: Row;
    p_expected_id: string | null; p_expected_settings_rev: number | null; p_predecessor?: Row | null }) => {
    const over = name === "write_target_revision_over_checked";
    if (!over && name !== "write_target_revision_if_active_checked" && name !== "write_target_revision_checked") {
      throw new Error(`unexpected rpc ${name}`);
    }
    fake.beforeWrite?.(++attempts);
    const p = args.p_row as Row & { training_macros: Row; rest_macros: Row };
    const active = activeOn(fake.targets, String(p.effective_from));
    const sRev = fake.settings.row ? Number(fake.settings.row.rev) : null;
    if (name === "write_target_revision_if_active_checked" && ((active?.id ?? null) !== args.p_expected_id
      || (args.p_expected_settings_rev != null && sRev !== args.p_expected_settings_rev)
      || fake.targets.some((t) => t.effective_from > String(p.effective_from)))) {
      fake.conflicts += 1;
      return { data: { conflict: true, active_id: active?.id ?? null }, error: null };
    }
    if (over && ((active?.id ?? null) !== args.p_expected_id
      || active?.target_source === "manual" || active?.target_source === "proposal" || active?.authored_by === "engine_proposal")) {
      fake.conflicts += 1;
      return { data: { conflict: true, active_id: active?.id ?? null }, error: null };
    }
    // The predecessor is history: it takes the earlier rev and is returned beside the revision.
    const predecessor = args.p_predecessor
      ? { ...args.p_predecessor, id: "tp", user_id: USER, rev: Math.max(0, ...fake.targets.map((t) => t.rev)) + 1,
        kcal_min: 1200, protein_g_min: 100, fat_g_min: 40, carb_g_min: 0 } as unknown as TargetProfile : null;
    if (predecessor) fake.targets.push(predecessor);
    fake.writes.push(p);
    const rev = Math.max(0, ...fake.targets.map((t) => t.rev)) + 1;
    const written = { ...p, id: `t${rev}`, user_id: USER, rev, authored_by: "user", mode: "grams",
      kcal_train: Number(p.training_macros.kcal), kcal_rest: Number(p.rest_macros.kcal),
      kcal_min: p.kcal_min ?? 1650, protein_g_min: p.protein_g_min ?? p.training_macros.protein,
      fat_g_min: p.fat_g_min ?? 50, carb_g_min: p.carb_g_min ?? 100, kcal_min_source: "macro_minimum",
      goal_rate_bp_week: p.goal_rate_bp_week ?? 0 } as unknown as TargetProfile;
    fake.targets.push(written);
    fake.afterWrite?.(fake.writes.length);
    return { data: predecessor ? { predecessor, revision: written } : written, error: null };
  };
  fake.client = { from, rpc } as unknown as SupabaseClient;
  adminFake.client = fake.client;
  return fake;
}
