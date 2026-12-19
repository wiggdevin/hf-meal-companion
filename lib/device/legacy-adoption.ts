// One-time legacy `smc` adoption: copies only owner-proven rows/queues, holds ownerless outbox ops & blobs.
import { openDB, type IDBPDatabase } from "idb";
import { AccountChanged, assertCurrent, type AccountHandle } from "./account";
import { safeLocalStorage } from "./account-storage";
import { getMeta, getRow, LEGACY_DB_NAME, META_STORE, openAccountDb, OUTBOX_STORE, putMeta, putRow } from "@/lib/sync/idb";
import { ENTITIES } from "@/lib/sync/types";
import { withWeighInLock } from "@/lib/health/weigh-in-client";
import { serialize as withPendingRecordsLock } from "@/lib/log/pending";
import { withTargetQueueLock } from "@/lib/targets/client";

const LEGACY_PREFIX = "smc:legacy:";
const ADOPTED_PREFIX = "smc:device:legacy-adopted:";
export const RECOVERED_PREFIX = "smc:device:legacy-recovered:";
const EATEN_MARKER_PREFIX = "grandfathered_eaten:";
const DROPPED_CACHES = new Set(["smc:health_daily", "smc:expenditure", "smc:proposals", "meal-companion:food-refs", "meal-companion:onboardingInviteDismissedAt"]);

type Rec = Record<string, unknown>;
type Lock = <T>(work: () => Promise<T>) => Promise<T>;
const OWNED_QUEUES: readonly { key: string; owner: string; id: (r: Rec) => unknown; lock: Lock }[] = [
  { key: "pending_log_entries", owner: "userId", id: (r) => r.entryId, lock: withPendingRecordsLock },
  { key: "pending_weigh_ins", owner: "userId", id: (r) => (r.request as Rec | undefined)?.localDate, lock: withWeighInLock },
  { key: "pending_target_revisions", owner: "ownerId", id: (r) => r.requestId, lock: withTargetQueueLock },
];

export const HELD_LINE = (n: number): string => `${n} changes from before the update are held on this phone.`;
export const legacyOpRecoveredBy = (opId: string): string | null => { try { return safeLocalStorage()?.getItem(`${RECOVERED_PREFIX}${opId}`) ?? null; } catch { return null; } };
const adoptedOnThisPhone = (owner: unknown) => typeof owner === "string" && (() => { try { return safeLocalStorage()?.getItem(`${ADOPTED_PREFIX}${owner}`) === "1"; } catch { return false; } })();

/** Opens `smc` without creating or upgrading it; answers "unknown" if `indexedDB.databases` is unavailable. */
export async function openLegacy(): Promise<IDBPDatabase | null | "unknown"> {
  if (typeof indexedDB === "undefined" || typeof indexedDB.databases !== "function") return "unknown";
  let names: (string | undefined)[];
  try { names = (await indexedDB.databases()).map((d) => d.name); } catch { return "unknown"; }
  return names.includes(LEGACY_DB_NAME) ? openDB(LEGACY_DB_NAME) : null;
}

async function legacyMeta(db: IDBPDatabase): Promise<Map<string, unknown>> {
  if (!db.objectStoreNames.contains(META_STORE)) return new Map();
  const [keys, values] = await Promise.all([db.getAllKeys(META_STORE), db.getAll(META_STORE)]);
  return new Map(keys.map((k, i) => [String(k), values[i] as unknown]));
}

async function copyOwnedRows(h: AccountHandle, db: IDBPDatabase): Promise<number> {
  let copied = 0;
  for (const entity of ENTITIES) {
    if (!db.objectStoreNames.contains(entity)) continue;
    const [keys, rows] = await Promise.all([db.getAllKeys(entity), db.getAll(entity) as Promise<Rec[]>]);
    for (let i = 0; i < rows.length; i += 1) {
      if (rows[i]?.user_id !== h.userId || typeof keys[i] !== "string") continue;
      if ((await getRow(h, entity, keys[i] as string)) !== undefined) continue;
      await putRow(h, entity, keys[i] as string, rows[i]);
      copied += 1;
    }
  }
  return copied;
}

async function mergeOwned(h: AccountHandle, key: string, mine: Rec[], id: (r: Rec) => unknown): Promise<number> {
  const db = await openAccountDb(h);
  assertCurrent(h);
  const tx = db.transaction(META_STORE, "readwrite");
  const current = (await tx.store.get(key)) as unknown;
  const held = Array.isArray(current) ? (current as Rec[]) : [];
  const known = new Set(held.map(id));
  const fresh = mine.filter((r) => !known.has(id(r)));
  if (fresh.length > 0) await tx.store.put([...held, ...fresh], key);
  await tx.done;
  return fresh.length;
}

const isHeldKey = (key: string) =>
  key !== "smc:coach:return" && !key.startsWith("smc:coach:current:")
  && (key.startsWith("smc:draft:") || key === "smc:pending_scans" || key === "meal-companion:store:v1"
    || key.startsWith("smc:coach:") || key.startsWith("smc:coach-action:"));

function sweepLegacyStorage(): void {
  const store = safeLocalStorage();
  if (!store) return;
  const keys = Array.from({ length: store.length }, (_, i) => store.key(i)).filter((k): k is string => k !== null);
  for (const key of keys) {
    if (DROPPED_CACHES.has(key)) { store.removeItem(key); continue; }
    const target = `${LEGACY_PREFIX}${key}`;
    if (!isHeldKey(key) || store.getItem(target) !== null) continue;
    try { store.setItem(target, store.getItem(key) ?? ""); store.removeItem(key); } catch { /* leave untouched if full */ }
  }
}

async function adoptFromDb(h: AccountHandle, db: IDBPDatabase): Promise<{ copied: number; heldOps: number }> {
  const meta = await legacyMeta(db);
  let copied = 0;
  if (!adoptedOnThisPhone(h.userId)) {
    copied += await copyOwnedRows(h, db);
    const markerKey = `${EATEN_MARKER_PREFIX}${h.userId}`;
    if (meta.has(markerKey) && (await getMeta(h, markerKey)) === undefined) { await putMeta(h, markerKey, meta.get(markerKey)); copied += 1; }
  }
  for (const queue of OWNED_QUEUES) {
    const legacy = meta.get(queue.key);
    const mine = Array.isArray(legacy) ? (legacy as Rec[]).filter((r) => r?.[queue.owner] === h.userId) : [];
    if (mine.length > 0) copied += await queue.lock(() => mergeOwned(h, queue.key, mine, queue.id));
  }
  return { copied, heldOps: db.objectStoreNames.contains(OUTBOX_STORE) ? await db.count(OUTBOX_STORE) : 0 };
}

export async function adoptLegacyDevice(h: AccountHandle): Promise<{ copied: number; heldOps: number }> {
  try {
    assertCurrent(h);
    const db = await openLegacy();
    let result = { copied: 0, heldOps: 0 };
    if (db !== null && db !== "unknown") { try { result = await adoptFromDb(h, db); } finally { db.close(); } }
    assertCurrent(h);
    sweepLegacyStorage();
    if (db !== "unknown") { try { safeLocalStorage()?.setItem(`${ADOPTED_PREFIX}${h.userId}`, "1"); } catch { /* retry next boot */ } }
    return result;
  } catch (e) {
    if (e instanceof AccountChanged) return { copied: 0, heldOps: 0 };
    throw e;
  }
}

export async function legacyHeldCount(): Promise<number> {
  const db = await openLegacy();
  if (db === null || db === "unknown") return 0;
  try {
    const keys = db.objectStoreNames.contains(OUTBOX_STORE) ? await db.getAllKeys(OUTBOX_STORE) : [];
    const ops = keys.filter((k) => legacyOpRecoveredBy(String(k)) === null).length;
    let pending = 0;
    for (const [key, value] of await legacyMeta(db)) {
      if (!key.startsWith("pending_")) continue;
      const queue = OWNED_QUEUES.find((q) => q.key === key);
      const list = Array.isArray(value) ? (value as Rec[]) : value === undefined ? [] : [value as Rec];
      pending += queue ? list.filter((r) => !adoptedOnThisPhone(r?.[queue.owner])).length : list.length;
    }
    return ops + pending;
  } finally { db.close(); }
}
