"use client";

const WAIT_MS = 30_000;
export const OTHER_TAB_REASON = "Another tab is still working on this, so nothing was saved here. Try again.";

/** Cross-tab turn lock (Web Locks API); falls back to unguarded in-tab execution with `exclusive=false`. */
export async function acrossTabs<T>(name: string, work: (exclusive: boolean) => Promise<T>): Promise<T> {
  const locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
  if (!locks) return work(false);
  const wait = new AbortController();
  const timer = setTimeout(() => wait.abort(), WAIT_MS);
  let started = false;
  try {
    return await (locks.request(name, { signal: wait.signal }, () => {
      started = true;
      clearTimeout(timer);
      return work(true);
    }) as Promise<T>);
  } catch (error) {
    if (started) throw error;
    throw new Error(OTHER_TAB_REASON, { cause: error });
  } finally { clearTimeout(timer); }
}
