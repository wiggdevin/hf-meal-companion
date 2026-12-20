/** Isolated IndexedDB + localStorage device contexts for multi-device sync tests. */
import { IDBFactory } from "fake-indexeddb";
import { __resetStoreCache } from "@/lib/store";
import { closeAllAccountDbs } from "@/lib/sync/idb";
export type Device = { idb: IDBFactory; window: EventTarget & { localStorage: Storage } };
export function device(): Device {
  const m = new Map<string, string>();
  const localStorage = {
    getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)); },
    removeItem: (k: string) => { m.delete(k); },
  } as Storage;
  return { idb: new IDBFactory(), window: Object.assign(new EventTarget(), { localStorage }) };
}
export async function onDevice(d: Device): Promise<void> {
  await closeAllAccountDbs(); globalThis.indexedDB = d.idb;
  (globalThis as { window?: unknown }).window = d.window; __resetStoreCache();
}
