export type Budget =
  | "sign" | "upload" | "propose" | "barcode" | "commit" | "coach" | "search" | "timings"
  | "transcribe" | "prefs" | "undo" | "ideas" | "signIn" | "accountDelete" | "nudge" | "places" | "rank" | "publish" | "foods";
/** Per-hop client fetch ceilings (ms); callers may tighten, never loosen. */
export const DEADLINES: Record<Budget, number> = {
  sign: 5_000, upload: 20_000, propose: 25_000, barcode: 8_000, commit: 10_000,
  coach: 40_000, search: 6_000, prefs: 6_000, transcribe: 8_000, timings: 10_000,
  undo: 10_000, ideas: 9_000, signIn: 10_000, accountDelete: 65_000, nudge: 4_000, places: 12_000, rank: 5_000, publish: 60_000, foods: 15_000,
};
const OVER = Symbol("deadline over");
let live = 0;
export const pendingDeadlines = (): number => live;
export class DeadlineExceeded extends Error {
  constructor(public readonly budget: Budget, public readonly ms: number) { super(`No answer within ${ms} ms.`); this.name = "DeadlineExceeded"; }
}
export const isDeadline = (e: unknown): e is DeadlineExceeded => e instanceof DeadlineExceeded;
const abortError = (): DOMException => new DOMException("Aborted", "AbortError");
/** Bounds any promise by `budget`, resolving to `late` if it overruns. */
export async function withinBudget<T>(work: Promise<T>, budget: Budget, late: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined, over = false;
  const gaveUp = new Promise<T>((resolve) => { timer = setTimeout(() => { over = true; resolve(late); }, DEADLINES[budget]); });
  void work.then(() => { if (over) console.warn(`${budget}: an answer arrived after the budget; ignored.`); }, () => undefined);
  try { return await Promise.race([work, gaveUp]); } finally { clearTimeout(timer); }
}
export async function fetchWithDeadline(
  budget: Budget, input: RequestInfo | URL, init: RequestInit = {}, opts: { fetchImpl?: typeof fetch } = {},
): Promise<Response> {
  const ms = DEADLINES[budget], external = init.signal ?? null;
  if (external?.aborted) throw abortError();
  const doFetch = opts.fetchImpl ?? fetch;
  // WebKit drops keepalive requests carrying an AbortSignal; rely on the race alone.
  const cancellable = init.keepalive !== true, controller = new AbortController();
  const anySignal = (AbortSignal as { any?: (signals: AbortSignal[]) => AbortSignal }).any;
  let signal: AbortSignal | undefined = cancellable ? controller.signal : undefined, unlink: (() => void) | null = null;
  if (external && cancellable) {
    if (typeof anySignal === "function") signal = anySignal([external, controller.signal]);
    else {
      const onAbort = (): void => controller.abort();
      external.addEventListener("abort", onAbort, { once: true });
      unlink = () => external.removeEventListener("abort", onAbort);
    }
  }
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | null = null, over: (answer: typeof OVER) => void = () => {};
  // Always settle `deadline` in `finally` so no pending promise leaks per call.
  const deadline = new Promise<typeof OVER>((resolve, reject) => {
    over = resolve;
    timer = setTimeout(() => {
      // Reject before aborting so the race reports DeadlineExceeded, not AbortError.
      reject(new DeadlineExceeded(budget, ms)); if (cancellable) controller.abort();
    }, ms);
  });
  live += 1;
  void deadline.then(() => { live -= 1; }, () => { live -= 1; });
  try {
    const { signal: _callers, ...rest } = init; void _callers;
    const call = doFetch(input, cancellable ? { ...init, signal } : rest);
    void call.catch(() => {});
    const answer = await Promise.race([call, deadline]);
    if (answer === OVER) throw new DeadlineExceeded(budget, ms);
    if (timer !== null) { clearTimeout(timer); timer = null; }
    return boundBody(answer, budget, () => Math.max(0, ms - (Date.now() - started)), () => { if (cancellable) controller.abort(); });
  } catch (e) {
    if (external?.aborted && !isDeadline(e)) throw abortError();
    throw e;
  } finally {
    if (timer !== null) clearTimeout(timer);
    over(OVER); unlink?.();
  }
}
const BODY_READS = ["json", "text", "arrayBuffer", "blob", "formData"] as const;
/** Patch body readers directly on `res` (a Proxy breaks native getter receivers in browsers). */
function boundBody(res: Response, budget: Budget, remaining: () => number, abort: () => void): Response {
  let timer: ReturnType<typeof setTimeout> | null = null, late: Promise<never> | null = null;
  const arm = (): Promise<never> => {
    const ms = remaining();
    late ??= new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new DeadlineExceeded(budget, ms)); abort(); }, ms); });
    void late.catch(() => undefined);
    return late;
  };
  const read = (call: () => Promise<unknown>) => async (): Promise<unknown> => {
    const deadline = arm(), reading = call();
    void reading.catch(() => undefined);
    try { return await Promise.race([reading, deadline]); } finally { if (timer !== null) clearTimeout(timer); }
  };
  for (const name of BODY_READS) {
    const native = res[name] as (() => Promise<unknown>) | undefined;
    if (typeof native !== "function") continue;
    try { Object.defineProperty(res, name, { value: read(native.bind(res)), configurable: true, writable: true, enumerable: false }); }
    catch { /* keep native reader on non-configurable response-likes */ }
  }
  return res;
}
