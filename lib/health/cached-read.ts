/**
 * One account-scoped GET with an offline copy (Lane 4: workouts, sleep, Liquid Dynamic Nutrition).
 *
 * The same rule as `lib/health-client.ts`: the cache holds the server's last answer for one key
 * (a window or a date) and nothing else. It is replayed only for the same key, never for another
 * window, and nothing read here is ever written into Settings. A 503 is the feature being off; a
 * request that never reached the server falls back to the cached answer; a server error rejects. An answer that arrives after the account changed
 * rejects with `AccountChanged` and is cached for nobody.
 */
import {
  accountFetch, accountJson, rethrowAccountChanged, type AccountHandle,
} from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { isHealthFeatureOff, readErrorBody } from "@/lib/health/feature-off";

export type CachedRead<T> = {
  value: T | null; fetchedAt: string | null; offline: boolean; disabled: boolean;
};

type Entry<T> = { fetchedAt: string; key: string; value: T };

export function readCached<T>(h: AccountHandle | null, name: string, key: string): Entry<T> | null {
  if (h === null) return null;
  try {
    const raw = readAccountItem(h, name);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Entry<T> | null;
    if (!parsed || typeof parsed.fetchedAt !== "string" || parsed.key !== key) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function cachedRead<T>(h: AccountHandle, name: string, key: string, url: string,
  opts: { fetchImpl?: typeof fetch; now?: () => Date } = {}): Promise<CachedRead<T>> {
  const fromCache = (offline: boolean, disabled: boolean): CachedRead<T> => {
    const cached = readCached<T>(h, name, key);
    return { value: cached?.value ?? null, fetchedAt: cached?.fetchedAt ?? null, offline, disabled };
  };
  let res: Response;
  try {
    res = await accountFetch(h, url, { cache: "no-store" }, { fetchImpl: opts.fetchImpl });
  } catch (e) {
    rethrowAccountChanged(e);
    return fromCache(true, false);
  }
  if (await isHealthFeatureOff(res)) {
    return { value: null, fetchedAt: null, offline: false, disabled: true };
  }
  // A server that answered and failed (including transient 503 like rate_limit_unavailable) is not
  // "offline": the read rejects, and the last answer is never shown in its place (an overlay cached
  // before a new hold must not come back on a 5xx).
  if (!res.ok) {
    const { code } = await readErrorBody(res);
    throw new HttpStatusError(res.status, code);
  }
  const value = await accountJson<T>(h, res);
  const fetchedAt = (opts.now?.() ?? new Date()).toISOString();
  writeAccountItem(h, name, JSON.stringify({ fetchedAt, key, value } satisfies Entry<T>));
  return { value, fetchedAt, offline: false, disabled: false };
}

/** A write: JSON in, JSON out. A refusal throws `HttpStatusError` with the server's code. */
export class HttpStatusError extends Error {
  constructor(readonly status: number, readonly code: string | null) {
    super(`request failed with ${status}${code ? ` (${code})` : ""}`);
    this.name = "HttpStatusError";
  }
}

export async function sendJson<T>(h: AccountHandle, url: string, method: string, body?: unknown,
  opts: { fetchImpl?: typeof fetch } = {}): Promise<T | null> {
  const res = await accountFetch(h, url, {
    method, headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, { fetchImpl: opts.fetchImpl });
  if (!res.ok) {
    let code: string | null = null;
    try {
      const body = await accountJson<{ error?: unknown } | null>(h, res);
      code = typeof body?.error === "string" ? body.error : null;
    } catch (e) {
      rethrowAccountChanged(e);
      code = null;
    }
    throw new HttpStatusError(res.status, code);
  }
  if (res.status === 204) return null;
  return accountJson<T>(h, res);
}
