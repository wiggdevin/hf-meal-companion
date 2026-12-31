/** Persist unresolved picked commits whole in IDB `meta` and drain them once refs resolve. */
import { assertCurrent, type AccountHandle, currentAccountOrNull, rethrowAccountChanged } from "@/lib/device/account";
import { commitLogEntry, type CommitResult } from "@/lib/log-commit-client";
import { refreshCatalogPicks, type CurrentRevision } from "@/lib/log/deferred-refresh";
import { inEntryTurn } from "@/lib/log/entry-turn";
import { lateEdits, queueLateEdits } from "@/lib/log/late-edits";
import { outcomeFor } from "@/lib/log/outcome";
import { announceLog, unsavedRequest } from "@/lib/log/pending";
import { localOnlyCard, preparePickedCommit, provisionalPickedEntry, type CatalogRefResolver, type NotSent, type PickedCommit, type PickedCommitInput, type RefMinter } from "@/lib/log/picked-commit";
import { deferredKey as keyFor, patchDeferred, readAllDeferred, readDeferred, takeDeferred, type DeferredEdits, type DeferredPickedCommit } from "@/lib/log/deferred-store";
import { dropSpare, SPARE_SENDING } from "@/lib/log/spare-marks";
import { removeExtra, updateExtra, upsertExtra } from "@/lib/store";
import { deleteMeta, putMeta } from "@/lib/sync/idb";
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

async function waitLonger(h: AccountHandle, entryId: string, now: number, report: DrainReport): Promise<void> {
  report.waiting.push(entryId);
  await patchDeferred(h, entryId, (r) => ({ ...r, attempts: r.attempts + 1, nextAttemptAt: now + nextGap(r.attempts + 1) })).catch(rethrowAccountChanged);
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

/** One pass at a time: two together would both resolve, and queue, the same uncached food. */
export const drainDeferredPicks = (h: AccountHandle, opts: DrainOptions = {}): Promise<DrainReport> =>
  inEntryTurn(h, "drain", () => drainPass(h, opts));

async function drainPass(h: AccountHandle, opts: DrainOptions): Promise<DrainReport> {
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

async function drainOne(h: AccountHandle, record: DeferredPickedCommit, now: number, opts: DrainOptions, report: DrainReport): Promise<void> {
  const prepared = await preparePickedCommit({ picks: record.picks, slot: record.slot, meal: record.meal, at: new Date(record.at), tz: record.tz, entryId: record.entryId, account: h, ...(opts.mint ? { mint: opts.mint } : {}), ...(opts.catalogRef ? { catalogRef: opts.catalogRef } : {}) });
  if (prepared.status !== "ready") {
    return inEntryTurn(h, record.entryId, () => waitLonger(h, record.entryId, now, report));
  }
  // One turn with edits: an edit lands in the record before this reads it, or finds the queued commit after it.
  await inEntryTurn(h, record.entryId, async () => {
    const held = await takeDeferred(h, record.entryId);
    if (!held) return;
    const entry = editedCard(prepared.entry, held.edits);
    const withEdits = (e?: DeferredEdits) => ({ ...prepared.req, ...noteEdit(e), ...(e?.at ? { eaten_at: e.at, tz: e.tz ?? prepared.req.tz } : {}) });
    const req = withEdits(held.sent);
    const result = await commitLogEntry(req, { optimistic: { date: prepared.date, entry }, account: h, automatic: true, fetchImpl: opts.fetchImpl });
    if (result.status === "owned_elsewhere") { report.waiting.push(record.entryId); return; }
    // Neither the outbox nor the pending records took it, so this record is the last copy.
    if ((result.status === "unqueued" || result.status === "unsettled") && await unsavedRequest(h, record.entryId) === null) return waitLonger(h, record.entryId, now, report);
    // Only a send that arrived can have been removed: it goes, and no card comes back for it.
    const removed = result.status === "gone" || result.status === "deleted";
    if (!removed && isRefusal(result)) {
      const reason = refusalReason(result), refused = { status: result.status, reason, at: new Date().toISOString() };
      // This send did not arrive, but an earlier one that got no answer still can have.
      const sent = held.sending && held.sent;
      // The commit took the card down. It goes back unless the person removed the entry, also when the refusal cannot be saved.
      if (await patchDeferred(h, record.entryId, (r) => ({ ...r, sending: held.sending, sent, refused })).then((there) => { dropSpare(h, SPARE_SENDING, record.entryId); return there; }, (e) => { rethrowAccountChanged(e); return true; })) {
        upsertExtra(record.localDate, { ...localOnlyCard(entry), notSaved: reason });
        report.refused.push({ entryId: record.entryId, result, reason });
      }
      return;
    }
    // What was edited since the first send goes after it. Without room for that, this record keeps the edits and the meal is sent once more.
    const waits = removed || result.status === "discarded" ? undefined : await readDeferred(h, record.entryId);
    const wanted = withEdits(waits?.edits), late = waits && lateEdits(req, wanted);
    if (waits && late) {
      assertCurrent(h); updateExtra(record.localDate, record.entryId, late);
      if (!await queueLateEdits(h, req, wanted, waits.editedAt ?? waits.createdAt, waits.movedAt)) return waitLonger(h, record.entryId, now, report);
    }
    try { await deleteMeta(h, keyFor(record.entryId)); dropSpare(h, SPARE_SENDING, record.entryId); }
    catch (e) {
      rethrowAccountChanged(e);
      // The queue has these edits now, so the next one is made on them.
      if (waits) await patchDeferred(h, record.entryId, (r) => ({ ...r, sent: waits.edits ?? r.sent })).catch(rethrowAccountChanged);
    }
    assertCurrent(h);
    if (removed) removeExtra(record.localDate, record.entryId);
    // A refusal that could not be saved leaves its words on the card, and the card merge keeps them.
    else updateExtra(record.localDate, record.entryId, { notSaved: undefined, localOnly: undefined });
    report.committed.push({ entryId: record.entryId, result });
  });
}

/** Undo of a removal: the meal waits again under new ids, because the removed ids may already be on the server. */
export async function deferAgain(h: AccountHandle, record: DeferredPickedCommit): Promise<void> {
  if (record.userId !== h.userId) throw new Error("That entry did not come back.");
  const entryId = crypto.randomUUID();
  const picks = record.picks.map((p) => (p.source === "catalog" ? { ...p, itemId: crypto.randomUUID() } : p));
  const made = await provisionalPickedEntry({ picks, slot: record.slot, meal: record.meal, at: new Date(record.at), tz: record.tz, entryId, account: h }, h);
  if (!made) throw new Error("That entry did not come back.");
  const card = editedCard(made.entry, record.edits);
  await putMeta(h, keyFor(entryId), { ...record, entryId, picks, card, sending: undefined, sent: undefined, attempts: 0, nextAttemptAt: 0 } satisfies DeferredPickedCommit);
  assertCurrent(h);
  upsertExtra(record.localDate, record.refused ? { ...localOnlyCard(card), notSaved: record.refused.reason } : card);
  announceLog();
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
