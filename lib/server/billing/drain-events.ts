import "server-only";
// Works through stored provider events, one at a time. Two runs at once are safe: a claim leases its event, and only
// the run that still holds the claim may finish it.

export type ClaimedEvent = { type: string; attempts: number };
export type EventResult = { kind: "processed"; outcome: string } | { kind: "retry"; at: Date };
export type EventStore<E extends ClaimedEvent> = {
  /** Leases up to `limit` events that wait. No other run gets them until the lease ends. */
  claim(limit: number, leaseSeconds: number): Promise<readonly E[]>;
  /** False when another run has claimed or finished the event since; nothing is written then. */
  finish(event: E, result: EventResult): Promise<boolean>;
};
/**
 * Returns the outcome to store, a short code. A throw means "try again later". After the time limit the old run may
 * still be working while the next one starts, so its writes must be safe to repeat and to overlap.
 */
export type EventHandler<E extends ClaimedEvent> = (event: E, signal: AbortSignal) => Promise<string>;
export type DrainReport = { processed: number; retried: number; lost: number; incomplete?: true };

export const LEASE_SECONDS = 60;
export const HANDLER_TIMEOUT_MS = 20_000;
const FIRST_RETRY_MS = 60_000;
const LAST_RETRY_MS = 6 * 60 * 60_000;
/** What the store accepts. Checked here so that one bad outcome delays its event and not the whole queue. */
const OUTCOME = /^[a-z][a-z0-9_]{0,63}$/;

/** One minute, then twice as long each time, up to six hours. An event is never given up. */
export const retryDelayMs = (attempts: number): number =>
  Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** Math.min(20, Math.max(0, attempts - 1)));

async function withTimeout<T>(work: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const end = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new DOMException("The event handler took too long.", "TimeoutError");
      // First, so that a handler which answers when it is cancelled cannot win the race.
      reject(error);
      end.abort(error);
    }, ms);
  });
  try { return await Promise.race([work(end.signal), late]); } finally { clearTimeout(timer); }
}

/**
 * Handles waiting events until none is left or `deadline` (epoch ms) has passed. A failed event waits for its
 * retry and does not stop the others. A failing store does stop the run: the leases end by themselves.
 */
export async function drainEvents<E extends ClaimedEvent>(deps: {
  store: EventStore<E>; handle: EventHandler<E>; deadline: number; now?: () => number;
}): Promise<DrainReport> {
  const { store, handle, deadline, now = Date.now } = deps;
  const report: DrainReport = { processed: 0, retried: 0, lost: 0 };
  while (now() < deadline) {
    const [event] = await store.claim(1, LEASE_SECONDS);
    if (!event) return report;
    let result: EventResult;
    try {
      const outcome = await withTimeout((signal) => handle(event, signal), HANDLER_TIMEOUT_MS);
      if (typeof outcome !== "string" || !OUTCOME.test(outcome)) throw new TypeError("The event handler returned no outcome code.");
      result = { kind: "processed", outcome };
    } catch (e) {
      // The name only: a provider's message can hold customer details.
      console.error("billing event failed; it will be tried again", {
        type: event.type, attempts: event.attempts, error: e instanceof Error ? e.name : "unknown",
      });
      result = { kind: "retry", at: new Date(now() + retryDelayMs(event.attempts)) };
    }
    if (!(await store.finish(event, result))) report.lost += 1;
    else if (result.kind === "processed") report.processed += 1;
    else report.retried += 1;
  }
  return { ...report, incomplete: true };
}
