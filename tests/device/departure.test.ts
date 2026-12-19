// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { A, B, DATE, STORE_A, extra, extraIds, op, refuseStoreWrites, resetBrowserStorage } from "./_harness";

async function newPage() {
  vi.resetModules();
  const p = { account: await import("@/lib/device/account"), departure: await import("@/lib/device/departure"),
    boot: await import("@/lib/device/boot"), store: await import("@/lib/store"),
    idb: await import("@/lib/sync/idb"), reload: vi.fn<() => void>() };
  p.departure.__setDepartureDeps({ reload: p.reload }); return p;
}
const boundPage = async (id = A) => { const p = await newPage(); return { p, h: p.account.bindAccount(id) }; };
const storedIds = () => extraIds(JSON.parse(localStorage.getItem(STORE_A)!));
beforeEach(() => resetBrowserStorage());
afterEach(() => vi.restoreAllMocks());

describe("the freeze and cross-page isolation", () => {
  it("closes synchronously, freezes A so late saves fail, and finishes in-flight work", async () => {
    const { p, h: a } = await boundPage(); p.account.markAccountReady(a);
    const gone = vi.fn(); p.account.onAccountGone(gone);
    const leaving = p.departure.beginDeparture();
    expect(gone).toHaveBeenCalledWith(expect.objectContaining({ userId: A }));
    expect([p.account.isAccountReady(), p.departure.departurePhase()]).toEqual([false, "leaving"]);
    expect(() => p.account.accountHandle()).toThrow(p.account.AccountChanged);
    await leaving;
    expect(p.account.isCurrent(a)).toBe(false);
    expect(() => p.store.addExtra(DATE, extra("late"))).toThrow(p.account.AccountChanged);
    expect(p.reload).toHaveBeenCalledTimes(1);

    const p2 = await boundPage();
    const { savePlanDay } = await import("@/lib/plan-day-client");
    const saving = savePlanDay(DATE, { floorDay: true });
    const l2 = p2.p.departure.beginDeparture();
    await expect(saving).resolves.toMatchObject({ date: DATE, floorDay: true }); await l2;
    const next = await boundPage();
    expect((await next.p.idb.allOps(next.h)).map((o) => o.entity)).toEqual(["plan_days"]);
    expect(next.p.store.loadStore().days[DATE]).toMatchObject({ floorDay: true });
  });

  it("never binds another account (or A again) in a departing page", async () => {
    const p = await newPage(); expect(p.boot.applySessionAccount(A)).toBe("bound");
    const a = p.account.accountHandle(); expect(p.boot.applySessionAccount(B)).toBe("departing");
    expect(p.account.currentAccountOrNull()?.userId).not.toBe(B);
    await vi.waitFor(() => expect(p.reload).toHaveBeenCalledTimes(1));
    expect([p.account.isCurrent(a), p.account.currentAccountOrNull()]).toEqual([false, null]);
    expect([p.boot.applySessionAccount(A), p.account.currentAccountOrNull()]).toEqual(["departing", null]);
  });

  it("restores A's store, queued op, flushed writes and IDB tx across A → B → A offline", async () => {
    const { p, h } = await boundPage();
    p.store.addExtra(DATE, extra("a-meal")); await p.idb.appendOp(h, op("a-op"));
    const full = refuseStoreWrites(STORE_A); p.store.addExtra(DATE, extra("unsaved"));
    expect(extraIds(JSON.parse(localStorage.getItem(STORE_A)!))).toEqual(["a-meal"]); full.recover();
    const db = await p.idb.openAccountDb(h); const order: string[] = [];
    p.reload.mockImplementation(() => order.push("reload"));
    const tx = db.transaction("meta", "readwrite");
    void tx.store.put(["queued"], "pending_log_entries"); void tx.done.then(() => order.push("committed"));
    await p.departure.beginDeparture();
    expect([order, p.reload.mock.calls.length]).toEqual([["committed", "reload"], 1]);

    const fetchSpy = vi.fn(async () => { throw new TypeError("offline"); }); vi.stubGlobal("fetch", fetchSpy);
    try {
      const pB = await boundPage(B);
      expect([extraIds(pB.p.store.loadStore()), await pB.p.idb.allOps(pB.h)]).toEqual([[], []]);
      await pB.p.departure.beginDeparture();
      const pA2 = await boundPage();
      expect(extraIds(pA2.p.store.loadStore())).toEqual(["a-meal", "unsaved"]);
      expect((await pA2.p.idb.allOps(pA2.h)).map((o) => o.op_id)).toEqual(["a-op"]);
      expect(await pA2.p.idb.getMeta(pA2.h, "pending_log_entries")).toEqual(["queued"]);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
});

describe("blocked departures", () => {
  it("blocks when store writes fail and finishes on Retry after recovery", async () => {
    const { p } = await boundPage(); p.store.addExtra(DATE, extra("before"));
    const full = refuseStoreWrites(STORE_A); p.store.addExtra(DATE, extra("unsaved"));
    const signOut = vi.fn(async () => {});
    const leaving = p.departure.beginDeparture({ signOut, announce: true });
    p.store.addExtra(DATE, extra("while-closing"));
    expect([await leaving, p.departure.departurePhase()]).toEqual(["blocked", "blocked"]);
    expect([signOut.mock.calls.length, p.reload.mock.calls.length, storedIds()]).toEqual([0, 0, ["before"]]);
    expect(() => p.store.addExtra(DATE, extra("after-freeze"))).toThrow(p.account.AccountChanged);
    expect(Object.keys(localStorage).filter((k) => k.startsWith("smc:u:") && k !== STORE_A)).toEqual([]);
    expect([await p.departure.retryDeparture(), signOut.mock.calls.length]).toEqual(["blocked", 0]);
    full.recover();
    expect([await p.departure.retryDeparture(), signOut.mock.calls.length, p.reload.mock.calls.length]).toEqual(["leaving", 1, 1]);
    expect(storedIds()).toEqual(["before", "unsaved", "while-closing"]);
  });

  it("blocks when sign-out fails or the IndexedDB settle barrier hangs", async () => {
    const { p } = await boundPage();
    const signOut = vi.fn<() => Promise<void>>(async () => { throw new Error("session_not_removed"); });
    expect([await p.departure.beginDeparture({ signOut }), p.reload.mock.calls.length]).toEqual(["blocked", 0]);
    signOut.mockResolvedValue(undefined);
    expect([await p.departure.retryDeparture(), p.reload.mock.calls.length]).toEqual(["leaving", 1]);
    vi.doMock("@/lib/sync/idb", async (orig) => ({
      ...(await orig<typeof import("@/lib/sync/idb")>()), settleAccountDb: () => new Promise<void>(() => {}),
    }));
    try {
      const { p: p2 } = await boundPage();
      p2.departure.__setDepartureDeps({ reload: p2.reload, quietMs: 40, settleMs: 40 });
      const so2 = vi.fn(async () => {});
      expect([await p2.departure.beginDeparture({ signOut: so2 }), so2.mock.calls.length, p2.reload.mock.calls.length])
        .toEqual(["blocked", 0, 0]);
    } finally { vi.doUnmock("@/lib/sync/idb"); }
  });
});
