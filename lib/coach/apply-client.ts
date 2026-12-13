"use client";

/**
 * Apply grounded coach actions through the same client writes the Today screen already uses.
 *
 * This file is the DISPATCHER: idempotency, the in-flight guard, the timeout, the timing run and
 * Undo. Each kind's write and Undo is bound in lib/coach/actions/apply.ts, delegating to the module
 * that owns it — lib/coach/apply-log.ts (entries), lib/coach/apply-slot.ts (plan slots) and the
 * rest — with the shared token and macro helpers in lib/coach/apply-shared.ts (T6 §6).
 *
 * Undo is also recorded on the server (audit 2026-10-04 P1 #6, lib/coach/undo-client.ts): an
 * applied action posts its token, and `undoCoachAction` asks the server first, so Undo works from
 * another device, after storage was cleared, and past the local cap. The local token is used only
 * when the server certainly did not undo it (no record, a phone-only kind, a write not synced
 * yet), and the record is then marked undone inside the same per-action lock.
 */

import type { CoachAction } from "@/lib/coach/actions";
import { applyBindingFor } from "@/lib/coach/actions/apply";
import { needsConfirmation } from "@/lib/coach/actions/confirm";
import { assertNoQueuedEdit } from "@/lib/coach/apply-log";
import { foodRefusal } from "@/lib/coach/plan-food-recheck";
import { beginRun, discardRun, dropMark, mark, markMs, measure } from "@/lib/timing";
import { acrossTabs } from "@/lib/coach/action-lock";
import { findReceipt, keepReceipt } from "@/lib/coach/action-receipt";
import { alreadyDone, isPartlySaved, type AlreadyDone, type ApplyActionContext, type ApplyContext, type ApplyResult,
  type UndoOutcome, type UndoToken, type UndoWriteContext } from "@/lib/coach/apply-shared";
import { accountKey, assertCurrent, currentAccountOrNull, isCurrent, type AccountHandle } from "@/lib/device/account";
import { undoRefusal } from "@/lib/coach/plan-write";
import { parseRulesStamp, type RulesStamp } from "@/lib/foods/world/rules-stamp";
import { projectServerUndo } from "@/lib/coach/undo-projection";
import {
  isUndoneHere, markUndoneLocally, resetUndoRecords, startRecording, undoViaServer,
} from "@/lib/coach/undo-client";

export type { ApplyContext, ApplyResult, UndoOutcome, UndoToken } from "@/lib/coach/apply-shared";
/** `nutritionUnchecked`, `already`: as on `UndoOutcome`, for an Undo that settled after its timeout. */
export type UndoSettlement =
  | { status: "undone"; nutritionUnchecked?: true; already?: true } | { status: "failed"; reason: string };
export type UndoContext = {
  fastPath?: boolean; onSettled?: (result: UndoSettlement) => void; fetchImpl?: typeof fetch;
  /** The account the action was applied for; an Undo for another one is refused (JG-003). */
  owner?: string | null;
};

/** The account's own marks (Phase 9 §0.4): `smc:u:<userId>:coach-action:<id>` and `…:index`. */
const APPLIED_ACTION_PREFIX = "coach-action:";
const APPLIED_ACTION_INDEX = `${APPLIED_ACTION_PREFIX}index`;
const APPLIED_ACTION_LIMIT = 50;
const applying = new Map<string, Promise<ApplyResult | AlreadyDone>>();
const undoing = new Map<string, Promise<UndoOutcome>>();

/** Phase 9 §0.3: forget the last account's in-flight applies and undos. */
export function resetApplyState(): void {
  applying.clear();
  undoing.clear();
  resetUndoRecords();
}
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
/** Kinds whose second run is another write: it adds again, takes the next line that matches, or
 *  puts the card's meal over what the person made of it since (JG-021). */
const RUNS_ONCE: ReadonlySet<CoachAction["kind"]> = new Set(["log_water", "shift_schedule", "add_slot_item",
  "remove_slot_item", "set_slot_item", "set_slot_meal", "move_slot", "skip_slot", "restore_slot"]);
export const OTHER_ACCOUNT_REASON = "This change was made for another account, so nothing was saved.";

function withTimeout<T>(promise: Promise<T>, reason: string): Promise<T> {
  let timer!: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(reason)), ACTION_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** The storage key of one mark of `h`'s, or null with no account (then nothing is remembered). */
function markKey(h: AccountHandle | null, name: string): string | null {
  return h === null ? null : accountKey(h, `${APPLIED_ACTION_PREFIX}${name}`);
}

/** The applied result, and the rules stamp it was applied under (for its Undo, lib/coach/plan-write.ts). */
function recalled(h: AccountHandle | null, actionId: string): { result: ApplyResult; rules: RulesStamp | null } | null {
  const key = markKey(h, actionId);
  if (key === null) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const { rules, ...result } = JSON.parse(raw) as ApplyResult & { rules?: unknown };
    return result.status === "applied" ? { result, rules: parseRulesStamp(rules) } : null;
  } catch { return null; }
}

function recallIds(h: AccountHandle): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(accountKey(h, APPLIED_ACTION_INDEX)) ?? "[]") as unknown;
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch { return []; }
}

/** Only for the account that applied it, and only while it is still the one bound. */
function remember(h: AccountHandle | null, actionId: string, result: ApplyResult | AlreadyDone, rules: RulesStamp | null): void {
  if (result.status !== "applied" || !result.token || h === null || !isCurrent(h)) return;
  // `nutritionUnchecked` is said once, for this apply; a recalled result never repeats it.
  const { nutritionUnchecked: _said, ...stored } = result;
  try {
    localStorage.setItem(accountKey(h, `${APPLIED_ACTION_PREFIX}${actionId}`), JSON.stringify({ ...stored, rules }));
    const ids = [...recallIds(h).filter((id) => id !== actionId), actionId];
    const kept = ids.slice(-APPLIED_ACTION_LIMIT);
    for (const evicted of ids.slice(0, -APPLIED_ACTION_LIMIT)) {
      localStorage.removeItem(accountKey(h, `${APPLIED_ACTION_PREFIX}${evicted}`));
    }
    localStorage.setItem(accountKey(h, APPLIED_ACTION_INDEX), JSON.stringify(kept));
  }
  catch { /* The in-flight guard still prevents concurrent duplicate writes. */ }
}

function forget(h: AccountHandle | null, actionId: string): void {
  if (h === null || !isCurrent(h)) return;
  try {
    localStorage.removeItem(accountKey(h, `${APPLIED_ACTION_PREFIX}${actionId}`));
    localStorage.setItem(accountKey(h, APPLIED_ACTION_INDEX),
      JSON.stringify(recallIds(h).filter((id) => id !== actionId)));
  } catch { /* The write was still undone; a stale recall can only suppress a repeat apply. */ }
}

/** One card is one turn, its apply and its Undo, in every tab. Without Web Locks this tab guards itself only. */
const inTurn = <T>(h: AccountHandle, actionId: string, work: () => Promise<T>): Promise<T> =>
  acrossTabs(accountKey(h, `${APPLIED_ACTION_PREFIX}${actionId}:lock`), work);

/** JG-004: what this phone already knows of the card, or null when it may run. An undone card never
 *  comes back, and one id is one content, before anything is recalled. */
async function settledBefore(h: AccountHandle, action: CoachAction): Promise<ApplyResult | AlreadyDone | null> {
  if (isUndoneHere(h, action.actionId)) return { status: "failed", reason: UNDONE_REASON };
  const receipt = await findReceipt(h, action);
  if (receipt === "other") return { status: "failed", reason: OTHER_CONTENT_REASON };
  const prior = recalled(h, action.actionId);
  // Its Undo still works, but the person may have changed what it wrote since (JG-012).
  if (prior?.result.status === "applied") return { ...prior.result, notices: alreadyDone(prior.result.notices).notices };
  if (receipt === "applied") return alreadyDone();
  if (receipt === "pending" && RUNS_ONCE.has(action.kind)) return { status: "failed", reason: MAYBE_DONE_REASON };
  return null;
}

/** Design §8.5: a kind this build has no binding for fails honestly instead of writing anything. */
function runApply(action: CoachAction, ctx: ApplyContext): Promise<ApplyResult | AlreadyDone> {
  const binding = applyBindingFor(action.kind);
  if (!binding) return Promise.resolve({ status: "failed", reason: "That did not save." });
  return binding.apply(action, ctx);
}

export async function applyCoachAction(action: CoachAction, ctx: ApplyActionContext): Promise<ApplyResult | AlreadyDone> {
  // JG-003: only the account the action was proposed to may apply it, or hear that it was applied.
  const h = currentAccountOrNull();
  if (h === null || ctx.owner !== h.userId) return { status: "failed", reason: OTHER_ACCOUNT_REASON };
  // Owner decision 2026-12-08 (F-119): a gated action writes only after the user's Confirm tap,
  // whatever path reached here.
  if (needsConfirmation(action) && ctx.confirmed !== true) {
    return { status: "failed", reason: CONFIRM_FIRST_REASON, askConfirm: true };
  }
  if (applying.has(action.actionId)) return { status: "failed", reason: ACTION_PENDING_REASON };
  // T0 §1: one run per action card — the budget in spec §6 is "action card applied ≤ 5 s". Its own
  // handle, like every other path's: two cards applied together are two taps, and a failed one
  // must take its own run with it rather than whichever is latest (Grok pass 25, LOW 4).
  const run = beginRun("coach-action");
  mark("coach-action", "action-applied", run);
  const timingStarted = Date.now();
  const measureFailure = () => {
    dropMark("coach-action", "action-applied", run);
    markMs("coach-action", "action-failed", Date.now() - timingStarted, run);
    measure("coach-action", run);
  };
  let timedOut = false;
  let ran = false;
  const work = inTurn(h, action.actionId, async (): Promise<ApplyResult | AlreadyDone> => {
    // Read in the card's turn: another tab may have applied or undone it while this one waited.
    const settled = await settledBefore(h, action);
    if (settled) return settled;
    ran = true;
    try {
      const recheck = async () => { // JG-002
        const refusal = await foodRefusal(h, action, ctx.rules);
        if (refusal) throw new Error(refusal);
      };
      await recheck();
      assertCurrent(h);
      if (!await keepReceipt(h, action, "pending") && RUNS_ONCE.has(action.kind)) throw new Error(NO_RECEIPT_REASON);
      const result = await runApply(action, { ...ctx, account: h, recheck });
      await keepReceipt(h, action, result.status);
      remember(h, action.actionId, result, ctx.rules);
      if (result.status === "applied" && result.token && isCurrent(h)) {
        void startRecording(h, action, result.token,
          { threadId: ctx.threadId, source: ctx.source, fetchImpl: ctx.fetchImpl });
      }
      return result;
    } catch (error) {
      // Part of it is saved, so the receipt stays `pending`: the card may not run again.
      if (!isPartlySaved(error)) await keepReceipt(h, action, "failed");
      return { status: "failed",
        reason: error instanceof Error ? error.message : "That did not save." };
    }
  }).catch((error: unknown): ApplyResult => ({ status: "failed",
    reason: error instanceof Error ? error.message : "That did not save." }));
  applying.set(action.actionId, work);
  void work.then((result) => {
    if (applying.get(action.actionId) === work) applying.delete(action.actionId);
    if (timedOut) ctx.onSettled?.(result);
  });
  try {
    const result = await withTimeout(work, ACTION_TIMEOUT_REASON);
    // Only an action that was applied is a sample. A failure or a timeout measured alongside the
    // ones that worked would pull the p95 the budget is judged on in whichever direction the
    // failures happened to lie (Grok pass 2, LOW 15); `postTurn` already works this way.
    // A card that was settled before ran nothing, so it is no sample either.
    if (!ran) discardRun("coach-action", run);
    else if (result.status === "applied") measure("coach-action", run);
    else if (ctx.fastPath) measureFailure();
    else discardRun("coach-action", run);
    return result;
  } catch (error) {
    timedOut = true;
    if (ctx.fastPath) measureFailure();
    else discardRun("coach-action", run);
    return { status: "failed",
      reason: error instanceof Error ? error.message : ACTION_TIMEOUT_REASON };
  }
}

export function isCoachActionApplying(actionId: string): boolean {
  return applying.has(actionId);
}

async function performUndo(token: UndoToken, ctx?: UndoWriteContext): Promise<UndoOutcome> {
  return applyBindingFor(token.kind)?.undo(token, ctx);
}

/**
 * Server first (lib/coach/undo-client.ts), then this phone's token. With no account bound, the
 * token alone, as before.
 */
async function undoWork(
  h: AccountHandle | null, actionId: string, token: UndoToken | null, ctx: UndoContext,
): Promise<UndoOutcome> {
  if (h === null) {
    if (!token) throw new Error("Undo is not available here.");
    return performUndo(token);
  }
  // JG-002: neither the server nor this phone brings back a food that is on Avoid now.
  const held = token && !isUndoneHere(h, actionId) ? undoRefusal(h, token) : null;
  if (held) throw new Error(held);
  if (token?.kind === "log_meal" && !isUndoneHere(h, actionId)) await assertNoQueuedEdit(h, token.entryId);
  const plan = await undoViaServer(h, actionId, token !== null, { fetchImpl: ctx.fetchImpl });
  if (plan.via === "server") {
    await projectServerUndo(h, plan.record, token);
    // `already` (t23 #8): this tap did not freshly undo it — see lib/coach/undo-client.ts.
    return plan.already ? { already: true } : undefined;
  }
  if (plan.via === "none") return { already: true };
  if (!token) return;
  // Another tab of this phone may have undone it while the server was asked.
  if (isUndoneHere(h, actionId)) return { already: true };
  assertCurrent(h);
  const outcome = await performUndo(token, { account: h, rules: recalled(h, actionId)?.rules ?? null });
  // Inside the lock: the record is undone (or created undone) before another Undo can start.
  await markUndoneLocally(h, { actionId, kind: token.kind }, token, { fetchImpl: ctx.fetchImpl });
  return outcome;
}

/**
 * Undo one applied coach action. `token` is this phone's local token, or null on a device that
 * has none (another phone applied it, or storage was cleared): the server record then does it.
 */
export async function undoCoachAction(
  actionId: string, token: UndoToken | null | undefined, ctx: UndoContext = {},
): Promise<UndoOutcome> {
  const h = currentAccountOrNull();
  if (ctx.owner !== undefined && ctx.owner !== h?.userId) throw new Error(OTHER_ACCOUNT_REASON);
  if (undoing.has(actionId)) throw new Error(UNDO_PENDING_REASON);
  const timingRun = ctx.fastPath ? beginRun("coach-action") : null;
  if (timingRun) mark("coach-action", "action-undone", timingRun);
  let timedOut = false;
  const undo = () => undoWork(h, actionId, token ?? null, ctx);
  const work = (h === null ? undo() : inTurn(h, actionId, undo)).then((outcome) => {
    forget(h, actionId);
    return outcome;
  });
  undoing.set(actionId, work);
  void work.then((outcome) => {
    if (undoing.get(actionId) === work) undoing.delete(actionId);
    if (timedOut) ctx.onSettled?.({ status: "undone",
      ...(outcome?.nutritionUnchecked ? { nutritionUnchecked: true } : {}),
      ...(outcome?.already ? { already: true } : {}) });
  }, (error: unknown) => {
    if (undoing.get(actionId) === work) undoing.delete(actionId);
    if (timedOut) ctx.onSettled?.({ status: "failed",
      reason: error instanceof Error ? error.message : "Undo did not save." });
  });
  try {
    const outcome = await withTimeout(work, UNDO_TIMEOUT_REASON);
    if (timingRun) measure("coach-action", timingRun);
    return outcome;
  }
  catch (error) {
    if (error instanceof Error && error.message === UNDO_TIMEOUT_REASON) timedOut = true;
    if (timingRun) discardRun("coach-action", timingRun);
    throw error;
  }
}
