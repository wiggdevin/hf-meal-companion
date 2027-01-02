"use client";
import type { CoachAction } from "@/lib/coach/actions";
import { applyBindingFor } from "@/lib/coach/actions/apply";
import { needsConfirmation } from "@/lib/coach/actions/confirm";
import { assertNoQueuedEdit } from "@/lib/coach/apply-log";
import { foodRefusal } from "@/lib/coach/plan-food-recheck";
import { beginRun, discardRun, dropMark, mark, markMs, measure } from "@/lib/timing";
import { acrossTabs } from "@/lib/coach/action-lock";
import { findReceipt, keepReceipt, readReceipt } from "@/lib/coach/action-receipt";
import { alreadyDone, isPartlySaved, type AlreadyDone, type ApplyActionContext, type ApplyContext, type ApplyResult,
  type UndoOutcome, type UndoToken, type UndoWriteContext } from "@/lib/coach/apply-shared";
import { accountKey, assertCurrent, currentAccountOrNull, isCurrent, type AccountHandle } from "@/lib/device/account";
import { changesPlan } from "@/lib/coach/training-plan";
import { undoRefusal } from "@/lib/coach/plan-write";
import { parseRulesStamp, type RulesStamp } from "@/lib/foods/world/rules-stamp";
import { projectServerUndo } from "@/lib/coach/undo-projection";
import { isUndoneHere, markUndoneLocally, resetUndoRecords, startRecording, UNDO_PHONE_ONLY_REASON, undoViaServer } from "@/lib/coach/undo-client";

export type { ApplyContext, ApplyResult, UndoOutcome, UndoToken } from "@/lib/coach/apply-shared";
export type UndoSettlement = { status: "undone"; nutritionUnchecked?: true; already?: true; note?: string } | { status: "failed"; reason: string };
export type UndoContext = { fastPath?: boolean; onSettled?: (result: UndoSettlement) => void; fetchImpl?: typeof fetch; owner?: string | null; now?: Date };

const PREFIX = "coach-action:", INDEX = `${PREFIX}index`, LIMIT = 50;
const applying = new Map<string, Promise<ApplyResult | AlreadyDone>>();
const undoing = new Map<string, Promise<UndoOutcome>>();
export function resetApplyState(): void { applying.clear(); undoing.clear(); resetUndoRecords(); }

export const ACTION_TIMEOUT_MS = 20_000;
export const ACTION_TIMEOUT_REASON = "Still saving…";
export const ACTION_PENDING_REASON = ACTION_TIMEOUT_REASON;
export const UNDO_TIMEOUT_REASON = "Undo is still saving…";
export const UNDO_PENDING_REASON = UNDO_TIMEOUT_REASON;
export const CONFIRM_FIRST_REASON = "Confirm this change first.";
export const UNDONE_REASON = "You undid this, so it was not saved again. Ask for it again to save it.";
export const OTHER_CONTENT_REASON = "This card changed after it was used, so nothing was saved. Ask for it again.";
export const MAYBE_DONE_REASON = "This may be saved already. Check it on Today before you ask for it again.";
export const NO_RECEIPT_REASON = "This phone's storage is full, so nothing was saved. Free some space and try again.";
export const OTHER_ACCOUNT_REASON = "This change was made for another account, so nothing was saved.";
const RUNS_ONCE: ReadonlySet<CoachAction["kind"]> = new Set([
  "log_water", "shift_schedule", "add_slot_item", "remove_slot_item",
  "set_slot_item", "set_slot_meal", "move_slot", "skip_slot", "restore_slot", "move_workout", "change_exercises", "change_runs", "set_meal_times", "plan_meals", "set_meal_count",
]);
const errMsg = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
const inTurn = <T>(h: AccountHandle, id: string, work: () => Promise<T>) => acrossTabs(accountKey(h, `${PREFIX}${id}:lock`), work);

function withTimeout<T>(promise: Promise<T>, reason: string): Promise<T> {
  let timer!: ReturnType<typeof setTimeout>;
  return Promise.race([promise, new Promise<never>((_r, reject) => { timer = setTimeout(() => reject(new Error(reason)), ACTION_TIMEOUT_MS); })]).finally(() => clearTimeout(timer));
}
function readJson<T>(key: string): T | null {
  try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : null; } catch { return null; }
}
function recalled(h: AccountHandle | null, actionId: string): { result: ApplyResult; rules: RulesStamp | null } | null {
  const parsed = h === null ? null : readJson<ApplyResult & { rules?: unknown }>(accountKey(h, `${PREFIX}${actionId}`));
  if (!parsed) return null;
  const { rules, ...result } = parsed;
  return result.status === "applied" ? { result, rules: parseRulesStamp(rules) } : null;
}
const recallIds = (h: AccountHandle): string[] => {
  const parsed = readJson<unknown>(accountKey(h, INDEX));
  return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
};
function remember(h: AccountHandle | null, actionId: string, result: ApplyResult | AlreadyDone, rules: RulesStamp | null): void {
  if (result.status !== "applied" || !result.token || h === null || !isCurrent(h)) return;
  const { nutritionUnchecked: _said, ...stored } = result;
  try {
    localStorage.setItem(accountKey(h, `${PREFIX}${actionId}`), JSON.stringify({ ...stored, rules }));
    const ids = [...recallIds(h).filter((id) => id !== actionId), actionId];
    for (const evicted of ids.slice(0, -LIMIT)) localStorage.removeItem(accountKey(h, `${PREFIX}${evicted}`));
    localStorage.setItem(accountKey(h, INDEX), JSON.stringify(ids.slice(-LIMIT)));
  } catch { /* in-flight guard still prevents duplicate writes */ }
}
function forget(h: AccountHandle | null, actionId: string): void {
  if (h === null || !isCurrent(h)) return;
  try {
    localStorage.removeItem(accountKey(h, `${PREFIX}${actionId}`));
    localStorage.setItem(accountKey(h, INDEX), JSON.stringify(recallIds(h).filter((id) => id !== actionId)));
  } catch { /* stale recall only suppresses repeat apply */ }
}

async function settledBefore(h: AccountHandle, action: CoachAction): Promise<ApplyResult | AlreadyDone | null> {
  if (isUndoneHere(h, action.actionId)) return { status: "failed", reason: UNDONE_REASON };
  const receipt = await findReceipt(h, action);
  if (receipt === "other") return { status: "failed", reason: OTHER_CONTENT_REASON };
  const prior = recalled(h, action.actionId);
  if (prior?.result.status === "applied") return { ...prior.result, notices: alreadyDone(prior.result.notices).notices };
  if (receipt === "applied") return alreadyDone();
  return receipt === "pending" && RUNS_ONCE.has(action.kind) ? { status: "failed", reason: MAYBE_DONE_REASON } : null;
}
const runApply = (action: CoachAction, ctx: ApplyContext): Promise<ApplyResult | AlreadyDone> =>
  applyBindingFor(action.kind)?.apply(action, ctx) ?? Promise.resolve({ status: "failed", reason: "That did not save." });

export async function applyCoachAction(action: CoachAction, ctx: ApplyActionContext): Promise<ApplyResult | AlreadyDone> {
  const h = currentAccountOrNull();
  if (h === null || ctx.owner !== h.userId) return { status: "failed", reason: OTHER_ACCOUNT_REASON };
  if (needsConfirmation(action) && ctx.confirmed !== true) return { status: "failed", reason: CONFIRM_FIRST_REASON, askConfirm: true };
  if (applying.has(action.actionId)) return { status: "failed", reason: ACTION_PENDING_REASON };
  const run = beginRun("coach-action"); mark("coach-action", "action-applied", run);
  const started = Date.now();
  const measureFailure = () => { dropMark("coach-action", "action-applied", run); markMs("coach-action", "action-failed", Date.now() - started, run); measure("coach-action", run); };
  let timedOut = false, ran = false;
  const work = inTurn(h, action.actionId, async (): Promise<ApplyResult | AlreadyDone> => {
    const settled = await settledBefore(h, action);
    if (settled) return settled;
    ran = true;
    try {
      const again = readReceipt(h, action) !== null;
      const recheck = async () => { const refusal = await foodRefusal(h, action, ctx.rules); if (refusal) throw new Error(refusal); };
      await recheck(); assertCurrent(h);
      if (!await keepReceipt(h, action, "pending") && RUNS_ONCE.has(action.kind)) throw new Error(NO_RECEIPT_REASON);
      const result = await runApply(action, { ...ctx, account: h, recheck, again });
      await keepReceipt(h, action, result.status); remember(h, action.actionId, result, ctx.rules);
      if (result.status === "applied" && result.token && isCurrent(h)) {
        void startRecording(h, action, ctx.rules ? { ...result.token, appliedUnder: ctx.rules } : result.token, { threadId: ctx.threadId, source: ctx.source, fetchImpl: ctx.fetchImpl });
      }
      return result;
    } catch (error) {
      // Partial saves stay `pending` so the card cannot run again.
      if (!isPartlySaved(error)) await keepReceipt(h, action, "failed");
      return { status: "failed", reason: errMsg(error, "That did not save.") };
    }
  }).catch((error: unknown): ApplyResult => ({ status: "failed", reason: errMsg(error, "That did not save.") }));
  applying.set(action.actionId, work);
  void work.then((result) => { if (applying.get(action.actionId) === work) applying.delete(action.actionId); if (timedOut) ctx.onSettled?.(result); });
  try {
    const result = await withTimeout(work, ACTION_TIMEOUT_REASON);
    if (!ran) discardRun("coach-action", run);
    else if (result.status === "applied") measure("coach-action", run);
    else if (ctx.fastPath) measureFailure();
    else discardRun("coach-action", run);
    return result;
  } catch (error) {
    timedOut = true;
    if (ctx.fastPath) measureFailure(); else discardRun("coach-action", run);
    return { status: "failed", reason: errMsg(error, ACTION_TIMEOUT_REASON) };
  }
}

export const isCoachActionApplying = (actionId: string) => applying.has(actionId);
const performUndo = (token: UndoToken, ctx?: UndoWriteContext): Promise<UndoOutcome> =>
  applyBindingFor(token.kind)?.undo(token, ctx) ?? Promise.resolve(undefined);

/** These are on the server, so when it says that there is nothing to take back, that is sure. */
const ON_SERVER: ReadonlySet<string> = new Set(["log_workout", "log_weight", "set_reminder", "delete_reminder"]);
/** Undo of a change that another phone made. This phone reads the newest data first, because each Undo looks if something changed since. */
async function undoOfAnotherPhone(h: AccountHandle, actionId: string, stored: Record<string, unknown>, ctx: UndoContext): Promise<UndoOutcome> {
  const { appliedUnder, ...rest } = stored, token = rest as unknown as UndoToken;
  // An app that is older than the one that made the change can lack its kind.
  if (!applyBindingFor(token.kind)) throw new Error(UNDO_PHONE_ONLY_REASON);
  const { NOTHING_HERE_REASON, readNewest } = await import("@/lib/coach/undo-newest");
  await readNewest(h, token);
  const held = undoRefusal(h, token, ctx);
  if (held) throw new Error(held);
  const outcome = await performUndo(token, { account: h, rules: parseRulesStamp(appliedUnder), now: ctx.now, elsewhere: true, actionId });
  // Nothing was there to take back. The change can still be on its way from the other phone, so its record stays open and its card keeps Undo.
  if (outcome?.already && !ON_SERVER.has(token.kind)) throw new Error(NOTHING_HERE_REASON);
  await markUndoneLocally(h, { actionId, kind: token.kind }, token, { fetchImpl: ctx.fetchImpl });
  return outcome;
}

/** Server record first, local token only when the server did not undo it. */
async function undoWork(h: AccountHandle | null, actionId: string, token: UndoToken | null, ctx: UndoContext): Promise<UndoOutcome> {
  if (h === null) { if (!token) throw new Error("Undo is not available here."); return performUndo(token); }
  const held = token && !isUndoneHere(h, actionId) ? undoRefusal(h, token, ctx) : null;
  if (held) throw new Error(held);
  if (token?.kind === "log_meal" && !isUndoneHere(h, actionId)) await assertNoQueuedEdit(h, token.entryId);
  // The training plan is on this phone alone, so its Undo needs no answer from the server.
  const plan = token && changesPlan(token) ? { via: "local" as const } : await undoViaServer(h, actionId, token !== null, { fetchImpl: ctx.fetchImpl });
  if (plan.via === "server") { await projectServerUndo(h, plan.record, token); return plan.already ? { already: true } : undefined; }
  if (plan.via === "none") return { already: true };
  if (plan.via === "token") return undoOfAnotherPhone(h, actionId, plan.token, ctx);
  if (!token || isUndoneHere(h, actionId)) return token ? { already: true } : undefined;
  assertCurrent(h);
  const outcome = await performUndo(token, { account: h, rules: recalled(h, actionId)?.rules ?? undefined, now: ctx.now, actionId });
  await markUndoneLocally(h, { actionId, kind: token.kind }, token, { fetchImpl: ctx.fetchImpl });
  return outcome;
}

export async function undoCoachAction(actionId: string, token: UndoToken | null | undefined, ctx: UndoContext = {}): Promise<UndoOutcome> {
  const h = currentAccountOrNull();
  if (ctx.owner !== undefined && ctx.owner !== h?.userId) throw new Error(OTHER_ACCOUNT_REASON);
  if (undoing.has(actionId)) throw new Error(UNDO_PENDING_REASON);
  const timingRun = ctx.fastPath ? beginRun("coach-action") : null;
  if (timingRun) mark("coach-action", "action-undone", timingRun);
  let timedOut = false;
  const undo = () => undoWork(h, actionId, token ?? null, ctx);
  const work = (h === null ? undo() : inTurn(h, actionId, undo)).then((outcome) => { forget(h, actionId); return outcome; });
  undoing.set(actionId, work);
  void work.then((outcome) => {
    if (undoing.get(actionId) === work) undoing.delete(actionId);
    if (timedOut) ctx.onSettled?.({ status: "undone", ...(outcome?.nutritionUnchecked ? { nutritionUnchecked: true } : {}), ...(outcome?.already ? { already: true } : {}), ...(outcome?.note ? { note: outcome.note } : {}) });
  }, (error: unknown) => {
    if (undoing.get(actionId) === work) undoing.delete(actionId);
    if (timedOut) ctx.onSettled?.({ status: "failed", reason: errMsg(error, "Undo did not save.") });
  });
  try {
    const outcome = await withTimeout(work, UNDO_TIMEOUT_REASON);
    if (timingRun) measure("coach-action", timingRun);
    return outcome;
  } catch (error) {
    if (error instanceof Error && error.message === UNDO_TIMEOUT_REASON) timedOut = true;
    if (timingRun) discardRun("coach-action", timingRun);
    throw error;
  }
}
