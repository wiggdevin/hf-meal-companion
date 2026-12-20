import { AccountChanged, accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { SHOPPING_COMING_SOON } from "@/lib/recipe-pilot-copy";
import { jsonInit, readErrorCode } from "@/lib/shopping/client-http";
import { parseSavedStore, STORE_ID_MAX, STORE_NAME_MAX, type SavedStore } from "@/lib/shopping/saved-stores";

export type StoreInput = { placeId: string; name: string; lat?: number; lon?: number };
export type StoreOp =
  | { op: "suggest"; placeId: string; order: string[] }
  | { op: "set_order"; placeId: string; order: string[] | null; rev: number }
  | { op: "accept_suggestion"; placeId: string; suggestedAt: string }
  | { op: "dismiss_suggestion"; placeId: string; suggestedAt: string };
export class StoreRequestFailed extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); this.name = "StoreRequestFailed"; }
}
export type StoresChange =
  | { kind: "put"; store: SavedStore } | { kind: "remove"; placeId: string } | { kind: "replace"; stores: SavedStore[] };

type Listener = (change: StoresChange, epoch: number) => void;
const listeners = new Set<Listener>();
export const onStoresChange = (listener: Listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const emit = (h: AccountHandle, change: StoresChange) => { for (const l of [...listeners]) l(change, h.epoch); };
export const byName = (rows: readonly SavedStore[]) => [...rows].sort((a, b) => a.name.localeCompare(b.name) || a.placeId.localeCompare(b.placeId));

const COPY: Record<string, string> = {
  recipe_pilot_unavailable: SHOPPING_COMING_SOON,
  store_limit: "You can save up to 12 stores. Remove one to add another.",
  stale_store: "That store changed on another device. Try again.",
  stale_suggestion: "That suggestion is out of date.",
};
const failure = async (h: AccountHandle, res: Response, fallback: string) => {
  const code = await readErrorCode(h, res);
  return new StoreRequestFailed(COPY[code] ?? fallback, res.status, code);
};
const parseList = (rows: unknown): SavedStore[] | null =>
  Array.isArray(rows) ? rows.flatMap((row) => { const s = parseSavedStore(row); return s ? [s] : []; }) : null;

async function oneStore(h: AccountHandle, res: Response, fallback: string): Promise<SavedStore> {
  if (!res.ok) throw await failure(h, res, fallback);
  const store = parseSavedStore((await accountJson<{ store?: unknown }>(h, res))?.store);
  if (!store) throw new StoreRequestFailed(fallback, res.status, "bad_answer");
  emit(h, { kind: "put", store });
  return store;
}
export async function loadStores(h: AccountHandle): Promise<SavedStore[] | null> {
  let res: Response;
  try { res = await accountFetch(h, "/api/shopping/stores", { cache: "no-store" }, { budget: "prefs" }); }
  catch (cause) { if (cause instanceof AccountChanged) throw cause; return null; }
  if (!res.ok) { await readErrorCode(h, res); return null; }
  return parseList((await accountJson<{ stores?: unknown }>(h, res))?.stores);
}
export const saveStore = async (h: AccountHandle, input: StoreInput) =>
  oneStore(h, await accountFetch(h, "/api/shopping/stores", jsonInit("PUT", input), { budget: "commit" }), "That store didn't save. Try again.");
export const patchStore = async (h: AccountHandle, body: StoreOp) =>
  oneStore(h, await accountFetch(h, "/api/shopping/stores", jsonInit("PATCH", body), { budget: "commit" }), "That order didn't save. Try again.");
export async function removeStore(h: AccountHandle, placeId: string): Promise<void> {
  const res = await accountFetch(h, "/api/shopping/stores", jsonInit("DELETE", { placeId }), { budget: "commit" });
  if (!res.ok) throw await failure(h, res, "That store didn't remove. Try again.");
  emit(h, { kind: "remove", placeId });
}
export async function importStores(h: AccountHandle, picks: readonly { id: string | null; name: string }[]): Promise<SavedStore[] | null> {
  const stores = picks.map((p) => ({ id: p.id && p.id.length <= STORE_ID_MAX ? p.id : null, name: p.name.trim().slice(0, STORE_NAME_MAX) }));
  let res: Response;
  try { res = await accountFetch(h, "/api/shopping/stores/import", jsonInit("POST", { stores }), { budget: "commit" }); }
  catch (cause) { if (cause instanceof AccountChanged) throw cause; return null; }
  if (res.status !== 200) { await readErrorCode(h, res); return null; }
  const list = parseList((await accountJson<{ stores?: unknown }>(h, res))?.stores);
  if (list) emit(h, { kind: "replace", stores: list });
  return list;
}
