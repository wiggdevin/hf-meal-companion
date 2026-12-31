// Online-only reads of what was lifted and run before (GET /api/training/{prior,history}).
import { accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import type { TrainingHistory } from "@/lib/training/records";
import type { PriorPerformance } from "@/lib/training/schema";

async function read<T>(h: AccountHandle, what: "prior" | "history", ask: Record<string, string>): Promise<T> {
  const res = await accountFetch(h, `/api/training/${what}?${new URLSearchParams(ask)}`, { cache: "no-store" }, { budget: "search" });
  if (!res.ok) throw new Error(`request failed with ${res.status}`);
  return accountJson<T>(h, res);
}
export const readPriorPerformance = async (h: AccountHandle, exercise: string, exceptSession: string): Promise<PriorPerformance | null> =>
  (await read<{ prior: PriorPerformance | null }>(h, "prior", { exercise, except: exceptSession })).prior;
/** With the units its figures are to be in. Without an exercise it is about every run. */
export const readHistory = (h: AccountHandle, units: Record<string, string>, exercise: string | null): Promise<TrainingHistory> =>
  read(h, "history", exercise === null ? units : { ...units, exercise });
/** The record that fell in one session, in a line. */
export const readRecord = async (h: AccountHandle, units: Record<string, string>, session: string): Promise<string | null> =>
  (await read<{ record: string | null }>(h, "history", { ...units, session })).record;
