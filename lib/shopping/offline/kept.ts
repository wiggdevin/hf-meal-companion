"use client";
/** The last answers that the Shop page read, kept on this phone. They show the list when a read is slow or there is no connection. */
import type { AccountHandle } from "@/lib/device/account";
import { isDeadline } from "@/lib/fetch-with-deadline";
import { isNetworkMessage } from "@/lib/errors/user-message";
import type { ShoppingSnapshot } from "@/lib/shopping-client";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { PantryItem, ShoppingPeriod } from "@/lib/shopping/types";
import type { Aisle } from "@/lib/foods/aisle";
import { getMeta, putMeta } from "@/lib/sync/idb";

export type KeptList = { periods: ShoppingPeriod[]; snapshot: ShoppingSnapshot; pantry: PantryItem[] };
type Kept = { list: KeptList; stores: SavedStore[]; sections: [string, Aisle][] };

/** Nobody answered: no signal, or none good enough. The server did not say no. */
export const noAnswer = (cause: unknown): boolean =>
  isDeadline(cause) || (cause instanceof TypeError && (navigator.onLine === false || isNetworkMessage(cause.message)));

/** Never fails, and answers whether it is kept: a phone that cannot keep it still works with a connection. */
export const keepCopy = <K extends keyof Kept>(h: AccountHandle, what: K, value: Kept[K]): Promise<boolean> =>
  putMeta(h, `shopping_${what}`, value).then(() => true, () => false);
const read = <K extends keyof Kept>(h: AccountHandle, what: K): Promise<unknown> => getMeta(h, `shopping_${what}`).catch(() => undefined);

export async function keptList(h: AccountHandle): Promise<KeptList | null> {
  const value = await read(h, "list") as Partial<KeptList> | undefined;
  return Array.isArray(value?.periods) && Array.isArray(value.pantry) && Array.isArray(value.snapshot?.lines) ? value as KeptList : null;
}
export async function keptRows<K extends "stores" | "sections">(h: AccountHandle, what: K): Promise<Kept[K] | null> {
  const value = await read(h, what);
  return Array.isArray(value) ? value as Kept[K] : null;
}
