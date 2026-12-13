/** Shared by the JADOS 05a training tests: synthetic operations, starts and the two totals of a day. */
import { randomUUID } from "node:crypto";
import type { Workout } from "@/lib/health/workouts";
import { computeLiquidDynamicNutrition } from "@/lib/nutrition/liquid-dynamic";
import { HttpError } from "@/lib/server/auth";
import { trainingOpSchema, trainingStartSchema, type TrainingOp, type TrainingStart } from "@/lib/training/schema";
import { liquidInput } from "@/tests/fixtures/jados-health";

export const ZONE = "America/New_York";
export const OTHER_USER = "00000000-0000-4000-8000-00000000e5a2";
export const DAY = "2027-03-10";
export const T0 = Date.parse("2027-03-10T18:00:00.000Z");
export const at = (minutes: number, from = T0) => new Date(from + minutes * 60_000);

type Without<T, K extends string> = T extends unknown ? Omit<T, K> : never;
/** An operation as it crosses the wire: parsed by the schema the route uses. */
export const op = (input: Without<TrainingOp, "opId" | "at">, when: Date): TrainingOp =>
  trainingOpSchema.parse({ opId: randomUUID(), at: when.toISOString(), ...input });
export const start = (over: Partial<TrainingStart> = {}): TrainingStart => trainingStartSchema.parse({
  id: randomUUID(), kind: "lift", origin: "web", tz: ZONE, startedAt: at(0).toISOString(), ...over });

/** What Liquid makes of a day's workouts, with no other active energy. */
export const liquid = (workouts: Workout[], date = DAY, baselineActivityKcal = 500) => computeLiquidDynamicNutrition(liquidInput({
  date, baselineActivityKcal,
  asOf: new Date(Date.parse(`${date}T23:59:00.000Z`) + 8 * 3_600_000).toISOString(),
  todayWorkouts: workouts.map((w) => ({ id: w.id, modality: w.modality, start: w.start, end: w.end,
    activeKcal: w.activeKcal, rpe: w.rpe, source: w.source,
    ...(w.unlinkedWorkoutIds ? { unlinkedWorkoutIds: w.unlinkedWorkoutIds } : {}) })) }));

export async function refusal(p: Promise<unknown>): Promise<[number, string]> {
  try { await p; } catch (e) { if (e instanceof HttpError) return [e.status, e.code]; throw e; }
  throw new Error("expected a refusal");
}
