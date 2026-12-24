// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { A, B, DATE, FakeLocks, STORE_A, extra, resetBrowserStorage } from "./_harness";

const adoption = vi.hoisted(() => ({ calls: [] as string[], fail: 0 }));
vi.mock("@/lib/device/legacy-adoption", () => ({
  adoptLegacyDevice: async (h: { userId: string }) => {
    adoption.calls.push(h.userId);
    if (adoption.fail > 0) { adoption.fail -= 1; throw new Error("QuotaExceededError"); }
    return { copied: 0, heldOps: 0 };
  },
}));
type Tab = { account: typeof import("@/lib/device/account"); boot: typeof import("@/lib/device/boot");
  departure: typeof import("@/lib/device/departure"); writer: typeof import("@/lib/device/writer-lock");
  store: typeof import("@/lib/store"); signOut: typeof import("@/lib/device/sign-out");
  reload: ReturnType<typeof vi.fn<() => void>>; stopSignals: () => void; };
const tabs: Tab[] = [];
const storedExtras = (): string[] =>
  (JSON.parse(localStorage.getItem(STORE_A) ?? '{"days":{}}') as {
    days: Record<string, { extras?: { id: string }[] }>; }).days[DATE]?.extras?.map((e) => e.id) ?? [];
async function openTab(): Promise<Tab> {
  vi.resetModules();
  const t: Tab = { account: await import("@/lib/device/account"), boot: await import("@/lib/device/boot"),
    departure: await import("@/lib/device/departure"), writer: await import("@/lib/device/writer-lock"),
    store: await import("@/lib/store"), signOut: await import("@/lib/device/sign-out"),
    reload: vi.fn<() => void>(), stopSignals: () => {} };
  t.departure.__setDepartureDeps({ reload: t.reload }); t.boot.__setBootDeps({ reload: t.reload });
  t.stopSignals = t.boot.watchTabSignals(); tabs.push(t); return t;
}
const unload = (t: Tab) => { t.writer.__releaseWriter(); t.stopSignals(); };
const bootTab = async (id: string, phase: "ready" | "elsewhere" | "failed" = "ready") => {
  const t = await openTab(); t.boot.applySessionAccount(id);
  await vi.waitFor(() => expect(t.boot.bootPhase()).toBe(phase)); return t;
};
const waitReload = (t: Tab) => vi.waitFor(() => expect(t.reload).toHaveBeenCalledTimes(1));
const setLocks = (value: unknown) => Object.defineProperty(navigator, "locks", { value, configurable: true });
beforeEach(() => { resetBrowserStorage(); adoption.calls = []; adoption.fail = 0; setLocks(new FakeLocks()); });
afterEach(() => { for (const t of tabs.splice(0)) unload(t); vi.restoreAllMocks(); });

describe("cold-start binding and writer tabs", () => {
  it("binds once, adopts before ready, blocks on failure, and retries cleanly", async () => {
    const t = await openTab();
    expect(t.boot.applySessionAccount(A)).toBe("bound");
    await vi.waitFor(() => expect(t.boot.bootPhase()).toBe("ready"));
    expect([adoption.calls, t.account.isAccountReady()]).toEqual([[A], true]);
    expect([t.boot.applySessionAccount(A), t.boot.applySessionAccount(B)]).toEqual(["bound", "departing"]);
    await waitReload(t); expect(adoption.calls).toEqual([A]); unload(t);
    adoption.calls = []; adoption.fail = 2; vi.spyOn(console, "warn").mockImplementation(() => {});
    const f = await bootTab(A, "failed");
    expect([f.account.isAccountReady(), adoption.calls]).toEqual([false, [A, A]]);
    f.boot.retryBoot(); expect([f.reload.mock.calls.length, adoption.calls]).toEqual([1, [A, A]]);
    unload(f); await bootTab(A); expect(adoption.calls).toEqual([A, A, A]);
  });

  it("does not open a stored sign-in that another tab removed while this one waited for the lock", async () => {
    const one = await bootTab(A), two = await openTab(); let kept = true;
    two.boot.applySessionAccount(A, () => kept);
    await vi.waitFor(() => expect(two.boot.bootPhase()).toBe("elsewhere"));
    two.boot.applySessionAccount(A); // A live event for the same account keeps the check.
    two.boot.useHere(); kept = false; unload(one); await waitReload(two);
    expect([two.account.isAccountReady(), two.boot.bootPhase() === "ready"]).toEqual([false, false]);
  });

  it.each([[true, "Web Locks"], [false, "lease fallback"]])("keeps one writer and hands over (%s %s)", async (hasLocks) => {
    setLocks(hasLocks ? new FakeLocks() : undefined);
    const one = await bootTab(A); one.store.addExtra(DATE, extra("from-tab-1"));
    const two = await bootTab(A, "elsewhere"); expect(two.account.isAccountReady()).toBe(false);
    if (hasLocks) {
      expect(adoption.calls).toEqual([A]); one.store.addExtra(DATE, extra("from-tab-1-again"));
      expect(storedExtras()).toEqual(["from-tab-1", "from-tab-1-again"]);
    }
    one.reload.mockImplementation(() => unload(one)); two.boot.useHere(); await waitReload(one);
    await vi.waitFor(() => expect(two.boot.bootPhase()).toBe("ready"), { timeout: 3000 });
    two.store.addExtra(DATE, extra("from-tab-2"));
    const expected = hasLocks ? ["from-tab-1", "from-tab-1-again", "from-tab-2"] : ["from-tab-1", "from-tab-2"];
    expect(storedExtras()).toEqual(expected);
    if (hasLocks) { expect(() => one.store.addExtra(DATE, extra("late-tab-1"))).toThrow(); expect(storedExtras()).toEqual(expected); }
    await bootTab(A, "elsewhere");
  });
});

describe("fences, bfcache, sign-out and cross-tab signals", () => {
  it("refuses writes and leaves when a suspended tab's lease expires", async () => {
    setLocks(undefined);
    const one = await bootTab(A); one.store.addExtra(DATE, extra("from-tab-1"));
    const key = `smc:device:writer:${A}`;
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), until: Date.now() - 1 }));
    const two = await bootTab(A); two.store.addExtra(DATE, extra("from-tab-2"));
    expect(() => one.store.addExtra(DATE, extra("stale-tab-1"))).toThrow();
    expect(storedExtras()).toEqual(["from-tab-1", "from-tab-2"]);
    await waitReload(one); expect(storedExtras()).toEqual(["from-tab-1", "from-tab-2"]);
  });

  it("leaves at once on bfcache pageshow and server account mismatch", async () => {
    const t1 = await bootTab(A);
    window.dispatchEvent(Object.defineProperty(new Event("pageshow"), "persisted", { value: true }));
    expect(t1.departure.departurePhase()).not.toBe("none"); await waitReload(t1); unload(t1);
    const t2 = await bootTab(A); t2.boot.onAccountMismatch();
    expect([t2.departure.departurePhase(), t2.account.isAccountReady()]).toEqual(["leaving", false]);
    await waitReload(t2);
  });

  it.each([false, true])("never removes B's session when tapped as A (departing first: %s)", async (leaveFirst) => {
    const t = await bootTab(A);
    const auth = { signOut: vi.fn(async () => ({ error: null })),
      getSession: async () => ({ data: { session: { user: { id: B } } as unknown } }) };
    if (leaveFirst) t.boot.applySessionAccount(B);
    await t.signOut.signOutHere(auth, A); await waitReload(t); expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("propagates sign-out via BroadcastChannel, storage event, and secondary-tab change", async () => {
    const [one, two, other] = [await bootTab(A), await bootTab(A, "elsewhere"), await bootTab(B)];
    let session: unknown = { user: { id: A } };
    const auth = { signOut: vi.fn(async () => { session = null; return { error: null }; }),
      getSession: async () => ({ data: { session } }) };
    await one.signOut.signOutHere(auth, A);
    expect([auth.signOut.mock.calls.length, one.reload.mock.calls.length]).toEqual([1, 1]);
    await vi.waitFor(() => expect(two.departure.departurePhase()).not.toBe("none")); await waitReload(two);
    expect([two.account.currentAccountOrNull(), other.departure.departurePhase()]).toEqual([null, "none"]);
    unload(one); unload(two); unload(other);

    const w1 = await bootTab(A); const { TAB_SIGNAL_KEY } = await import("@/lib/device/tab-signal");
    window.dispatchEvent(new StorageEvent("storage", { key: TAB_SIGNAL_KEY,
      newValue: JSON.stringify({ type: "leaving", userId: A, nonce: "n-1", from: "other-tab" }) }));
    expect([w1.departure.departurePhase() !== "none", w1.account.isAccountReady()]).toEqual([true, false]);
    await vi.waitFor(() => expect(w1.account.currentAccountOrNull()).toBeNull()); unload(w1);

    const [writer, secondary] = [await bootTab(A), await bootTab(A, "elsewhere")];
    expect(secondary.boot.applySessionAccount(B)).toBe("departing");
    await vi.waitFor(() => expect(writer.departure.departurePhase()).not.toBe("none")); await waitReload(writer);
  });
});
