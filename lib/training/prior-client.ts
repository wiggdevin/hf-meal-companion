// Online-only read of prior performance for one exercise (GET /api/training/prior).
import { accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import type { PriorPerformance } from "@/lib/training/schema";

export async function readPriorPerformance(h: AccountHandle, exercise: string, exceptSession: string): Promise<PriorPerformance | null> {
  const res = await accountFetch(h, `/api/training/prior?${new URLSearchParams({ exercise, except: exceptSession })}`, { cache: "no-store" }, { budget: "search" });
  if (!res.ok) throw new Error(`request failed with ${res.status}`);
  return (await accountJson<{ prior: PriorPerformance | null }>(h, res)).prior;
}
