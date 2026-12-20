import { IDBFactory } from "fake-indexeddb";
import { vi } from "vitest";
import { resetLiveCommits } from "@/lib/log/live-commits";
import { loadStore, saveStore } from "@/lib/store";
import { allOps } from "@/lib/sync/idb";
import type { PushFn } from "@/lib/sync/outbox";
import { resetTestAccount } from "@/tests/helpers/account";
import type { AccountHandle } from "@/lib/device/account";
import { ENTRY_ID, SERVER_ROW, SERVER_TIME, flushTurns } from "./_fixtures";

export const opsFor = async (h: AccountHandle, entityId = ENTRY_ID) =>
  (await allOps(h)).filter((o) => o.entity_id === entityId);

export function makePush(
  status: "applied" | "duplicate" | "conflict",
  over: { rev?: number; current?: Record<string, unknown>; seen?: { op_id: string }[] } = {},
): PushFn {
  const rev = over.rev ?? 9;
  return async (ops) => {
    over.seen?.push(...ops);
    return {
      results: ops.map((op) => status === "applied"
        ? { op_id: op.op_id, status: "applied" as const, rev, seq: 3 }
        : status === "duplicate" ? { op_id: op.op_id, status: "duplicate" as const }
          : { op_id: op.op_id, status: "conflict" as const, entity: "log_entries" as const,
            current_rev: rev, current: over.current ?? { ...SERVER_ROW, rev } }),
      server_time: SERVER_TIME,
    };
  };
}

export async function resetSpeedEnv(opts: { flush?: number; resetCommits?: boolean; muteWarn?: boolean } = {}) {
  if (opts.flush) await flushTurns(opts.flush);
  const h = await resetTestAccount();
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  if (opts.resetCommits) resetLiveCommits();
  saveStore({ ...loadStore(), days: {} });
  if (opts.muteWarn) vi.spyOn(console, "warn").mockImplementation(() => {});
  return h;
}

export function makeWindowBus() {
  const bus = new EventTarget();
  const memory = new Map<string, string>();
  const fakeWindow = Object.assign(bus, {
    localStorage: {
      getItem: (k: string) => memory.get(k) ?? null,
      setItem: (k: string, v: string) => { memory.set(k, String(v)); },
      removeItem: (k: string) => { memory.delete(k); },
    },
  });
  return { bus, memory, fakeWindow };
}
