// Device account registry and read-only pending-work counter for sign-out notices (never deletes data).
import { openDB } from "idb";
import { ACCOUNT_KEY_PREFIX } from "./account";
import { listAccountKeys, safeLocalStorage } from "./account-storage";
import { accountDbName, META_STORE, OUTBOX_STORE } from "@/lib/sync/idb";
import { DEFERRED_KEY_PREFIX } from "@/lib/log/deferred-store";
import { PENDING_LOG_KEY } from "@/lib/log/pending";
import { PENDING_WEIGH_INS_KEY } from "@/lib/health/weigh-in-client";
import { PENDING_TARGET_REVISIONS_KEY } from "@/lib/targets/client";
import { ticksToSend, TICKS_ITEM } from "@/lib/shopping/offline/ticks-item";
import { TRAINING_SESSIONS_KEY } from "@/lib/training/storage-key";

export const DEVICE_ACCOUNTS_KEY = "smc:device:accounts";
type Registered = { userId: string; lastUsedAt: number };
type PendingWork = { ops: number; logRecords: number; targetRevisions: number; weighIns: number; workouts: number; drafts: number; scans: number; ticks: number };
const NONE: PendingWork = { ops: 0, logRecords: 0, targetRevisions: 0, weighIns: 0, workouts: 0, drafts: 0, scans: 0, ticks: 0 };
const listLength = (v: unknown) => (Array.isArray(v) ? v.length : 0);
/** One per workout, matching the "pending" state in training/sessions-client.ts: an unsent start or any queued change. */
const unsentWorkouts = (v: unknown) => (Array.isArray(v) ? v.filter((e) => e?.start || listLength(e?.queue) > 0).length : 0);

function readRegistry(): Registered[] {
  try {
    const parsed = JSON.parse(safeLocalStorage()?.getItem(DEVICE_ACCOUNTS_KEY) ?? "[]") as unknown;
    return Array.isArray(parsed) ? parsed.filter((r): r is Registered => typeof r?.userId === "string" && typeof r?.lastUsedAt === "number") : [];
  } catch { return []; }
}

export function touchAccount(userId: string, now: number = Date.now()): void {
  try { safeLocalStorage()?.setItem(DEVICE_ACCOUNTS_KEY, JSON.stringify([...readRegistry().filter((r) => r.userId !== userId), { userId, lastUsedAt: now }])); }
  catch { /* ignore */ }
}

function storageWork(userId: string): Pick<PendingWork, "drafts" | "scans" | "ticks"> {
  const prefix = `${ACCOUNT_KEY_PREFIX}${userId}:`;
  const keys = listAccountKeys(userId).map((k) => k.slice(prefix.length));
  let scans = 0;
  try { scans = listLength(JSON.parse(safeLocalStorage()?.getItem(`${prefix}pending_scans`) ?? "[]")); }
  catch { scans = keys.includes("pending_scans") ? 1 : 0; }
  return { drafts: keys.filter((k) => k.startsWith("draft:")).length, scans, ticks: ticksToSend(safeLocalStorage()?.getItem(`${prefix}${TICKS_ITEM}`)) };
}

/** Checks `indexedDB.databases()` before opening so we never create an empty DB for a missing account. */
export async function pendingWork(userId: string): Promise<PendingWork | "unknown"> {
  const storage = storageWork(userId);
  try {
    if (typeof indexedDB.databases !== "function") return "unknown";
    if (!(await indexedDB.databases()).some((d) => d.name === accountDbName(userId))) return { ...NONE, ...storage };
    const db = await openDB(accountDbName(userId));
    try {
      if (!db.objectStoreNames.contains(OUTBOX_STORE) || !db.objectStoreNames.contains(META_STORE)) return "unknown";
      const ops = await db.count(OUTBOX_STORE);
      const [log, weighIns, targets, training] = await Promise.all(
        [PENDING_LOG_KEY, PENDING_WEIGH_INS_KEY, PENDING_TARGET_REVISIONS_KEY, TRAINING_SESSIONS_KEY].map((k) => db.get(META_STORE, k)));
      const picks = await db.getAll(META_STORE, IDBKeyRange.bound(DEFERRED_KEY_PREFIX, `${DEFERRED_KEY_PREFIX}\uffff`));
      const deferred = picks.filter((r) => r && !r.refused).length; // a refused pick needs an answer, it never sends by itself
      return { ops, logRecords: listLength(log) + deferred, weighIns: listLength(weighIns), targetRevisions: listLength(targets),
        workouts: unsentWorkouts(training), ...storage };
    } finally { db.close(); }
  } catch { return "unknown"; }
}

export const hasPendingWork = (work: PendingWork | "unknown"): boolean => work === "unknown" || Object.values(work).some((n) => n > 0);
export const pendingTotal = (work: PendingWork | "unknown"): number | null => (work === "unknown" ? null : Object.values(work).reduce((a, b) => a + b, 0));
