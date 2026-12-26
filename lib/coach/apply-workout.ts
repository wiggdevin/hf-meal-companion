"use client";
import type { CoachAction } from "@/lib/coach/actions";
import type { ApplyContext, ApplyResult, UndoOutcome, UndoToken } from "@/lib/coach/apply-shared";
import { assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import { HttpStatusError } from "@/lib/health/cached-read";
import { deleteWorkout, logWorkout } from "@/lib/health/workouts-client";

type LogAction = Extract<CoachAction, { kind: "log_workout" }>;
type LogToken = Extract<UndoToken, { kind: "log_workout" }>;
const tellPage = () => window.dispatchEvent(new Event(BODY_CHANGED_EVENT));

/** The id of the card goes along, so a second try after a lost answer finds the workout that is there. */
export async function applyLogWorkout(action: LogAction, ctx: Pick<ApplyContext, "fetchImpl"> & { account: AccountHandle }): Promise<ApplyResult> {
  const { modality, title, start, end, tz, distanceM, effort, burned } = action;
  const saved = await logWorkout(ctx.account, { requestId: `coach:${action.actionId}`, modality, title: title ?? null, start, end, tz, distanceM: distanceM ?? null, rpe: effort ?? null, activeKcal: burned ?? null }, { fetchImpl: ctx.fetchImpl })
    .catch((e: unknown) => { rethrowAccountChanged(e); return e instanceof HttpStatusError && e.status < 500 && ![401, 408, 429].includes(e.status) ? "refused" as const : null; });
  assertCurrent(ctx.account);
  if (saved === "refused") return { status: "failed", reason: "That workout did not save. Log it on Body." };
  if (!saved) return { status: "failed", reason: "The app could not be reached, so this may not be saved. Try again on this card: one card never saves twice." };
  if (saved.removed) return { status: "failed", reason: "This workout was saved and removed since, so it was not saved again." };
  tellPage();
  // A second try finds the workout as it is now, and the person can have changed it since. The coach wrote the first one, so Undo is only for that.
  return { status: "applied", token: { kind: "log_workout", id: saved.id, rev: 1 } };
}

export async function undoLogWorkout(token: LogToken, account: AccountHandle): Promise<UndoOutcome> {
  try { await deleteWorkout(account, token.id, token.rev); } catch (e) {
    rethrowAccountChanged(e);
    if (e instanceof HttpStatusError && e.status === 404) { tellPage(); return { already: true }; }
    throw new Error(e instanceof HttpStatusError && e.status === 409 ? "You changed this workout since, so Undo left it alone. Remove it on Body." : "Undo did not save. Try again.");
  }
  tellPage();
}
