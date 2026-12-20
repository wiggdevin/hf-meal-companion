// Read-only "Next time" lift progression advice from GET /api/training/day (types only from schema/server).
import { accountFetch, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { localDateOf } from "@/lib/health/daily";
import type { TrainingDay } from "@/lib/server/training-day";
import type { TrainingSession, TrainingSet } from "@/lib/training/schema";
import { exerciseKey, liveSets } from "@/lib/training/shared";

type DaySession = TrainingDay["training"]["sessions"][number];
type Figures = Pick<TrainingSet, "load" | "unit" | "reps" | "rpe" | "side" | "bodyweight">;
export type RuleSet = Figures & Pick<TrainingSet, "exercise" | "done"> & { removedAt?: string | null };
export const EASY_EFFORT = 8;
export type Ineligible = "no_completed_set" | "one_sided" | "bodyweight" | "no_load" | "no_reps" | "reps_range" | "no_effort";
export type Advice = { exercise: string } & (
  | { eligible: true; last: Figures; next: { load: number; unit: "kg" | "lb"; reps: number }; why: "one_more_rep" | "same_again" }
  | { eligible: false; last: Figures | null; why: Ineligible }
);
export type NextTimeAnswer = { state: "advice"; advice: Advice[] } | { state: "changed" | "missing" | "failed" };

const FAILED: NextTimeAnswer = { state: "failed" };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isFig = (v: unknown) => v === null || (typeof v === "number" && Number.isFinite(v));
const isSet = (v: unknown) => isObj(v) && typeof v.id === "string" && typeof v.rev === "number" && typeof v.exercise === "string"
  && typeof v.done === "boolean" && typeof v.bodyweight === "boolean" && isFig(v.load) && isFig(v.reps) && isFig(v.rpe)
  && (v.unit === null || v.unit === "kg" || v.unit === "lb") && (v.side === null || v.side === "left" || v.side === "right");
const isSession = (v: unknown): v is DaySession => isObj(v) && typeof v.rev === "number" && typeof v.kind === "string" && typeof v.status === "string" && Array.isArray(v.sets) && v.sets.every(isSet);
const setRevs = (sets: readonly { id: string; rev: number }[]) => sets.map((s) => `${s.id}:${s.rev}`).join();

function adviseOn(exercise: string, last: RuleSet | undefined): Advice {
  if (!last) return { exercise, eligible: false, last: null, why: "no_completed_set" };
  const { load, unit, reps, rpe, side, bodyweight } = last;
  const figures: Figures = { load, unit, reps, rpe, side, bodyweight };
  const not = (why: Ineligible): Advice => ({ exercise, eligible: false, last: figures, why });
  if (side !== null) return not("one_sided");
  if (bodyweight) return not("bodyweight");
  if (load === null || load <= 0 || unit === null) return not("no_load");
  if (reps === null) return not("no_reps");
  if (reps < 1 || reps > 99) return not("reps_range");
  if (rpe === null) return not("no_effort");
  const easy = rpe <= EASY_EFFORT;
  return { exercise, eligible: true, last: figures, next: { load, unit, reps: easy ? reps + 1 : reps }, why: easy ? "one_more_rep" : "same_again" };
}

export function nextTime(sets: readonly RuleSet[]): Advice[] {
  const groups = new Map<string, { exercise: string; last?: RuleSet }>();
  for (const set of sets) {
    if (set.removedAt != null) continue;
    const key = exerciseKey(set.exercise);
    const group = groups.get(key) ?? { exercise: set.exercise };
    groups.set(key, set.done ? { ...group, last: set } : group);
  }
  return [...groups.values()].map(({ exercise, last }) => adviseOn(exercise, last));
}

export function matchDay(body: unknown, seen: TrainingSession, userId: string, date: string): NextTimeAnswer {
  if (!isObj(body) || body.accountId !== userId || body.date !== date || !isObj(body.training) || !Array.isArray(body.training.sessions)) return FAILED;
  const found: unknown = body.training.sessions.find((s: unknown) => isObj(s) && s.id === seen.id);
  if (found === undefined) return { state: "missing" };
  if (!isSession(found)) return FAILED;
  if (found.rev !== seen.rev || found.kind !== "lift" || found.status !== "finished" || setRevs(found.sets) !== setRevs(liveSets(seen))) return { state: "changed" };
  return { state: "advice", advice: nextTime(found.sets) };
}

export async function readNextTime(h: AccountHandle, seen: TrainingSession): Promise<NextTimeAnswer> {
  try {
    const date = localDateOf(seen.startedAt, seen.tz);
    const res = await accountFetch(h, `/api/training/day?date=${date}`, { cache: "no-store" }, { budget: "commit" });
    return res.ok ? matchDay(await accountJson<unknown>(h, res), seen, h.userId, date) : FAILED;
  } catch (e) { rethrowAccountChanged(e); return FAILED; }
}
