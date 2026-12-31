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
/** Without a plan, the reps in every bodyweight set after which one more stops helping. */
export const TOP_REPS = 15;
export type Ineligible = "no_completed_set" | "sides_differ" | "no_load" | "no_reps" | "reps_range" | "no_effort";
/** `last` is the set that decides: the last one, or that of the `weaker` side where one did less. With `harder`, `next.reps` is what every set reached. */
export type Advice = { exercise: string; weaker?: boolean } & (
  | { eligible: true; last: Figures; next: Pick<Figures, "load" | "unit" | "bodyweight"> & { reps: number }; why: "one_more_rep" | "same_again" | "harder" }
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

/** Bodyweight with no weight on top and no help. */
const isPlain = (s: Pick<Figures, "load" | "bodyweight">) => s.bodyweight && !s.load;
function adviseOn(exercise: string, done: readonly RuleSet[], top: number): Advice {
  const last = done.at(-1); if (!last) return { exercise, eligible: false, last: null, why: "no_completed_set" };
  // Like with like: the last set of one side stands beside the last one of the other, and the side that did less decides.
  const other = last.side === null ? undefined : done.findLast((s) => s.side !== null && s.side !== last.side);
  const less = other ? (other.load ?? 0) - (last.load ?? 0) || (other.reps ?? 0) - (last.reps ?? 0) : 0;
  const { load, unit, reps, rpe, side, bodyweight } = other && less < 0 ? other : last;
  const figures = { exercise, last: { load, unit, reps, rpe, side, bodyweight }, weaker: less !== 0 }, plain = isPlain({ load, bodyweight });
  const not = (why: Ineligible): Advice => ({ ...figures, eligible: false, why });
  if (other && (other.bodyweight !== last.bodyweight || (other.load && last.load && other.unit !== last.unit))) return { ...not("sides_differ"), weaker: false };
  if (!plain && (load === null || unit === null || (load <= 0 && !bodyweight))) return not("no_load");
  if (reps === null || other?.reps === null) return not("no_reps");
  if (reps < 1 || reps > 99) return not("reps_range");
  // The console starts no rest between two sides, so it asks about the effort of the second one only: what one says stands for both.
  const effort = Math.max(last.rpe ?? 0, other?.rpe ?? 0), next = { load: plain ? null : load, unit: plain ? null : unit, bodyweight };
  if (effort === 0) return not("no_effort");
  if (effort > EASY_EFFORT) return { ...figures, eligible: true, next: { ...next, reps }, why: "same_again" };
  return plain && done.every((s) => isPlain(s) && s.reps !== null && s.reps >= top) ? { ...figures, eligible: true, next: { ...next, reps: top }, why: "harder" }
    : { ...figures, eligible: true, next: { ...next, reps: reps + 1 }, why: "one_more_rep" };
}

/** `top` is the most reps that the plan asks for. */
export function nextTime(sets: readonly RuleSet[], top = TOP_REPS): Advice[] {
  const groups = new Map<string, { exercise: string; done: RuleSet[] }>();
  for (const set of sets) {
    if (set.removedAt != null) continue;
    const key = exerciseKey(set.exercise), { exercise, done } = groups.get(key) ?? { exercise: set.exercise, done: [] };
    groups.set(key, { exercise, done: set.done ? [...done, set] : done });
  }
  return [...groups.values()].map(({ exercise, done }) => adviseOn(exercise, done, top));
}

export function matchDay(body: unknown, seen: TrainingSession, userId: string, date: string, top?: number): NextTimeAnswer {
  if (!isObj(body) || body.accountId !== userId || body.date !== date || !isObj(body.training) || !Array.isArray(body.training.sessions)) return FAILED;
  const found: unknown = body.training.sessions.find((s: unknown) => isObj(s) && s.id === seen.id);
  if (found === undefined) return { state: "missing" };
  if (!isSession(found)) return FAILED;
  if (found.rev !== seen.rev || found.kind !== "lift" || found.status !== "finished" || setRevs(found.sets) !== setRevs(liveSets(seen))) return { state: "changed" };
  return { state: "advice", advice: nextTime(found.sets, top) };
}

export async function readNextTime(h: AccountHandle, seen: TrainingSession, top?: number): Promise<NextTimeAnswer> {
  try {
    const date = localDateOf(seen.startedAt, seen.tz);
    const res = await accountFetch(h, `/api/training/day?date=${date}`, { cache: "no-store" }, { budget: "commit" });
    return res.ok ? matchDay(await accountJson<unknown>(h, res), seen, h.userId, date, top) : FAILED;
  } catch (e) { rethrowAccountChanged(e); return FAILED; }
}
