import { readFileSync, readdirSync } from "node:fs";
import { IDBFactory } from "fake-indexeddb";
import { openDB, type IDBPDatabase } from "idb";
import { vi } from "vitest";
import { upgradeStores } from "@/lib/sync/idb";

export const [A, B, DATE] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "2026-09-22"];
export const STORE_A = `smc:u:${A}:store`;
export const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
export const readClient = (file: string) => readFileSync(file, "utf8");
export const clientFiles = (skip = /^(lib\/server|lib\/mcp|lib\/ai|app\/api)\//): string[] =>
  ["lib", "components", "app"].flatMap((d) => (readdirSync(d, { recursive: true }) as string[]).map((f) => `${d}/${f}`))
    .filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f) && !skip.test(f));
export const deferred = <T>() => {
  let resolve!: (v: T) => void;
  return { promise: new Promise<T>((r) => { resolve = r; }), resolve };
};
export class FakeLocks {
  private held = new Set<string>(); private queue = new Map<string, (() => void)[]>();
  request(name: string, opts: { ifAvailable?: boolean }, cb: (lock: unknown) => unknown): Promise<unknown> {
    const busy = this.held.has(name) || (this.queue.get(name)?.length ?? 0) > 0;
    if (busy && opts.ifAvailable) return Promise.resolve(cb(null));
    return new Promise((resolve) => {
      const grant = (): void => {
        this.held.add(name);
        void Promise.resolve(cb({ name })).finally(() => {
          this.held.delete(name); this.queue.get(name)?.shift()?.();
        }).then(resolve, resolve);
      };
      if (!busy) grant(); else this.queue.set(name, [...(this.queue.get(name) ?? []), grant]);
    });
  }
}
export const extra = (id: string) => ({ id, name: id, kcal: 100 }) as never;
export const extraIds = (s: { days: Record<string, { extras?: { id: string }[] }> }, d = DATE) =>
  s.days[d]?.extras?.map((e) => e.id) ?? [];
export const op = (id: string, d = DATE) => ({ op_id: id, entity: "water_log" as const, entity_id: d,
  kind: "update" as const, base_rev: 1, payload: { local_date: d, cups: 1 }, client_ts: `${d}T08:00:00Z` });
export const waterOp = (op_id: string, d: string, cups: number, seq: number, attempts = 2) => ({
  op_id, entity: "water_log", entity_id: d, kind: "update", base_rev: 0, payload: { local_date: d, cups },
  client_ts: `${d}T08:00:00Z`, seq, attempts, error_attempts: 0, queued_at: `${d}T08:00:00Z`, next_attempt_at: 0,
});
export const dbNames = async () => (await indexedDB.databases()).map((d) => d.name);
export async function withLegacyDb<T>(fn: (db: IDBPDatabase) => Promise<T>, create = false): Promise<T> {
  const db = create ? await openDB("smc", 4, { upgrade: upgradeStores }) : await openDB("smc");
  try { return await fn(db); } finally { db.close(); }
}
export const seedLegacy = () => withLegacyDb(async (db) => {
  await db.put("plan_days", { local_date: "2026-09-01", user_id: A, rev: 3 }, "2026-09-01");
  await db.put("plan_days", { local_date: "2026-09-02", user_id: B, rev: 1 }, "2026-09-02");
  await db.put("water_log", { local_date: "2026-09-03", cups: 5, rev: 1 }, "2026-09-03");
  await db.put("outbox", waterOp("w1", "2026-09-03", 5, 1, 0));
  await db.put("meta", 41, "cursor"); await db.put("meta", true, `grandfathered_eaten:${A}`);
}, true);
export const clearLegacyOutbox = () => withLegacyDb((db) => db.clear("outbox"));
export const legacyOutbox = () => withLegacyDb((db) => db.getAll("outbox"));
export function refuseStoreWrites(targetKey?: string): { recover: () => void } {
  const real = Storage.prototype.setItem;
  const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k: string, v: string) {
    if (!targetKey || k === targetKey) throw new DOMException("full", "QuotaExceededError");
    return real.call(this, k, v);
  });
  return { recover: () => spy.mockRestore() };
}
export function resetBrowserStorage(withSession = false): void {
  localStorage.clear(); if (withSession) sessionStorage.clear(); globalThis.indexedDB = new IDBFactory();
}
export function stubMemoryStorage(): void {
  const cells = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => cells.get(k) ?? null, setItem: (k: string, v: string) => { cells.set(k, v); },
    removeItem: (k: string) => { cells.delete(k); }, key: (i: number) => [...cells.keys()][i] ?? null,
    get length() { return cells.size; },
  });
}
