/**
 * Reads what a person really did last time on one exercise (GET /api/training/prior). It needs a
 * connection and keeps nothing: the answer is a memory aid, and no figure of it enters a set unless
 * the person takes it.
 */
import { accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { HttpStatusError } from "@/lib/health/cached-read";
import type { PriorPerformance } from "@/lib/training/schema";

export async function readPriorPerformance(h: AccountHandle, exercise: string, exceptSession: string):
    Promise<PriorPerformance | null> {
  const query = new URLSearchParams({ exercise, except: exceptSession });
  const res = await accountFetch(h, `/api/training/prior?${query}`, { cache: "no-store" }, { budget: "search" });
  if (!res.ok) throw new HttpStatusError(res.status, null);
  return (await accountJson<{ prior: PriorPerformance | null }>(h, res)).prior;
}
