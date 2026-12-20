/** Cross-tab Web Locks coordination for commit and pending-records keys, including wedged lock managers. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { ENTRY_ID, REQ, downFetch, hangingFetch, jsonFetch, jsonRes } from "./_fixtures";
import { makePush } from "./_harness";

let h: AccountHandle;
const held = new Set<string>();
const waiting = new Map<string, (() => void)[]>();
let silent = false;
const COMMIT_LOCK = `mc-log-commit:${ENTRY_ID}`;
const RECORDS_LOCK = "mc-pending-records";

vi.mock("@/lib/supabase/client", () => ({
  browserClient: () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: "user-a" } } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
  }),
}));

const release = (name: string) => { held.delete(name); waiting.get(name)?.shift()?.(); };
const hold = (name: string) => { held.add(name); return () => release(name); };
const turn = (name: string) => !held.has(name)
  ? (held.add(name), Promise.resolve())
  : new Promise<void>((res) => waiting.set(name, [...(waiting.get(name) ?? []), () => { held.add(name); res(); }]));
const locks = {
  async request(name: string, a: unknown, b?: unknown): Promise<unknown> {
    if (silent) return new Promise(() => {});
    const opts = (typeof a === "function" ? {} : a) as { ifAvailable?: boolean };
    const work = (typeof a === "function" ? a : b) as (lock: unknown) => Promise<unknown>;
    if (opts.ifAvailable && held.has(name)) return work(null);
    if (opts.ifAvailable) held.add(name);
    else await turn(name);
    try { return await work({ name }); } finally { release(name); }
  },
};
const load = async () => ({
  ...(await import("@/lib/log-commit-client")), ...(await import("@/lib/log/pending")),
  ...(await import("@/lib/log/live-commits")), ...(await import("@/lib/log/web-lock")),
  ...(await import("@/lib/log/reconcile")), ...(await import("@/lib/sync/outbox")),
  ...(await import("@/lib/sync/idb")),
});
const withSilent = async <T>(fn: () => Promise<T>) => {
  silent = true;
  try { return await fn(); } finally { silent = false; }
};
type Mods = Awaited<ReturnType<typeof load>>;
const expectRecordsWaits = async (markInFlight: Mods["markInFlight"], readPending: Mods["readPending"]) => {
  const letGo = hold(RECORDS_LOCK);
  let landed = false;
  const write = markInFlight(h, ENTRY_ID, "user-a").then(() => { landed = true; });
  await new Promise((r) => setTimeout(r, 50));
  expect(landed).toBe(false);
  expect(await readPending(h)).toHaveLength(0);
  letGo(); await write;
  expect(landed).toBe(true);
  expect(await readPending(h)).toHaveLength(1);
};

beforeEach(async () => {
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  held.clear(); waiting.clear(); silent = false;
  vi.stubGlobal("navigator", { locks });
  vi.resetModules();
  h = await (await import("@/tests/helpers/account")).resetTestAccount();
  (await import("@/lib/log/web-lock")).resetLockWarning();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("another tab holding the commit lock", () => {
  it("keeps this tab's drain off the entry, and lets it through once released", async () => {
    const { commitLogEntry, drainOutbox, allOps } = await load();
    await commitLogEntry(REQ, { fetchImpl: downFetch() });
    expect(await allOps(h)).toHaveLength(1);
    const letGo = hold(COMMIT_LOCK);
    const push = vi.fn(makePush("applied"));
    await drainOutbox(h, push);
    expect(push).not.toHaveBeenCalled();
    letGo(); await drainOutbox(h, push);
    expect(push).toHaveBeenCalledTimes(1);
  });
  it("posts nothing, leaks nothing, and tells the sheet plainly when owned elsewhere", async () => {
    const { commitLogEntry, outcomeFor, allOps } = await load();
    const letGo = hold(COMMIT_LOCK);
    const posts = jsonFetch(200, {});
    const res = await commitLogEntry(REQ, { fetchImpl: posts });
    expect(res).toEqual({ status: "owned_elsewhere" });
    expect(outcomeFor(res)).toEqual({ keep: false, message: "Another tab is saving this. It will show after sync." });
    expect(posts).not.toHaveBeenCalled();
    expect(await allOps(h)).toHaveLength(0);
    letGo(); await new Promise((r) => setTimeout(r, 0));
    expect([...held]).toEqual([]);
  });
  it.each([
    ["draws the card anyway when lock manager is silent", () => jsonFetch(200, { status: "ok", rev: 1 }), { status: "ok" }, 3, 0, false],
    ["still records, queues and posts when no lock is granted", () => downFetch(), { status: "queued" }, 4, 1, true],
  ] as const)("%s", async (_l, makeFetch, expected, mult, opsCount, checkPending) => {
    const { commitLogEntry, LOCK_GRANT_BUDGET_MS, readPending, allOps } = await load();
    const fetchImpl = makeFetch();
    const started = Date.now();
    expect(await withSilent(() => commitLogEntry(REQ, { fetchImpl }))).toMatchObject(expected);
    expect(Date.now() - started).toBeLessThan(LOCK_GRANT_BUDGET_MS * mult);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await allOps(h)).toHaveLength(opsCount);
    if (checkPending) expect(await readPending(h)).toHaveLength(0);
  });
  it("leaves the record alone while the other tab is still posting it", async () => {
    const { commitLogEntry, readPending, retryPendingReconciles, resetLiveCommits } = await load();
    void commitLogEntry(REQ, { fetchImpl: hangingFetch() });
    await vi.waitFor(async () => expect(await readPending(h)).toHaveLength(1));
    resetLiveCommits(); held.clear();
    const letGo = hold(COMMIT_LOCK);
    await retryPendingReconciles(h);
    expect((await readPending(h))[0].state).toBe("in_flight");
    letGo(); held.clear();
    await retryPendingReconciles(h);
    expect((await readPending(h))[0]?.state ?? "gone").not.toBe("in_flight");
  });
});

describe("the records lock and recovery after one unanswered ask", () => {
  it("waits its turn rather than writing beside the other tab", async () => {
    const { markInFlight, readPending } = await load();
    await expectRecordsWaits(markInFlight, readPending);
  });
  it("writes anyway when the manager never answers at all", async () => {
    const { markInFlight, readPending } = await load();
    await withSilent(() => markInFlight(h, ENTRY_ID, "user-a"));
    expect(await readPending(h)).toHaveLength(1);
  });
  it("still hears that another tab owns an entry", async () => {
    const { commitLogEntry, resetLiveCommits } = await load();
    const posts = jsonFetch(200, { status: "ok", rev: 1 });
    await withSilent(() => commitLogEntry(REQ, { fetchImpl: posts }));
    resetLiveCommits(); hold(COMMIT_LOCK);
    expect(await commitLogEntry({ ...REQ, base_rev: 1 }, { fetchImpl: posts })).toEqual({ status: "owned_elsewhere" });
    expect(posts).toHaveBeenCalledTimes(1);
  });
  it("keeps the commit lock live while the records lock is being skipped", async () => {
    const { underBoundedLock, acquireCommitLock } = await load();
    await withSilent(() => underBoundedLock(RECORDS_LOCK, async () => undefined));
    hold(COMMIT_LOCK);
    expect(await acquireCommitLock(ENTRY_ID)).toBeNull();
  });
  it("goes on guarding the records key when a commit-lock ask goes quiet", async () => {
    const { isHeld, markInFlight, readPending } = await load();
    expect(await withSilent(() => isHeld(COMMIT_LOCK))).toBe(false);
    await expectRecordsWaits(markInFlight, readPending);
  });
  it("still takes the lock when a later ask is granted", async () => {
    const { commitLogEntry, resetLiveCommits, isCommitting } = await load();
    await withSilent(() => commitLogEntry(REQ, { fetchImpl: jsonFetch(200, { status: "ok", rev: 1 }) }));
    resetLiveCommits();
    let holding = false;
    const check = vi.fn(async () => { holding = held.has(COMMIT_LOCK); return jsonRes({ status: "ok", rev: 2 }); });
    await commitLogEntry({ ...REQ, base_rev: 1 }, { fetchImpl: check as unknown as typeof fetch });
    expect(holding).toBe(true);
    expect(await isCommitting(ENTRY_ID)).toBe(false);
  });
});
