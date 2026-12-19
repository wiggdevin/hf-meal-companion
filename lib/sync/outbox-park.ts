/** Retry backoff, error-budget parking, and release on new server build or manual "Sync now". */
import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import { getMeta, META_STORE, OUTBOX_STORE, openAccountDb, putOp, type OutboxOp } from "./idb";
import { SyncHttpError } from "./client";
import { backoffMs, MAX_RETRY_MS } from "./backoff";
import { PARK_MS } from "./settings";

export const MAX_ERROR_ATTEMPTS = 3;
export const PARKED_FROM_MS = 24 * 60 * 60 * 1000;
export const SERVER_BUILD_KEY = "server_build";
const BODY_FAULTS: ReadonlySet<number> = new Set([400, 413, 422]);

export const isBodyFault = (e: unknown): e is SyncHttpError =>
  e instanceof SyncHttpError && BODY_FAULTS.has(e.status);

export async function parkOrRetry(
  h: AccountHandle, op: OutboxOp, message: string, now: () => number,
): Promise<void> {
  const errorAttempts = (op.error_attempts ?? 0) + 1;
  if (errorAttempts >= MAX_ERROR_ATTEMPTS) {
    const build = (await getMeta<string>(h, SERVER_BUILD_KEY)) ?? null;
    await putOp(h, { ...op, error_attempts: errorAttempts, next_attempt_at: now() + PARK_MS, parked_build: build });
    console.warn(`sync: op ${op.op_id} parked after ${errorAttempts} server errors: ${message}`);
    return;
  }
  await putOp(h, { ...op, error_attempts: errorAttempts, next_attempt_at: now() + backoffMs(errorAttempts) });
}

export async function backOffTransport(h: AccountHandle, ops: OutboxOp[], at: number): Promise<number> {
  let retryAfterMs = MAX_RETRY_MS;
  for (const op of ops) {
    const attempts = op.attempts + 1;
    const wait = backoffMs(attempts);
    retryAfterMs = Math.min(retryAfterMs, wait);
    await putOp(h, { ...op, attempts, next_attempt_at: at + wait });
  }
  return retryAfterMs;
}

const isParked = (op: OutboxOp, at: number) => op.next_attempt_at > at + PARKED_FROM_MS;

async function releaseOps(
  h: AccountHandle, at: number, pick: (op: OutboxOp) => boolean, build?: string,
): Promise<number> {
  const db = await openAccountDb(h);
  const tx = db.transaction([OUTBOX_STORE, META_STORE], "readwrite");
  const outbox = tx.objectStore(OUTBOX_STORE);
  const ops = (await outbox.getAll()) as OutboxOp[];
  assertCurrent(h);
  let released = 0;
  for (const op of ops) {
    if (!pick(op)) continue;
    const rest = { ...op };
    delete rest.parked_build;
    await outbox.put({ ...rest, attempts: 0, error_attempts: 0, next_attempt_at: at });
    released += 1;
  }
  if (build !== undefined) await tx.objectStore(META_STORE).put(build, SERVER_BUILD_KEY);
  await tx.done;
  return released;
}

export const retryParked = (h: AccountHandle, now: () => number = Date.now) => {
  const at = now();
  return releaseOps(h, at, (op) => isParked(op, at));
};

export async function releaseParkedOnNewBuild(
  h: AccountHandle, build: string | undefined, at: number,
): Promise<number> {
  if (!build || (await getMeta<string>(h, SERVER_BUILD_KEY)) === build) return 0;
  return releaseOps(h, at, (op) => isParked(op, at) && (op.error_attempts ?? 0) > 0 && op.parked_build !== build, build);
}
