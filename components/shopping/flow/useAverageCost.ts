"use client";
import { useEffect, useState } from "react";
import type { AccountHandle } from "@/lib/device/account";
import { readAverage, type AverageAnswer, type AverageAsk } from "@/lib/shopping/average/client";

export type AverageCostState = { waiting: boolean; answer: AverageAnswer | null };
/** The average cost of the list. `ask` is null when there is nothing to ask: no list, another country, or a store with its own prices. `list` says what is open, with the amounts. */
export function useAverageCost(account: AccountHandle, ask: AverageAsk | null, list: string, read: typeof readAverage = readAverage): AverageCostState {
  const [got, setGot] = useState<{ key: string; answer: AverageAnswer | null } | null>(null);
  const periodId = ask?.periodId ?? null, lat = ask?.at?.lat ?? null, lon = ask?.at?.lon ?? null, key = JSON.stringify([periodId, lat, lon, list]);
  useEffect(() => {
    if (periodId === null) return;
    let live = true;
    void read(account, { periodId, at: lat !== null && lon !== null ? { lat, lon } : null }).then((answer) => { if (live) setGot({ key, answer }); });
    return () => { live = false; };
  }, [account, key, lat, lon, periodId, read]);
  const here = got?.key === key ? got : null;
  return { waiting: periodId !== null && here === null, answer: periodId === null ? null : here?.answer ?? null };
}
