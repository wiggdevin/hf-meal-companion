"use client";
import type { CoachAction } from "@/lib/coach/actions";
import { dayLabel } from "@/lib/coach/actions/copy";
import { dateInZone, type ApplyContext, type ApplyResult, type UndoToken, type UndoWriteContext } from "@/lib/coach/apply-shared";
import { accountHandle, assertCurrent } from "@/lib/device/account";
import { changeWorkout, undoWorkoutChange } from "@/lib/training/exercise-client";
import { moveWorkouts, undoWorkoutMove } from "@/lib/training/move-client";
import { changeRuns, undoRuns } from "@/lib/training/runs-client";

type MoveAction = Extract<CoachAction, { kind: "move_workout" }>;
type MoveToken = Extract<UndoToken, { kind: "move_workout" }>;
type ChangeAction = Extract<CoachAction, { kind: "change_exercises" }>;
type ChangeToken = Extract<UndoToken, { kind: "change_exercises" }>;
type RunsAction = Extract<CoachAction, { kind: "change_runs" }>;
type RunsToken = Extract<UndoToken, { kind: "change_runs" }>;

/** The plan lives on this phone, so the move is made here and needs no connection. */
export async function applyMoveWorkout(action: MoveAction, ctx: Pick<ApplyContext, "account" | "tz" | "now">): Promise<ApplyResult> {
  const account = ctx.account ?? accountHandle(); assertCurrent(account);
  const today = dateInZone(ctx.now ?? new Date(), ctx.tz); if (!today) return { status: "failed", reason: "That did not save." };
  const done = moveWorkouts(account, action, today);
  if (done.state === "refused") return { status: "failed", reason: done.reason };
  const { swapped, weeks } = done.moved, count = (n: number) => `${n} ${n === 1 ? "week" : "weeks"}`;
  const notices = [...(action.everyWeek ? [`Changed ${count(weeks)} of your plan.`] : []),
    ...swapped.map(({ name, to }) => to.length === 1 ? `${name} is on ${dayLabel(to[0])} now.` : `${name} changed days too, in ${count(to.length)}.`)];
  return { status: "applied", token: { kind: "move_workout", ...done.receipt }, ...(notices.length ? { notices } : {}) };
}

export async function undoMoveWorkout({ kind: _kind, ...receipt }: MoveToken, ctx: UndoWriteContext = {}): Promise<void> {
  const account = ctx.account ?? accountHandle(); assertCurrent(account);
  const done = undoWorkoutMove(account, receipt);
  if (!done.ok) throw new Error(done.reason);
}

/** The program lives on this phone. Its saved routine is in the account, and follows when that can be reached. */
export async function applyChangeExercises(action: ChangeAction, ctx: Pick<ApplyContext, "account" | "tz" | "now">): Promise<ApplyResult> {
  const account = ctx.account ?? accountHandle(); assertCurrent(account);
  const today = dateInZone(ctx.now ?? new Date(), ctx.tz); if (!today) return { status: "failed", reason: "That did not save." };
  const done = await changeWorkout(account, action, today);
  if (done.state === "refused") return { status: "failed", reason: done.reason };
  return { status: "applied", token: { kind: "change_exercises", ...done.receipt }, ...(done.copyKept ? { notices: [`${action.workout} in your saved routines may still have its old exercises.`] } : {}) };
}

export async function undoChangeExercises({ kind: _kind, ...receipt }: ChangeToken, ctx: UndoWriteContext = {}): Promise<void> {
  const account = ctx.account ?? accountHandle(); assertCurrent(account);
  const done = await undoWorkoutChange(account, receipt);
  if (!done.ok) throw new Error(done.reason);
}

/** The runs and the rides are plans of their own, on this phone only. */
export async function applyChangeRuns({ sport, start, was, pace, easier = [], planned = [], stop }: RunsAction, ctx: Pick<ApplyContext, "account" | "tz" | "now">): Promise<ApplyResult> {
  const account = ctx.account ?? accountHandle(); assertCurrent(account);
  const today = dateInZone(ctx.now ?? new Date(), ctx.tz); if (!today) return { status: "failed", reason: "That did not save." };
  const dates = (runs: typeof easier) => runs.map((r) => r.date);
  const done = changeRuns(account, { sport, start, pace, easier: dates(easier), planned: dates(planned), stop }, [...easier, ...planned], today, was);
  return done.state === "refused" ? { status: "failed", reason: done.reason } : { status: "applied", token: { kind: "change_runs", ...done.receipt } };
}

export async function undoChangeRuns({ kind: _kind, ...receipt }: RunsToken, ctx: UndoWriteContext = {}): Promise<void> {
  const account = ctx.account ?? accountHandle(); assertCurrent(account);
  const done = undoRuns(account, receipt);
  if (!done.ok) throw new Error(done.reason);
}
