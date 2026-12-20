import { IDBFactory } from "fake-indexeddb";
import type { AccountHandle } from "@/lib/device/account";
import { resetTestAccount } from "@/tests/helpers/account";
import type { ChangeRow, ChangesResponse, OpResult, OpsResponse, SyncOp } from "@/lib/sync/types";

export const [DAY, TS, SERVER_TIME] = ["2026-09-11", "2026-09-11T10:00:00.000Z", "2026-09-11T10:00:05.000Z"];
export const WATER_OP: SyncOp = { op_id: "11111111-1111-4111-8111-111111111111", entity: "water_log", entity_id: DAY,
  kind: "update", base_rev: 1, payload: { local_date: DAY, cups: 4 }, client_ts: TS };
export async function freshAccount(userId?: string): Promise<AccountHandle> {
  const h = await resetTestAccount(userId); globalThis.indexedDB = new IDBFactory(); return h;
}
export const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
export const changeRow = (seq: number, over: Partial<ChangeRow> = {}): ChangeRow => ({
  seq, entity: "water_log", entity_key: DAY, rev: seq, op: "update", at: TS,
  current: { local_date: DAY, cups: seq, rev: seq }, ...over,
});
export const pageFn = (body: ChangesResponse) => (async () => jsonResponse(body)) as unknown as typeof fetch;
export const opsResponse = (results: OpResult[], server_time = SERVER_TIME): OpsResponse => ({ results, server_time });
export const appliedResults = (ops: SyncOp[], rev = 2, seq = 1): OpResult[] =>
  ops.map((o) => ({ op_id: o.op_id, status: "applied" as const, rev, seq }));
export const uid = (n: number | string) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
