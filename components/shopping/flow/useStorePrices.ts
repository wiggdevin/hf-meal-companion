"use client";
import { useEffect, useMemo, useState } from "react";
import type { AccountHandle } from "@/lib/device/account";
import type { StorePrice, StorePrices } from "@/lib/shopping/receipt/compare";
import { readStorePrices, type StorePricesAsk } from "@/lib/shopping/receipt/prices-client";

/** The prices by the name of the store. A store that receipts say too little about is not in it. `answered` is false when they did not come: then nothing is known, also not that there are none. */
export type StorePricesState = { waiting: boolean; answered: boolean; prices: ReadonlyMap<string, StorePrice>; list: StorePrices["list"] };
const NONE: ReadonlyMap<string, StorePrice> = new Map();
/** What the stores cost, from receipts. `ask` is null when there is nothing to ask. `list` says what is open, with the amounts. */
export function useStorePrices(account: AccountHandle, ask: StorePricesAsk | null, list: string, read: typeof readStorePrices = readStorePrices): StorePricesState {
  const [got, setGot] = useState<{ key: string; answer: StorePrices | null } | null>(null), body = ask && JSON.stringify(ask), key = JSON.stringify([body, ask?.periodId ? list : null]);
  useEffect(() => {
    if (body === null) return;
    let live = true;
    void read(account, JSON.parse(body) as StorePricesAsk).then((answer) => { if (live) setGot({ key, answer }); });
    return () => { live = false; };
  }, [account, body, key, read]);
  const here = body !== null && got?.key === key ? got : null, answer = here?.answer ?? null;
  const prices = useMemo(() => (answer ? new Map(answer.stores.map((row) => [row.store, row])) : NONE), [answer]);
  return { waiting: body !== null && here === null, answered: answer !== null, prices, list: answer?.list ?? null };
}
