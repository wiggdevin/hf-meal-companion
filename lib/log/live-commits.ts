/** Track live in-flight commits across this tab (Map) and sibling tabs (Web Locks). */
import { DEADLINES } from "@/lib/fetch-with-deadline";
import { acquireBounded, isHeld } from "@/lib/log/web-lock";

type Hold = { work: Promise<unknown>; since: number };
const live = new Map<string, Hold>();
const LOCK_PREFIX = "mc-log-commit:";

export const HOLD_BUDGET_MS = DEADLINES.commit + 5_000;

export function claimCommit(entryId: string, work: Promise<unknown>): () => void {
  live.set(entryId, { work, since: Date.now() });
  return () => { if (live.get(entryId)?.work === work) live.delete(entryId); };
}

export const acquireCommitLock = (entryId: string) => acquireBounded(LOCK_PREFIX + entryId);

export function joinCommit(entryId: string, now: number = Date.now()): Promise<unknown> | undefined {
  const held = live.get(entryId);
  return held && now - held.since < HOLD_BUDGET_MS ? held.work : undefined;
}

export async function isCommitting(entryId: string, now: number = Date.now()): Promise<boolean> {
  const held = live.get(entryId);
  if (held) return now - held.since < HOLD_BUDGET_MS;
  return isHeld(LOCK_PREFIX + entryId);
}

export const resetLiveCommits = (): void => { live.clear(); };
