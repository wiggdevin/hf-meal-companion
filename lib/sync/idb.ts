/** Per-account IndexedDB store (`smc-u-<userId>`). Checks `AccountHandle` before writes and after reads. */
import { openDB, type IDBPDatabase, type IDBPTransaction } from "idb";
import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import { encodeKey } from "./keys";
import { ENTITIES, type Entity, type SyncOp } from "./types";
export type { AccountHandle };
export const LEGACY_DB_NAME = "smc";
export const ACCOUNT_DB_PREFIX = "smc-u-";
export const DB_VERSION = 1;
export const OUTBOX_STORE = "outbox";
export const META_STORE = "meta";
export const CATALOG_STORE = "catalog_revisions";
export const CURSOR_KEY = "cursor";
export const OUTBOX_SEQ_KEY = "outbox_seq";
export const MEAL_SNAPSHOT_KEY = "meal_snapshot_v2";
export const MEAL_SNAPSHOT_EPOCH_KEY = "meal_snapshot_epoch";
export const SNAPSHOT_INPUTS: ReadonlySet<string> = new Set([
  "log_entries", "user_settings", "user_food_prefs", "user_foods", "food_membership",]);
const [LAST_SYNC_KEY, TARGETS_READ_KEY, LAST_ERROR_KEY] = ["last_sync_at", "targets_read_at", "last_error"] as const;
export const accountDbName = (userId: string) => `${ACCOUNT_DB_PREFIX}${userId}`;
export type OwnedOp = SyncOp & { user_id: string };
export type OutboxOp = OwnedOp & {
  seq: number; attempts: number; error_attempts: number; queued_at: string; next_attempt_at: number;
  intents?: { key: string; value: unknown; sub?: string[]; delta?: { add: string[]; remove: string[] } }[];
  generation?: number; note_base?: string | null; base_fields?: Record<string, unknown>;
  field_stamps?: Record<string, string>; parked_build?: string | null;
  exact_rev?: true; undo?: true; after?: string; added?: number;
};
export type QueuedSyncOp = SyncOp & Pick<
  OutboxOp, "note_base" | "base_fields" | "field_stamps" | "exact_rev" | "undo" | "after" | "added"
>;
export type QueuePrecondition = (reads: { ops: OutboxOp[]; current: Record<string, unknown> | undefined }) => void;
export type RowWrite<T> = {
  row: Record<string, unknown>; op: SyncOp; result: T;
  retire?: readonly string[]; meta?: readonly { key: string; value: unknown }[];
};
export type RowReads = { ops: OutboxOp[]; meta: ReadonlyMap<string, unknown> };
const DEVICE_ONLY_KEYS: ReadonlyArray<keyof OutboxOp> = [
  "seq", "attempts", "error_attempts", "queued_at", "next_attempt_at", "intents", "generation",
  "note_base", "base_fields", "field_stamps", "parked_build", "exact_rev", "undo", "after", "added",];
export function upgradeStores(db: IDBPDatabase): void {
  const has = (name: string) => db.objectStoreNames.contains(name);
  for (const entity of ENTITIES) if (!has(entity)) db.createObjectStore(entity);
  if (!has(OUTBOX_STORE)) db.createObjectStore(OUTBOX_STORE, { keyPath: "op_id" }).createIndex("by_seq", "seq", { unique: true });
  if (!has(META_STORE)) db.createObjectStore(META_STORE);
  if (!has(CATALOG_STORE)) db.createObjectStore(CATALOG_STORE, { keyPath: "revision_id" }).createIndex("by_cached_at", "cached_at");
}
const dbs = new Map<string, Promise<IDBPDatabase>>();
/** Rejected opens are evicted so one failure does not wedge sync for the session. */
export async function openAccountDb(h: AccountHandle): Promise<IDBPDatabase> {
  assertCurrent(h);
  let p = dbs.get(h.userId);
  if (!p) {
    p = openDB(accountDbName(h.userId), DB_VERSION, { upgrade: upgradeStores }).catch((e: unknown) => { dbs.delete(h.userId); throw e; });
    dbs.set(h.userId, p);
  }
  const db = await p; assertCurrent(h); return db;
}
export async function closeAccountDb(userId: string): Promise<void> {
  const p = dbs.get(userId);
  if (!p) return;
  dbs.delete(userId); (await p.catch(() => null))?.close();
}
export async function settleAccountDb(userId: string, opts: { close?: boolean } = {}): Promise<void> {
  const p = dbs.get(userId);
  if (!p) return;
  const db = await p.catch(() => null);
  if (!db) { dbs.delete(userId); return; }
  const names = [...db.objectStoreNames];
  if (names.length) await db.transaction(names, "readwrite").done;
  if (opts.close) { dbs.delete(userId); db.close(); }
}
export const closeAllAccountDbs = () => Promise.all([...dbs.keys()].map(closeAccountDb)).then(() => undefined);
async function write(h: AccountHandle, fn: (db: IDBPDatabase) => Promise<unknown>): Promise<void> {
  const db = await openAccountDb(h); assertCurrent(h); await fn(db);
}
async function read<T>(h: AccountHandle, fn: (db: IDBPDatabase) => Promise<unknown>): Promise<T> {
  const value = await fn(await openAccountDb(h)); assertCurrent(h); return value as T;
}
export async function abortQuietly(tx: { abort(): void }, done: Promise<void>): Promise<void> {
  try { tx.abort(); } catch { /* already finished */ }
  await done.catch(() => undefined);
}
async function runTx<T, M extends IDBTransactionMode>(h: AccountHandle, stores: string | string[], mode: M,
  fn: (tx: IDBPTransaction<unknown, string[], M>) => Promise<T>, guardBefore = false): Promise<T> { const db = await openAccountDb(h);
  if (guardBefore) assertCurrent(h);
  const tx = db.transaction(stores, mode) as IDBPTransaction<unknown, string[], M>;
  const done = tx.done;
  try { const result = await fn(tx); await done; return result; }
  catch (error) { await abortQuietly(tx, done); throw error; }
}
const finiteNum = (v: unknown) => { const n = Number(v ?? 0); return Number.isFinite(n) ? n : 0; };
const inputWrites = new Map<string, number>();
export const snapshotInputWrites = (userId: string) => inputWrites.get(userId) ?? 0;
const bump = (userId: string) => inputWrites.set(userId, snapshotInputWrites(userId) + 1);
const inputChannel: BroadcastChannel | null = (() => {
  try { return typeof BroadcastChannel === "function" ? new BroadcastChannel("meal-snapshot-inputs") : null; }
  catch { return null; }
})();
if (inputChannel) {
  inputChannel.onmessage = (event: MessageEvent) => {
    const userId = (event.data as { userId?: unknown } | null)?.userId;
    if (typeof userId === "string") bump(userId);
  };
  (inputChannel as unknown as { unref?: () => void }).unref?.();
}
const noteSnapshotInputWrite = (h: AccountHandle) => {
  bump(h.userId);
  try { inputChannel?.postMessage({ userId: h.userId }); } catch { /* closed channel */ }
};
export const receiveSnapshotInputWriteForTests = (userId: string) => { bump(userId); };
// Coalesced a macrotask later so commit writes do not block behind a META tx.
const pendingForget = new Map<string, ReturnType<typeof setTimeout>>();
export async function settleSnapshotForget(h: AccountHandle): Promise<void> {
  const timer = pendingForget.get(h.userId);
  if (timer === undefined) return;
  clearTimeout(timer); pendingForget.delete(h.userId);
  await forgetMealSnapshot(h, false).catch(() => undefined);
}
export function entityWritten(h: AccountHandle, entity: string): void {
  if (!SNAPSHOT_INPUTS.has(entity)) return;
  noteSnapshotInputWrite(h);
  if (pendingForget.has(h.userId)) return;
  pendingForget.set(h.userId, setTimeout(() => {
    pendingForget.delete(h.userId); void forgetMealSnapshot(h, false).catch(() => undefined);
  }, 0));
}
async function writeEntity(h: AccountHandle, entity: Entity,
  fn: (store: { put(v: unknown, k: string): Promise<unknown>; delete(k: string): Promise<unknown> }) => Promise<unknown>): Promise<void> {
  await runTx(h, entity, "readwrite", (tx) => fn(tx.objectStore(entity) as never), true);
  entityWritten(h, entity);
}
export async function forgetMealSnapshot(h: AccountHandle, count = true): Promise<void> {
  if (count) noteSnapshotInputWrite(h);
  await runTx(h, META_STORE, "readwrite", async (tx) => {
    const meta = tx.objectStore(META_STORE);
    await meta.put(finiteNum(await meta.get(MEAL_SNAPSHOT_EPOCH_KEY)) + 1, MEAL_SNAPSHOT_EPOCH_KEY);
    await meta.delete(MEAL_SNAPSHOT_KEY);
  }, true);
}
export const mealSnapshotEpoch = async (h: AccountHandle): Promise<number> =>
  finiteNum(await read<unknown>(h, (db) => db.get(META_STORE, MEAL_SNAPSHOT_EPOCH_KEY)));
export const putMealSnapshotIfCurrent = (h: AccountHandle, value: unknown, epoch: number): Promise<boolean> =>
  runTx(h, META_STORE, "readwrite", async (tx) => {
    const meta = tx.objectStore(META_STORE);
    if (Number((await meta.get(MEAL_SNAPSHOT_EPOCH_KEY)) ?? 0) !== epoch) return false;
    await meta.put(value, MEAL_SNAPSHOT_KEY); return true;
  }, true);
export const putRow = (h: AccountHandle, entity: Entity, key: string, row: Record<string, unknown>) =>
  writeEntity(h, entity, (s) => s.put(row, key));
export const getRow = (h: AccountHandle, entity: Entity, key: string) =>
  read<Record<string, unknown> | undefined>(h, (db) => db.get(entity, key));
export const deleteRow = (h: AccountHandle, entity: Entity, key: string) => writeEntity(h, entity, (s) => s.delete(key));
export const allRows = (h: AccountHandle, entity: Entity) => read<Record<string, unknown>[]>(h, (db) => db.getAll(entity));
export const getMeta = <T>(h: AccountHandle, key: string) => read<T | undefined>(h, (db) => db.get(META_STORE, key));
export const putMeta = (h: AccountHandle, key: string, value: unknown) => write(h, (db) => db.put(META_STORE, value, key));
export const deleteMeta = (h: AccountHandle, key: string) => write(h, (db) => db.delete(META_STORE, key));
export const outboxRow = (h: AccountHandle, op: QueuedSyncOp, seq: number, now: number): OutboxOp => ({
  ...op, user_id: h.userId, seq, attempts: 0, error_attempts: 0, queued_at: new Date(now).toISOString(), next_attempt_at: now,});
export function wireOp(op: OutboxOp): OwnedOp {
  const rest = { ...op } as Record<string, unknown>;
  for (const key of DEVICE_ONLY_KEYS) delete rest[key];
  return rest as OwnedOp;
}
const assertRowKey = (entity: Entity, row: Record<string, unknown>, key: string) => {
  const rowKey = encodeKey(entity, row);
  if (rowKey !== key) throw new TypeError(`${entity}: row key ${rowKey} does not match ${key}`);
};
const nextSeq = async (meta: { get(k: IDBValidKey): Promise<unknown>; put(v: unknown, k?: IDBValidKey): Promise<unknown> }) => {
  const seq = (((await meta.get(OUTBOX_SEQ_KEY)) as number | undefined) ?? 0) + 1;
  await meta.put(seq, OUTBOX_SEQ_KEY); return seq;
};
type Mirror = { entity: Entity; key: string; row: Record<string, unknown>; precondition?: QueuePrecondition } | null;
export const appendOp = (h: AccountHandle, op: QueuedSyncOp, now: number = Date.now()) => writeOp(h, op, null, now);
export async function appendOpWithRow(
  h: AccountHandle, row: Record<string, unknown>, op: QueuedSyncOp, now: number = Date.now(), precondition?: QueuePrecondition,
): Promise<OutboxOp> {assertRowKey(op.entity, row, op.entity_id);
  return writeOp(h, op, { entity: op.entity, key: op.entity_id, row, precondition }, now);
}
/** Repeat enqueue of the same `op_id` preserves original seq and retry backoff. */
async function writeOp(h: AccountHandle, op: QueuedSyncOp, mirror: Mirror, now: number): Promise<OutboxOp> {
  const row = await runTx(h, mirror ? [mirror.entity, OUTBOX_STORE, META_STORE] : [OUTBOX_STORE, META_STORE], "readwrite", async (tx) => {
    const [outbox, meta] = [tx.objectStore(OUTBOX_STORE), tx.objectStore(META_STORE)];
    const existing = (await outbox.get(op.op_id)) as OutboxOp | undefined;
    assertCurrent(h);
    const seq = existing ? existing.seq : await nextSeq(meta);
    if (mirror?.precondition) {
      mirror.precondition({ops: (await outbox.getAll()) as OutboxOp[],
        current: (await tx.objectStore(mirror.entity).get(mirror.key)) as Record<string, unknown> | undefined,});
    }
    if (mirror) await tx.objectStore(mirror.entity).put(mirror.row, mirror.key);
    const fresh = outboxRow(h, op, seq, now);
    const saved: OutboxOp = existing ? { ...fresh, attempts: existing.attempts, error_attempts: existing.error_attempts,
          next_attempt_at: existing.next_attempt_at, queued_at: existing.queued_at } : fresh;
    await outbox.put(saved); return saved;
  });
  entityWritten(h, op.entity); return row;
}
/** Atomic read-modify-write over [entity, outbox, meta]; `mutate` must only read from `reads`. */
export async function mutateRowWithOp<T>(h: AccountHandle, entity: Entity, key: string,
  mutate: (current: Record<string, unknown> | undefined, reads: RowReads) => RowWrite<T> | Promise<RowWrite<T>>, now: number = Date.now(),
): Promise<T> {
  const result = await runTx(h, [entity, OUTBOX_STORE, META_STORE], "readwrite", async (tx) => {
    const [outbox, metaStore] = [tx.objectStore(OUTBOX_STORE), tx.objectStore(META_STORE)];
    const [current, ops, metaKeys, metaValues] = await Promise.all([
      tx.objectStore(entity).get(key) as Promise<Record<string, unknown> | undefined>,
      outbox.getAll() as Promise<OutboxOp[]>, metaStore.getAllKeys(), metaStore.getAll(),]);
    const meta = new Map(metaKeys.map((k, i) => [String(k), metaValues[i] as unknown]));
    const { row, op, result: res, retire, meta: metaWrites } = await mutate(current, { ops, meta });
    assertCurrent(h);
    if (op.entity !== entity) throw new TypeError(`${entity}: op entity ${op.entity} does not match ${entity}`);
    if (op.entity_id !== key) throw new TypeError(`${op.entity}: op entity_id ${op.entity_id} does not match ${key}`);
    assertRowKey(op.entity, row, key);
    const seq = await nextSeq(metaStore);
    for (const id of retire ?? []) await outbox.delete(id);
    for (const w of metaWrites ?? []) await metaStore.put(w.value, w.key);
    await tx.objectStore(entity).put(row, key);
    await outbox.put(outboxRow(h, op, seq, now));
    return res;
  });
  entityWritten(h, entity); return result;
}
export const putOp = (h: AccountHandle, op: OutboxOp) => write(h, (db) => db.put(OUTBOX_STORE, op));
export const allOps = (h: AccountHandle) => read<OutboxOp[]>(h, (db) => db.getAllFromIndex(OUTBOX_STORE, "by_seq"));
export const deleteOp = (h: AccountHandle, opId: string) => write(h, (db) => db.delete(OUTBOX_STORE, opId));
export const countOps = (h: AccountHandle) => read<number>(h, (db) => db.count(OUTBOX_STORE));
// --- Narrow indexed/cursor outbox queries (avoids full `allOps()` materialization) ---
async function walkBySeq(h: AccountHandle, visit: (op: OutboxOp) => boolean | void,
  opts: { direction?: IDBCursorDirection; range?: IDBKeyRange } = {}): Promise<void> {await read<void>(h, async (db) => {
    const tx = db.transaction(OUTBOX_STORE, "readonly");
    let cursor = await tx.objectStore(OUTBOX_STORE).index("by_seq").openCursor(opts.range ?? null, opts.direction ?? "next");
    while (cursor && visit(cursor.value as OutboxOp) !== false) cursor = await cursor.continue();
    await tx.done;
  });
}
async function findBySeq(h: AccountHandle, match: (op: OutboxOp) => boolean, direction: IDBCursorDirection = "next",
): Promise<OutboxOp | undefined> {
  let found: OutboxOp | undefined;
  await walkBySeq(h, (op) => { if (match(op)) { found = op; return false; } }, { direction });
  return found;
}
export const hasPendingEntity = async (h: AccountHandle, entity: Entity, pred?: (op: OutboxOp) => boolean) =>
  (await findBySeq(h, (op) => op.entity === entity && (!pred || pred(op)))) !== undefined;
export const latestOpForEntity = (h: AccountHandle, entity: Entity, entityId: string) =>
  findBySeq(h, (op) => op.entity === entity && op.entity_id === entityId, "prev");
export async function pendingOnboardingCounts(h: AccountHandle): Promise<{ userSettings: number; foodMembership: number }> {
  let [userSettings, foodMembership] = [0, 0];
  await walkBySeq(h, (op) => {
    if (op.entity === "user_settings" && (op.kind === "create" || op.kind === "update")) userSettings += 1;
    else if (op.entity === "food_membership") foodMembership += 1;
  });
  return { userSettings, foodMembership };
}
export const outboxWatermark = (h: AccountHandle): Promise<{ count: number; lastSeq: number }> => read(h, async (db) => {
    const tx = db.transaction(OUTBOX_STORE, "readonly");
    const store = tx.objectStore(OUTBOX_STORE);
    const [count, cursor] = await Promise.all([store.count(), store.index("by_seq").openCursor(null, "prev")]);
    await tx.done;
    return { count, lastSeq: cursor ? (cursor.value as OutboxOp).seq : 0 };
  });
export const outboxOpIds = async (h: AccountHandle): Promise<Set<string>> =>
  new Set((await read<IDBValidKey[]>(h, (db) => db.getAllKeys(OUTBOX_STORE))).map(String));
export const hasDueOp = async (h: AccountHandle, at: number) => (await findBySeq(h, (op) => op.next_attempt_at <= at)) !== undefined;
export async function queuedEntityIds(h: AccountHandle, entity: Entity): Promise<Set<string>> {
  const ids = new Set<string>();
  await walkBySeq(h, (op) => { if (op.entity === entity) ids.add(op.entity_id); });
  return ids;
}
export async function opsAfter(h: AccountHandle, op: Pick<OutboxOp, "entity" | "entity_id" | "seq">): Promise<OutboxOp[]> {
  const out: OutboxOp[] = [];
  await walkBySeq(h, (next) => { if (next.entity === op.entity && next.entity_id === op.entity_id) out.push(next); },
    { range: IDBKeyRange.lowerBound(op.seq, true) });
  return out;
}
/** Make backing-off ops for `entity` immediately due at `at` inside one transaction. */
export const releaseEntityOps = (h: AccountHandle, entity: Entity, at: number): Promise<void> =>
  runTx(h, OUTBOX_STORE, "readwrite", async (tx) => {
    let cursor = await tx.objectStore(OUTBOX_STORE).openCursor();
    assertCurrent(h);
    while (cursor) {
      const op = cursor.value as OutboxOp;
      if (op.entity === entity && op.next_attempt_at > at) await cursor.update({ ...op, next_attempt_at: at });
      cursor = await cursor.continue();
    }
  });
export const getCursor = async (h: AccountHandle) => (await getMeta<number>(h, CURSOR_KEY)) ?? 0;
export const setCursor = (h: AccountHandle, seq: number) => putMeta(h, CURSOR_KEY, seq);
export const getLastSyncAt = async (h: AccountHandle) => (await getMeta<string>(h, LAST_SYNC_KEY)) ?? null;
export const setLastSyncAt = (h: AccountHandle, iso: string) => putMeta(h, LAST_SYNC_KEY, iso);
export const getTargetsReadAt = async (h: AccountHandle) => (await getMeta<string>(h, TARGETS_READ_KEY)) ?? null;
export const setTargetsReadAt = (h: AccountHandle, iso: string) => putMeta(h, TARGETS_READ_KEY, iso);
export const getLastError = async (h: AccountHandle) => (await getMeta<string>(h, LAST_ERROR_KEY)) ?? null;
export const setLastError = (h: AccountHandle, message: string | null) =>
  message === null ? deleteMeta(h, LAST_ERROR_KEY) : putMeta(h, LAST_ERROR_KEY, message);
