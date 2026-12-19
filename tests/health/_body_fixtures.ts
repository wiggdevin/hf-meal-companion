import { vi } from "vitest";
import { ACCOUNT_HEADER } from "@/lib/device/account";
import type { DailyHealthRow } from "@/lib/health/contract";
import { TEST_USER } from "@/tests/helpers/account";

export { TEST_USER as ACCOUNT_A };
export const ACCOUNT_B = "22222222-2222-4222-8222-222222222222";
export const ID_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const ID_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const ID_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
export const ID_D = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
export const ID_E = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
export const TZ_LA = "America/Los_Angeles";
export const DATE_SEP = "2026-09-17";

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

export function park() {
  const gate = deferred<void>();
  return { wait: () => gate.promise, release: () => gate.resolve() };
}

export const lost = (): never => { throw new TypeError("Failed to fetch"); };
export const jsonRes = (body: unknown, status = 200) => Response.json(body, { status });
export const dailyRow = (local_date: string, over: Partial<DailyHealthRow> = {}): DailyHealthRow => ({
  local_date, steps: null, active_kcal: null, sleep_minutes: null, body_mass_kg: null,
  resting_heart_rate: null, hrv_sdnn: null, readiness_score: null, sources: [], provenance: {}, ...over,
});

export type FetchCall<TBody = unknown> = {
  method: string; url: string; account: string; cache?: RequestCache; signal?: AbortSignal | null; body: TBody | null;
};
export type FetchIntercept<TBody> = (
  call: FetchCall<TBody>,
  runServe: () => Response,
) => Response | null | Promise<Response | null>;
export type HoldOpts = { eager?: boolean; answer?: () => Response; afterRelease?: () => Promise<void> };
const reqUrl = (input: RequestInfo | URL) =>
  typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

export function recordFetch<TBody = unknown>(input: RequestInfo | URL, init?: RequestInit): FetchCall<TBody> {
  let body: unknown = null;
  if (typeof init?.body === "string") {
    try { body = JSON.parse(init.body); } catch { body = init.body; }
  }
  return {
    method: (init?.method ?? "GET").toUpperCase(), url: reqUrl(input),
    account: new Headers(init?.headers).get(ACCOUNT_HEADER) ?? "",
    cache: init?.cache, signal: init?.signal, body: body as TBody | null,
  };
}

export function createFetchStub<TBody = unknown>(prefix: string | null, serve: (call: FetchCall<TBody>) => Response) {
  return {
    calls: [] as FetchCall<TBody>[],
    intercept: null as FetchIntercept<TBody> | null,
    reset() { this.calls = []; this.intercept = null; },
    wrap(fallback?: typeof fetch): typeof fetch {
      return (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = reqUrl(input);
        if (prefix !== null && !url.startsWith(prefix)) {
          return fallback ? fallback(input, init) : Promise.reject(new Error(`Unexpected request: ${url}`));
        }
        const call = recordFetch<TBody>(input, init);
        this.calls.push(call);
        const hit = this.intercept ? await this.intercept(call, () => serve(call)) : null;
        return hit ?? serve(call);
      }) as typeof fetch;
    },
    install(fallback?: typeof fetch) { vi.stubGlobal("fetch", vi.fn(this.wrap(fallback))); },
    hold(match: (call: FetchCall<TBody>) => boolean, opts: HoldOpts = {}) {
      const gate = park();
      const prev = this.intercept;
      this.intercept = async (call, runServe) => {
        if (!match(call)) return prev ? prev(call, runServe) : null;
        const eagerRes = opts.eager ? runServe() : undefined;
        await gate.wait();
        return eagerRes ?? (opts.answer ?? runServe)();
      };
      return async () => { this.intercept = prev; gate.release(); await opts.afterRelease?.(); };
    },
  };
}
