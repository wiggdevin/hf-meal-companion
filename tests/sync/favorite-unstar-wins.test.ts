import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listFavorites, setFavorite } from "@/lib/favorites-client";
import { pullChanges, pushOutbox } from "@/lib/sync/client";
import { allOps } from "@/lib/sync/idb";
import { resetTestAccount } from "@/tests/helpers/account";
import { FakeSyncServer } from "@/tests/helpers/fake-sync-server";
import { device, onDevice } from "@/tests/helpers/sync-devices";
import type { AccountHandle } from "@/lib/device/account";

vi.mock("@/lib/sync/food-refs", () => ({ loadAccountFoodSnapshot: async () => ({ foods: [], prefs: [], refs: [] }) }));

const FOOD = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
let server: FakeSyncServer; let h: AccountHandle;
beforeEach(async () => { vi.useFakeTimers({ toFake: ["Date"] }); h = await resetTestAccount(); server = new FakeSyncServer(); });
afterEach(() => vi.useRealTimers());

const tick = () => vi.setSystemTime(Date.now() + 120_000);
const drain = async () => {
  for (let i = 0; i < 6 && (await allOps(h)).length; i++) { tick(); await pushOutbox(h, { fetchFn: server.fetch }); }
  expect(await allOps(h)).toEqual([]);
};
const pull = () => pullChanges(h, undefined, { fetchFn: server.fetch });
const star = (on: boolean) => setFavorite("food", FOOD, on, { name: "Rice" }, h);
const expectUnstarred = async () => {
  expect(server.row("favorites_foods", FOOD)?.deleted_at).toBeTruthy();
  await pull();
  expect(await listFavorites()).toEqual([]);
};

describe("a newer unstar beats an older offline star (LOG-15)", () => {
  it("drops a first-time star made before another phone unstarred", async () => {
    const a = device(), b = device();
    await onDevice(a); await star(true);
    await onDevice(b); tick(); await star(true); await drain(); tick(); await star(false); await drain();
    await onDevice(a); await drain();
    await expectUnstarred();
  });
});
