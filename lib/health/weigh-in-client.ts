// Client half of morning weigh-ins: write-ahead pending list in IDB meta, serialized across tabs, drained post-sync.
import { accountFetch, accountHandle, accountJson, assertCurrent, isCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { kgToTypedLb, lbToKg } from "@/lib/health/units";
import { getDay, updateDay } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { getMeta, putMeta } from "@/lib/sync/idb";

export const PENDING_WEIGH_INS_KEY = "pending_weigh_ins";
const [DRAIN_PER_RUN, POST_TIMEOUT_MS, ENDPOINT, PENDING_LOCK_NAME] = [20, 10_000, "/api/health/weigh-in", "mc-pending-weigh-ins"];
const TIMED_OUT = Symbol("weigh-in post timed out");

/** An Undo has seen these pounds on the server (null: no weigh-in). It writes only over one of them, so a newer weight from another phone stays. */
export type SeenWeights = readonly (number | null)[];
export type WeighInRequest = { localDate: string; lb: number; tz: string; over?: SeenWeights };
/** `card`: an Undo of this coach card failed here, and the weight stays only as long as no other phone takes the card back. */
export type PendingWeighIn = { userId: string; request: WeighInRequest; card?: string };
export type WeighInOptions = {
  fetchImpl?: typeof fetch; tz?: string; timeoutMs?: number; account?: AccountHandle; over?: SeenWeights; card?: string;
  /** The pounds that this weigh-in replaced on the server, maybe from another phone, or null when the day had none. Not called without an answer. */
  onReplaced?: (lb: number | null) => void;
};
/** `changed`: the days where a waiting Undo found a newer weight on the server, and left it alone. */
export type DrainResult = { posted: number; pending: number; changed?: string[] };
type PostResult = { kind: "ok"; replacedKg?: number | null } | { kind: "refused"; message: string } | { kind: "changed" } | { kind: "retry" };
export const WEIGHT_CHANGED = "Your weight has changed since, so Undo left it alone.";
/** The answer to a write or a delete that names what it has seen. */
export const isWeightChanged = async (h: AccountHandle, res: Response): Promise<boolean> =>
  res.status === 409 && (await accountJson(h, res).then((b: unknown) => (b as { error?: string }).error, () => undefined)) === "weight_changed";

const zone = (opts: WeighInOptions) => opts.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
const sameDay = (a: PendingWeighIn, b: PendingWeighIn) => a.userId === b.userId && a.request.localDate === b.request.localDate;
const sameRecord = (a: PendingWeighIn, b: PendingWeighIn) => sameDay(a, b) && a.request.lb === b.request.lb && a.request.tz === b.request.tz;
const lastIndexOf = (list: PendingWeighIn[], entry: PendingWeighIn) => {
  for (let i = list.length - 1; i >= 0; i -= 1) if (sameRecord(list[i], entry)) return i;
  return -1;
};
const retireThrough = (list: PendingWeighIn[], entry: PendingWeighIn) => {
  const at = lastIndexOf(list, entry);
  // Gone already: something newer for the day replaced it, so what still waits stays.
  return at < 0 ? list : list.filter((e, i) => i > at || !sameDay(e, entry));
};
const retireOnly = (list: PendingWeighIn[], entry: PendingWeighIn) => {
  const at = lastIndexOf(list, entry);
  return at < 0 ? list : list.filter((_e, i) => i !== at);
};
const newestPerDay = (list: PendingWeighIn[]) => list.filter((e, i) => !list.slice(i + 1).some((later) => sameDay(later, e)));

export async function readPendingWeighIns(h: AccountHandle): Promise<PendingWeighIn[]> {
  try {
    const stored = await getMeta(h, PENDING_WEIGH_INS_KEY);
    return Array.isArray(stored) ? (stored as PendingWeighIn[]) : [];
  } catch (e) { rethrowAccountChanged(e); return []; }
}

async function writePendingWeighIns(h: AccountHandle, list: PendingWeighIn[]): Promise<void> {
  try { await putMeta(h, PENDING_WEIGH_INS_KEY, list); } catch (e) { rethrowAccountChanged(e); }
}

let pendingLock: Promise<unknown> = Promise.resolve();
function withLocalChain<T>(work: () => Promise<T>): Promise<T> {
  const next = pendingLock.then(work, work);
  pendingLock = next.catch(() => undefined);
  return next;
}
function withPendingLock<T>(work: () => Promise<T>): Promise<T> {
  const locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
  return locks ? (locks.request(PENDING_LOCK_NAME, async () => withLocalChain(work)) as Promise<T>) : withLocalChain(work);
}
export const withWeighInLock = withPendingLock;

const updatePending = (h: AccountHandle, mutate: (list: PendingWeighIn[]) => PendingWeighIn[]) =>
  withPendingLock(async () => writePendingWeighIns(h, mutate(await readPendingWeighIns(h))));
const stillNewest = (h: AccountHandle, entry: PendingWeighIn) =>
  withPendingLock(async () => {
    const list = await readPendingWeighIns(h);
    const at = lastIndexOf(list, entry);
    return at >= 0 && !list.slice(at + 1).some((e) => sameDay(e, entry));
  });

/** Goes up when a weigh-in starts and when its answer is there. While it stands still, no weight was written by this tab. */
let writes = 0;
export const weighInWrites = () => writes;
/** The kilograms that the server had for the days with a copy here, when this phone last heard of them. */
const SEEN = "seen_weights";
export function seenWeights(h: AccountHandle): Record<string, number> {
  try { return (JSON.parse(readAccountItem(h, SEEN) ?? "{}") as Record<string, number> | null) ?? {}; } catch { return {}; }
}
export function noteSeenWeights(h: AccountHandle, seen: Record<string, number>): void {
  const next = Object.entries({ ...seenWeights(h), ...seen }).filter(([date]) => typeof getDay(date)?.weightLb === "number");
  writeAccountItem(h, SEEN, JSON.stringify(Object.fromEntries(next)));
}
async function post(h: AccountHandle, request: WeighInRequest, opts: WeighInOptions): Promise<PostResult> {
  writes += 1;
  try {
    const result = await postOnce(h, request, opts);
    if (result.kind === "ok" && isCurrent(h)) noteSeenWeights(h, { [request.localDate]: lbToKg(request.lb) });
    return result;
  } finally { writes += 1; }
}
async function postOnce(h: AccountHandle, request: WeighInRequest, opts: WeighInOptions): Promise<PostResult> {
  assertCurrent(h);
  const deadline = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Race timer + abort so hung transports cannot wedge the drain forever.
  const expiry = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => { deadline.abort(); resolve(TIMED_OUT); }, opts.timeoutMs ?? POST_TIMEOUT_MS);
  });
  let res: Response | typeof TIMED_OUT, replacedKg: unknown;
  const heard = { ok: false };
  const ask = async () => {
    const answer = await accountFetch(h, ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request), signal: deadline.signal }, { fetchImpl: opts.fetchImpl ?? fetch });
    heard.ok = answer.ok;
    if (answer.ok) replacedKg = await accountJson<{ replacedKg?: unknown } | null>(h, answer).then((b) => b?.replacedKg, (e: unknown) => { rethrowAccountChanged(e); });
    return answer;
  };
  try {
    res = await Promise.race([ask(), expiry]);
  } catch (e) { rethrowAccountChanged(e); return { kind: "retry" }; }
  finally { clearTimeout(timer); }
  assertCurrent(h);
  if (res !== TIMED_OUT && await isWeightChanged(h, res)) return { kind: "changed" };
  // The server has it, only the rest of the answer is late. Sent again, it could go over a newer one.
  if (res === TIMED_OUT && heard.ok) return { kind: "ok" };
  if (res === TIMED_OUT || (!res.ok && res.status !== 422)) return { kind: "retry" }; // only 422 is final
  if (res.ok) return { kind: "ok", ...(replacedKg === null || (typeof replacedKg === "number" && replacedKg > 0) ? { replacedKg } : {}) };
  const message = await accountJson(h, res).then((b: unknown) => (b as { message?: string }).message).catch(() => undefined);
  return { kind: "refused", message: message ?? "Could not save that weight." };
}

/** A card's weight that is on its way now. The drain leaves it: sent first by the drain, it would be what the card's own request replaces. */
const sending = new Set<PendingWeighIn>();
const isSending = (entry: PendingWeighIn) => [...sending].some((e) => sameRecord(e, entry));
export async function saveWeighIn(localDate: string, lb: number, opts: WeighInOptions = {}): Promise<string | null> {
  writes += 1;
  const request: WeighInRequest = { localDate, lb, tz: zone(opts), ...(opts.over ? { over: opts.over } : {}) };
  const h = opts.account ?? accountHandle();
  const entry: PendingWeighIn = { userId: h.userId, request, ...(opts.card ? { card: opts.card } : {}) };
  if (opts.onReplaced) sending.add(entry);
  try { return await sendNow(h, entry, opts); } finally { sending.delete(entry); }
}
async function sendNow(h: AccountHandle, entry: PendingWeighIn, opts: WeighInOptions): Promise<string | null> {
  const { request } = entry;
  // Write-ahead so lost answers keep newest intent. `stored` is false when the phone could not keep it.
  const stored = await withPendingLock(async () => {
    await writePendingWeighIns(h, [...await readPendingWeighIns(h), entry]);
    return lastIndexOf(await readPendingWeighIns(h), entry) >= 0;
  });
  assertCurrent(h);
  const result = await post(h, request, opts);
  if (result.kind === "retry") {
    await updatePending(h, (list) => {
      const at = lastIndexOf(list, entry);
      if (at >= 0) return list.filter((e, i) => i >= at || !sameDay(e, entry));
      // Stored and gone: a later answer for the day retired it.
      return stored || list.some((e) => sameDay(e, entry)) ? list : [...list, entry];
    });
    return null;
  }
  // A refusal retires only this record so an earlier parked weight for the day survives.
  if (result.kind === "refused" || result.kind === "changed") {
    await updatePending(h, (list) => retireOnly(list, entry));
    return result.kind === "changed" ? WEIGHT_CHANGED : result.message;
  }
  await updatePending(h, (list) => retireThrough(list, entry));
  if (result.replacedKg !== undefined) opts.onReplaced?.(result.replacedKg === null ? null : kgToTypedLb(result.replacedKg));
  return null;
}

/** Takes a waiting weight out of the queue again. */
export const dropWeighIn = (h: AccountHandle, localDate: string, lb: number) =>
  updatePending(h, (list) => list.filter((e) => !(e.userId === h.userId && e.request.localDate === localDate && e.request.lb === lb)));

/** An Undo sends the weight that waits for its day first. From then on it goes only over what this phone knows, or on an empty day. */
export const onlyOver = (h: AccountHandle, localDate: string, lb: number, over: SeenWeights) =>
  updatePending(h, (list) => list.map((e) => (e.userId === h.userId && e.request.localDate === localDate && e.request.lb === lb && !e.request.over ? { ...e, request: { ...e.request, over } } : e)));

const inFlight = new Map<string, Promise<DrainResult>>();
export function __resetWeighInDrain(): void { inFlight.clear(); sending.clear(); pendingLock = Promise.resolve(); }
export function resetWeighInDrains(): void { inFlight.clear(); }

export async function drainWeighIns(h: AccountHandle, opts: WeighInOptions = {}): Promise<DrainResult> {
  if (!isCurrent(h)) return { posted: 0, pending: 0 };
  const key = `${h.userId}:${h.epoch}`;
  const running = inFlight.get(key);
  if (running) return running;
  const run = runDrain(h, opts).finally(() => { if (inFlight.get(key) === run) inFlight.delete(key); });
  inFlight.set(key, run);
  return run;
}

function forgetRefusedWeight(h: AccountHandle, request: WeighInRequest): void {
  assertCurrent(h);
  try {
    const now = getDay(request.localDate)?.weightLb;
    if (now === undefined || (now !== request.lb && !request.over?.includes(now))) return;
    updateDay(request.localDate, { weightLb: undefined });
    globalThis.dispatchEvent?.(new Event(SYNCED_EVENT));
  } catch { /* blocked localStorage must not abort the rest of the batch */ }
}

/** Another phone took this card back meanwhile. Null when that cannot be read now. */
const undoneMeanwhile = (h: AccountHandle, actionId: string, opts: WeighInOptions): Promise<boolean | null> =>
  import("@/lib/coach/undo-client").then((m) => m.listCoachUndos(h, { actionId }, { fetchImpl: opts.fetchImpl }))
    .then((records) => records.some((r) => r.undoneAt !== null), (e: unknown) => { rethrowAccountChanged(e); return null; });

async function runDrain(h: AccountHandle, opts: WeighInOptions): Promise<DrainResult> {
  const mine = (await readPendingWeighIns(h)).filter((e) => e.userId === h.userId);
  if (mine.length === 0) return { posted: 0, pending: 0 };
  let posted = 0;
  const changed: string[] = [];
  for (const entry of newestPerDay(mine).slice(0, DRAIN_PER_RUN)) {
    if (isSending(entry) || !(await stillNewest(h, entry)) || !isCurrent(h)) continue;
    const gone = entry.card ? await undoneMeanwhile(h, entry.card, opts) : false;
    if (gone === null) continue;
    const result: PostResult = gone ? { kind: "changed" } : await post(h, entry.request, opts);
    if (!isCurrent(h)) break;
    if (result.kind === "retry") continue;
    if (result.kind === "ok") posted += 1;
    else forgetRefusedWeight(h, entry.request); // When the server has a newer one, the phone shows that one again.
    if (result.kind === "changed") changed.push(entry.request.localDate);
    await updatePending(h, (list) => (result.kind === "ok" ? retireThrough(list, entry) : retireOnly(list, entry)));
  }
  return { posted, pending: (await readPendingWeighIns(h)).filter((e) => e.userId === h.userId && !isSending(e)).length, ...(changed.length ? { changed } : {}) };
}
