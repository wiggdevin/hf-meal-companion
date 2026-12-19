/** Shared test doubles for weigh-in client and drain suites (fake IndexedDB, fetch, account binding). */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { expect, vi } from "vitest";
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { __resetWeighInDrain, drainWeighIns, saveWeighIn } from "@/lib/health/weigh-in-client";
import { loadStore, saveStore } from "@/lib/store";
import { resetTestAccount } from "@/tests/helpers/account";
import { ACCOUNT_A, ACCOUNT_B, DATE_SEP, jsonRes, lost, park, TZ_LA } from "./_body_fixtures";

export { ACCOUNT_A as USER_A, ACCOUNT_B as USER_B, DATE_SEP, TZ_LA as TZ, park };

let h: AccountHandle;
export const account = (): AccountHandle => h;
export const switchAccount = (userId: string): AccountHandle => (h = bindAccount(userId));
export const signOut = (): void => { unbindAccount(); };
export const ok = (body: unknown = { kg: 77.111, sampleId: "sample-1" }): Response => jsonRes(body, 200);
export const fail = (status: number, message = "no"): Response => jsonRes({ error: "invalid", message }, status);
export const offline = () => vi.fn(async () => lost());
export const okFetch = () => vi.fn(async () => ok());
export const bodies = (f: { mock: { calls: unknown[][] } }) =>
  f.mock.calls.map((c) => JSON.parse(String((c[1] as RequestInit).body)) as unknown);
export const reqBody = (localDate: string, lb: number, tz = TZ_LA) => ({ localDate, lb, tz });
export const rec = (localDate: string, lb: number) => ({ userId: ACCOUNT_A, request: reqBody(localDate, lb) });
export const saveOffline = (localDate: string, lb: number, tz = TZ_LA) =>
  saveWeighIn(localDate, lb, { fetchImpl: offline(), tz });
export async function expectDrainIdle(handle = account()) {
  __resetWeighInDrain();
  const after = okFetch();
  expect(await drainWeighIns(handle, { fetchImpl: after })).toEqual({ posted: 0, pending: 0 });
  expect(after).not.toHaveBeenCalled();
}

export async function resetWeighInWorld(): Promise<void> {
  h = await resetTestAccount();
  globalThis.indexedDB = new IDBFactory();
  const cells = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (k: string) => cells.get(k) ?? null,
    setItem: (k: string, v: string) => void cells.set(k, String(v)),
    removeItem: (k: string) => void cells.delete(k),
    clear: () => cells.clear(),
    key: (i: number) => [...cells.keys()][i] ?? null,
    get length() { return cells.size; },
  } as Storage;
  saveStore({ ...loadStore(), days: {} });
  __resetWeighInDrain();
}
