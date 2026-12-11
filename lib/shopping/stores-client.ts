/**
 * The phone's side of saved stores (Phase 20 2a, spec D2/D3): every call goes out under the account
 * handle it is given, so an answer for an account that has since changed is never acted on
 * (`accountFetch` throws `AccountChanged`). The account holds the stores; this device holds none.
 */
import { AccountChanged, accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { SHOPPING_COMING_SOON } from "@/lib/recipe-pilot-copy";
import { parseSavedStore, STORE_ID_MAX, STORE_NAME_MAX, type SavedStore } from "@/lib/shopping/saved-stores";

/** What the server needs to save one store. Coordinates are both or neither. */
export type StoreInput = { placeId: string; name: string; lat?: number; lon?: number };

/** One edit of a saved store's walk order (spec D4); each op touches only the fields it names. */
export type StoreOp =
  | { op: "suggest"; placeId: string; order: string[] }
  | { op: "set_order"; placeId: string; order: string[] | null; rev: number }
  | { op: "accept_suggestion"; placeId: string; suggestedAt: string }
  | { op: "dismiss_suggestion"; placeId: string; suggestedAt: string };

/** A failed store call; `code` is the server's error word ("store_limit", "stale_store", ...). */
export class StoreRequestFailed extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); this.name = "StoreRequestFailed"; }
}

/** What a successful write changed, told to every screen that shows the account's stores. */
export type StoresChange =
  | { kind: "put"; store: SavedStore }
  | { kind: "remove"; placeId: string }
  | { kind: "replace"; stores: SavedStore[] };
type Listener = (change: StoresChange, epoch: number) => void;
const listeners = new Set<Listener>();
/** Hears every store write made under any account handle; `epoch` says which account bound it. */
export function onStoresChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
const emit = (h: AccountHandle, change: StoresChange) => { for (const listener of [...listeners]) listener(change, h.epoch); };

/** Sorts as the server does: by name, then place id. */
export function byName(rows: readonly SavedStore[]): SavedStore[] {
  return [...rows].sort((a, b) => a.name.localeCompare(b.name) || a.placeId.localeCompare(b.placeId));
}

const json = (method: string, value: unknown): RequestInit => ({ method, cache: "no-store",
  headers: { "content-type": "application/json" }, body: JSON.stringify(value) });

async function codeOf(h: AccountHandle, res: Response): Promise<string> {
  try {
    const body = await accountJson<{ error?: unknown } | null>(h, res);
    return typeof body?.error === "string" ? body.error : "";
  } catch (cause) {
    if (cause instanceof AccountChanged) throw cause;
    return "";
  }
}

const COPY: Record<string, string> = {
  recipe_pilot_unavailable: SHOPPING_COMING_SOON,
  store_limit: "You can save up to 12 stores. Remove one to add another.",
  stale_store: "That store changed on another device. Try again.",
  stale_suggestion: "That suggestion is out of date.",
};

async function failure(h: AccountHandle, res: Response, fallback: string): Promise<StoreRequestFailed> {
  const code = await codeOf(h, res);
  return new StoreRequestFailed(COPY[code] ?? fallback, res.status, code);
}

const parsed = (rows: unknown): SavedStore[] | null => !Array.isArray(rows) ? null
  : rows.flatMap((row) => { const store = parseSavedStore(row); return store ? [store] : []; });

/** The account's saved stores in name order, or null when they could not be read this time. */
export async function loadStores(h: AccountHandle): Promise<SavedStore[] | null> {
  let res: Response;
  try { res = await accountFetch(h, "/api/shopping/stores", { cache: "no-store" }, { budget: "prefs" }); }
  catch (cause) {
    if (cause instanceof AccountChanged) throw cause;
    return null;
  }
  if (!res.ok) { await codeOf(h, res); return null; }
  return parsed((await accountJson<{ stores?: unknown }>(h, res))?.stores);
}

async function oneStore(h: AccountHandle, res: Response, fallback: string): Promise<SavedStore> {
  if (!res.ok) throw await failure(h, res, fallback);
  const store = parseSavedStore((await accountJson<{ store?: unknown }>(h, res))?.store);
  if (!store) throw new StoreRequestFailed(fallback, res.status, "bad_answer");
  emit(h, { kind: "put", store });
  return store;
}

/** Saves a store, or renames one already saved. */
export async function saveStore(h: AccountHandle, input: StoreInput): Promise<SavedStore> {
  return oneStore(h, await accountFetch(h, "/api/shopping/stores", json("PUT", input), { budget: "commit" }),
    "That store didn't save. Try again.");
}

/** Edits a store's walk order. */
export async function patchStore(h: AccountHandle, body: StoreOp): Promise<SavedStore> {
  return oneStore(h, await accountFetch(h, "/api/shopping/stores", json("PATCH", body), { budget: "commit" }),
    "That order didn't save. Try again.");
}

/** Removes a saved store; one already gone counts as removed. */
export async function removeStore(h: AccountHandle, placeId: string): Promise<void> {
  const res = await accountFetch(h, "/api/shopping/stores", json("DELETE", { placeId }), { budget: "commit" });
  if (!res.ok) throw await failure(h, res, "That store didn't remove. Try again.");
  emit(h, { kind: "remove", placeId });
}

/**
 * Moves the picks this phone kept in its browser onto the account. Answers the account's whole
 * list on a 200 (the caller may then clear its local copy) and null on anything else (it keeps it).
 */
export async function importStores(h: AccountHandle, picks: readonly { id: string | null; name: string }[]):
  Promise<SavedStore[] | null> {
  let res: Response;
  // A name over the cap is cut and an id over it is not sent, so one odd pick can never fail the lot.
  const stores = picks.map((pick) => ({ id: pick.id && pick.id.length <= STORE_ID_MAX ? pick.id : null,
    name: pick.name.trim().slice(0, STORE_NAME_MAX) }));
  try { res = await accountFetch(h, "/api/shopping/stores/import", json("POST", { stores }), { budget: "commit" }); }
  catch (cause) {
    if (cause instanceof AccountChanged) throw cause;
    return null;
  }
  // Only a plain 200 says every pick is on the account; any other answer keeps the browser's copy.
  if (res.status !== 200) { await codeOf(h, res); return null; }
  const list = parsed((await accountJson<{ stores?: unknown }>(h, res))?.stores);
  if (list) emit(h, { kind: "replace", stores: list });
  return list;
}
