"use client";
/** Saves the picked foods: a new list, or more foods on the list already open. A retry never saves a food twice. */
import { AccountChanged, AccountNotBound, assertCurrent, type AccountHandle } from "@/lib/device/account";
import { addManualShoppingLine, createShoppingPeriod, shoppingAnswerStatus } from "@/lib/shopping-client";
import type { ShoppingDraft } from "@/lib/shopping/contracts";
import type { IngredientIdentity, ShoppingSource } from "@/lib/shopping/types";

export type WeekPick = { name: string; note: string | null; suggested: boolean; identity: IngredientIdentity | null; sources?: ShoppingSource[] };
/** One save, kept by the sheet while it is open, so "Try again" goes on where it stopped. */
export type SaveJob = { periodId: string | null; ids: Map<string, string>; done: Set<string> };
/** The server takes 60 lines a minute from one account. More than that fail, are named, and go through on "Try again". */
const AT_ONCE = 5;

export const newSaveJob = (periodId: string | null): SaveJob =>
  ({ periodId, ids: new Map(), done: new Set() });

const running = new Map<string, Promise<unknown>>();
/** A save goes on when its page is left. The page waits for it before it reads the list, so no food is offered twice. */
export const saveRunning = (userId: string): Promise<unknown> | null => running.get(userId) ?? null;
export function trackSave<T>(userId: string, work: Promise<T>): Promise<T> {
  const ended = work.catch(() => undefined).then(() => { if (running.get(userId) === ended) running.delete(userId); });
  running.set(userId, ended);
  return work;
}

/** Why a line can never go through as it is: its list was deleted, or its store was removed, on another device. */
export type SaveBlock = "list_gone" | "store_gone" | null;
export type SavePorts = { create: typeof createShoppingPeriod; add: typeof addManualShoppingLine };
const PORTS: SavePorts = { create: createShoppingPeriod, add: addManualShoppingLine };
const lost = (cause: unknown) => cause instanceof AccountChanged || cause instanceof AccountNotBound;

export async function saveWeek({ account, job, draft, picks, storePlaceId, onProgress, ports = PORTS }: {
  /** `draft`: the list to make when the job has none yet. */
  account: AccountHandle; job: SaveJob; draft: ShoppingDraft | null; picks: readonly WeekPick[]; storePlaceId: string | null;
  onProgress?: (saved: number) => void; ports?: SavePorts;
}): Promise<{ periodId: string; failed: WeekPick[]; block: SaveBlock }> {
  // The server refuses one request id for two different writes, so an id goes with everything the write says.
  const idFor = (what: unknown) => {
    const key = JSON.stringify(what), id = job.ids.get(key) ?? crypto.randomUUID();
    job.ids.set(key, id);
    return id;
  };
  if (!job.periodId && !draft) throw new Error("There is no list to put these foods on.");
  const periodId = job.periodId ?? (await ports.create(draft!, idFor(draft), account)).id;
  job.periodId = periodId;
  assertCurrent(account);
  const queue = picks.filter((p) => !job.done.has(p.name)), failed: WeekPick[] = [];
  const why: { gone: unknown; block: SaveBlock } = { gone: null, block: null };
  const work = async () => {
    for (let pick = queue.shift(); pick && why.gone === null; pick = queue.shift()) {
      if (why.block === "list_gone") { failed.push(pick); continue; }
      const extra = { note: pick.note, storePlaceId, suggested: pick.suggested, identity: pick.identity, ...(pick.sources?.length ? { sources: pick.sources } : {}) };
      try {
        await ports.add(periodId, pick.name, idFor([pick.name, extra]), account, extra);
        job.done.add(pick.name);
        onProgress?.(picks.filter((p) => job.done.has(p.name)).length);
      } catch (cause) {
        if (lost(cause)) { why.gone = cause; continue; }
        const status = shoppingAnswerStatus(cause);
        if (status === 404) why.block = "list_gone"; else if (status === 422 && storePlaceId) why.block ??= "store_gone";
        failed.push(pick);
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  if (why.gone !== null) throw why.gone;
  return { periodId, failed, block: why.block };
}
