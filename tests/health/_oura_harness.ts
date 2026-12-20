import { randomBytes } from "node:crypto";
import { vi } from "vitest";
import { sealOauth } from "@/lib/server/crypto";

export const ORIGIN = "https://app.test";
export const UUID_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const UUID_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const KEY_BYTES = randomBytes(32);
export const KEY_B64 = KEY_BYTES.toString("base64");
export function stubOuraEnv() {
  vi.stubEnv("HEALTH_TOKEN_KEY", KEY_B64);
  vi.stubEnv("OURA_CLIENT_ID", "cid");
  vi.stubEnv("OURA_CLIENT_SECRET", "secret");
  vi.stubEnv("OURA_REDIRECT_URI", `${ORIGIN}/api/health/oura/callback`);
}
export const sealPair = (at = "at", rt = "rt", exp = "2099-01-01T00:00:00Z", key = KEY_BYTES) =>
  sealOauth({ access_token: at, refresh_token: rt, expires_at: exp, scope: "daily personal" }, key);
export const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
export const tokenRes = (at = "at", rt = "rt") =>
  jsonRes({ access_token: at, refresh_token: rt, expires_in: 86400, scope: "daily personal" });
export const postReq = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: body !== undefined ? { "content-type": "application/json", ...headers } : headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
export const getReq = (path: string, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}${path}`, { method: "GET", headers });
export const dbOk = async <T>(data: T) => ({ data, error: null });
export const chainOf = (leaf: () => Promise<unknown>): Record<string, unknown> => {
  const c: Record<string, unknown> = {};
  for (const k of ["select", "eq", "is", "gt", "not", "order", "limit"]) c[k] = () => c;
  c.maybeSingle = leaf;
  c.single = leaf;
  return c;
};
