"use client";
/** The phone's side of the prices per store. They are an extra: when they do not come, or outside the US, the answer is null and the page says nothing about them. */
import { accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { jsonInit } from "@/lib/shopping/client-http";
import type { StorePrice, StorePrices } from "@/lib/shopping/receipt/compare";
import { finite, text } from "@/lib/shopping/shared";

/** `periodId` null: there is no list yet, so a store only gets its level. */
export type StorePricesAsk = { periodId: string | null; stores: readonly string[]; at: { lat: number; lon: number } | null };
/** As many as the server takes. */
export const STORES_MAX = 40;
const isPrice = (v: unknown): v is StorePrice => {
  const r = (v ?? {}) as Record<string, unknown>;
  return text(r.store) && finite(r.percent) && r.percent > -100 && (r.total === null || (finite(r.total) && r.total > 0)) && finite(r.known) && ["own", "shared", "both"].includes(String(r.from))
    && (r.people === null || finite(r.people)) && (r.month === null || (text(r.month) && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(r.month)));
};
const isList = (v: unknown): v is NonNullable<StorePrices["list"]> => { const r = (v ?? {}) as Record<string, unknown>; return finite(r.priced) && finite(r.foods) && r.priced > 0 && r.priced <= r.foods; };
export async function readStorePrices(account: AccountHandle, ask: StorePricesAsk, opts: { fetchImpl?: typeof fetch } = {}): Promise<StorePrices | null> {
  try {
    const res = await accountFetch(account, "/api/shopping/compare", jsonInit("POST", ask), { budget: "places", ...opts });
    const body = res.ok ? await accountJson<{ stores?: unknown; list?: unknown } | null>(account, res) : null;
    if (!Array.isArray(body?.stores)) return null;
    // A total has to say what it is for.
    const list = isList(body.list) ? body.list : null;
    return { list, stores: body.stores.filter(isPrice).filter((p) => p.total === null || list) };
  } catch { return null; }
}
