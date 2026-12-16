/**
 * Multi-tab coordination and lock serialization for training sessions (JADOS 05a).
 *
 * Keeps a per-tab identity separate from the device id and account handle:
 * - Uses `navigator.locks` when available.
 * - Falls back to a `localStorage` lease lock with confirm-settle delay + `BroadcastChannel`/
 *   `storage` wakeup when Web Locks are unavailable, so two tabs on one phone cannot interleave
 *   read-modify-writes.
 * - Stores per-account tab activity under `smc:u:<userId>:training-tab-ledger` (cleared on account
 *   erasure by `lib/device/erase.ts`) and device-level keys under `smc:device:*` so conflict,
 *   active-session, and ended notices distinguish "another tab on this device" from "your other device".
 *
 * Pure client utility: imports none of schema/session/sessions-client/local-entries so it never
 * duplicates the on-demand training bundle.
 */

const CHANNEL_NAME = "smc:device:training-tabs";
const DEVICE_ID_KEY = "smc:device:training-device-id";
const LOCK_PREFIX = "smc:device:training-lock:";
const LEDGER_SUFFIX = ":training-tab-ledger";
const DEFAULT_TTL_MS = 5_000;
const DEFAULT_MAX_WAIT_MS = 10_000;
const DEFAULT_CONFIRM_MS = 15;
const LEDGER_TTL_MS = 10 * 60_000;
const MAX_LEDGER_ENTRIES = 24;

export type TabAction = "start" | "write" | "end";

export type TabActivity = {
  userId: string;
  sessionId: string;
  action: TabAction;
  deviceId: string;
  tabId: string;
  at: number;
  nonce: string;
};

type LockRecord = {
  owner: string;
  tabId: string;
  expiresAt: number;
};

type ChannelPayload =
  | { kind: "lock_released"; name: string; owner: string }
  | { kind: "activity"; activity: TabActivity };

function randomId(): string {
  try {
    return crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  } catch {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }
}

const THIS_TAB_ID = randomId();
const fallbackDeviceId = randomId();

/** Account-scoped storage key for this account's cross-tab training activity ledger. */
export function tabLedgerKey(userId: string): string {
  return `smc:u:${userId}${LEDGER_SUFFIX}`;
}

/** Device-level storage key for a training cross-tab lease lock. */
export function tabLockKey(lockName: string): string {
  return `${LOCK_PREFIX}${lockName}`;
}

/** Unique id for this browser tab/window, separate from account handle and device id. */
export function currentTabId(): string {
  return THIS_TAB_ID;
}

/** Creates a distinct tab id (used when a test or store instance needs an explicit tab identity). */
export function createTabId(): string {
  return randomId();
}

function safeStorage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

/** Reads an already-persisted device id without mutating localStorage (safe on read-only paths). */
function readDeviceId(): string | null {
  const storage = safeStorage();
  if (!storage) return fallbackDeviceId;
  try {
    const existing = storage.getItem(DEVICE_ID_KEY);
    return existing && existing.length >= 6 && existing.length <= 40 ? existing : null;
  } catch {
    return fallbackDeviceId;
  }
}

/** Stable per-browser-origin device id stored in localStorage (created lazily on write). */
export function currentDeviceId(): string {
  const storage = safeStorage();
  if (!storage) return fallbackDeviceId;
  try {
    const existing = storage.getItem(DEVICE_ID_KEY);
    if (existing && existing.length >= 6 && existing.length <= 40) return existing;
    const created = randomId();
    storage.setItem(DEVICE_ID_KEY, created);
    return created;
  } catch {
    return fallbackDeviceId;
  }
}

/** Compact `op.device` tag carrying both device and tab identity (<= 100 chars). */
export function deviceTagForTab(tabId: string = THIS_TAB_ID): string {
  return `tab:${currentDeviceId()}:${tabId}`;
}

/** True when `deviceTag` came from a different tab on this same device. */
export function isAnotherTabTag(deviceTag: string | undefined, myTabId: string = THIS_TAB_ID): boolean {
  if (!deviceTag || !deviceTag.startsWith("tab:")) return false;
  const parts = deviceTag.split(":");
  if (parts.length !== 3) return false;
  const [, deviceId, tabId] = parts;
  const myDevice = readDeviceId();
  return myDevice !== null && deviceId === myDevice && tabId !== myTabId;
}

function openChannel(): BroadcastChannel | null {
  try {
    return typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL_NAME);
  } catch {
    return null;
  }
}

function postChannel(payload: ChannelPayload): void {
  const ch = openChannel();
  if (!ch) return;
  try {
    ch.postMessage(payload);
  } catch {
    /* best effort */
  }
  try {
    ch.close();
  } catch {
    /* best effort */
  }
}

const inProcessReleaseWaiters = new Map<string, Set<() => void>>();

function notifyRelease(name: string, owner: string): void {
  postChannel({ kind: "lock_released", name, owner });
  const waiters = inProcessReleaseWaiters.get(name);
  if (waiters) {
    for (const wake of [...waiters]) wake();
  }
}

const localChains = new Map<string, Promise<unknown>>();

function withLocalChain<T>(key: string, work: () => Promise<T>): Promise<T> {
  const prev = localChains.get(key) ?? Promise.resolve();
  const next = prev.then(work, work);
  const settled = next.then(() => undefined, () => undefined);
  localChains.set(key, settled);
  void settled.finally(() => {
    if (localChains.get(key) === settled) localChains.delete(key);
  });
  return next;
}

function readLock(storage: Storage, key: string): LockRecord | null {
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LockRecord>;
    if (typeof parsed.owner !== "string" || typeof parsed.expiresAt !== "number") return null;
    return { owner: parsed.owner, tabId: typeof parsed.tabId === "string" ? parsed.tabId : "", expiresAt: parsed.expiresAt };
  } catch {
    return null;
  }
}

function waitForRelease(lockName: string, lockKey: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      inProcessReleaseWaiters.get(lockName)?.delete(finish);
      ch?.removeEventListener("message", onMessage);
      try { ch?.close(); } catch { /* ignore */ }
      if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    let set = inProcessReleaseWaiters.get(lockName);
    if (!set) { set = new Set(); inProcessReleaseWaiters.set(lockName, set); }
    set.add(finish);
    const ch = openChannel();
    const onMessage = (event: MessageEvent) => {
      const data = event.data as Partial<ChannelPayload> | null;
      if (data?.kind === "lock_released" && data.name === lockName) finish();
    };
    ch?.addEventListener("message", onMessage);
    const onStorage = (event: StorageEvent) => {
      if (event.key === lockKey) finish();
    };
    if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  });
}

async function withStorageLeaseLock<T>(
  lockName: string,
  work: () => Promise<T>,
  tabId: string,
  ttlMs: number,
  maxWaitMs: number,
  confirmMs: number,
): Promise<T> {
  const storage = safeStorage();
  if (!storage) return work();
  const lockKey = tabLockKey(lockName);
  const owner = `${tabId}:${randomId()}`;
  const startMono = typeof performance !== "undefined" ? performance.now() : Date.now();
  let acquired = false;

  for (let attempt = 0; ; attempt += 1) {
    const now = Date.now();
    const existing = readLock(storage, lockKey);
    if (!existing || existing.expiresAt <= now) {
      const record: LockRecord = { owner, tabId, expiresAt: now + ttlMs };
      try {
        storage.setItem(lockKey, JSON.stringify(record));
      } catch {
        // Storage unavailable or full: proceed under the in-tab chain rather than deadlocking.
        return work();
      }
      // Pause briefly before confirming ownership so two tabs racing without Web Locks do not both
      // observe their own write before the rival write lands (matches lib/device/writer-lock.ts).
      if (confirmMs > 0) await new Promise((r) => setTimeout(r, confirmMs));
      const verify = readLock(storage, lockKey);
      if (verify?.owner === owner) {
        acquired = true;
        break;
      }
    }
    const elapsedMono = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startMono;
    if (elapsedMono >= maxWaitMs) {
      // Last resort if another tab wedged without advancing wall clock.
      try {
        storage.setItem(lockKey, JSON.stringify({ owner, tabId, expiresAt: Date.now() + ttlMs }));
        if (confirmMs > 0) await new Promise((r) => setTimeout(r, confirmMs));
        acquired = readLock(storage, lockKey)?.owner === owner;
      } catch {
        acquired = false;
      }
      break;
    }
    await waitForRelease(lockName, lockKey, Math.min(40, 10 + attempt * 5));
  }

  const renewTimer = acquired
    ? setInterval(() => {
        try {
          const cur = readLock(storage, lockKey);
          if (cur?.owner === owner) {
            storage.setItem(lockKey, JSON.stringify({ owner, tabId, expiresAt: Date.now() + ttlMs }));
          }
        } catch { /* ignore */ }
      }, Math.max(500, Math.floor(ttlMs / 2)))
    : null;

  try {
    return await work();
  } finally {
    if (renewTimer !== null) clearInterval(renewTimer);
    if (acquired) {
      try {
        const cur = readLock(storage, lockKey);
        if (cur?.owner === owner) storage.removeItem(lockKey);
      } catch { /* ignore */ }
      notifyRelease(lockName, owner);
    }
  }
}

export type CrossTabLockOptions = {
  tabId?: string;
  mode?: "read" | "write";
  ttlMs?: number;
  maxWaitMs?: number;
  confirmMs?: number;
};

async function waitUntilWriteUnlocked(lockName: string, tabId: string, maxWaitMs: number): Promise<void> {
  const storage = safeStorage();
  if (!storage) return;
  const lockKey = tabLockKey(lockName);
  const startMono = typeof performance !== "undefined" ? performance.now() : Date.now();
  for (let attempt = 0; ; attempt += 1) {
    const existing = readLock(storage, lockKey);
    if (!existing || existing.expiresAt <= Date.now() || existing.tabId === tabId) return;
    const elapsedMono = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startMono;
    if (elapsedMono >= maxWaitMs) return;
    await waitForRelease(lockName, lockKey, Math.min(40, 10 + attempt * 5));
  }
}

/**
 * Serializes `work` across browser tabs: uses Web Locks (`navigator.locks`) when present, and falls
 * back to a `localStorage` lease lock with confirm-settle pause and BroadcastChannel/storage wakeup
 * when Web Locks are absent. Read-only callers wait for any active cross-tab writer without mutating
 * `localStorage`.
 */
export function withCrossTabLock<T>(
  lockName: string,
  work: () => Promise<T>,
  opts: CrossTabLockOptions = {},
): Promise<T> {
  const tabId = opts.tabId ?? THIS_TAB_ID;
  const mode = opts.mode ?? "write";
  const chainKey = `${lockName}:${tabId}`;
  const locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
  if (locks && typeof locks.request === "function") {
    return locks.request(lockName, async () => withLocalChain(chainKey, work)) as Promise<T>;
  }
  if (mode === "read") {
    return withLocalChain(chainKey, async () => {
      await waitUntilWriteUnlocked(lockName, tabId, opts.maxWaitMs ?? DEFAULT_MAX_WAIT_MS);
      return work();
    });
  }
  return withLocalChain(chainKey, () =>
    withStorageLeaseLock(
      lockName,
      work,
      tabId,
      opts.ttlMs ?? DEFAULT_TTL_MS,
      opts.maxWaitMs ?? DEFAULT_MAX_WAIT_MS,
      opts.confirmMs ?? DEFAULT_CONFIRM_MS,
    ),
  );
}

function readLedger(userId: string): TabActivity[] {
  const storage = safeStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(tabLedgerKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - LEDGER_TTL_MS;
    return parsed.filter(
      (x): x is TabActivity =>
        typeof x === "object" && x !== null
        && typeof x.userId === "string"
        && x.userId === userId
        && typeof x.sessionId === "string"
        && (x.action === "start" || x.action === "write" || x.action === "end")
        && typeof x.deviceId === "string"
        && typeof x.tabId === "string"
        && typeof x.at === "number"
        && typeof x.nonce === "string"
        && x.at >= cutoff,
    );
  } catch {
    return [];
  }
}

/** Announces a training mutation from this tab so sibling tabs of the same account on this device can identify it. */
export function recordTabActivity(input: {
  userId: string;
  sessionId: string;
  action: TabAction;
  tabId?: string;
}): void {
  const activity: TabActivity = {
    userId: input.userId,
    sessionId: input.sessionId,
    action: input.action,
    deviceId: currentDeviceId(),
    tabId: input.tabId ?? THIS_TAB_ID,
    at: Date.now(),
    nonce: randomId(),
  };
  const storage = safeStorage();
  if (storage) {
    try {
      const next = [...readLedger(input.userId), activity].slice(-MAX_LEDGER_ENTRIES);
      storage.setItem(tabLedgerKey(input.userId), JSON.stringify(next));
    } catch { /* best effort */ }
  }
  postChannel({ kind: "activity", activity });
}

/**
 * True when another tab on this same device recently performed `action` (or any action) on `sessionId`
 * for `userId`. Never true for the current tab or for a different device or account.
 */
export function wasTouchedByOtherTab(
  userId: string,
  sessionId?: string,
  opts: { action?: TabAction; myTabId?: string } = {},
): boolean {
  const myDevice = readDeviceId();
  if (myDevice === null) return false;
  const myTab = opts.myTabId ?? THIS_TAB_ID;
  return readLedger(userId).some(
    (entry) =>
      entry.userId === userId
      && entry.deviceId === myDevice
      && entry.tabId !== myTab
      && (sessionId === undefined || entry.sessionId === sessionId)
      && (opts.action === undefined || entry.action === opts.action),
  );
}

/** Subscribes to training activity announcements from sibling tabs of the same account on this device. */
export function onOtherTabActivity(
  userId: string,
  fn: (activity: TabActivity) => void,
  myTabId: string = THIS_TAB_ID,
): () => void {
  const key = tabLedgerKey(userId);
  const seen = new Set<string>();
  const deliver = (activity: TabActivity) => {
    const myDevice = readDeviceId();
    if (myDevice === null || activity.userId !== userId || activity.deviceId !== myDevice || activity.tabId === myTabId) return;
    if (seen.has(activity.nonce)) return;
    seen.add(activity.nonce);
    fn(activity);
  };
  const ch = openChannel();
  const onMessage = (event: MessageEvent) => {
    const data = event.data as Partial<ChannelPayload> | null;
    if (data?.kind === "activity" && data.activity) deliver(data.activity);
  };
  ch?.addEventListener("message", onMessage);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== key || !event.newValue) return;
    try {
      const list = JSON.parse(event.newValue);
      if (Array.isArray(list)) {
        for (const item of list as TabActivity[]) deliver(item);
      }
    } catch { /* ignore */ }
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    ch?.removeEventListener("message", onMessage);
    try { ch?.close(); } catch { /* ignore */ }
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}
