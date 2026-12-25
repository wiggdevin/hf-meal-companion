// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccountChanged, bindAccount, markAccountReady, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { mountAccountSync, startAccountSync } from "@/lib/sync/account-sync";
import { closeAllAccountDbs, getCursor, getLastError, setCursor } from "@/lib/sync/idb";
import { pullChanges, syncOnce } from "@/lib/sync/client";
import { PROGRAM_CHANGED } from "@/lib/training/active-program";
import { SCHEDULE_CHANGED } from "@/lib/training/schedule";
import { USER_A as A, USER_B as B, jsonRes } from "./_fixtures";

function gatedFetch(next_cursor: number) {
  let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
  const fetchFn = vi.fn(async () => {
    await gate;
    return jsonRes({ changes: [], next_cursor, has_more: false });
  }) as unknown as typeof fetch;
  return { fetchFn, release };
}

beforeEach(async () => { await closeAllAccountDbs(); unbindAccount(); globalThis.indexedDB = new IDBFactory(); });

describe("sync gating (Phase 9 §0.3) & SYNCED_EVENT triggers (W047)", () => {
  it("gates passes on ready/unbind and starts B's pass only after B is ready", () => {
    const run = vi.fn(async (_h: AccountHandle) => {});
    const unmount = mountAccountSync((h) => startAccountSync(h, { run }));
    const a = bindAccount(A); window.dispatchEvent(new Event("online")); expect(run).not.toHaveBeenCalled();
    markAccountReady(a); expect(run).toHaveBeenCalledTimes(1);
    unbindAccount(); window.dispatchEvent(new Event("online")); document.dispatchEvent(new Event("visibilitychange"));
    expect(run).toHaveBeenCalledTimes(1); unmount();

    const run2 = vi.fn(async (_h: AccountHandle) => {});
    const unmount2 = mountAccountSync((h) => startAccountSync(h, { run: run2 }));
    markAccountReady(bindAccount(A)); const b = bindAccount(B); window.dispatchEvent(new Event("online"));
    expect(run2.mock.calls.map(([h]) => h.userId)).toEqual([A]);
    markAccountReady(b); expect(run2.mock.calls.map(([h]) => h.userId)).toEqual([A, B]); unmount2();
  });
  it("saves no cursor and records no error when an account switch interrupts a pass", async () => {
    const a = bindAccount(A); await setCursor(a, 3);
    const g1 = gatedFetch(99); const p1 = pullChanges(a, undefined, { fetchFn: g1.fetchFn });
    await vi.waitFor(() => expect(g1.fetchFn).toHaveBeenCalled());
    bindAccount(B); g1.release(); await expect(p1).rejects.toBeInstanceOf(AccountChanged);
    unbindAccount(); expect(await getCursor(bindAccount(A))).toBe(3);

    const g2 = gatedFetch(1); const p2 = syncOnce(bindAccount(A), { fetchFn: g2.fetchFn });
    await vi.waitFor(() => expect(g2.fetchFn).toHaveBeenCalled());
    const b = bindAccount(B); g2.release(); await expect(p2).rejects.toBeInstanceOf(AccountChanged);
    expect(await getLastError(b)).toBeNull(); unbindAccount(); expect(await getLastError(bindAccount(A))).toBeNull();
  });
  it("runs a pass after a change to the training plan, once for a program and its week, and none after sign-out", async () => {
    vi.useFakeTimers(); const h = bindAccount(A); markAccountReady(h); const run = vi.fn(async () => {});
    const stop = startAccountSync(h, { run, flushUndos: async () => {}, rollTargetDay: () => false }); run.mockClear();
    const changed = async (...names: string[]) => { for (const name of names) window.dispatchEvent(new Event(name)); await vi.advanceTimersByTimeAsync(2_000); return run.mock.calls.length; };
    expect([await changed(SCHEDULE_CHANGED, PROGRAM_CHANGED), await changed(PROGRAM_CHANGED), await changed(SCHEDULE_CHANGED)]).toEqual([1, 2, 3]);
    stop(); expect(await changed(SCHEDULE_CHANGED, PROGRAM_CHANGED)).toBe(3); vi.useRealTimers(); unbindAccount();
  });
  it("announces foreground/reconnect/queued-write passes once; quiet save pass does not", async () => {
    const { SYNCED_EVENT } = await import("@/lib/sync/client");
    const { OUTBOX_QUEUED_EVENT } = await import("@/lib/sync/outbox");
    const { saveStore, loadStore } = await import("@/lib/store");
    vi.useFakeTimers(); let events = 0; const count = () => { events += 1; };
    window.addEventListener(SYNCED_EVENT, count);
    const h = bindAccount(A); markAccountReady(h);
    const stop = startAccountSync(h, { run: async () => {}, flushUndos: async () => {}, rollTargetDay: () => false });
    const fire = async (t: EventTarget, ev: string, expected: number, ms = 0) => {
      t.dispatchEvent(new Event(ev)); await vi.advanceTimersByTimeAsync(ms); expect(events).toBe(expected);
    };
    await vi.advanceTimersByTimeAsync(0); expect(events).toBe(1);
    await fire(document, "visibilitychange", 2); await fire(window, "online", 3);
    await fire(window, OUTBOX_QUEUED_EVENT, 4, 2_000);
    saveStore(loadStore()); await vi.advanceTimersByTimeAsync(2_000); expect(events).toBe(4);
    stop(); window.removeEventListener(SYNCED_EVENT, count); vi.useRealTimers(); unbindAccount();
  });
});
