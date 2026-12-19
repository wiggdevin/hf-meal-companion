/** T8 §2 weigh-in outbox drain, timeouts, overlapping saves, refusal rollbacks, and multi-account races. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountChanged, AccountNotBound } from "@/lib/device/account";
import { __resetWeighInDrain, drainWeighIns, readPendingWeighIns, saveWeighIn } from "@/lib/health/weigh-in-client";
import { getDay, loadStore, saveStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import {
  account, bodies, DATE_SEP, expectDrainIdle, fail, ok, okFetch, park, rec, reqBody,
  resetWeighInWorld, saveOffline, signOut, switchAccount, TZ, USER_A, USER_B,
} from "./weigh-in-harness";

const PREV = "2026-09-16";
const pending = () => readPendingWeighIns(account());
const drain = (fetchImpl: typeof fetch, tz?: string) =>
  drainWeighIns(account(), tz ? { fetchImpl, tz } : { fetchImpl });
const saveOnline = (date: string, lb: number) => saveWeighIn(date, lb, { fetchImpl: okFetch(), tz: TZ });
const seedDay = (weightLb: number) => saveStore({
  ...loadStore(), days: { [DATE_SEP]: { date: DATE_SEP, weightLb, updatedAt: `${DATE_SEP}T00:00:00.000Z` } },
});
const watchSyncedEvent = () => {
  const seen: string[] = [];
  const target = globalThis as { dispatchEvent?: (e: Event) => boolean };
  const before = target.dispatchEvent;
  target.dispatchEvent = (e: Event) => { seen.push(e.type); return true; };
  afterEach(() => { target.dispatchEvent = before; });
  return seen;
};

beforeEach(resetWeighInWorld);

describe("the drain", () => {
  it("posts the zone the weigh-in was saved with, not the one the phone is in now", async () => {
    await saveOffline(DATE_SEP, 170, "America/Los_Angeles");
    const moved = okFetch();
    await drain(moved, "America/Denver");
    expect(bodies(moved)).toEqual([reqBody(DATE_SEP, 170, "America/Los_Angeles")]);
  });

  it("keeps a weigh-in a 400 refused, and sends it when the route answers properly", async () => {
    await saveOffline(DATE_SEP, 170);
    const proxy = vi.fn(async () => new Response("<html>Bad Request</html>", {
      status: 400, headers: { "content-type": "text/html" },
    }));
    expect(await drain(proxy)).toEqual({ posted: 0, pending: 1 });
    expect(await pending()).toHaveLength(1);
    __resetWeighInDrain();
    const route = okFetch();
    expect(await drain(route)).toEqual({ posted: 1, pending: 0 });
    expect(bodies(route)).toEqual([reqBody(DATE_SEP, 170)]);
  });

  it("drains after the next successful sync, and the sync after that posts nothing", async () => {
    await saveOffline(DATE_SEP, 170);
    const online = okFetch();
    expect(await drain(online)).toEqual({ posted: 1, pending: 0 });
    expect(await pending()).toEqual([]);
    __resetWeighInDrain();
    expect(await drain(online)).toEqual({ posted: 0, pending: 0 });
    expect(online).toHaveBeenCalledTimes(1);
  });

  it("keeps a day the drain could not post, and drops one the server refuses", async () => {
    await saveOffline(PREV, 10);
    await saveOffline(DATE_SEP, 170);
    const mixed = vi.fn(async (_u: URL | RequestInfo, init?: RequestInit) =>
      JSON.parse(String(init?.body)).lb === 10 ? fail(422) : fail(500));
    expect(await drain(mixed)).toEqual({ posted: 0, pending: 1 });
    expect(await pending()).toEqual([rec(DATE_SEP, 170)]);
  });

  it("runs one drain at a time, however many syncs land together", async () => {
    await saveOffline(DATE_SEP, 170);
    const gate = park();
    const slow = vi.fn(async () => { await gate.wait(); return ok(); });
    const first = drain(slow);
    await Promise.resolve();
    const second = drain(slow);
    gate.release();
    expect(await Promise.all([first, second])).toEqual([{ posted: 1, pending: 0 }, { posted: 1, pending: 0 }]);
    expect(slow).toHaveBeenCalledTimes(1);
  });

  it("keeps a correction queued while the batch was in flight, and posts it next", async () => {
    await saveOffline(DATE_SEP, 170);
    const gate = park();
    const draining = drain(vi.fn(async () => { await gate.wait(); return ok(); }));
    await Promise.resolve();
    await saveOffline(DATE_SEP, 171);
    gate.release();
    await draining;
    expect(await pending()).toEqual([rec(DATE_SEP, 171)]);
    __resetWeighInDrain();
    const next = okFetch();
    expect(await drain(next)).toEqual({ posted: 1, pending: 0 });
    expect(bodies(next)).toEqual([reqBody(DATE_SEP, 171)]);
  });
});

describe("a drain whose request never answers", () => {
  const runHung = async () => {
    await saveOffline(DATE_SEP, 170);
    const signals: (AbortSignal | undefined)[] = [];
    const fetchImpl = vi.fn((_u: URL | RequestInfo, init?: RequestInit) => {
      signals.push(init?.signal ?? undefined);
      return new Promise<Response>(() => {});
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const draining = drainWeighIns(account(), { fetchImpl, timeoutMs: 10_000 });
      for (let t = 0; t < 200 && fetchImpl.mock.calls.length === 0; t += 1) await new Promise((r) => setImmediate(r));
      expect(fetchImpl.mock.calls.length).toBeGreaterThan(0);
      await vi.advanceTimersByTimeAsync(10_000);
      return { result: await draining, signals };
    } finally { vi.useRealTimers(); }
  };
  it("aborts on deadline, keeps weigh-in parked, and lets next sync start a fresh drain", async () => {
    const { result, signals } = await runHung();
    expect([result, signals[0]?.aborted, (await pending()).length]).toEqual([{ posted: 0, pending: 1 }, true, 1]);
    const online = okFetch();
    expect(await drain(online)).toEqual({ posted: 1, pending: 0 });
    expect(bodies(online)).toEqual([reqBody(DATE_SEP, 170)]);
  });
});

describe("a save and a drain that overlap", () => {
  it("abandons a record the interactive save already answered for", async () => {
    await saveOffline(DATE_SEP, 170);
    const gate = park();
    const drainFetch = vi.fn(async () => { await gate.wait(); return ok(); });
    const draining = drain(drainFetch);
    await saveOnline(DATE_SEP, 171);
    gate.release();
    await draining;
    expect(drainFetch).not.toHaveBeenCalled();
    expect(await pending()).toEqual([]);
    await expectDrainIdle();
  });

  it("sends once on mid-flight correction, and skips records retired before their turn", async () => {
    for (const [dates, expected] of [
      [[[DATE_SEP, 170]], reqBody(DATE_SEP, 170)],
      [[[PREV, 169], [DATE_SEP, 170]], reqBody(PREV, 169)],
    ] as [[string, number][], ReturnType<typeof reqBody>][]) {
      await resetWeighInWorld();
      for (const [d, lb] of dates) await saveOffline(d, lb);
      const send = vi.fn(async (_u: URL | RequestInfo, init?: RequestInit) => {
        if (JSON.parse(String(init?.body)).lb === dates[0][1]) await saveOnline(DATE_SEP, 171);
        return ok();
      });
      await drain(send);
      expect(bodies(send)).toEqual([expected]);
      expect(await pending()).toEqual([]);
      await expectDrainIdle();
    }
  });

  it("keeps a weigh-in parked while the drain was finishing", async () => {
    await saveOffline(PREV, 169);
    const gate = park();
    const draining = drain(vi.fn(async () => { await gate.wait(); return ok(); }));
    await Promise.resolve();
    await saveOffline(DATE_SEP, 171);
    gate.release();
    await draining;
    expect(await pending()).toEqual([rec(DATE_SEP, 171)]);
  });
});

describe("a weigh-in the drain gets refused", () => {
  it.each<[string, number | null, number | undefined, string[]]>([
    ["takes back refused weight and repaints Today", 10, undefined, [SYNCED_EVENT]],
    ["says nothing when there was no local weight", null, undefined, []],
    ["leaves a weight typed since the refused one", 171, 171, []],
  ])("%s", async (_name, seeded, expectedDay, events) => {
    await saveOffline(DATE_SEP, 10);
    if (seeded !== null) seedDay(seeded);
    const repaint = watchSyncedEvent();
    await drain(vi.fn(async () => fail(422)));
    expect(getDay(DATE_SEP)?.weightLb).toBe(expectedDay);
    if (seeded === 10) expect(await pending()).toEqual([]);
    if (seeded !== 171) expect(repaint).toEqual(events);
  });
});

describe("no Web Locks API and multi-account phones", () => {
  it("still lets two concurrent saves for different days both survive", async () => {
    expect((globalThis as { navigator?: { locks?: unknown } }).navigator?.locks).toBeUndefined();
    await Promise.all([saveOffline(PREV, 169), saveOffline(DATE_SEP, 170)]);
    expect((await pending()).map((e) => e.request.localDate).sort()).toEqual([PREV, DATE_SEP]);
  });
  it("posts nothing for another account and keeps A's record intact", async () => {
    await saveOffline(DATE_SEP, 170);
    const asB = okFetch();
    expect(await drainWeighIns(switchAccount(USER_B), { fetchImpl: asB })).toEqual({ posted: 0, pending: 0 });
    expect(asB).not.toHaveBeenCalled();
    expect(await readPendingWeighIns(switchAccount(USER_A))).toEqual([rec(DATE_SEP, 170)]);
  });
  it("stops a drain if account changes mid-flight, sends nothing if changed beforehand", async () => {
    await saveOffline(PREV, 169);
    await saveOffline(DATE_SEP, 170);
    const hA = account();
    const sending = vi.fn(async () => { switchAccount(USER_B); return ok(); });
    await expect(drainWeighIns(hA, { fetchImpl: sending })).rejects.toThrow(AccountChanged);
    expect(sending).toHaveBeenCalledTimes(1);
    expect(await readPendingWeighIns(switchAccount(USER_A))).toHaveLength(2);
    await resetWeighInWorld();
    await saveOffline(DATE_SEP, 170);
    const hOld = account();
    switchAccount(USER_B);
    const idle = okFetch();
    expect(await drainWeighIns(hOld, { fetchImpl: idle })).toEqual({ posted: 0, pending: 0 });
    expect(idle).not.toHaveBeenCalled();
    expect(await readPendingWeighIns(switchAccount(USER_A))).toHaveLength(1);
  });
  it("throws for a weigh-in typed with no account bound", async () => {
    signOut();
    await expect(saveOffline(DATE_SEP, 170)).rejects.toThrow(AccountNotBound);
    expect(await readPendingWeighIns(switchAccount(USER_A))).toEqual([]);
  });
});
