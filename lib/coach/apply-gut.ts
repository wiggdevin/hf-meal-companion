"use client";

/**
 * F-031: the write behind a gut check-in. The day's `gut_log` row goes through the outbox like
 * every synced row (the mirror and the op in one transaction, rebuilt when the drain moved what it
 * was built on), and the day's `gut` on this phone, which the Week page and its summary read.
 *
 * One row per day (`gut_log` is unique per user and day). An existing row is found by its date; a
 * new one takes an id derived from the account and the day (lib/sync/gut-days.ts), so two phones
 * that each log the same day write the same row instead of colliding on that unique key. A note on
 * the row is kept.
 *
 * Undo is guarded by the revision the tap wrote, like water's and a food mark's: a later check-in
 * on this phone or a pulled one from another moves it, and Undo leaves the day alone. Its ops are
 * marked `undo`, so a refused one never merges over a change this phone had not seen yet
 * (lib/sync/outbox-conflict.ts).
 */

import type { CoachAction } from "@/lib/coach/actions";
import type { ApplyContext, ApplyResult, UndoToken } from "@/lib/coach/apply-shared";
import { GUT_STATES, type GutState } from "@/lib/coach/blocks/gut-checkin";
import { accountHandle, assertCurrent, type AccountHandle } from "@/lib/device/account";
import { updateDay } from "@/lib/store";
import { gutRowId } from "@/lib/sync/gut-days";
import { allOps, allRows, getRow, type OutboxOp } from "@/lib/sync/idb";
import { enqueueWithRow } from "@/lib/sync/outbox";
import { latestQueued, retryStaleRead, unchangedSince } from "@/lib/sync/row-queue";

type GutAction = Extract<CoachAction, { kind: "log_gut" }>;
type GutToken = Extract<UndoToken, { kind: "log_gut" }>;
type Row = Record<string, unknown>;

/** The day's row as this phone knows it: `rev` null means no row exists anywhere yet. */
type Known = { id: string; rev: number | null; deleted: boolean; row: Row; pending?: OutboxOp; mirrored?: Row };

const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const isGutState = (value: unknown): value is GutState => GUT_STATES.some((state) => state === value);

async function known(h: AccountHandle, date: string): Promise<Known> {
  // A day the server keeps under an older id is updated there, not under the derived id.
  const derived = await gutRowId(h.userId, date);
  const rows = (await allRows(h, "gut_log")).filter((row) => row.local_date === date && typeof row.id === "string");
  const found = rows.find((row) => row.id !== derived) ?? rows[0];
  const id = typeof found?.id === "string" ? found.id : derived;
  const pending = latestQueued(await allOps(h), "gut_log", id);
  const mirrored = await getRow(h, "gut_log", id) as Row | undefined;
  if (pending) {
    // A queued op is what the row will be: its payload (create or update) over the mirror.
    const row = pending.kind === "create" || pending.kind === "update"
      ? { ...mirrored, ...pending.payload } : { ...mirrored };
    return { id, rev: (pending.base_rev ?? 0) + 1, deleted: pending.kind === "delete", row, pending, mirrored };
  }
  if (mirrored && typeof mirrored.rev === "number") {
    return { id, rev: mirrored.rev, deleted: Boolean(mirrored.deleted_at), row: mirrored, mirrored };
  }
  return { id, rev: null, deleted: false, row: {}, mirrored };
}

const stateOf = (k: Known): GutState | null =>
  k.rev !== null && !k.deleted && isGutState(k.row.state) ? k.row.state : null;

/** Queue the next op toward `want`. True when another step follows (a restore, then the state). */
async function queueStep(
  h: AccountHandle, k: Known, date: string, want: GutState | null, tz: string, undo: boolean,
) {
  const at = new Date().toISOString();
  const op = { op_id: crypto.randomUUID(), entity: "gut_log" as const, entity_id: k.id, client_ts: at,
    ...(undo ? { undo: true as const } : {}) };
  const guard = unchangedSince("gut_log", k.id, k.pending, k.mirrored?.rev);
  if (k.rev !== null && k.deleted) {
    if (want === null) return false;
    await enqueueWithRow(h, { ...k.row, id: k.id, deleted_at: null, rev: k.rev + 1 },
      { ...op, kind: "restore", base_rev: k.rev, payload: {} }, Date.now(), guard);
    return true;
  }
  if (want === null) {
    if (k.rev === null) return false;
    await enqueueWithRow(h, { ...k.row, id: k.id, deleted_at: at, rev: k.rev + 1 },
      { ...op, kind: "delete", base_rev: k.rev, payload: {} }, Date.now(), guard);
    return false;
  }
  if (stateOf(k) === want) return false;
  const payload = { id: k.id, local_date: date, tz: typeof k.row.tz === "string" ? k.row.tz : tz,
    state: want, note: typeof k.row.note === "string" ? k.row.note : null };
  await enqueueWithRow(h, { ...payload, rev: (k.rev ?? 0) + 1 },
    { ...op, kind: k.rev === null ? "create" : "update", base_rev: k.rev, payload }, Date.now(), guard);
  return false;
}

/** Set the day's check-in to `want` (null removes it). Returns the state it replaced and the
 *  revision the day's row will be at once this write lands. */
async function setGut(h: AccountHandle, date: string, want: GutState | null, tz: string, undo = false) {
  const before = stateOf(await known(h, date));
  for (let step = 0; step < 2; step += 1) {
    if (!await retryStaleRead(async () => queueStep(h, await known(h, date), date, want, tz, undo))) break;
  }
  assertCurrent(h);
  updateDay(date, { gut: want ?? undefined });
  return { before, rev: (await known(h, date)).rev ?? 0 };
}

export async function applyLogGut(action: GutAction, ctx?: Pick<ApplyContext, "tz">): Promise<ApplyResult> {
  const { before, rev } = await setGut(accountHandle(), action.date, action.state, ctx?.tz ?? deviceZone());
  return { status: "applied",
    token: { kind: "log_gut", date: action.date, applied: action.state, previous: before, rev } };
}

/**
 * Puts back what the check-in replaced, only while the day's row is still at the revision the
 * check-in wrote: Good → Iffy → Good is the same state but a later choice, and a tap that lost a
 * conflict to another phone's check-in landed at a revision it never knew.
 */
export async function undoLogGut(token: GutToken): Promise<void> {
  const h = accountHandle();
  const k = await known(h, token.date);
  if (stateOf(k) !== token.applied || k.rev !== token.rev) {
    throw new Error("Your check-in has changed since, so Undo left it alone.");
  }
  await setGut(h, token.date, token.previous, deviceZone(), true);
}
