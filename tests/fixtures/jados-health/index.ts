/**
 * Synthetic fixtures for the JADOS 05a/05b health audit (Lane E). No real health data, no names:
 * every id, value and time is invented. The fakes below stand in for the PostgREST client only far
 * enough to run the TypeScript readers; they never re-implement a SQL function (the RPC rules are
 * checked against the migration text instead, see `migrationText`).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { registerHealthTools, type McpServerLike } from "@/lib/mcp/health-tools";
import type { LiquidDynamicInput, LiquidRecentDay, LiquidWorkout } from "@/lib/nutrition/liquid-dynamic-types";
import strengthSession from "./healthkit-v2-strength-session.json";

export const USER_ID = "00000000-0000-4000-8000-00000000e5a1";
export const HEALTHKIT_V2_STRENGTH_SESSION = strengthSession;

const ROOT = path.resolve(__dirname, "../../..");

/** The text of one migration, for static checks of rules only Postgres can execute. */
export function migrationText(file: string): string {
  return readFileSync(path.join(ROOT, "supabase/migrations", file), "utf8");
}

/** A `health_samples` row as `mergedDays` selects it (lib/server/health-daily.ts SAMPLE_COLUMNS). */
export type SampleRow = {
  id: string; type: string; value: number; unit: string; start_time: string; end_time: string;
  tz: string; device_label: string | null; vendor_sample_id: string | null;
  health_sources: { kind: string } | null;
};

export function sampleRow(over: Partial<SampleRow> & Pick<SampleRow, "id" | "start_time" | "end_time">):
    SampleRow {
  return { type: "active_energy", value: 100, unit: "kcal", tz: "America/New_York",
    device_label: "Watch", vendor_sample_id: over.id, health_sources: { kind: "apple_healthkit" }, ...over };
}

/** A `health_workouts` row as lib/server/workouts.ts WORKOUT_COLUMNS selects it. */
export type WorkoutRow = {
  id: string; source_id: string | null; modality: string; title: string | null; start_time: string;
  end_time: string; tz: string; active_kcal: number | null; distance_m: number | null;
  avg_hr_bpm: number | null; rpe: number | null; notes: string | null; rev: number;
  health_sources: { kind: string } | null;
};

export function workoutRow(over: Partial<WorkoutRow> & Pick<WorkoutRow, "id" | "start_time" | "end_time">):
    WorkoutRow {
  return { source_id: null, modality: "strength", title: null, tz: "America/New_York", active_kcal: null,
    distance_m: null, avg_hr_bpm: null, rpe: null, notes: null, rev: 1, health_sources: null, ...over };
}

export type Call = { table: string; op: string; args: unknown[] };

/**
 * A PostgREST-shaped client whose every query and RPC answers `answer(table, calls)`. Filters are recorded,
 * not applied: the rows handed in are the rows the query is meant to match. Enough for readers that
 * page by a short page (fewer than 1,000 rows ends the walk).
 */
export function fakeClient(answer: (table: string, calls: Call[]) => { data: unknown; error: unknown }):
    { client: SupabaseClient; calls: Call[] } {
  const calls: Call[] = [];
  const from = (table: string) => {
    const mine: Call[] = [];
    const q: Record<string, unknown> = {};
    const record = (op: string) => (...args: unknown[]) => {
      const call = { table, op, args };
      calls.push(call);
      mine.push(call);
      return q;
    };
    for (const op of ["select", "insert", "update", "upsert", "eq", "is", "gte", "lte", "lt", "gt",
      "order", "limit", "range", "or", "in"]) q[op] = record(op);
    const settle = () => Promise.resolve(answer(table, mine));
    q.single = settle;
    q.maybeSingle = settle;
    q.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => settle().then(resolve, reject);
    return q;
  };
  // An RPC is recorded as table `rpc:<name>` and answered the same way, so a test can read the
  // arguments a server function handed to Postgres without re-implementing the function.
  const rpc = (name: string, params: unknown) => {
    const call = { table: `rpc:${name}`, op: "rpc", args: [params] };
    calls.push(call);
    return Promise.resolve(answer(call.table, [call]));
  };
  return { client: { from, rpc } as unknown as SupabaseClient, calls };
}

// ---------------------------------------------------------------------------------------------
// Liquid Dynamic Nutrition inputs (lib/nutrition/liquid-dynamic.ts)

export const LIQUID_DATE = "2027-03-10";

export function recentDay(date: string, extra: Partial<LiquidRecentDay> = {}): LiquidRecentDay {
  return { date, activeKcal: null, steps: null, sleepMinutes: null, hrv: null, rhr: null,
    readiness: null, intakeKcal: null, targetKcal: null, ...extra };
}

export function liquidInput(over: Partial<LiquidDynamicInput> = {}): LiquidDynamicInput {
  return {
    date: LIQUID_DATE,
    asOf: `${LIQUID_DATE}T22:00:00.000Z`,
    baseline: {
      macros: { kcal: 2300, protein: 150, carbs: 250, fat: 75 },
      floors: { kcalMin: 1700, proteinGMin: 120, fatGMin: 50, carbGMin: 120 },
      pins: { trainingKcal: null, restKcal: null, proteinG: null },
      goal: "maintain",
    },
    dayType: "training",
    eligibility: { status: "ok", paceAllowed: true, isMinor: false },
    preferences: { enabled: true, mode: "balanced", weeklyRebalance: false },
    todayWorkouts: [],
    todayActiveEnergy: { kcal: null, coverage: "intervals", windows: [] },
    recentDays: [recentDay("2027-03-09", { sleepMinutes: 460 })],
    baselineActivityKcal: 500,
    dayProgressFraction: 0.75,
    ...over,
  };
}

/** The fixture's HealthKit session as the liquid engine sees it (source kept). */
export function fixtureHealthKitWorkout(over: Partial<LiquidWorkout> = {}): LiquidWorkout {
  const w = HEALTHKIT_V2_STRENGTH_SESSION.workouts[0];
  return { modality: "strength", start: w.start_time, end: w.end_time, activeKcal: w.active_kcal,
    rpe: null, source: "apple_healthkit", ...over };
}

/** The same session typed in by hand a few minutes off the watch's times. */
export function manualCopyOfFixtureWorkout(over: Partial<LiquidWorkout> = {}): LiquidWorkout {
  return { modality: "strength", start: "2027-03-10T18:02:00.000Z", end: "2027-03-10T18:58:00.000Z",
    activeKcal: 340, rpe: 7, source: "manual", ...over };
}

// ---------------------------------------------------------------------------------------------
// MCP health tools (lib/mcp/health-tools.ts)

type McpResult = { isError?: boolean; content: { text: string }[] };
type McpTool = { name: string; config: { inputSchema: { parse: (v: unknown) => Record<string, unknown> } };
  run: (args: Record<string, unknown>) => Promise<McpResult> };

/** Calls one tool the way the MCP SDK does: parse the arguments with its input schema, then run. */
export async function callMcpTool(admin: SupabaseClient, name: string, args: Record<string, unknown>):
    Promise<McpResult> {
  const tools: McpTool[] = [];
  const server = { registerTool: (n: string, config: McpTool["config"], run: McpTool["run"]) => {
    tools.push({ name: n, config, run });
  } } as unknown as McpServerLike;
  registerHealthTools(server, { userId: USER_ID, admin });
  const tool = tools.find((t) => t.name === name);
  if (!tool) throw new Error(`no MCP tool ${name}`);
  return tool.run(tool.config.inputSchema.parse(args));
}
