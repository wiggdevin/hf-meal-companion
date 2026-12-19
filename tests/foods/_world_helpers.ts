import { IDBFactory } from "fake-indexeddb";
import { vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { resetEligibleCache } from "@/lib/foods/eligible-client";
import { __resetFoodMembershipState } from "@/lib/foods/prefs-client";
import { resetFoodRulesMemoryForTests } from "@/lib/foods/rules-epoch";
import type { RulesToken } from "@/lib/foods/world/freshness";
import { RANKING_VERSION, SNAPSHOT_SCHEMA_VERSION } from "@/lib/meals/snapshot";
import type { MealSnapshotV3 } from "@/lib/meals/snapshot-v3";
import { __resetStoreCache } from "@/lib/store";
import type { OwnedOp } from "@/lib/sync/idb";
import { drainOutbox, type PushFn } from "@/lib/sync/outbox";
import { resetTestAccount } from "@/tests/helpers/account";

export const VER = "/api/foods/rules-version";
export const FULL = "/api/foods/eligible?v=3";
export const tok = (rulesVersion: number, evidenceVersion = 3): RulesToken => ({ rulesVersion, evidenceVersion });
export type RulesServer = {
  token: RulesToken | null; body: MealSnapshotV3 | Record<string, unknown> | null; asked: string[];
  world?: "open" | "closed"; boundary?: string | null; // `undefined` omits `ruleBoundaryAt`; `null` emits null.
};

export function memoryStorage(isFull: () => boolean = () => false): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; }, clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null, key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => { data.delete(k); },
    setItem: (k, v) => { if (isFull()) throw new DOMException("full", "QuotaExceededError"); data.set(k, v); },
  };
}
export async function resetRulesIdb(userId: string): Promise<AccountHandle> {
  const h = await resetTestAccount(userId); globalThis.indexedDB = new IDBFactory();
  resetEligibleCache(); resetFoodRulesMemoryForTests(); return h;
}
export async function resetMembershipIdb(userId?: string, isFull?: () => boolean): Promise<AccountHandle> {
  const h = await resetTestAccount(userId); globalThis.indexedDB = new IDBFactory();
  vi.stubGlobal("localStorage", memoryStorage(isFull)); __resetStoreCache(); __resetFoodMembershipState(); return h;
}
export function stubRulesServer(server: RulesServer, defaultWorld: "open" | "closed" = "open"): void {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    server.asked.push(url);
    if (url === VER) {
      if (!server.token) throw new TypeError("Failed to fetch");
      return Response.json({ ...server.token, world: server.world ?? defaultWorld,
        ...(server.boundary === undefined ? {} : { ruleBoundaryAt: server.boundary }) });
    }
    if (url === FULL) { if (!server.body) throw new TypeError("Failed to fetch"); return Response.json(server.body); }
    return new Response("not found", { status: 404 });
  }));
}
export function interceptFetch(handler: (url: string, base: typeof fetch) => Promise<Response>): void {
  const base = globalThis.fetch;
  vi.stubGlobal("fetch", vi.fn((url: string) => handler(url, base)));
}
export const closedEligibleBody = (
  accountId: string, eligibleFoodIds: string[] = [],
  schemaVersion: number = SNAPSHOT_SCHEMA_VERSION, rankingVersion: string = RANKING_VERSION,
) => ({
  schemaVersion, rankingVersion, accountId, computedAt: new Date().toISOString(), inputsHash: "h", foods: {},
  eligible: { eligibleRefIds: [], eligibleFoodIds, eligibleCatalogFoodIds: [], excluded: [], rulesRevision: 1,
    preferenceFlags: [] },
});
export const withoutFlags = <T extends { eligible: Record<string, unknown> }>(snap: T) => {
  const { preferenceFlags: _f, ...eligible } = snap.eligible; void _f; return { ...snap, eligible };
};
export const fakeAuthClient = (userId: string) =>
  ({ auth: { getClaims: vi.fn(async () => ({ data: { claims: { sub: userId } } })) } }) as never;
export function resetSyncRouteMocks(
  route: { rpc: ReturnType<typeof vi.fn>; requireUser: ReturnType<typeof vi.fn>; enforceRateLimit: ReturnType<typeof vi.fn> },
  userId: string,
): void {
  route.rpc.mockReset(); route.enforceRateLimit.mockReset().mockResolvedValue(undefined);
  route.requireUser.mockReset().mockResolvedValue({ userId, client: { rpc: route.rpc } });
}
export const postSyncOps = (post: (req: Request) => Promise<Response>, ops: unknown[]) =>
  post(new Request("https://x.test/api/sync/ops", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ops }),
  }));
export const errorPush = (extra: Record<string, unknown> = {}): PushFn => async (batch: OwnedOp[]) =>
  ({ results: batch.map((op) => ({ op_id: op.op_id, status: "error", message: "bad row", ...extra })) }) as never;
export async function drainRepeated(h: AccountHandle, push: PushFn, times: number, tick: () => number): Promise<void> {
  for (let i = 0; i < times; i += 1) await drainOutbox(h, push, tick);
}
