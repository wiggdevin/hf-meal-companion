"use client";
/** The phone's side of the average cost. It is an extra: when it does not come, the page says nothing about it. */
import { accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { jsonInit } from "@/lib/shopping/client-http";
import { finite, text, textOrNull } from "@/lib/shopping/shared";

export type AverageAsk = { periodId: string; at: { lat: number; lon: number } | null };
export type AverageAnswer = {
  /** Whole dollars, before tax. */
  total: number;
  /** How many of the foods have a published price, and the names of the others. */
  priced: number; foods: number; unpriced: string[];
  /** The foods counted as one pack, one piece or one pound, because the app cannot tell how much of them is needed. */
  single: string[];
  /** The state whose price level is in the total. Null is the US average. */
  state: string | null;
  /** The month of the monthly prices ("2026-11") and the year of the produce prices, each only when some of the total is from them, and the year of the state's level. */
  month: string | null; produceYear: number | null; levelYear: number | null; readOn: string;
};
const year = (v: unknown): v is number | null => v === null || finite(v);
const texts = (v: unknown): v is string[] => Array.isArray(v) && v.every(text);
const isAnswer = (v: unknown): v is AverageAnswer => {
  const r = (v ?? {}) as Record<string, unknown>;
  return finite(r.total) && finite(r.priced) && finite(r.foods) && texts(r.unpriced) && texts(r.single) && textOrNull(r.state)
    && (r.month === null || (text(r.month) && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(r.month))) && year(r.produceYear) && year(r.levelYear) && Date.parse(`${r.readOn}T12:00:00Z`) > 0;
};
/** A total for a small part of the list would read as the price of all of it. */
export const worthShowing = (a: AverageAnswer): boolean => a.total > 0 && a.priced * 2 >= a.foods;
export async function readAverage(account: AccountHandle, ask: AverageAsk, opts: { fetchImpl?: typeof fetch } = {}): Promise<AverageAnswer | null> {
  try {
    const res = await accountFetch(account, "/api/shopping/average", jsonInit("POST", ask), { budget: "places", ...opts });
    const body = res.ok ? await accountJson<unknown>(account, res) : null;
    return isAnswer(body) && worthShowing(body) ? body : null;
  } catch { return null; }
}
