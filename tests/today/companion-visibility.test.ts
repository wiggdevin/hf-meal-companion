// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  COMPANION_VISIBILITY_EVENT, CompanionsHiddenFull, hiddenCompanions, setCompanionShown,
  useCompanionShown, withCompanionShown, writeCompanionShown,
} from "@/lib/today/companion-visibility";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { OUTBOX_QUEUED_EVENT } from "@/lib/sync/outbox";
import type { MascotKey } from "@/lib/profile/mascot";
import { deferred } from "./_fixtures";

type Handle = { userId: string; epoch: number };
const account = vi.hoisted(() => ({ current: { userId: "a", epoch: 1 } as Handle | null }));
const same = (h: Handle) => account.current?.userId === h.userId && account.current.epoch === h.epoch;
const store = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }));
type Mutate = (r: Record<string, unknown>) => { row: Record<string, unknown>; op: { payload: Record<string, unknown>; base_rev: number | null } };
const mirror = vi.hoisted(() => ({ row: {} as Record<string, unknown>, ops: [] as { payload: Record<string, unknown>; base_rev: number | null }[] }));

vi.mock("@/lib/device/account", async (o) => ({
  ...(await o<typeof import("@/lib/device/account")>()),
  currentAccountOrNull: () => account.current,
  assertCurrent: (h: Handle) => { if (!same(h)) throw new Error("account changed"); },
}));
vi.mock("@/lib/store", () => ({
  loadStore: () => ({ settings: { ...store.settings } }),
  saveStoreFor: (h: Handle, next: { settings: Record<string, unknown> }) => {
    if (!same(h)) throw new Error("account changed");
    store.settings = { ...next.settings };
  },
}));
vi.mock("@/lib/sync/outbox", async (o) => ({
  ...(await o<typeof import("@/lib/sync/outbox")>()),
  mutateUserSettings: async (_h: unknown, mutate: Mutate) => { const { row, op } = mutate(mirror.row); mirror.row = row; mirror.ops.push(op); },
}));

const write = vi.fn<(h: Handle, key: MascotKey, shown: boolean) => Promise<void>>();
beforeEach(() => {
  store.settings = {}; account.current = { userId: "a", epoch: 1 };
  mirror.row = { rev: 4 }; mirror.ops = []; write.mockReset().mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("companion visibility", () => {
  it("dedupes known hidden keys, updates mirror preserving unknown keys, and enforces cap of 8", async () => {
    expect(hiddenCompanions({ companionsHidden: ["peapod", "dragon", "peapod", "sprout"] })).toEqual(["peapod", "sprout"]);
    expect(hiddenCompanions({})).toEqual([]);
    expect(withCompanionShown(["sprout", "peapod"], "sprout", true)).toEqual(["peapod"]);
    expect(withCompanionShown(["peapod"], "sprout", false)).toEqual(["peapod", "sprout"]);
    expect(withCompanionShown(["sprout"], "sprout", false)).toEqual(["sprout"]);
    mirror.row = { rev: 4, companions_hidden: ["dragon", "peapod"], mascot: "sprout" };
    const told = vi.fn();
    window.addEventListener(OUTBOX_QUEUED_EVENT, told);
    await writeCompanionShown({ userId: "a", epoch: 1 }, "sprout", false);
    await writeCompanionShown({ userId: "a", epoch: 1 }, "peapod", true);
    window.removeEventListener(OUTBOX_QUEUED_EVENT, told);
    expect(mirror.row.companions_hidden).toEqual(["dragon", "sprout"]);
    expect(mirror.ops[0]).toMatchObject({ payload: { companions_hidden: ["dragon", "peapod", "sprout"], mascot: "sprout" }, base_rev: 4 });
    expect(told).toHaveBeenCalledTimes(2);
    mirror.row = { rev: 4, companions_hidden: ["a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8"] };
    mirror.ops = [];
    await expect(writeCompanionShown({ userId: "a", epoch: 1 }, "sprout", false)).rejects.toBeInstanceOf(CompanionsHiddenFull);
    expect(mirror.ops).toHaveLength(0);
  });

  it("applies optimistically, handles concurrent pulls/failures, and blocks cross-account writes", async () => {
    const told = vi.fn();
    window.addEventListener(COMPANION_VISIBILITY_EVENT, told);
    await setCompanionShown("sprout", false, { write });
    window.removeEventListener(COMPANION_VISIBILITY_EVENT, told);
    expect(store.settings.companionsHidden).toEqual(["sprout"]);
    expect(write.mock.calls[0]).toEqual([{ userId: "a", epoch: 1 }, "sprout", false]);
    expect(told).toHaveBeenCalled();
    store.settings = { companionsHidden: ["dragon"] };
    await setCompanionShown("sprout", false, { write });
    expect(store.settings.companionsHidden).toEqual(["dragon", "sprout"]);
    write.mockClear(); store.settings = {};
    const g1 = deferred(); write.mockImplementationOnce(() => g1.promise);
    const p1 = setCompanionShown("peapod", false, { write }), p2 = setCompanionShown("sprout", false, { write });
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    store.settings = { companionsHidden: [] }; g1.resolve(); await p1; await p2;
    expect(store.settings.companionsHidden).toEqual(["peapod", "sprout"]);
    write.mockClear(); store.settings = { companionsHidden: ["peapod"] };
    const g2 = deferred(); write.mockImplementationOnce(() => g2.promise);
    const f1 = setCompanionShown("sprout", false, { write }), f2 = setCompanionShown("peapod", true, { write });
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    g2.reject(new Error("offline")); await expect(f1).rejects.toThrow("offline"); await f2;
    expect(store.settings.companionsHidden).toEqual([]);
    await expect(setCompanionShown("sprout", false, { h: null, write })).rejects.toThrow("No account");
    write.mockClear();
    const g3 = deferred(); write.mockImplementationOnce(() => g3.promise);
    const blk = setCompanionShown("blueberry", false, { write });
    const wait = setCompanionShown("sprout", false, { write }).catch((e: Error) => e);
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    account.current = { userId: "b", epoch: 2 }; g3.resolve(); await blk;
    expect(((await wait) as Error).message).toBe("account changed");
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("useCompanionShown tracks visibility and sync events", () => {
    const { result } = renderHook(() => useCompanionShown("sprout"));
    expect(result.current).toBe(true);
    store.settings = { companionsHidden: ["sprout"] };
    act(() => { window.dispatchEvent(new Event(COMPANION_VISIBILITY_EVENT)); });
    expect(result.current).toBe(false);
    store.settings = { companionsHidden: [] };
    act(() => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
    expect(result.current).toBe(true);
  });
});
