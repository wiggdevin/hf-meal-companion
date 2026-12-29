/** Local-first log commit orchestration: lock, optimistic write, POST, settle or queue. */
import { jsonInit } from "@/lib/client-http";
import { AccountChanged, accountFetch, accountHandle, assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import type { LogCommitFailure, LogCommitRequest, LogCommitResponse } from "@/lib/log/contract";
import { acquireCommitLock, claimCommit, joinCommit } from "@/lib/log/live-commits";
import { getDay, upsertExtra } from "@/lib/store";
import { announceLog, clearPending, confirmEntry, markNeedsReconcile } from "@/lib/log/pending";
import { isDeleted, settleDeletedEntry } from "@/lib/log/delete-entry";
import { safeQueue } from "@/lib/log/queue-commit";
import { isAccepted, readResult } from "@/lib/log/read-result";
import { announceQueued } from "@/lib/sync/outbox";
import { mirrorSettled, recordFirst, settled, writeLocalFirst } from "@/lib/log/local-first";
import { dropMark, mark, measure, newRunId, type TimingPath, type TimingRun } from "@/lib/timing";
import type { LoggedFood } from "@/lib/types";
import { dropCommitOp, hasQueuedOp, settleAccepted, settleRefused, type CommitAccepted, type CommitRefused, type OptimisticWrite,
  type ReconcileOutcome } from "@/lib/log-commit-settle";
export { reconcileEntry, reconcileFromEntity, retryPendingReconciles, type CommitAccepted, type CommitRefused,
  type OptimisticWrite } from "@/lib/log-commit-settle";
export { outcomeFor, type CommitOutcome } from "@/lib/log/outcome";
export { isAccepted } from "@/lib/log/read-result";
export { logEntryStates, pendingEntryIds, type LogEntryStates } from "@/lib/log/today-state";
export { forgetLoggedEntry } from "@/lib/log/delete-entry";
export { retryUnsavedCommit } from "@/lib/log/retry-unsaved";
export { LOG_QUEUED_EVENT } from "@/lib/log/pending";
const RETRY_STATUSES = new Set([401, 408, 429]);
export type CommitResult =
  | LogCommitResponse | LogCommitFailure | CommitAccepted | CommitRefused
  | { status: "queued" | "owned_elsewhere" | "discarded" | "unqueued" | "unsettled" };
type CommitOptions = { fetchImpl?: typeof fetch; optimistic?: OptimisticWrite; timingPath?: TimingPath; automatic?: boolean; run?: TimingRun; account?: AccountHandle };
export const committedEntry = (date: string, fallback: LoggedFood): LoggedFood => getDay(date)?.extras?.find((entry) => entry.id === fallback.id) ?? fallback;
const nowMs = () => (typeof globalThis.performance?.now === "function" ? globalThis.performance.now() : Date.now());
export function commitLogEntry(req: LogCommitRequest, opts: CommitOptions = {}): Promise<CommitResult> {
  const h = opts.account ?? accountHandle(), joined = joinCommit(req.entry_id) as Promise<CommitResult> | undefined;
  if (joined) return joined;
  let release = (): void => {}, unclaim = (): void => {};
  const work = (async (): Promise<CommitResult> => {
    const lock = await acquireCommitLock(req.entry_id);
    if (lock === null) { console.warn("Another tab is already saving that entry."); return { status: "owned_elsewhere" }; }
    release = lock;
    try { return await postCommit(h, req, opts); }
    catch (e) { if (e instanceof AccountChanged) return { status: "owned_elsewhere" }; throw e; }
  })();
  const released = work.finally(() => {
    // Release same-tab claim before cross-tab lock so another tab can acquire cleanly.
    unclaim(); release();
    void hasQueuedOp(h, req.entry_id).then((queued) => { if (queued) announceQueued(); }).catch(() => {});
  });
  unclaim = claimCommit(req.entry_id, released);
  return released;
}
async function postCommit(h: AccountHandle, req: LogCommitRequest, opts: CommitOptions): Promise<CommitResult> {
  const { optimistic, timingPath: path, run } = opts, tapped = nowMs();
  if (path) mark(path, "commit", run);
  await recordFirst(h, req, opts.automatic === true, optimistic?.entry);
  if (opts.automatic && await isDeleted(h, req.entry_id)) return { status: "discarded" };
  if (optimistic) { assertCurrent(h); upsertExtra(optimistic.date, optimistic.entry); announceLog(); }
  const cardMs = optimistic ? nowMs() - tapped : null, before = await writeLocalFirst(h, req);
  const close = () => { if (path) measure(path, run ?? newRunId(), { commit: nowMs() - tapped, ...(cardMs === null ? {} : { "card-visible": cardMs }) }); };
  const queuedClose = () => { if (path) { dropMark(path, "commit", run); measure(path, run ?? newRunId(), cardMs === null ? {} : { "card-visible": cardMs }); } };
  const discard = async (): Promise<CommitResult> => { await settleDeletedEntry(h, req.entry_id, optimistic?.date); close(); return { status: "discarded" }; };
  let res: Response;
  try { res = await accountFetch(h, "/api/log/commit", jsonInit("POST", req, { headers: { accept: "application/json" } }), { budget: "commit", fetchImpl: opts.fetchImpl }); }
  catch (e) { rethrowAccountChanged(e); const queued = await safeQueue(h, req, optimistic); queuedClose(); return queued; }
  if (res.status >= 500 || RETRY_STATUSES.has(res.status)) { const queued = await safeQueue(h, req, optimistic); queuedClose(); return queued; }
  const answer = await readResult(res); assertCurrent(h);
  if (answer.status === "unread" && res.ok) { const queued = await safeQueue(h, req, optimistic); queuedClose(); return queued; }
  // Past this line the server has answered and is not asking to retry: never re-queue.
  const unread = answer.status === "unread", result = unread && answer.http === 410 ? { status: "gone" } as LogCommitFailure : answer;
  if (unread && answer.http === 409) await confirmEntry(h, req.entry_id);
  const accepted = isAccepted(result);
  if (accepted || result.status === "conflict") await confirmEntry(h, req.entry_id);
  if (await isDeleted(h, req.entry_id)) return discard();
  if (result.status === "unread") { await dropCommitOp(h, req); await markNeedsReconcile(h, req.entry_id, null); close(); return { status: "unsettled" }; }
  let kept = false, outcome: ReconcileOutcome | null = null;
  try {
    if (accepted) { outcome = await settleAccepted(h, req, result, before, optimistic); kept = true; }
    else kept = await settleRefused(h, req, result, before, optimistic);
  } catch (e) { rethrowAccountChanged(e); console.warn("Could not settle the committed entry locally.", e); }
  if (outcome === "deleted") { close(); return { status: "discarded" }; }
  if (await isDeleted(h, req.entry_id)) return discard();
  const gone = !accepted && !kept;
  if (gone || await mirrorSettled(h, req.entry_id)) {
    if ((await settled(h, req.entry_id)).deleted) {
      await settleDeletedEntry(h, req.entry_id, optimistic?.date);
      if (gone && req.base_rev === undefined) await clearPending(h, req.entry_id);
      close(); return { status: "discarded" };
    }
  } else {
    await markNeedsReconcile(h, req.entry_id, null);
    if (await isDeleted(h, req.entry_id)) return discard();
  }
  close();
  return result.status === "conflict" && !kept ? { status: "refused" } : result;
}
