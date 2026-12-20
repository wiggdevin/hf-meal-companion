"use client";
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
type Known = { id: string; rev: number | null; deleted: boolean; row: Row; pending?: OutboxOp; mirrored?: Row };
const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const stateOf = (k: Known): GutState | null => (k.rev !== null && !k.deleted && GUT_STATES.some((s) => s === k.row.state) ? (k.row.state as GutState) : null);

async function known(h: AccountHandle, date: string): Promise<Known> {
  // Reuse an older server row id for this date instead of creating a duplicate.
  const derived = await gutRowId(h.userId, date);
  const rows = (await allRows(h, "gut_log")).filter((r) => r.local_date === date && typeof r.id === "string");
  const found = rows.find((r) => r.id !== derived) ?? rows[0], id = typeof found?.id === "string" ? found.id : derived;
  const pending = latestQueued(await allOps(h), "gut_log", id), mirrored = await getRow(h, "gut_log", id) as Row | undefined;
  if (pending) {
    const row = pending.kind === "create" || pending.kind === "update" ? { ...mirrored, ...pending.payload } : { ...mirrored };
    return { id, rev: (pending.base_rev ?? 0) + 1, deleted: pending.kind === "delete", row, pending, mirrored };
  }
  return mirrored && typeof mirrored.rev === "number"
    ? { id, rev: mirrored.rev, deleted: Boolean(mirrored.deleted_at), row: mirrored, mirrored }
    : { id, rev: null, deleted: false, row: {}, mirrored };
}
async function queueStep(h: AccountHandle, k: Known, date: string, want: GutState | null, tz: string, undo: boolean) {
  const at = new Date().toISOString(), guard = unchangedSince("gut_log", k.id, k.pending, k.mirrored?.rev);
  const op = { op_id: crypto.randomUUID(), entity: "gut_log" as const, entity_id: k.id, client_ts: at, ...(undo ? { undo: true as const } : {}) };
  if (k.rev !== null && k.deleted) {
    if (want === null) return false;
    await enqueueWithRow(h, { ...k.row, id: k.id, deleted_at: null, rev: k.rev + 1 }, { ...op, kind: "restore", base_rev: k.rev, payload: {} }, Date.now(), guard);
    return true;
  }
  if (want === null) {
    if (k.rev !== null) await enqueueWithRow(h, { ...k.row, id: k.id, deleted_at: at, rev: k.rev + 1 }, { ...op, kind: "delete", base_rev: k.rev, payload: {} }, Date.now(), guard);
    return false;
  }
  if (stateOf(k) === want) return false;
  const payload = { id: k.id, local_date: date, tz: typeof k.row.tz === "string" ? k.row.tz : tz, state: want, note: typeof k.row.note === "string" ? k.row.note : null };
  await enqueueWithRow(h, { ...payload, rev: (k.rev ?? 0) + 1 }, { ...op, kind: k.rev === null ? "create" : "update", base_rev: k.rev, payload }, Date.now(), guard);
  return false;
}
async function setGut(h: AccountHandle, date: string, want: GutState | null, tz: string, undo = false) {
  const before = stateOf(await known(h, date));
  for (let step = 0; step < 2; step += 1) {
    if (!await retryStaleRead(async () => queueStep(h, await known(h, date), date, want, tz, undo))) break;
  }
  assertCurrent(h); updateDay(date, { gut: want ?? undefined });
  return { before, rev: (await known(h, date)).rev ?? 0 };
}
export async function applyLogGut(action: GutAction, ctx?: Pick<ApplyContext, "tz">): Promise<ApplyResult> {
  const { before, rev } = await setGut(accountHandle(), action.date, action.state, ctx?.tz ?? deviceZone());
  return { status: "applied", token: { kind: "log_gut", date: action.date, applied: action.state, previous: before, rev } };
}
export async function undoLogGut(token: GutToken): Promise<void> {
  const h = accountHandle(), k = await known(h, token.date);
  if (stateOf(k) !== token.applied || k.rev !== token.rev) throw new Error("Your check-in has changed since, so Undo left it alone.");
  await setGut(h, token.date, token.previous, deviceZone(), true);
}
