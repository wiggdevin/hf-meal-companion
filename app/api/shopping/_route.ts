import { HttpError } from "@/lib/server/auth";
import { jsonError } from "@/lib/server/http";

export { HttpError, requireUser } from "@/lib/server/auth";
export { readJson } from "@/lib/server/http";
export { enforceRateLimit } from "@/lib/server/ratelimit";
export { requireRecipeUser } from "@/lib/server/recipe-access";
export { requestIp } from "@/lib/server/request-ip";
export { parseUuid } from "@/lib/server/validate";

export const NO_STORE = "no-store";
export const PRIVATE_NO_STORE = "private, no-store";

type RouteOpts = {
  status?: number;
  cache?: string;
  cacheErrors?: boolean;
  onError?: (error: unknown) => Response | null;
};

/** Run a route handler: wrap plain results as JSON, apply Cache-Control, and map errors via jsonError. */
export async function route(fn: () => Promise<unknown>, opts: RouteOpts = {}): Promise<Response> {
  try {
    const value = await fn();
    if (value instanceof Response) {
      if (opts.cache) value.headers.set("Cache-Control", opts.cache);
      return value;
    }
    const headers = opts.cache ? { "Cache-Control": opts.cache } : undefined;
    return Response.json(value, { status: opts.status ?? 200, headers });
  } catch (error) {
    const mapped = opts.onError?.(error);
    if (mapped) return mapped;
    const res = jsonError(error);
    if (opts.cacheErrors && opts.cache) res.headers.set("Cache-Control", opts.cache);
    return res;
  }
}

export const noStoreRoute = (fn: () => Promise<unknown>, status?: number) => route(fn, { cache: NO_STORE, status });
export const noStoreAll = (fn: () => Promise<unknown>, status?: number) =>
  route(fn, { cache: NO_STORE, cacheErrors: true, status });
export const privateRoute = (fn: () => Promise<unknown>, status?: number) =>
  route(fn, { cache: PRIVATE_NO_STORE, status });

export function assertId(schema: { safeParse: (v: string) => { success: boolean } }, value: string, message: string): string {
  if (!schema.safeParse(value).success) throw new HttpError(400, "bad_request", message);
  return value;
}
