/** Shared pure request/response and assertion helpers for tests/profile suites. */
import { expect } from "vitest";

export const ACTION_ID = "6f1c2f0e-4b7a-4a8e-9d2b-0c7d5e2a9b11";
export const UUID_RE = /^[0-9a-f-]{36}$/i;
export const rpcOk = (data: unknown) => ({ data, error: null });
export const rpcErr = (code: string, message = "err") => ({ data: null, error: { code, message } });
export const jsonReq = (path: string, body: unknown, method = "POST") => new Request(`https://app.test${path}`, {
  method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});
export const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
export const jsonFetch = (status: number, body: unknown = {}) => async () => jsonRes(body, status);

export async function expectErr(res: Response, status: number, error: string, cache?: string) {
  expect([res.status, (await res.json()).error]).toEqual([status, error]);
  if (cache) expect(res.headers.get("cache-control")).toBe(cache);
}

export async function expectJson(res: Response, status: number, body: unknown, cache?: string) {
  expect([res.status, await res.json()]).toEqual([status, body]);
  if (cache) expect(res.headers.get("cache-control")).toBe(cache);
}
