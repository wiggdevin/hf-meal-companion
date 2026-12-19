// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { forgetUnsavedPrefRefs } from "@/lib/foods/pref-ref-store";
import { __resetFoodMembershipState, readFoodMembership, restoreQueuedMemberships,
  setFoodMembership } from "@/lib/foods/prefs-client";
import { SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { avoidedLine, localAvoids } from "@/lib/recipes/local-avoid";
import { __resetStoreCache, loadStore } from "@/lib/store";
import { startAccountSync } from "@/lib/sync/account-sync";
import { allOps, deleteOp } from "@/lib/sync/idb";
import { resetTestAccount } from "@/tests/helpers/account";
import { FOOD_PREF_REFS_KEY } from "./_ui_fixtures";

let h: AccountHandle, full = false;
const rpc = vi.fn(async () => ({ data: null, error: { message: "offline" } }));
const sb = () => ({ supabase: { rpc } as never });
const queued = async () => (await allOps(h)).map((op) => [op.payload.status, op.payload.rev]);
const held = (name: string) => avoidedLine([{ name }], localAvoids(loadStore().foods));
const reload = () => { __resetFoodMembershipState(); __resetStoreCache(); };
const memoryStorage = (): Storage => {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; }, clear: () => data.clear(), getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null, removeItem: (k) => { data.delete(k); },
    setItem: (k, v) => { if (full) throw new DOMException("full", "QuotaExceededError"); data.set(k, v); },
  };
};
beforeEach(async () => {
  full = false; h = await resetTestAccount(); globalThis.indexedDB = new IDBFactory();
  vi.stubGlobal("crypto", webcrypto); vi.stubGlobal("localStorage", memoryStorage());
  __resetStoreCache(); __resetFoodMembershipState(); rpc.mockClear();
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); forgetUnsavedPrefRefs(); });

describe("Avoid made while localStorage is full", () => {
  it("queues immediately, holds in memory, survives reload offline, and respects cross-tab overwrites", async () => {
    full = true; await setFoodMembership("Noodles", "avoid", sb());
    expect([await queued(), readFoodMembership(h.userId, "noodles")?.status, readFoodMembership(h.userId, "noodles")?.rev,
      held("Noodles, cooked")]).toEqual([[["avoid", 1]], "avoid", 1, "Noodles, cooked"]);
    reload(); expect(held("Noodles")).toBeUndefined();
    const announced = vi.fn(); window.addEventListener(SYNCED_EVENT, announced);
    const stop = startAccountSync(h, { run: async () => {}, flushUndos: async () => {}, rollTargetDay: () => false });
    await vi.waitFor(() => expect(held("Noodles")).toBe("Noodles"));
    await vi.waitFor(() => expect(announced).toHaveBeenCalled());
    stop(); window.removeEventListener(SYNCED_EVENT, announced);
    expect([await queued(), await restoreQueuedMemberships(h)]).toEqual([[["avoid", 1]], 0]);
    full = false;
    localStorage.setItem(FOOD_PREF_REFS_KEY, JSON.stringify({
      [h.userId]: { "membership:noodles": { status: "eats", note: null, rev: 9 } },
    }));
    expect(readFoodMembership(h.userId, "noodles")).toMatchObject({ status: "eats", rev: 9 });
  });
  it.each([["same page", false], ["after reload", true]])(
    "undoes a queued Favored mark the phone could not store (%s)", async (_l, reloads) => {
      await setFoodMembership("Noodles", "avoid", sb());
      await deleteOp(h, (await allOps(h))[0].op_id);
      full = true; await setFoodMembership("Noodles", "eats", sb());
      if (reloads) reload();
      await setFoodMembership("Noodles", "avoid", sb());
      expect(await queued()).toEqual([["eats", 2], ["avoid", 3]]);
    });
  it("never sends an ack ahead of an older queued mark, and fails loudly if IDB is also full", async () => {
    await setFoodMembership("Noodles", "eats", sb());
    await setFoodMembership("Noodles", "avoid", { ...sb(), acknowledge: true });
    expect([rpc.mock.calls.length, (await queued()).at(-1)]).toEqual([0, ["avoid", 2]]);
    full = true;
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    await expect(setFoodMembership("Rice", "avoid", sb())).rejects.toThrow();
    expect(readFoodMembership(h.userId, "rice")).toBeUndefined();
  });
});
