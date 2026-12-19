/** Frame quorum rule: require identical consecutive readings inside 1500 ms. */
export type Reading = { text: string; format: string; at: number };
export const QUORUM_WINDOW_MS = 1500;
export const DEFAULT_QUORUM = 2;
export const SCAN_ERROR_THRESHOLD = 5;

export function acceptReading(history: Reading[], next: Reading, quorum: number = DEFAULT_QUORUM): string | null {
  let count = 1;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const prior = history[i];
    if (prior.text !== next.text || next.at - prior.at > QUORUM_WINDOW_MS) break;
    count += 1;
    if (count >= quorum) return next.text;
  }
  return count >= quorum ? next.text : null;
}

export function pruneHistory(history: Reading[], now: number, keep = 10): Reading[] {
  const fresh = history.filter((r) => now - r.at <= QUORUM_WINDOW_MS);
  return fresh.length > keep ? fresh.slice(fresh.length - keep) : fresh;
}

export const isPersistentScanFailure = (consecutiveErrors: number): boolean =>
  consecutiveErrors >= SCAN_ERROR_THRESHOLD;
