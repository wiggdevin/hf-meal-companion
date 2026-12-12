/**
 * A read of the account's saved stores that never undoes a write made while it was in flight
 * (Phase 20 2a). `writes` counts the store writes this screen has heard; a read that started before
 * one may have been answered from before it, so it is read again (a read begun after the write sees
 * it). After `tries` crossings the answer is dropped, and the writes already shown stand.
 */
export async function readUnlessWritten<T>(read: () => Promise<T | null>, writes: () => number, tries = 3):
  Promise<T | null> {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    const seen = writes();
    const value = await read();
    if (writes() === seen) return value;
  }
  return null;
}
