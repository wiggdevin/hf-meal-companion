import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getByGtin, type CachedRevision } from "@/lib/db/catalog-cache";
import {
  addPendingScan, clearPendingScan, pendingScansKey, readPendingScans,
  rememberScan, resolveOffline, startPendingScanReplay,
} from "@/lib/barcode/scan-cache";
import { resetTestAccount } from "@/tests/helpers/account";
import { GTIN, NOW_ISO } from "./_helpers";

const rev = (id: number, cached_at = new Date().toISOString()): CachedRevision => ({
  revision_id: id, catalog_food_id: id * 10, description: "Apple & blueberry pouch",
  brand: "Ella's Kitchen", source: "off", version_label: "off-2026-09-19",
  per_100g: { energy_kcal: 60, iron: null }, portions: [], cached_at,
});
const withNow = async <T>(iso: string, fn: () => Promise<T>) => {
  const spy = vi.spyOn(Date, "now").mockReturnValue(Date.parse(iso));
  try { return await fn(); } finally { spy.mockRestore(); }
};
const store = new Map<string, string>();
beforeEach(async () => {
  await resetTestAccount();
  globalThis.indexedDB = new IDBFactory();
  store.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  });
});

describe("scan cache & pending queue", () => {
  it("stores, reads offline, overwrites by revision_id, expires at read time, and evicts stale rows", async () => {
    await rememberScan(GTIN, rev(34));
    expect([(await getByGtin(GTIN))?.revision_id, (await resolveOffline(GTIN))?.description,
      await resolveOffline("00000096385074")]).toEqual([34, "Apple & blueberry pouch", null]);
    await rememberScan(GTIN, { ...rev(34), description: "Renamed" });
    expect((await getByGtin(GTIN))?.description).toBe("Renamed");

    globalThis.indexedDB = new IDBFactory();
    await withNow("2026-07-01T00:00:00.000Z", () => rememberScan(GTIN, rev(34, "2026-07-01T00:00:00.000Z")));
    expect(await withNow(NOW_ISO, () => resolveOffline(GTIN))).toBeNull();
    await rememberScan("00000000000001", rev(1, "2026-06-01T00:00:00.000Z"));
    await withNow(NOW_ISO, () => rememberScan(GTIN, rev(34)));
    expect([await getByGtin("00000000000001"), (await getByGtin(GTIN))?.revision_id]).toEqual([undefined, 34]);
  });

  it("deduplicates, clears, survives corrupt JSON, replays on online event, and unsubscribes", async () => {
    addPendingScan(GTIN, NOW_ISO);
    addPendingScan(GTIN, "2026-09-19T12:00:05.000Z");
    expect(readPendingScans()).toEqual([{ gtin14: GTIN, at: NOW_ISO }]);
    expect(store.get(pendingScansKey()!)).toContain(GTIN);
    clearPendingScan(GTIN);
    store.set(pendingScansKey()!, "{{{");
    expect(readPendingScans()).toEqual([]);

    const listeners: Record<string, EventListener[]> = {};
    vi.stubGlobal("window", {
      addEventListener: (t: string, fn: EventListener) => { (listeners[t] ??= []).push(fn); },
      removeEventListener: (t: string, fn: EventListener) => { listeners[t] = (listeners[t] ?? []).filter((f) => f !== fn); },
    });
    addPendingScan(GTIN, NOW_ISO);
    const replay = vi.fn().mockResolvedValue(undefined);
    const stop = startPendingScanReplay(replay);
    listeners.online[0](new Event("online"));
    await vi.waitFor(() => expect(replay).toHaveBeenCalledWith(GTIN));
    expect(readPendingScans()).toEqual([]);
    stop();
    expect(listeners.online).toEqual([]);
  });
});
