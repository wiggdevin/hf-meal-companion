// @vitest-environment jsdom
/**
 * JA-014: an Avoid made while localStorage is full. The queued op is the durable record, so the mark
 * holds on this phone at once, after a reload too, and the server ends at it; a mark that could not
 * even be queued is an error the caller shows, never a save.
 */
import { webcrypto } from "node:crypto";
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { forgetUnsavedPrefRefs } from "@/lib/foods/pref-ref-store";
import {
  __resetFoodMembershipState, readFoodMembership, restoreQueuedMemberships, setFoodMembership,
} from "@/lib/foods/prefs-client";
import { avoidedLine, localAvoids } from "@/lib/recipes/local-avoid";
import { SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { __resetStoreCache, loadStore } from "@/lib/store";
import { startAccountSync } from "@/lib/sync/account-sync";
import { allOps, deleteOp } from "@/lib/sync/idb";
import { resetTestAccount } from "@/tests/helpers/account";

let h: AccountHandle;
let full = false;
const rpc = vi.fn(async () => ({ data: null, error: { message: "offline" } }));
const client = () => ({ rpc }) as never;

function storage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    clear: () => data.clear(), getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null, removeItem: (key) => { data.delete(key); },
    setItem: (key, value) => {
      if (full) throw new DOMException("full", "QuotaExceededError");
      data.set(key, value);
    },
  };
}
const queued = async () => (await allOps(h)).map((op) => [op.payload.status, op.payload.rev]);
const held = (name: string) => avoidedLine([{ name }], localAvoids(loadStore().foods));
/** A reload: the stored blobs and the outbox stay, everything in memory is gone. */
const reload = () => { __resetFoodMembershipState(); __resetStoreCache(); };

beforeEach(async () => {
  full = false;
  h = await resetTestAccount();
  globalThis.indexedDB = new IDBFactory();
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("localStorage", storage());
  __resetStoreCache(); __resetFoodMembershipState();
  rpc.mockClear();
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); forgetUnsavedPrefRefs(); });

describe("an Avoid made while the phone's storage is full", () => {
  it("is queued and holds on this phone at once", async () => {
    full = true;
    await setFoodMembership("Noodles", "avoid", { supabase: client() });
    expect(await queued()).toEqual([["avoid", 1]]);
    expect(readFoodMembership(h.userId, "noodles")).toMatchObject({ status: "avoid", rev: 1 });
    expect(held("Noodles, cooked")).toBe("Noodles, cooked");
  });

  it("holds again after a reload with no network, and queues nothing new", async () => {
    full = true;
    await setFoodMembership("Noodles", "avoid", { supabase: client() });
    reload();
    expect(held("Noodles")).toBeUndefined();
    const announced = vi.fn();
    window.addEventListener(SYNCED_EVENT, announced);
    const stop = startAccountSync(h, { run: async () => {}, flushUndos: async () => {}, rollTargetDay: () => false });
    await vi.waitFor(() => expect(held("Noodles")).toBe("Noodles"));
    await vi.waitFor(() => expect(announced).toHaveBeenCalled());
    stop();
    window.removeEventListener(SYNCED_EVENT, announced);
    expect(await queued()).toEqual([["avoid", 1]]);
    expect(await restoreQueuedMemberships(h)).toBe(0);
  });

  it.each([["in the same page", false], ["after a reload", true]])(
    "a repeat Avoid still undoes a queued Favored mark the phone could not store, %s", async (_name, reloads) => {
      await setFoodMembership("Noodles", "avoid", { supabase: client() });
      await deleteOp(h, (await allOps(h))[0].op_id); // it synced
      full = true;
      await setFoodMembership("Noodles", "eats", { supabase: client() });
      if (reloads) reload();
      await setFoodMembership("Noodles", "avoid", { supabase: client() });
      expect(await queued()).toEqual([["eats", 2], ["avoid", 3]]);
    });

  it("never sends its acknowledgement ahead of an older queued mark, which would then win", async () => {
    await setFoodMembership("Noodles", "eats", { supabase: client() });
    await setFoodMembership("Noodles", "avoid", { supabase: client(), acknowledge: true });
    expect(rpc).not.toHaveBeenCalled();
    expect((await queued()).at(-1)).toEqual(["avoid", 2]);
  });

  it("fails out loud, and is not shown as held, when the outbox cannot take it either", async () => {
    full = true;
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await expect(setFoodMembership("Noodles", "avoid", { supabase: client() })).rejects.toThrow();
    expect(readFoodMembership(h.userId, "noodles")).toBeUndefined();
  });

  it("a later mark from another tab stands over the copy held in memory", async () => {
    full = true;
    await setFoodMembership("Noodles", "avoid", { supabase: client() });
    full = false;
    localStorage.setItem("meal-companion:food-pref-refs", JSON.stringify({
      [h.userId]: { "membership:noodles": { status: "eats", note: null, rev: 9 } } }));
    expect(readFoodMembership(h.userId, "noodles")).toMatchObject({ status: "eats", rev: 9 });
  });
});
