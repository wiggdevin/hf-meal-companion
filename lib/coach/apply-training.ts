"use client";
import type { CoachAction } from "@/lib/coach/actions";
import { dayLabel } from "@/lib/coach/actions/copy";
import { dateInZone, type ApplyContext, type ApplyResult, type UndoToken, type UndoWriteContext } from "@/lib/coach/apply-shared";
import { accountHandle, assertCurrent } from "@/lib/device/account";
import { moveWorkout, undoWorkoutMove } from "@/lib/training/move-client";

type MoveAction = Extract<CoachAction, { kind: "move_workout" }>;
type MoveToken = Extract<UndoToken, { kind: "move_workout" }>;

/** The plan lives on this phone, so the move is made here and needs no connection. */
export async function applyMoveWorkout(action: MoveAction, ctx: Pick<ApplyContext, "account" | "tz" | "now">): Promise<ApplyResult> {
  const account = ctx.account ?? accountHandle(); assertCurrent(account);
  const today = dateInZone(ctx.now ?? new Date(), ctx.tz); if (!today) return { status: "failed", reason: "That did not save." };
  const done = moveWorkout(account, action, today);
  if (done.state === "refused") return { status: "failed", reason: done.reason };
  const { swapped, weeks } = done.moved;
  const count = (n: number) => `${n} ${n === 1 ? "week" : "weeks"}`;
  const notices = action.everyWeek ? [`Changed ${count(weeks)} of your plan.`, ...swapped.map((other) => `${other.name} took its old day in ${count(other.weeks)}.`)]
    : swapped.map((other) => `${other.name} is on ${dayLabel(action.from)} now.`);
  return { status: "applied", token: { kind: "move_workout", ...done.receipt }, ...(notices.length ? { notices } : {}) };
}

export async function undoMoveWorkout({ kind: _kind, ...receipt }: MoveToken, ctx: UndoWriteContext = {}): Promise<void> {
  const account = ctx.account ?? accountHandle(); assertCurrent(account);
  const done = undoWorkoutMove(account, receipt);
  if (!done.ok) throw new Error(done.reason);
}
