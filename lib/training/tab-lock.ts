// Multi-tab lock serialization & activity ledger for training sessions (no schema/session imports).
const CHANNEL_NAME = "smc:device:training-tabs";
const DEVICE_ID_KEY = "smc:device:training-device-id";
const LOCK_PREFIX = "smc:device:training-lock:";
const LEDGER_SUFFIX = ":training-tab-ledger";
const [DEFAULT_TTL_MS, DEFAULT_MAX_WAIT_MS, DEFAULT_CONFIRM_MS] = [5_000, 10_000, 15];
const [LEDGER_TTL_MS, MAX_LEDGER_ENTRIES] = [10 * 60_000, 24];

export type TabAction = "start" | "write" | "end";
export type TabActivity = { userId: string; sessionId: string; action: TabAction; deviceId: string; tabId: string; at: number; nonce: string };
export type CrossTabLockOptions = { tabId?: string; mode?: "read" | "write"; ttlMs?: number; maxWaitMs?: number; confirmMs?: number };
type LockRecord = { owner: string; tabId: string; expiresAt: number };
type ChannelPayload = { kind: "lock_released"; name: string; owner: string } | { kind: "activity"; activity: TabActivity };

const randomId = (): string => {
  try { return crypto.randomUUID().replace(/-/g, "").slice(0, 16); }
  catch { return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`; }
};
const [THIS_TAB_ID, fallbackDeviceId] = [randomId(), randomId()];
const monoNow = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const safeStorage = (): Storage | null => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };
const openChannel = (): BroadcastChannel | null => { try { return typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL_NAME); } catch { return null; } };
const validDeviceId = (v: string | null): string | null => (v && v.length >= 6 && v.length <= 40 ? v : null);
const closeQuiet = (ch: BroadcastChannel | null) => { try { ch?.close(); } catch { /* ignore */ } };

export const tabLedgerKey = (userId: string): string => `smc:u:${userId}${LEDGER_SUFFIX}`;
export const tabLockKey = (lockName: string): string => `${LOCK_PREFIX}${lockName}`;
export const currentTabId = (): string => THIS_TAB_ID;
export const createTabId = (): string => randomId();

/** Reads persisted device id without mutating localStorage (safe on read-only paths). */
function readDeviceId(): string | null {
  const storage = safeStorage();
  if (!storage) return fallbackDeviceId;
  try { return validDeviceId(storage.getItem(DEVICE_ID_KEY)); } catch { return fallbackDeviceId; }
}

export function currentDeviceId(): string {
  const storage = safeStorage();
  if (!storage) return fallbackDeviceId;
  try {
    const existing = validDeviceId(storage.getItem(DEVICE_ID_KEY));
    if (existing) return existing;
    const created = randomId();
    storage.setItem(DEVICE_ID_KEY, created);
    return created;
  } catch { return fallbackDeviceId; }
}

export const deviceTagForTab = (tabId: string = THIS_TAB_ID): string => `tab:${currentDeviceId()}:${tabId}`;
export function isAnotherTabTag(deviceTag: string | undefined, myTabId: string = THIS_TAB_ID): boolean {
  if (!deviceTag?.startsWith("tab:")) return false;
  const parts = deviceTag.split(":");
  if (parts.length !== 3) return false;
  const myDevice = readDeviceId();
  return myDevice !== null && parts[1] === myDevice && parts[2] !== myTabId;
}

function postChannel(payload: ChannelPayload): void {
  const ch = openChannel();
  if (!ch) return;
  try { ch.postMessage(payload); } catch { /* best effort */ }
  closeQuiet(ch);
}

const inProcessReleaseWaiters = new Map<string, Set<() => void>>();
const localChains = new Map<string, Promise<unknown>>();

function notifyRelease(name: string, owner: string): void {
  postChannel({ kind: "lock_released", name, owner });
  const waiters = inProcessReleaseWaiters.get(name);
  if (waiters) for (const wake of [...waiters]) wake();
}

function withLocalChain<T>(key: string, work: () => Promise<T>): Promise<T> {
  const prev = localChains.get(key) ?? Promise.resolve();
  const next = prev.then(work, work);
  const settled = next.then(() => undefined, () => undefined);
  localChains.set(key, settled);
  void settled.finally(() => { if (localChains.get(key) === settled) localChains.delete(key); });
  return next;
}

function readLock(storage: Storage, key: string): LockRecord | null {
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LockRecord>;
    if (typeof parsed.owner !== "string" || typeof parsed.expiresAt !== "number") return null;
    return { owner: parsed.owner, tabId: typeof parsed.tabId === "string" ? parsed.tabId : "", expiresAt: parsed.expiresAt };
  } catch { return null; }
}

function waitForRelease(lockName: string, lockKey: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const ch = openChannel();
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      inProcessReleaseWaiters.get(lockName)?.delete(finish);
      ch?.removeEventListener("message", onMessage);
      closeQuiet(ch);
      if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    let set = inProcessReleaseWaiters.get(lockName);
    if (!set) { set = new Set(); inProcessReleaseWaiters.set(lockName, set); }
    set.add(finish);
    const onMessage = (event: MessageEvent) => {
      const data = event.data as Partial<ChannelPayload> | null;
      if (data?.kind === "lock_released" && data.name === lockName) finish();
    };
    const onStorage = (event: StorageEvent) => { if (event.key === lockKey) finish(); };
    ch?.addEventListener("message", onMessage);
    if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  });
}

async function withStorageLeaseLock<T>(
  lockName: string, work: () => Promise<T>, tabId: string, ttlMs: number, maxWaitMs: number, confirmMs: number,
): Promise<T> {
  const storage = safeStorage();
  if (!storage) return work();
  const lockKey = tabLockKey(lockName);
  const owner = `${tabId}:${randomId()}`;
  const startMono = monoNow();
  const writeLease = () => storage.setItem(lockKey, JSON.stringify({ owner, tabId, expiresAt: Date.now() + ttlMs } satisfies LockRecord));
  let acquired = false;

  for (let attempt = 0; ; attempt += 1) {
    const existing = readLock(storage, lockKey);
    if (!existing || existing.expiresAt <= Date.now()) {
      try { writeLease(); } catch { return work(); }
      // Confirm-settle pause prevents two racing tabs without Web Locks from both seeing their own write.
      if (confirmMs > 0) await sleep(confirmMs);
      if (readLock(storage, lockKey)?.owner === owner) { acquired = true; break; }
    }
    if (monoNow() - startMono >= maxWaitMs) {
      // Last resort if another tab wedged without advancing wall clock.
      try {
        writeLease();
        if (confirmMs > 0) await sleep(confirmMs);
        acquired = readLock(storage, lockKey)?.owner === owner;
      } catch { acquired = false; }
      break;
    }
    await waitForRelease(lockName, lockKey, Math.min(40, 10 + attempt * 5));
  }

  const renewTimer = acquired
    ? setInterval(() => { try { if (readLock(storage, lockKey)?.owner === owner) writeLease(); } catch { /* ignore */ } }, Math.max(500, Math.floor(ttlMs / 2)))
    : null;
  try {
    return await work();
  } finally {
    if (renewTimer !== null) clearInterval(renewTimer);
    if (acquired) {
      try { if (readLock(storage, lockKey)?.owner === owner) storage.removeItem(lockKey); } catch { /* ignore */ }
      notifyRelease(lockName, owner);
    }
  }
}

async function waitUntilWriteUnlocked(lockName: string, tabId: string, maxWaitMs: number): Promise<void> {
  const storage = safeStorage();
  if (!storage) return;
  const lockKey = tabLockKey(lockName);
  const startMono = monoNow();
  for (let attempt = 0; ; attempt += 1) {
    const existing = readLock(storage, lockKey);
    if (!existing || existing.expiresAt <= Date.now() || existing.tabId === tabId || monoNow() - startMono >= maxWaitMs) return;
    await waitForRelease(lockName, lockKey, Math.min(40, 10 + attempt * 5));
  }
}

/** Uses `navigator.locks` when available, else a localStorage lease with BroadcastChannel/storage wakeup. */
export function withCrossTabLock<T>(lockName: string, work: () => Promise<T>, opts: CrossTabLockOptions = {}): Promise<T> {
  const tabId = opts.tabId ?? THIS_TAB_ID;
  const chainKey = `${lockName}:${tabId}`;
  const locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
  if (locks && typeof locks.request === "function") return locks.request(lockName, async () => withLocalChain(chainKey, work)) as Promise<T>;
  const maxWaitMs = opts.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
  if ((opts.mode ?? "write") === "read") {
    return withLocalChain(chainKey, async () => { await waitUntilWriteUnlocked(lockName, tabId, maxWaitMs); return work(); });
  }
  return withLocalChain(chainKey, () => withStorageLeaseLock(lockName, work, tabId, opts.ttlMs ?? DEFAULT_TTL_MS, maxWaitMs, opts.confirmMs ?? DEFAULT_CONFIRM_MS));
}

function readLedger(userId: string): TabActivity[] {
  const storage = safeStorage();
  if (!storage) return [];
  try {
    const parsed = JSON.parse(storage.getItem(tabLedgerKey(userId)) ?? "null");
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - LEDGER_TTL_MS;
    return parsed.filter((x): x is TabActivity =>
      typeof x === "object" && x !== null && x.userId === userId && typeof x.sessionId === "string"
      && (x.action === "start" || x.action === "write" || x.action === "end")
      && typeof x.deviceId === "string" && typeof x.tabId === "string" && typeof x.at === "number"
      && typeof x.nonce === "string" && x.at >= cutoff);
  } catch { return []; }
}

export function recordTabActivity(input: { userId: string; sessionId: string; action: TabAction; tabId?: string }): void {
  const activity: TabActivity = {
    userId: input.userId, sessionId: input.sessionId, action: input.action,
    deviceId: currentDeviceId(), tabId: input.tabId ?? THIS_TAB_ID, at: Date.now(), nonce: randomId(),
  };
  const storage = safeStorage();
  if (storage) {
    try { storage.setItem(tabLedgerKey(input.userId), JSON.stringify([...readLedger(input.userId), activity].slice(-MAX_LEDGER_ENTRIES))); }
    catch { /* best effort */ }
  }
  postChannel({ kind: "activity", activity });
}

export function wasTouchedByOtherTab(userId: string, sessionId?: string, opts: { action?: TabAction; myTabId?: string } = {}): boolean {
  const myDevice = readDeviceId();
  if (myDevice === null) return false;
  const myTab = opts.myTabId ?? THIS_TAB_ID;
  return readLedger(userId).some((e) =>
    e.userId === userId && e.deviceId === myDevice && e.tabId !== myTab
    && (sessionId === undefined || e.sessionId === sessionId)
    && (opts.action === undefined || e.action === opts.action));
}

export function onOtherTabActivity(userId: string, fn: (activity: TabActivity) => void, myTabId: string = THIS_TAB_ID): () => void {
  const key = tabLedgerKey(userId);
  const seen = new Set<string>();
  const deliver = (activity: TabActivity) => {
    const myDevice = readDeviceId();
    if (myDevice === null || activity.userId !== userId || activity.deviceId !== myDevice || activity.tabId === myTabId || seen.has(activity.nonce)) return;
    seen.add(activity.nonce);
    fn(activity);
  };
  const ch = openChannel();
  const onMessage = (event: MessageEvent) => {
    const data = event.data as Partial<ChannelPayload> | null;
    if (data?.kind === "activity" && data.activity) deliver(data.activity);
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key !== key || !event.newValue) return;
    try {
      const list = JSON.parse(event.newValue);
      if (Array.isArray(list)) for (const item of list as TabActivity[]) deliver(item);
    } catch { /* ignore */ }
  };
  ch?.addEventListener("message", onMessage);
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    ch?.removeEventListener("message", onMessage);
    closeQuiet(ch);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}
