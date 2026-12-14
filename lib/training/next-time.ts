/**
 * "Next time" on a finished lift: the on-demand read of the local prototype's day
 * (GET /api/prototype/day, development only) and one example rule over its sets.
 * Plan: docs/plans/2026-12-13-craft-spine.md.
 *
 * The rule is ours, chosen for a usability experiment. Its answer is advice on a screen: nothing here
 * writes, and no figure of it enters a set. Types only from the schema and the server
 * (tests/training/one-copy.test.ts).
 */
import { accountFetch, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { localDateOf } from "@/lib/health/daily";
import type { PrototypeDay } from "@/lib/server/prototype-day";
import type { TrainingSession, TrainingSet } from "@/lib/training/schema";
import { exerciseKey, liveSets } from "@/lib/training/shared";

type DaySession = PrototypeDay["training"]["sessions"][number];
type Figures = Pick<TrainingSet, "load" | "unit" | "reps" | "rpe" | "side" | "bodyweight">;
export type RuleSet = Figures & Pick<TrainingSet, "exercise" | "done"> & { removedAt?: string | null };

/** The highest effort at which one more rep is previewed. */
export const EASY_EFFORT = 8;

export type Ineligible = "no_completed_set" | "one_sided" | "bodyweight" | "no_load" | "no_reps" | "reps_range" | "no_effort";
export type Advice = { exercise: string } & (
  | { eligible: true; last: Figures; next: { load: number; unit: "kg" | "lb"; reps: number }; why: "one_more_rep" | "same_again" }
  | { eligible: false; last: Figures | null; why: Ineligible });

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
  return { exercise, eligible: true, last: figures, next: { load, unit, reps: easy ? reps + 1 : reps },
    why: easy ? "one_more_rep" : "same_again" };
}

/** One answer per exercise, in the order they were started, from its last completed set in session order. */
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

/**
 * `changed`: the account holds another copy than the one on the screen. `missing`: the day does not
 * hold this lift, or cannot read it. `failed`: no answer, or one that is not this account's day.
 */
export type NextTimeAnswer = { state: "advice"; advice: Advice[] } | { state: "changed" | "missing" | "failed" };
const FAILED: NextTimeAnswer = { state: "failed" };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isFigure = (v: unknown) => v === null || (typeof v === "number" && Number.isFinite(v));
const isSet = (v: unknown) => isObject(v) && typeof v.id === "string" && typeof v.rev === "number"
  && typeof v.exercise === "string" && typeof v.done === "boolean" && typeof v.bodyweight === "boolean"
  && isFigure(v.load) && isFigure(v.reps) && isFigure(v.rpe)
  && (v.unit === null || v.unit === "kg" || v.unit === "lb") && (v.side === null || v.side === "left" || v.side === "right");
const isSession = (v: unknown): v is DaySession => isObject(v) && typeof v.rev === "number"
  && typeof v.kind === "string" && typeof v.status === "string" && Array.isArray(v.sets) && v.sets.every(isSet);

const setRevs = (sets: readonly { id: string; rev: number }[]) => sets.map((s) => `${s.id}:${s.rev}`).join();

/** Advice only for the copy on the screen: same owner, date, lift, revision and sets. The day's plates and targets are not read. */
export function matchDay(body: unknown, seen: TrainingSession, userId: string, date: string): NextTimeAnswer {
  if (!isObject(body) || body.accountId !== userId || body.date !== date) return FAILED;
  const { training } = body;
  if (!isObject(training) || !Array.isArray(training.sessions)) return FAILED;
  const found: unknown = training.sessions.find((s: unknown) => isObject(s) && s.id === seen.id);
  if (found === undefined) return { state: "missing" };
  if (!isSession(found)) return FAILED;
  if (found.rev !== seen.rev || found.kind !== "lift" || found.status !== "finished"
    || setRevs(found.sets) !== setRevs(liveSets(seen))) return { state: "changed" };
  return { state: "advice", advice: nextTime(found.sets) };
}

/** One read, for one tap. Throws only `AccountChanged`: then there is nobody left to answer. */
export async function readNextTime(h: AccountHandle, seen: TrainingSession): Promise<NextTimeAnswer> {
  try {
    // The day the server files the lift under: its start, in its own zone and not the phone's.
    const date = localDateOf(seen.startedAt, seen.tz);
    const res = await accountFetch(h, `/api/prototype/day?date=${date}`, { cache: "no-store" }, { budget: "commit" });
    return res.ok ? matchDay(await accountJson<unknown>(h, res), seen, h.userId, date) : FAILED;
  } catch (e) {
    rethrowAccountChanged(e);
    return FAILED;
  }
}
