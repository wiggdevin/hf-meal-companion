/** Bounded Web Lock helpers: cross-tab mutual exclusion never blocks saving if the lock service wedges. */
export const LOCK_GRANT_BUDGET_MS = 1_000;
const WEDGED_WINDOW_MS = 5_000;

type Locks = { request: (name: string, a: unknown, b?: unknown) => Promise<unknown> };

let wedgedName: string | null = null;
let wedgedUntil = 0;
let warned = false;

export const lockManager = (): Locks | null =>
  (globalThis as { navigator?: { locks?: Locks } }).navigator?.locks ?? null;

function sayOnce(): void {
  if (warned) return;
  warned = true;
  console.warn("The browser is not answering about locks; saving without them.");
}

export function resetLockWarning(): void {
  wedgedName = null;
  wedgedUntil = 0;
  warned = false;
}

async function within<T>(answer: Promise<T>, onTimeout: () => T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const budget = new Promise<"timeout">((resolve) => { timer = setTimeout(() => resolve("timeout"), LOCK_GRANT_BUDGET_MS); });
  try {
    const first = await Promise.race([answer, budget]);
    if (first !== "timeout") return first;
    sayOnce();
    return onTimeout();
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/** Non-blocking lock acquisition: returns `null` if held elsewhere, or a release fn on grant/timeout. */
export async function acquireBounded(name: string): Promise<(() => void) | null> {
  const locks = lockManager();
  if (!locks) return () => {};
  const granted = new Promise<(() => void) | null>((resolve) => {
    void Promise.resolve(locks.request(name, { ifAvailable: true }, (lock: unknown) => {
      if (lock === null) { resolve(null); return Promise.resolve(); }
      return new Promise<void>((done) => resolve(() => done()));
    })).catch(() => resolve(() => {}));
  });
  try {
    return await within<(() => void) | null>(granted, () => {
      void granted.then((late) => late?.()).catch(() => undefined);
      return () => {};
    });
  } catch { return () => {}; }
}

export async function isHeld(name: string): Promise<boolean> {
  const locks = lockManager();
  if (!locks) return false;
  try {
    const answer = Promise.resolve(locks.request(name, { ifAvailable: true }, async (lock: unknown) => lock === null)) as Promise<boolean>;
    return await within<boolean>(answer, () => false);
  } catch { return false; }
}

/** Queued lock acquisition with a short per-name wedge backoff; falls through on timeout. */
export async function underBoundedLock<T>(name: string, work: () => Promise<T>): Promise<T> {
  const locks = lockManager();
  if (!locks || (wedgedName === name && Date.now() < wedgedUntil)) return work();
  let letGo: (() => void) | null = null;
  const granted = new Promise<() => void>((resolve) => {
    void Promise.resolve(locks.request(name, () => new Promise<void>((done) => resolve(() => done()))))
      .catch(() => resolve(() => {}));
  });
  try {
    letGo = await within<(() => void) | null>(granted, () => {
      wedgedName = name;
      wedgedUntil = Date.now() + WEDGED_WINDOW_MS;
      sayOnce();
      void granted.then((late) => late()).catch(() => undefined);
      return null;
    });
  } catch { letGo = null; }
  try { return await work(); } finally { letGo?.(); }
}
