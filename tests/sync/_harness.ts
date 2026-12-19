import { IDBFactory } from "fake-indexeddb";
import { expect, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { __resetStoreCache, defaultStore, saveStore } from "@/lib/store";
import { pullChanges, pushOutbox } from "@/lib/sync/client";
import { mutateUserSettings, USER_SETTINGS_KEY } from "@/lib/sync/outbox";
import type { ChangeRow, ChangesResponse, Entity, OpResult, SyncOp } from "@/lib/sync/types";
import { resetTestAccount } from "@/tests/helpers/account";
import type { FakeSyncServer } from "@/tests/helpers/fake-sync-server";
import { jsonRes, opsRes } from "./_fixtures";

export async function freshSync(opts: {
  store?: boolean; clearStorage?: boolean; fakeDate?: boolean; mockRandom?: boolean;
} = {}): Promise<AccountHandle> {
  if (opts.fakeDate) vi.useFakeTimers({ toFake: ["Date"] });
  if (opts.mockRandom) vi.spyOn(Math, "random").mockReturnValue(1);
  globalThis.indexedDB = new IDBFactory();
  if (opts.clearStorage && typeof localStorage !== "undefined") localStorage.clear();
  if (opts.store || opts.clearStorage) __resetStoreCache();
  const h = await resetTestAccount();
  if (opts.store) saveStore(defaultStore(), { silent: true });
  return h;
}
export async function syncPass(h: AccountHandle, server: FakeSyncServer, count = 1, advanceMs = 120_000): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    if (advanceMs) vi.setSystemTime(Date.now() + advanceMs);
    await pullChanges(h, undefined, { fetchFn: server.fetch });
    await pushOutbox(h, { fetchFn: server.fetch });
  }
}
export function applyElsewhere(server: FakeSyncServer, entity: Entity, key: string, change: Record<string, unknown>): void {
  const row = server.row(entity, key)!;
  expect(server.apply({
    op_id: crypto.randomUUID(), entity, entity_id: key, kind: "update",
    base_rev: Number(row.rev), payload: { ...row, ...change }, client_ts: new Date().toISOString(),
  }).status).toBe("applied");
}
export function feedFetch(log: ChangeRow[], limit = 500) {
  const reads: number[] = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
    const since = Number(new URL(String(input), "http://localhost").searchParams.get("since") ?? 0);
    reads.push(since);
    const page = log.filter((c) => c.seq > since).slice(0, limit);
    return jsonRes({ changes: page, next_cursor: page.at(-1)?.seq ?? since, has_more: page.length === limit } satisfies ChangesResponse);
  }) as unknown as typeof fetch;
  return { fetchFn, reads };
}
export const syncFetch = (
  onChanges: (url: string) => Response | Promise<Response>,
  onOps: (ops: SyncOp[]) => OpResult[] | Promise<OpResult[]>,
  serverTime?: string,
) => (async (url: string, init?: RequestInit) => url.startsWith("/api/sync/changes")
  ? onChanges(url)
  : jsonRes(opsRes(await onOps((JSON.parse(String(init?.body)) as { ops: SyncOp[] }).ops), undefined, serverTime))
) as unknown as typeof fetch;
export function editSettings(
  h: AccountHandle, change: (row: Record<string, unknown>) => Record<string, unknown>, mergePayload = true,
) {
  return mutateUserSettings(h, (current) => {
    const patch = change(current);
    const row = { ...current, ...patch };
    const rev = typeof current.rev === "number" ? current.rev : null;
    return { row, result: undefined, op: {
      op_id: crypto.randomUUID(), entity: "user_settings" as const, entity_id: USER_SETTINGS_KEY,
      kind: (rev === null ? "create" : "update") as "create" | "update",
      base_rev: rev, payload: mergePayload ? row : patch, client_ts: new Date().toISOString(),
    } };
  });
}
export async function withMuted(method: "error" | "warn", fn: (spy: ReturnType<typeof vi.spyOn>) => Promise<void>) {
  const spy = vi.spyOn(console, method).mockImplementation(() => {});
  try { await fn(spy); } finally { spy.mockRestore(); }
}
