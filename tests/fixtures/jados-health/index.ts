/** Synthetic fixtures for the JADOS 05a/05b health audit (Lane E). */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { registerHealthTools, type McpServerLike } from "@/lib/mcp/health-tools";
import type { LiquidDynamicInput, LiquidRecentDay, LiquidWorkout } from "@/lib/nutrition/liquid-dynamic-types";
import strengthSession from "./healthkit-v2-strength-session.json";
export const USER_ID = "00000000-0000-4000-8000-00000000e5a1";
export const HEALTHKIT_V2_STRENGTH_SESSION = strengthSession;
export const LIQUID_DATE = "2027-03-10";
export const migrationText = (file: string): string =>
  readFileSync(path.join(path.resolve(__dirname, "../../.."), "supabase/migrations", file), "utf8");
export type SampleRow = { id: string; type: string; value: number; unit: string; start_time: string; end_time: string;
  tz: string; device_label: string | null; vendor_sample_id: string | null; health_sources: { kind: string } | null };
export const sampleRow = (over: Partial<SampleRow> & Pick<SampleRow, "id" | "start_time" | "end_time">): SampleRow => ({
  type: "active_energy", value: 100, unit: "kcal", tz: "America/New_York", device_label: "Watch",
  vendor_sample_id: over.id, health_sources: { kind: "apple_healthkit" }, ...over });
export type WorkoutRow = { id: string; source_id: string | null; modality: string; title: string | null; start_time: string;
  end_time: string; tz: string; active_kcal: number | null; distance_m: number | null; avg_hr_bpm: number | null;
  rpe: number | null; notes: string | null; rev: number; health_sources: { kind: string } | null };
export const workoutRow = (over: Partial<WorkoutRow> & Pick<WorkoutRow, "id" | "start_time" | "end_time">): WorkoutRow => ({
  source_id: null, modality: "strength", title: null, tz: "America/New_York", active_kcal: null,
  distance_m: null, avg_hr_bpm: null, rpe: null, notes: null, rev: 1, health_sources: null, ...over });
export type Call = { table: string; op: string; args: unknown[] };
const OPS = ["select", "insert", "update", "upsert", "eq", "is", "gte", "lte", "lt", "gt", "order", "limit", "range", "or", "in", "not"];
/** PostgREST-shaped fake: records calls without applying filters; RPCs record as `rpc:<name>`. */
export function fakeClient(answer: (table: string, calls: Call[]) => { data: unknown; error: unknown }):
{ client: SupabaseClient; calls: Call[] } {
  const calls: Call[] = [];
  const from = (table: string) => {
    const mine: Call[] = [];
    const settle = () => Promise.resolve(answer(table, mine));
    const q: Record<string, unknown> = { single: settle, maybeSingle: settle,
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => settle().then(ok, bad) };
    for (const op of OPS) q[op] = (...args: unknown[]) => { const c = { table, op, args }; calls.push(c); mine.push(c); return q; };
    return q;
  };
  const rpc = (name: string, params: unknown) => {
    const c = { table: `rpc:${name}`, op: "rpc", args: [params] }; calls.push(c); return Promise.resolve(answer(c.table, [c]));
  };
  return { client: { from, rpc } as unknown as SupabaseClient, calls };
}
export const recentDay = (date: string, extra: Partial<LiquidRecentDay> = {}): LiquidRecentDay => ({
  date, activeKcal: null, steps: null, sleepMinutes: null, hrv: null, rhr: null,
  readiness: null, intakeKcal: null, targetKcal: null, ...extra });
export const liquidInput = (over: Partial<LiquidDynamicInput> = {}): LiquidDynamicInput => ({
  date: LIQUID_DATE, asOf: `${LIQUID_DATE}T22:00:00.000Z`,
  baseline: { macros: { kcal: 2300, protein: 150, carbs: 250, fat: 75 },
    floors: { kcalMin: 1700, proteinGMin: 120, fatGMin: 50, carbGMin: 120 },
    pins: { trainingKcal: null, restKcal: null, proteinG: null }, goal: "maintain" },
  dayType: "training", eligibility: { status: "ok", paceAllowed: true, isMinor: false },
  preferences: { enabled: true, mode: "balanced", weeklyRebalance: false }, todayWorkouts: [],
  todayActiveEnergy: { kcal: null, coverage: "intervals", windows: [] },
  recentDays: [recentDay("2027-03-09", { sleepMinutes: 460 })], baselineActivityKcal: 500, dayProgressFraction: 0.75, ...over });
export function fixtureHealthKitWorkout(over: Partial<LiquidWorkout> = {}): LiquidWorkout {
  const w = HEALTHKIT_V2_STRENGTH_SESSION.workouts[0];
  return { modality: "strength", start: w.start_time, end: w.end_time, activeKcal: w.active_kcal,
    rpe: null, source: "apple_healthkit", ...over };
}
export const manualCopyOfFixtureWorkout = (over: Partial<LiquidWorkout> = {}): LiquidWorkout => ({
  modality: "strength", start: "2027-03-10T18:02:00.000Z", end: "2027-03-10T18:58:00.000Z",
  activeKcal: 340, rpe: 7, source: "manual", ...over });
type McpResult = { isError?: boolean; content: { text: string }[] };
type McpTool = { name: string; config: { inputSchema: { parse: (v: unknown) => Record<string, unknown> } };
  run: (args: Record<string, unknown>) => Promise<McpResult> };
export async function callMcpTool(admin: SupabaseClient, name: string, args: Record<string, unknown>): Promise<McpResult> {
  const tools: McpTool[] = [];
  const server = { registerTool: (n: string, config: McpTool["config"], run: McpTool["run"]) => {
    tools.push({ name: n, config, run });
  } } as unknown as McpServerLike;
  registerHealthTools(server, { userId: USER_ID, admin });
  const tool = tools.find((t) => t.name === name);
  if (!tool) throw new Error(`no MCP tool ${name}`);
  return tool.run(tool.config.inputSchema.parse(args));
}
