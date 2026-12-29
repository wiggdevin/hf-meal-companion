/** Persist unresolved picked commits whole in IDB `meta` and drain them once refs resolve. */
import { jsonInit } from "@/lib/client-http";
import { accountFetch, assertCurrent, type AccountHandle, currentAccountOrNull, rethrowAccountChanged } from "@/lib/device/account";
import { markDrainedFlags } from "@/lib/log/drain-flags";
import { readResult } from "@/lib/log/read-result";
import { commitLogEntry, type CommitResult } from "@/lib/log-commit-client";
import { refreshCatalogPicks, type CurrentRevision } from "@/lib/log/deferred-refresh";
import { inEntryTurn } from "@/lib/log/entry-turn";
import { outcomeFor } from "@/lib/log/outcome";
import { announceLog, unsavedRequest } from "@/lib/log/pending";
import { localOnlyCard, preparePickedCommit, provisionalPickedEntry, type CatalogRefResolver, type NotSent, type PickedCommit, type PickedCommitInput, type RefMinter } from "@/lib/log/picked-commit";
import { deferredKey as keyFor, patchDeferred, readAllDeferred, readDeferred, takeDeferred, type DeferredEdits, type DeferredPickedCommit } from "@/lib/log/deferred-store";
import { removeExtra, updateExtra, upsertExtra } from "@/lib/store";
import { deleteMeta, getRow, putMeta } from "@/lib/sync/idb";
import { enqueueWithRow } from "@/lib/sync/outbox";
import { isCompleteEntryRow, serverFields } from "@/lib/log/entry-row";
import type { LogCommitRequest } from "@/lib/log/contract";
import type { LoggedFood } from "@/lib/types";

export { deferredEntryIds, forgetDeferred, readAllDeferred, readDeferred, refusedDeferred, type DeferredPickedCommit } from "@/lib/log/deferred-store";
export const [DEFERRED_FREE_ATTEMPTS, DEFERRED_BACKOFF_MS, DEFERRED_MAX_GAP_MS] = [5, 60_000, 6 * 60 * 60_000] as const;

export type Deferred = { status: "deferred"; date: string; entry: LoggedFood };
export type DrainOptions = { mint?: RefMinter; catalogRef?: CatalogRefResolver; fetchImpl?: typeof fetch; now?: number; all?: boolean };
export type DrainReport = { committed: { entryId: string; result: CommitResult }[]; refused: { entryId: string; result: CommitResult; reason: string }[]; waiting: string[] };
export type RetryResult = { status: "waiting"; repinned: boolean } | { status: "gone" | "offline"; reason: string } | { status: "none" };

const nextGap = (attempts: number) => (attempts < DEFERRED_FREE_ATTEMPTS ? 0 : Math.min(DEFERRED_MAX_GAP_MS, DEFERRED_BACKOFF_MS * 2 ** (attempts - DEFERRED_FREE_ATTEMPTS)));
const noteEdit = (e?: DeferredEdits) => (e?.note === undefined ? {} : { note: e.note || undefined });
const editedCard = (card: LoggedFood, e?: DeferredEdits): LoggedFood => ({ ...card, ...noteEdit(e), ...(e?.at ? { at: e.at } : {}) });
const isRefusal = (r: CommitResult) => r.status !== "discarded" && r.status !== "owned_elsewhere" && !outcomeFor(r).keep;
export const refusalReason = (r: CommitResult) =>
  r.status === "stale_revision" ? "Not saved: a food in it changed in the catalog. Log it again to save it."
    : r.status === "invalid" ? "Not saved: the server could not accept it as sent." : "Not saved: the server would not take it. Try again.";

/** `unsent` takes the sending mark off: only for a try that could not have reached the server, after no earlier one. */
async function waitLonger(h: AccountHandle, entryId: string, now: number, report: DrainReport, unsent = false): Promise<void> {
  report.waiting.push(entryId);
  await patchDeferred(h, entryId, (r) => ({ ...r, attempts: r.attempts + 1, nextAttemptAt: now + nextGap(r.attempts + 1), ...(unsent ? { sending: undefined } : {}) })).catch(rethrowAccountChanged);
}

export async function deferPickedCommit(input: PickedCommitInput, notSent: NotSent): Promise<Deferred | NotSent> {
  if (notSent.status !== "no_ref" || notSent.reason !== "unresolved") return notSent;
  const h = input.account === undefined ? currentAccountOrNull() : input.account;
  if (h === null) return notSent;
  const [at, tz] = [input.at ?? new Date(), input.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone];
  const provisional = await provisionalPickedEntry({ ...input, at, tz }, h);
  if (!provisional) return notSent;
  const record: DeferredPickedCommit = { entryId: provisional.entryId, userId: h.userId, picks: input.picks, slot: input.slot, ...(input.meal ? { meal: input.meal } : {}), at: at.toISOString(), tz, localDate: provisional.date, card: provisional.entry, createdAt: new Date().toISOString(), attempts: 0, nextAttemptAt: 0 };
  try { await putMeta(h, keyFor(record.entryId), record); } catch (e) { rethrowAccountChanged(e); return notSent; }
  assertCurrent(h); upsertExtra(record.localDate, record.card);
  announceLog();
  return { status: "deferred", date: record.localDate, entry: record.card };
}

export async function commitOrDeferPickedFoods(input: PickedCommitInput & { fetchImpl?: typeof fetch }): Promise<PickedCommit | Deferred> {
  const prepared = await preparePickedCommit(input);
  if (prepared.status !== "ready") return deferPickedCommit(input, prepared);
  const result = await commitLogEntry(prepared.req, { optimistic: { date: prepared.date, entry: prepared.entry }, account: prepared.account, fetchImpl: input.fetchImpl });
  return { status: "sent", date: prepared.date, entry: prepared.entry, result };
}

/** The server already holds this entry as `sent`, so what was edited since goes as its own update. */
async function queueEdits(h: AccountHandle, entryId: string, edits: DeferredEdits | undefined, sent: LogCommitRequest): Promise<void> {
  if (!edits || (edits.note === undefined && !edits.at)) return;
  const row = await getRow(h, "log_entries", entryId) as Record<string, unknown> | undefined;
  if (!row || !isCompleteEntryRow(row)) throw new Error("The entry is not ready for editing.");
  const payload = { ...serverFields(row), id: entryId, ...(edits.note === undefined ? {} : { note: edits.note || null }), ...(edits.at ? { eaten_at: edits.at, tz: edits.tz ?? sent.tz } : {}) };
  // Based on the entry as it was first stored and stamped with the tap, so a later change made elsewhere stands.
  await enqueueWithRow(h, { ...payload, rev: 2 }, {
    op_id: crypto.randomUUID(), entity: "log_entries", entity_id: entryId, kind: "update", base_rev: 1, payload, client_ts: edits.ts ?? new Date().toISOString(),
    note_base: sent.note?.trim() || null,
    ...(edits.at ? { base_fields: { eaten_at: sent.eaten_at, local_date: sent.local_date, tz: sent.tz }, ...(edits.atTs ? { field_stamps: { eaten_at: edits.atTs } } : {}) } : {}),
  });
  // They are in the outbox now. A record that outlives this pass must not put them over a later change.
  await patchDeferred(h, entryId, (r) => ({ ...r, edits: undefined })).catch(rethrowAccountChanged);
}

export async function drainDeferredPicks(h: AccountHandle, opts: DrainOptions = {}): Promise<DrainReport> {
  const now = opts.now ?? Date.now();
  const report: DrainReport = { committed: [], refused: [], waiting: [] };
  for (const record of await readAllDeferred(h)) {
    if (record.refused) continue;
    if (!opts.all && record.nextAttemptAt > now) { report.waiting.push(record.entryId); continue; }
    // An entry another tab holds waits for the next pass; the ones after it still go.
    try { await drainOne(h, record, now, opts, report); }
    catch (e) { rethrowAccountChanged(e); report.waiting.push(record.entryId); }
  }
  if (report.committed.length > 0 || report.refused.length > 0) announceLog();
  return report;
}

/** The server has it. A record that cannot be removed keeps a mark, so it is not sent again. */
async function dropRecord(h: AccountHandle, entryId: string): Promise<void> {
  try { await deleteMeta(h, keyFor(entryId)); }
  catch (e) { rethrowAccountChanged(e); await patchDeferred(h, entryId, (r) => ({ ...r, done: true })).catch(rethrowAccountChanged); }
}

/** For a row the server already has: only the answer carries its food-rule marks, so it is asked for and nothing else is written. Null: ask later. */
async function askForMarks(h: AccountHandle, req: LogCommitRequest, fetchImpl?: typeof fetch): Promise<CommitResult | null> {
  let res: Response;
  try { res = await accountFetch(h, "/api/log/commit", jsonInit("POST", req, { headers: { accept: "application/json" } }), { budget: "commit", fetchImpl }); }
  catch (e) { rethrowAccountChanged(e); return null; }
  if (res.status >= 500 || [401, 408, 429].includes(res.status)) return null;
  const answer = await readResult(res); assertCurrent(h);
  if (answer.status === "unread") return res.ok ? null : { status: "refused" };
  if (answer.status === "ok") markDrainedFlags(h, req.entry_id, undefined, answer.flagged);
  return answer;
}

async function drainOne(h: AccountHandle, record: DeferredPickedCommit, now: number, opts: DrainOptions, report: DrainReport): Promise<void> {
  const prepared = await preparePickedCommit({ picks: record.picks, slot: record.slot, meal: record.meal, at: new Date(record.at), tz: record.tz, entryId: record.entryId, account: h, ...(opts.mint ? { mint: opts.mint } : {}), ...(opts.catalogRef ? { catalogRef: opts.catalogRef } : {}) });
  if (prepared.status !== "ready") {
    return inEntryTurn(h, record.entryId, () => waitLonger(h, record.entryId, now, report));
  }
  // One turn with edits: an edit lands in the record before this reads it, or finds the queued commit after it.
  await inEntryTurn(h, record.entryId, async () => {
    const held = await takeDeferred(h, record.entryId);
    if (!held) return;
    const offline = () => globalThis.navigator?.onLine === false, offlineBefore = offline();
    const mirrored = await getRow(h, "log_entries", record.entryId) as Record<string, unknown> | undefined;
    // Only a row that the server answered for carries a revision.
    if (held.done || typeof mirrored?.rev === "number") {
      if (!mirrored?.deleted_at) await queueEdits(h, record.entryId, held.edits, prepared.req);
      if (held.done || mirrored?.deleted_at) return dropRecord(h, record.entryId);
      // A pull can bring the row after the first answer was lost.
      const result = await askForMarks(h, prepared.req, opts.fetchImpl);
      if (!result) return waitLonger(h, record.entryId, now, report);
      await dropRecord(h, record.entryId);
      assertCurrent(h);
      if (result.status === "gone" || result.status === "deleted") removeExtra(record.localDate, record.entryId);
      else updateExtra(record.localDate, record.entryId, { notSaved: undefined, localOnly: undefined });
      report.committed.push({ entryId: record.entryId, result });
      return;
    }
    const { edits } = held, entry = editedCard(prepared.entry, edits);
    const req = { ...prepared.req, ...noteEdit(edits), ...(edits?.at ? { eaten_at: edits.at, tz: edits.tz ?? prepared.req.tz } : {}) };
    const result = await commitLogEntry(req, { optimistic: { date: prepared.date, entry }, account: h, automatic: true, fetchImpl: opts.fetchImpl });
    if (result.status === "owned_elsewhere") { report.waiting.push(record.entryId); return; }
    // Neither the outbox nor the pending records took it, so this record is the last copy.
    if ((result.status === "unqueued" || result.status === "unsettled") && await unsavedRequest(h, record.entryId) === null) return waitLonger(h, record.entryId, now, report, !held.sending && offlineBefore && offline());
    // Only a send that arrived can have been removed: it goes, and no card comes back for it.
    if (result.status === "gone" || result.status === "deleted") {
      assertCurrent(h); removeExtra(record.localDate, record.entryId);
      await dropRecord(h, record.entryId);
      report.committed.push({ entryId: record.entryId, result });
      return;
    }
    if (isRefusal(result)) {
      const reason = refusalReason(result), refused = { status: result.status, reason, at: new Date().toISOString() };
      // The commit took the card down. It goes back unless the person removed the entry, also when the refusal cannot be saved.
      if (await patchDeferred(h, record.entryId, (r) => ({ ...r, sending: undefined, refused })).catch((e) => { rethrowAccountChanged(e); return true; })) {
        upsertExtra(record.localDate, { ...localOnlyCard(entry), notSaved: reason });
        report.refused.push({ entryId: record.entryId, result, reason });
      }
      return;
    }
    if (result.status === "ok" && result.replayed) await queueEdits(h, record.entryId, edits, prepared.req);
    await dropRecord(h, record.entryId);
    // A refusal that could not be saved leaves its words on the card, and the card merge keeps them.
    assertCurrent(h); updateExtra(record.localDate, record.entryId, { notSaved: undefined, localOnly: undefined });
    report.committed.push({ entryId: record.entryId, result });
  });
}

export const retryDeferred = (h: AccountHandle, entryId: string, opts: { currentRevision?: CurrentRevision } = {}): Promise<RetryResult> =>
  inEntryTurn(h, entryId, () => retryInTurn(h, entryId, opts));
async function retryInTurn(h: AccountHandle, entryId: string, opts: { currentRevision?: CurrentRevision }): Promise<RetryResult> {
  const record = await readDeferred(h, entryId);
  if (!record?.refused) return { status: "none" };
  let [picks, repinned] = [record.picks, false];
  if (record.refused.status === "stale_revision") {
    const refreshed = await refreshCatalogPicks(record.picks, h, opts.currentRevision);
    if (refreshed.status !== "ok") {
      const reason = refreshed.status === "gone" ? `Not saved: ${refreshed.name} is no longer in the catalog. Log it again with another food.` : "Not saved: the catalog cannot be reached right now. Try again when you are online.";
      const refused = { ...record.refused, reason, at: new Date().toISOString() };
      if (!await patchDeferred(h, entryId, (r) => ({ ...r, refused }))) return { status: "none" };
      assertCurrent(h); updateExtra(record.localDate, entryId, { notSaved: reason }); announceLog();
      return { status: refreshed.status, reason };
    }
    picks = refreshed.picks; repinned = refreshed.changed;
  }
  const provisional = await provisionalPickedEntry({ picks, slot: record.slot, meal: record.meal, at: new Date(record.at), tz: record.tz, entryId, account: h }, h);
  const card = editedCard(provisional?.entry ?? record.card, record.edits);
  if (!await patchDeferred(h, entryId, (r) => ({ ...r, refused: undefined, picks, card, attempts: 0, nextAttemptAt: 0 }))) return { status: "none" };
  assertCurrent(h); removeExtra(record.localDate, entryId); upsertExtra(record.localDate, card); announceLog();
  return { status: "waiting", repinned };
}
