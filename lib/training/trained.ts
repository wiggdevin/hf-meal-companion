// What was done: every finished session once, with its day, and whether it is the workout a plan asks for. Today loads this, so it stays small.
import { localDateOf } from "@/lib/health/daily";
import type { PlannedWorkout } from "@/lib/training/active-program";
import type { LiftedExercise, SessionKind, TrainingSession, TrainingSummary } from "@/lib/training/schema";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import { activeMs, exerciseKey, isLatestCopy, isRefusedSession, liftedOf, liveSets } from "@/lib/training/shared";

/** `minutes` is not rounded; `exercises` are those with a completed set, unknown for a session only the account holds. */
export type FinishedWorkout = { id: string; /** Null: cardio, and nobody knows whether it was a run or a ride. */ kind: SessionKind | null; name: string | null; minutes: number | null; endedAt: string; exercises?: readonly string[] };
/** A finished session with its day. `lifts` is null where only its row is known, not what was lifted. `logged` says where one of the workout log
 * came from (`logged.ts`). */
export type Trained = FinishedWorkout & { date: string; startedAt: string; distanceM: number | null; lifts: LiftedExercise[] | null; logged?: string };
export const doneSets = (s: TrainingSession) => liveSets(s).filter((x) => x.done);
/** Every finished session once, the earliest end first. A copy on this phone gives way to a later one that the account has. The date one belongs to is the day it began, where it began: a lift that runs past
 * midnight is still that evening's lift. */
export function finishedSessions(sessions: readonly LocalTrainingSession[], recent: readonly TrainingSummary[]): Trained[] {
  const out = new Map<string, Trained>();
  const local = new Set<string>();
  for (const held of sessions) {
    const s = held.session;
    if (isRefusedSession(held) || (!isLatestCopy(held, recent) && recent.some((r) => r.id === s.id))) continue; // The account's own row, if there is one, speaks for it.
    local.add(s.id);
    if (s.status !== "finished" || s.endedAt === null) continue;
    out.set(s.id, { id: s.id, kind: s.kind, name: s.details.title, date: localDateOf(s.startedAt, s.tz), startedAt: s.startedAt, endedAt: s.endedAt,
      minutes: activeMs(s, new Date(s.endedAt)) / 60_000, distanceM: s.details.distanceM, lifts: liftedOf(s), exercises: doneSets(s).map((x) => x.exercise) });
  }
  // Without its detail a summary knows when it ended, not how long was paused, so it claims no minutes.
  for (const r of recent) if (!local.has(r.id) && r.endedAt !== null) {
    out.set(r.id, { id: r.id, kind: r.kind, name: r.title, date: localDateOf(r.startedAt, r.tz), startedAt: r.startedAt, endedAt: r.endedAt, minutes: r.minutes ?? null,
      distanceM: r.distanceM ?? null, lifts: r.lifts ?? null, ...(r.lifts ? { exercises: r.lifts.map((x) => x.exercise) } : {}) });
  }
  return [...out.values()].sort((a, b) => a.endedAt.localeCompare(b.endedAt));
}
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export const isNamed = (plan: Pick<PlannedWorkout, "name" | "saved">, name: string) => sameName(name, plan.name) || (plan.saved !== undefined && sameName(name, plan.saved));
/** Any run counts on a run day. A named lift counts under the plan's name or its saved routine's; one without a name only when it holds
 * at least half of the planned movements, or when the plan names none to compare with. A lift of the workout log cannot tell its movements:
 * the person lifted on the day of the lift, and that counts. */
export function meets(plan: PlannedWorkout, d: FinishedWorkout & Pick<Trained, "logged">): boolean {
  if (d.kind === null ? plan.kind === "lift" : d.kind !== plan.kind) return false;
  if (plan.kind !== "lift" || d.logged) return true;
  if (d.name !== null) return isNamed(plan, d.name);
  const wanted = [...new Set((plan.exercises ?? []).map(exerciseKey))]; const did = new Set((d.exercises ?? []).map(exerciseKey));
  return wanted.length === 0 || wanted.filter((x) => did.has(x)).length * 2 >= wanted.length;
}
