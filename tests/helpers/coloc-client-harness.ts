import { IDBFactory } from "fake-indexeddb";
import { vi } from "vitest";
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";

export const asFetch = (fn: (...args: never[]) => unknown) => vi.fn(fn) as unknown as typeof fetch;
export const jsonRes = (body: unknown, status = 200, headers?: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
export const jsonFetch = (status: number, body: unknown, headers?: Record<string, string>) =>
  asFetch(async () => jsonRes(body, status, headers));
export const failFetch = (error: unknown = new TypeError("Failed to fetch")) => asFetch(async () => { throw error; });
export const abortErr = (message = "Aborted") => new DOMException(message, "AbortError");
export const hangFetch = (abortable = true) => asFetch((_i: unknown, init?: RequestInit) => new Promise<Response>((_r, rej) => {
    if (abortable) init?.signal?.addEventListener("abort", () => rej(abortErr()));
  }));
export const firstCall = (f: typeof fetch) => (f as unknown as { mock: { calls: [string, RequestInit?][] } }).mock.calls[0];
export const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);
export const bindTestAccount = () => { unbindAccount(); bindAccount(TEST_USER); };
export const resetIdbAccount = async (): Promise<AccountHandle> => {
  const h = await resetTestAccount();
  globalThis.indexedDB = new IDBFactory();
  return h;
};
