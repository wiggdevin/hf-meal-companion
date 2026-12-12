import { createClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_SIZE } from "@/lib/server/paged-read";

const mocks = vi.hoisted(() => ({
  activeProfile: vi.fn(),
  readTargetEligibility: vi.fn(),
  mergedDays: vi.fn(),
  listWorkouts: vi.fn(),
  listManualSleep: vi.fn(),
  readIntakeWindow: vi.fn(),
  intakeDays: vi.fn(),
}));

vi.mock("@/lib/server/targets", () => ({ activeProfile: mocks.activeProfile }));
vi.mock("@/lib/server/target-eligibility", () => ({ readTargetEligibility: mocks.readTargetEligibility }));
vi.mock("@/lib/server/health-daily", () => ({ mergedDays: mocks.mergedDays }));
vi.mock("@/lib/server/workouts", () => ({
  listWorkouts: mocks.listWorkouts,
  listManualSleep: mocks.listManualSleep,
}));
vi.mock("@/lib/server/intake-window", () => ({ readIntakeWindow: mocks.readIntakeWindow }));
vi.mock("@/lib/server/expenditure-intake", () => ({ intakeDays: mocks.intakeDays }));

const { dynamicNutritionFor } = await import("@/lib/server/dynamic-nutrition");

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MACROS = { kcal: 2200, protein: 160, carbs: 230, fat: 70 };
const PROFILE = {
  id: "tp-1", user_id: USER, rev: 1, effective_from: "2026-01-01",
  training_macros: MACROS, rest_macros: MACROS,
  kcal_min: 1600, protein_g_min: 120, fat_g_min: 50, carb_g_min: 100,
  target_source: "derived", input_weight_source: "manual", input_weight_kg: 75,
  input_training_weekdays: [1, 3, 5], input_activity_level: "moderate", input_goal: "maintain",
  formula_name: "test",
};

function fakeClient(samples: { id: string; start_time: string; end_time: string; tz: string;
  health_sources: { kind: string } }[], onSampleRequest?: (url: URL) => void) {
  return createClient("https://example.test", "fixture", {
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        const table = url.pathname.split("/").at(-1)!;
        if (table === "dynamic_nutrition_preferences") {
          return Response.json({ enabled: true, mode: "balanced", weekly_rebalance: true });
        }
        if (table === "user_settings") return Response.json({ day_marks_started_on: null });
        if (table === "plan_days") return Response.json(null);
        if (table === "health_samples") {
          onSampleRequest?.(url);
          const offset = Number(url.searchParams.get("offset") ?? 0);
          const limit = Number(url.searchParams.get("limit") ?? samples.length);
          return Response.json(samples.slice(offset, offset + limit));
        }
        return Response.json([]);
      },
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.activeProfile.mockResolvedValue(PROFILE);
  mocks.readTargetEligibility.mockResolvedValue({ holds: [], minor: false });
  mocks.mergedDays.mockResolvedValue([
    { local_date: "2026-12-09", active_kcal: 600, steps: 8000, sleep_minutes: 450,
      hrv_sdnn: null, resting_heart_rate: null, readiness_score: null, body_mass_kg: null, sources: [], provenance: {} },
    { local_date: "2026-12-10", active_kcal: 700, steps: 9000, sleep_minutes: null,
      hrv_sdnn: null, resting_heart_rate: null, readiness_score: null, body_mass_kg: null, sources: [], provenance: {} },
  ]);
  mocks.listWorkouts.mockResolvedValue([]);
  mocks.listManualSleep.mockResolvedValue([]);
  mocks.readIntakeWindow.mockResolvedValue([]);
  mocks.intakeDays.mockResolvedValue([]);
});

describe("dynamicNutritionFor server safety", () => {
  it("pages active_energy samples past 1000 rows in deterministic order before workout dedup", async () => {
    const samples = Array.from({ length: PAGE_SIZE + 1 }, (_, i) => ({
      id: `s-${String(i).padStart(4, "0")}`,
      start_time: i < PAGE_SIZE ? "2026-12-09T01:00:00.000Z" : "2026-12-10T13:00:00.000Z",
      end_time: i < PAGE_SIZE ? "2026-12-09T01:01:00.000Z" : "2026-12-10T14:00:00.000Z",
      tz: "UTC",
      health_sources: { kind: "apple_healthkit" },
    }));
    mocks.listWorkouts.mockResolvedValue([{
      id: "w-1", modality: "strength", title: null,
      start: "2026-12-10T13:00:00.000Z", end: "2026-12-10T14:00:00.000Z", tz: "UTC",
      activeKcal: 400, distanceM: null, avgHrBpm: null, rpe: 8, notes: null, source: "manual", rev: 1,
    }]);
    const pages: { offset: string | null; limit: string | null }[] = [];
    const orders: (string | null)[] = [];
    const client = fakeClient(samples, (url) => {
      pages.push({ offset: url.searchParams.get("offset"), limit: url.searchParams.get("limit") });
      orders.push(url.searchParams.get("order"));
    });

    const result = await dynamicNutritionFor(client, USER, {
      date: "2026-12-10", today: "2026-12-10", zone: "UTC", now: new Date("2026-12-10T17:00:00.000Z"),
    });
    expect(pages).toEqual([
      { offset: "0", limit: String(PAGE_SIZE) },
      { offset: String(PAGE_SIZE), limit: String(PAGE_SIZE) },
    ]);
    expect(orders[0]).toBe("start_time.asc,id.asc");
    // Sample #1001 on page 2 covers the 13:00-14:00 workout window completely -> addedKcal = 0!
    expect(result.exercise.addedKcal).toBe(0);
    expect(result.exercise.loadKcal).toBe(700);
  });

  it("evaluates minor eligibility against today rather than a future requested date", async () => {
    mocks.readTargetEligibility.mockImplementation(async (_c: unknown, _u: string, asOf: string) => ({
      holds: [],
      minor: asOf < "2030-01-01",
    }));
    const client = fakeClient([]);
    const result = await dynamicNutritionFor(client, USER, {
      date: "2035-01-01", today: "2026-12-10", zone: "UTC", now: new Date("2026-12-10T17:00:00.000Z"),
    });
    expect(mocks.readTargetEligibility).toHaveBeenCalledWith(client, USER, "2026-12-10");
    expect(result.status).toBe("held");
    expect(result.baseline).toBeNull();
  });
});
