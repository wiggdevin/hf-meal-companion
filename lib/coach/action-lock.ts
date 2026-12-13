"use client";

/**
 * One turn at a time across the tabs of this phone (navigator.locks, released when its tab dies).
 * Never nested the other way round: the card's lock first, then the date's write queue or the
 * shopping lock. A browser without the Web Locks API keeps the behaviour it had: each tab guards
 * itself only, and `exclusive` is false so the work can be careful about what it calls its own.
 */

/** Longer than any action's own timeout (lib/coach/apply-client.ts), so the card has answered. */
const WAIT_MS = 30_000;
export const OTHER_TAB_REASON = "Another tab is still working on this, so nothing was saved here. Try again.";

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
    // The turn never came: the write must not run beside the tab that has it.
    throw new Error(OTHER_TAB_REASON, { cause: error });
  } finally { clearTimeout(timer); }
}
