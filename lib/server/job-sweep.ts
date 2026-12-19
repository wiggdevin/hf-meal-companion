import { cancellableWait, raceWait } from "@/lib/server/query-helpers";

export const KEYSET_PAGE = 1000;
const MAX_PAGES = 10_000;
export type ItemResult = "ok" | "skip" | "retry";
export type RunOutcome = { started: number; failed: number; cursor: string | null; complete: boolean; retry: string[]; listError?: unknown; stalled?: boolean };
export type BudgetedRun<T> = {
  items: AsyncIterable<T>; keyOf: (item: T) => string; concurrency: number; deadline: number;
  hardStop?: number; work: (item: T) => Promise<ItemResult | void>; onError?: (item: T, error: unknown) => void; now?: () => number;
};
export async function* keysetRows<T>(
  page: (after: string | null, size: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  keyOf: (row: T) => string, after: string | null = null, size: number = KEYSET_PAGE,
): AsyncGenerator<T> {
  let last = after; let previousFirst: string | null = null;
  for (let n = 0; n < MAX_PAGES; n += 1) {
    const { data, error } = await page(last, size);
    if (error) throw new Error(error.message);
    const rows = data ?? []; const first = rows.length > 0 ? keyOf(rows[0]) : null;
    if (first !== null && (first === last || first === previousFirst)) {
      throw new Error(`keysetRows: the page after ${last} repeats rows; the listing ignores its key`);
    }
    previousFirst = first;
    for (const row of rows) { last = keyOf(row); yield row; }
    if (rows.length < size) return;
  }
  throw new Error(`keysetRows: exceeded ${MAX_PAGES} pages; the paging contract likely broke`);
}
const STALLED: unique symbol = Symbol("stalled");
export async function runWithinBudget<T>(run: BudgetedRun<T>): Promise<RunOutcome> {
  const now = run.now ?? Date.now; const hardStop = run.hardStop ?? Infinity;
  const limit = Math.max(1, Math.floor(run.concurrency)); const iterator = run.items[Symbol.asyncIterator]();
  const running = new Map<Promise<void>, string>(); const order: string[] = []; const retry = new Set<string>();
  const outcome: RunOutcome = { started: 0, failed: 0, cursor: null, complete: false, retry: [] };
  try {
    while (now() < run.deadline) {
      if (running.size >= limit) { await raceWait(Promise.race(running.keys()), run.deadline - now()); continue; }
      const timer = cancellableWait(hardStop - now()); const pending = iterator.next();
      let next: IteratorResult<T> | typeof STALLED;
      try { next = await Promise.race([pending, timer.done.then((): typeof STALLED => STALLED)]); } finally { timer.cancel(); }
      if (typeof next === "symbol") { outcome.stalled = true; pending.catch(() => undefined); break; }
      if (next.done) { outcome.complete = true; break; }
      if (now() >= run.deadline) break;
      const item = next.value; const key = run.keyOf(item);
      outcome.cursor = key; outcome.started += 1; order.push(key);
      // Deferred one tick so `task` is assigned before cleanup deletes it.
      const task: Promise<void> = Promise.resolve().then(() => run.work(item))
        .then((r) => { if (r === "retry") retry.add(key); })
        .catch((error: unknown) => { outcome.failed += 1; retry.add(key); try { run.onError?.(item, error); } catch { /* ignore */ } })
        .then(() => { running.delete(task); });
      running.set(task, key);
    }
  } catch (error) { outcome.listError = error; }
  await raceWait(Promise.all(running.keys()), hardStop - now());
  for (const key of running.values()) retry.add(key);
  if (!outcome.complete && !outcome.stalled) void Promise.resolve(iterator.return?.(undefined)).catch(() => undefined);
  outcome.retry = order.filter((k) => retry.has(k));
  return outcome;
}
