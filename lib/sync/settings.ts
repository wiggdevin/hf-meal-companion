/** Atomic IndexedDB transactions for `user_settings` (state algebra lives in `./settings-intents.ts`). */
import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import { loadStore, saveStoreFor } from "@/lib/store";
import { META_STORE, OUTBOX_SEQ_KEY, OUTBOX_STORE, getMeta, getRow, mutateRowWithOp, openAccountDb, outboxRow, type OutboxOp } from "./idb";
import { BASELINE_KEY, HELD_INTENTS_KEY, SETTINGS_ENTITY, USER_SETTINGS_KEY, confirmedWrite, diffIntents, inFlight, isFilled,
  looseRecovery, nextState, normalizeBaseline, opKind, pendingRev, pendingSettingsOps, payloadOf, settledGeneration, settingsMirror,
  unconfirmedWrite, upgradeIntents, withFrozenIntents, type SettingsBaseline, type SettingsGeneration, type SettingsOp,
  type SettingsRow, type SettingsSettlement } from "./settings-intents";
import type { SyncOp } from "./types";

const ENTITY = SETTINGS_ENTITY;
export const PARK_MS = 365 * 24 * 60 * 60 * 1000;
export type { SettingsBaseline, SettingsIntent, SettingsRow, SettingsSettlement, SettingsOp } from "./settings-intents";
export { USER_SETTINGS_KEY, pendingSettingsOps } from "./settings-intents";
export type SettingsSend = { op: OutboxOp | null; parked: number };

const unconfirmedBaseline = (stored: SettingsBaseline | null) => stored === null || stored.rev === null;
class NothingToFill extends Error {}

async function openSettingsTx(h: AccountHandle, stores: string[]) {
  const db = await openAccountDb(h);
  const tx = db.transaction(stores, "readwrite");
  const meta = tx.objectStore(META_STORE);
  const outbox = tx.objectStore(OUTBOX_STORE);
  const read = pendingSettingsOps((await outbox.getAll()) as OutboxOp[]);
  const stored = normalizeBaseline(await meta.get(BASELINE_KEY), read);
  assertCurrent(h);
  return { tx, meta, outbox, stored, read };
}

async function upgradeInTx(meta: { get(k: string): Promise<unknown>; put(v: unknown, k: string): Promise<unknown> }, outbox: { put(v: OutboxOp): Promise<unknown> }, stored: SettingsBaseline | null, read: SettingsOp[]) {
  const { queued, held } = withFrozenIntents(stored, read);
  for (const op of queued) if (!read.includes(op)) await outbox.put(op);
  if (held.length > 0) {
    const before = await meta.get(HELD_INTENTS_KEY);
    await meta.put([...(Array.isArray(before) ? before : []), ...held.map((i) => ({ ...i, heldAt: new Date().toISOString() }))], HELD_INTENTS_KEY);
    // The changes behind it were compared with the payload that is cut now, so they are saved as they were read.
    await meta.put(stored, BASELINE_KEY);
    console.warn(`sync: held ${held.length} settings change(s) an older build queued: ${held.map((i) => i.key).join(", ")}`);
  }
  return queued;
}

export const readSettingsBaseline = async (h: AccountHandle) => normalizeBaseline(await getMeta(h, BASELINE_KEY));
export const resolvedTimeZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } };

export async function mutateSettingsRow<T>(
  h: AccountHandle, mutate: (current: SettingsRow) => { row: SettingsRow; op: SyncOp; result: T },
  now: number = Date.now(), fill: readonly string[] = [],
): Promise<T> {
  return mutateRowWithOp(h, ENTITY, USER_SETTINGS_KEY, (current, reads) => {
    const mirror = (current ?? {}) as SettingsRow;
    const { op: writer, result } = mutate(mirror);
    const read = pendingSettingsOps(reads.ops), stored = normalizeBaseline(reads.meta.get(BASELINE_KEY), read);
    const { queued } = withFrozenIntents(stored, read);
    const unconfirmed = stored === null && queued.some((op) => op.base_rev !== null);
    if (fill.length > 0 && (unconfirmed || fill.some((k) => isFilled(mirror[k])))) throw new NothingToFill();
    const w = unconfirmed ? unconfirmedWrite(queued, writer, result) : confirmedWrite(mirror, stored, queued, writer, result, fill);
    return { row: w.row, op: w.op, result: w.result, retire: w.retire, meta: w.meta };
  }, now);
}

export async function captureTimeZone(h: AccountHandle, zone: string = resolvedTimeZone(), now: number = Date.now()): Promise<boolean> {
  const stored = (await getRow(h, ENTITY, USER_SETTINGS_KEY))?.time_zone;
  if (typeof stored === "string" && stored.trim() !== "") return false;
  const filled = await mutateSettingsRow(h, (row) => {
    const rev = typeof row.rev === "number" ? row.rev : null;
    return {
      row: { ...row, time_zone: zone },
      op: { op_id: crypto.randomUUID(), entity: ENTITY, entity_id: USER_SETTINGS_KEY, kind: opKind(rev), base_rev: rev, payload: { time_zone: zone }, client_ts: new Date(now).toISOString() },
      result: true,
    };
  }, now, ["time_zone"]).catch((e: unknown) => { if (e instanceof NothingToFill) return false; throw e; });
  if (!filled) return false;
  const saved = (await getRow(h, ENTITY, USER_SETTINGS_KEY))?.time_zone;
  const store = loadStore();
  saveStoreFor(h, { ...store, settings: { ...store.settings, timeZone: typeof saved === "string" ? saved : zone } }, { silent: true });
  return true;
}

export async function selectAndFreezeSettings(h: AccountHandle, at: number): Promise<SettingsSend> {
  const { tx, meta, outbox, stored, read } = await openSettingsTx(h, [META_STORE, OUTBOX_STORE]);
  const queued = await upgradeInTx(meta, outbox, stored, read);
  if (queued.length === 0) { await tx.done; return { op: null, parked: 0 }; }
  if (unconfirmedBaseline(stored)) {
    for (const op of queued) await outbox.put({ ...op, next_attempt_at: at + PARK_MS });
    console.warn(`sync: holding ${queued.length} user_settings op(s) until the server row is known`);
    await tx.done;
    return { op: null, parked: queued.length };
  }
  const baseline = stored!;
  if (baseline.sent !== null) {
    const selected = queued.find((p) => p.op_id === baseline.sent) ?? queued[0];
    await tx.done;
    return { op: selected.next_attempt_at <= at ? selected : null, parked: 0 };
  }
  const sent = queued[0];
  if (sent.next_attempt_at > at) { await tx.done; return { op: null, parked: 0 }; }
  const generation = sent.generation ?? baseline.generation + 1;
  const frozen: OutboxOp = { ...sent, generation, intents: upgradeIntents(baseline.row, sent.intents ?? diffIntents(baseline.row, sent.payload)) };
  await outbox.put(frozen);
  await meta.put({ ...baseline, generation: Math.max(baseline.generation, generation), intents: [], sent: sent.op_id }, BASELINE_KEY);
  await tx.done;
  return { op: frozen, parked: 0 };
}

export async function settingsAwaitingBaseline(h: AccountHandle, ops?: readonly OutboxOp[]): Promise<boolean> {
  if (ops !== undefined && pendingSettingsOps(ops).length === 0) return false;
  return unconfirmedBaseline(await readSettingsBaseline(h));
}

export async function settleUserSettings(h: AccountHandle, op: OutboxOp | null, settlement: SettingsSettlement, now: number = Date.now()): Promise<void> {
  const { tx, meta, outbox, stored, read } = await openSettingsTx(h, [ENTITY, OUTBOX_STORE, META_STORE]);
  const queued = await upgradeInTx(meta, outbox, stored, read);
  const settled = settledGeneration(stored, op, queued);
  if (op !== null && settled === null) { await tx.done; return; }
  const state = nextState(stored, settled, settlement, queued);
  if (stored === null && settled === null && state.rev === null && state.intents.length === 0) { await tx.done; return; }
  if (settled) await outbox.delete(settled.op_id);
  const frozen = inFlight(state, queued);
  const waiting = queued.filter((p) => p !== settled && p !== frozen);
  for (const p of waiting) await outbox.delete(p.op_id);
  const generation = Math.max(stored?.generation ?? 0, settled?.generation ?? 0) + 1;
  if (state.intents.length > 0) {
    const baseRev = pendingRev(state, frozen);
    let carrier: SettingsOp | undefined = waiting[0] ?? settled ?? undefined;
    if (!carrier) {
      const seq = (((await meta.get(OUTBOX_SEQ_KEY)) as number | undefined) ?? 0) + 1;
      await meta.put(seq, OUTBOX_SEQ_KEY);
      carrier = outboxRow(h, { op_id: crypto.randomUUID(), entity: ENTITY, entity_id: USER_SETTINGS_KEY, kind: opKind(baseRev), base_rev: baseRev, payload: {}, client_ts: new Date(now).toISOString() }, seq, now);
    }
    const nextOp: SyncOp & SettingsGeneration = {
      op_id: carrier.op_id, entity: ENTITY, entity_id: USER_SETTINGS_KEY, kind: opKind(baseRev), base_rev: baseRev,
      payload: payloadOf(state.row, frozen?.intents ?? [], state.intents), client_ts: carrier.client_ts, intents: state.intents, generation,
    };
    await outbox.put(outboxRow(h, nextOp, carrier.seq, now));
  }
  await meta.put({ ...state, generation }, BASELINE_KEY);
  await tx.objectStore(ENTITY).put(settingsMirror(state, frozen), USER_SETTINGS_KEY);
  await tx.done;
}

export const applyPulledUserSettings = (h: AccountHandle, row: SettingsRow, rev: number) =>
  settleUserSettings(h, null, { status: "pull", row, rev });

export async function clearPulledUserSettings(h: AccountHandle): Promise<void> {
  const { tx, outbox, read } = await openSettingsTx(h, [ENTITY, OUTBOX_STORE, META_STORE]);
  await tx.objectStore(ENTITY).delete(USER_SETTINGS_KEY);
  await tx.objectStore(META_STORE).delete(BASELINE_KEY);
  for (const op of read) await outbox.delete(op.op_id);
  await tx.done;
}

export async function establishEmptySettingsBaseline(h: AccountHandle, now: number = Date.now()): Promise<boolean> {
  const { tx, meta, outbox, stored, read: queued } = await openSettingsTx(h, [ENTITY, OUTBOX_STORE, META_STORE]);
  if (queued.length === 0 || !unconfirmedBaseline(stored)) { await tx.done; return false; }
  const generation = (stored?.generation ?? 0) + 1;
  const state: SettingsBaseline = { row: {}, rev: 0, generation, sent: null, intents: looseRecovery({}, queued) };
  const baseRev = pendingRev(state, null);
  const carrier = queued[0];
  const op: SyncOp & SettingsGeneration = {
    op_id: carrier.op_id, entity: ENTITY, entity_id: USER_SETTINGS_KEY, kind: opKind(baseRev),
    base_rev: baseRev, payload: payloadOf(state.row, [], state.intents), client_ts: carrier.client_ts, intents: state.intents, generation,
  };
  for (const stale of queued.slice(1)) await outbox.delete(stale.op_id);
  await outbox.put(outboxRow(h, op, carrier.seq, now));
  await meta.put(state, BASELINE_KEY);
  await tx.objectStore(ENTITY).put(settingsMirror(state, null), USER_SETTINGS_KEY);
  await tx.done;
  return true;
}
