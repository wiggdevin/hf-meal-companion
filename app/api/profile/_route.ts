import { jsonError } from "@/lib/server/http";
export { HttpError, requireUser } from "@/lib/server/auth";
export { readJson } from "@/lib/server/http";
export { enforceRateLimit } from "@/lib/server/ratelimit";
export { requestIp } from "@/lib/server/request-ip";

export const NO_STORE = "no-store";
export const PRIVATE_NO_STORE = "private, no-store";

export async function jsonRoute(fn: () => Promise<unknown>, cacheControl?: string): Promise<Response> {
  try {
    return Response.json(await fn(), cacheControl ? { headers: { "Cache-Control": cacheControl } } : undefined);
  } catch (error) {
    const res = jsonError(error);
    if (cacheControl) res.headers.set("Cache-Control", cacheControl);
    return res;
  }
}
