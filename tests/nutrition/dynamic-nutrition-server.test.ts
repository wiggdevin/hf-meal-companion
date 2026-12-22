import { createClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_SIZE } from "@/lib/server/paged-read";
import { lastNight } from "@/lib/training/day-brief";
import { LIQUID_DATE as D, MACROS, USER } from "./_harness";

const mocks = vi.hoisted(() => ({
  activeProfile: vi.fn(), readTargetEligibility: vi.fn(), mergedDays: vi.fn(),
  listWorkouts: vi.fn(), listManualSleep: vi.fn(), readIntakeWindow: vi.fn(), intakeDays: vi.fn(),
}));
vi.mock("@/lib/server/targets", () => ({ activeProfile: mocks.activeProfile }));
vi.mock("@/lib/server/target-eligibility", () => ({ readTargetEligibility: mocks.readTargetEligibility }));
vi.mock("@/lib/server/health-daily", () => ({ mergedDays: mocks.mergedDays }));
vi.mock("@/lib/server/workouts", () => ({ listWorkouts: mocks.listWorkouts, listManualSleep: mocks.listManualSleep }));
vi.mock("@/lib/server/intake-window", () => ({ readIntakeWindow: mocks.readIntakeWindow }));
vi.mock("@/lib/server/expenditure-intake", () => ({ intakeDays: mocks.intakeDays }));

const { dynamicNutritionFor } = await import("@/lib/server/dynamic-nutrition");
const now = new Date(`${D}T17:00:00.000Z`);
const PROFILE = { id: "tp-1", user_id: USER, rev: 1, effective_from: "2026-01-01", training_macros: MACROS,
  rest_macros: MACROS, kcal_min: 1600, protein_g_min: 120, fat_g_min: 50, carb_g_min: 100, target_source: "derived",
  input_weight_source: "manual", input_weight_kg: 75, input_training_weekdays: [1, 3, 5],
  input_activity_level: "moderate", input_goal: "maintain", formula_name: "test" };
const merged = (local_date: string, active_kcal: number, steps: number, sleep_minutes: number | null) => ({
  local_date, active_kcal, steps, sleep_minutes, hrv_sdnn: null, resting_heart_rate: null,
  readiness_score: null, body_mass_kg: null, sources: [], provenance: {},
});
const fakeClient = (samples: unknown[], onReq?: (u: URL) => void) =>
  createClient("https://example.test", "fixture", { global: { fetch: async (input) => {
    const u = new URL(String(input)); const table = u.pathname.split("/").at(-1)!;
    if (table === "dynamic_nutrition_preferences") {
      return Response.json({ enabled: true, mode: "balanced", weekly_rebalance: true });
    }
    if (table === "user_settings") return Response.json({ day_marks_started_on: null });
    if (table === "plan_days") return Response.json(null);
    if (table !== "health_samples") return Response.json([]);
    onReq?.(u); const offset = Number(u.searchParams.get("offset") ?? 0);
    return Response.json(samples.slice(offset, offset + Number(u.searchParams.get("limit") ?? samples.length)));
  } } });

beforeEach(() => {
  vi.clearAllMocks(); mocks.activeProfile.mockResolvedValue(PROFILE);
  mocks.readTargetEligibility.mockResolvedValue({ holds: [], minor: false });
  mocks.mergedDays.mockResolvedValue([merged("2026-12-09", 600, 8000, 450), merged(D, 700, 9000, null)]);
  for (const fn of [mocks.listWorkouts, mocks.listManualSleep, mocks.readIntakeWindow, mocks.intakeDays]) fn.mockResolvedValue([]);
});

describe("dynamicNutritionFor server safety", () => {
  it("pages active_energy samples past 1000 rows in deterministic order before workout dedup", async () => {
    const samples = Array.from({ length: PAGE_SIZE + 1 }, (_, i) => ({
      id: `s-${String(i).padStart(4, "0")}`, tz: "UTC", health_sources: { kind: "apple_healthkit" },
      start_time: i < PAGE_SIZE ? "2026-12-09T01:00:00.000Z" : `${D}T13:00:00.000Z`,
      end_time: i < PAGE_SIZE ? "2026-12-09T01:01:00.000Z" : `${D}T14:00:00.000Z`,
    }));
    mocks.listWorkouts.mockResolvedValue([{ id: "w-1", modality: "strength", title: null, start: `${D}T13:00:00.000Z`,
      end: `${D}T14:00:00.000Z`, tz: "UTC", activeKcal: 400, distanceM: null, avgHrBpm: null, rpe: 8,
      notes: null, source: "manual", rev: 1 }]);
    const [pages, orders]: [unknown[], (string | null)[]] = [[], []];
    const client = fakeClient(samples, (u) => {
      pages.push({ offset: u.searchParams.get("offset"), limit: u.searchParams.get("limit") });
      orders.push(u.searchParams.get("order"));
    });
    const res = await dynamicNutritionFor(client, USER, { date: D, today: D, zone: "UTC", now });
    expect(pages).toEqual([{ offset: "0", limit: String(PAGE_SIZE) }, { offset: String(PAGE_SIZE), limit: String(PAGE_SIZE) }]);
    expect([orders[0], res.exercise.addedKcal, res.exercise.loadKcal]).toEqual(["start_time.asc,id.asc", 0, 700]);
  });

  it.each<[string, number | null, { date: string; minutes: number; end: string }[], number | null, string, boolean]>([
    ["two nights typed in after midnight, the last one short", null, [{ date: D, minutes: 300, end: `${D}T10:30:00.000Z` },
      { date: "2026-12-09", minutes: 420, end: "2026-12-09T12:00:00.000Z" }], 300, "recovering", false],
    ["the night before typed in alone", null, [{ date: "2026-12-09", minutes: 420, end: "2026-12-09T12:00:00.000Z" }], null, "unknown", false],
    ["a night typed in that began yesterday evening", null, [{ date: "2026-12-09", minutes: 450, end: `${D}T11:00:00.000Z` }], 450, "primed", true],
    ["a measured night beside a typed one", 450, [{ date: "2026-12-09", minutes: 300, end: `${D}T11:00:00.000Z` }], 450, "primed", true],
  ])("eases the food by the same night the training card names: %s", async (_, measured, typed, minutes, recovery, cuts) => {
    const days = [4, 5, 6, 7, 8].map((n) => merged(`2026-12-0${n}`, 900, 8000, null)).concat(merged("2026-12-09", 900, 8000, measured), merged(D, 100, 900, null));
    mocks.mergedDays.mockResolvedValue(days);
    mocks.listManualSleep.mockResolvedValue(typed.map((t) => ({ ...t, localDate: t.date })));
    const zone = "America/New_York";
    const food = await dynamicNutritionFor(fakeClient([]), USER, { date: D, today: D, zone, now: new Date(`${D}T23:00:00.000Z`) });
    const card = lastNight(days.map((d) => ({ date: d.local_date, minutes: d.sleep_minutes, manual: typed.find((t) => t.date === d.local_date) ?? null })), D, zone);
    expect([card, food.status, food.recoveryState, food.delta!.kcal < 0]).toEqual([minutes, "active", recovery, cuts]);
  });

  it("evaluates minor eligibility against today rather than a future requested date", async () => {
    mocks.readTargetEligibility.mockImplementation(async (_c: unknown, _u: string, asOf: string) =>
      ({ holds: [], minor: asOf < "2030-01-01" }));
    const client = fakeClient([]);
    const res = await dynamicNutritionFor(client, USER, { date: "2035-01-01", today: D, zone: "UTC", now });
    expect(mocks.readTargetEligibility).toHaveBeenCalledWith(client, USER, D);
    expect([res.status, res.baseline]).toEqual(["held", null]);
  });
});
