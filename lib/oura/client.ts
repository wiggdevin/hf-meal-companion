export const OURA_API_BASE = "https://api.ouraring.com/v2/usercollection";
export const OURA_RETRY_DELAYS_MS = [1000, 2000, 4000] as const;
export type OuraCallOptions = { accessToken: string; fetchFn?: typeof fetch;
  refresh?: () => Promise<string>; sleepFn?: (ms: number) => Promise<void>; baseUrl?: string };
/** No bearer token, query or provider response text in the error. */
export class OuraRequestError extends Error {
  constructor(path: string, readonly status: number) {
    super(`Oura ${path} failed with ${status}`);
  }
}
const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
export async function ouraGet(path: string, params: Record<string, string>,
    opts: OuraCallOptions): Promise<{ data: unknown[] }> {
  const call = opts.fetchFn ?? fetch;
  const sleepFn = opts.sleepFn ?? wait;
  const base = opts.baseUrl ?? OURA_API_BASE;
  const query = new URLSearchParams(params);
  const seen = new Set<string>();
  const data: unknown[] = [];
  let token = opts.accessToken, refreshed = false;
  const signal = AbortSignal.timeout(25_000);
  // Fetch a whole window before any write. A failed or looping page is not a
  // complete response, and must never look like a successful empty sync.
  for (let page = 0; page < 20; page++) {
    const url = query.size ? `${base}/${path}?${query}` : `${base}/${path}`;
    let attempt = 0;
    for (;;) {
      const res = await call(url, { headers: { authorization: `Bearer ${token}`, accept: "application/json" },
        cache: "no-store", signal });
      if (res.ok) {
        const body = await res.json() as { data?: unknown; next_token?: unknown };
        if (!Array.isArray(body?.data)) throw new Error(`Oura ${path} returned invalid data`);
        data.push(...body.data);
        const next = body.next_token;
        if (next == null || next === "") return { data };
        if (typeof next !== "string" || seen.has(next)) throw new Error(`Oura ${path} returned invalid pagination`);
        seen.add(next);
        query.set("next_token", next);
        break;
      }
      if (res.status === 401 && opts.refresh && !refreshed) {
        refreshed = true;
        token = await opts.refresh();
        continue;
      }
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt >= OURA_RETRY_DELAYS_MS.length) throw new OuraRequestError(path, res.status);
      const wait = Math.max(Number(res.headers.get("Retry-After")) * 1000 || 0, OURA_RETRY_DELAYS_MS[attempt++]);
      if (wait > 8000) throw new Error(`Oura ${path} is busy, retry later`);
      await sleepFn(wait);
    }
  }
  throw new Error(`Oura ${path} returned too many pages`);
}
