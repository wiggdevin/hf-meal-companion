// Account-scoped GET with offline cache fallback (same key only; rejects on non-feature-off HTTP errors).
import { accountFetch, accountJson, assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { isHealthFeatureOff, readErrorBody } from "@/lib/health/feature-off";

export type CachedRead<T> = { value: T | null; fetchedAt: string | null; offline: boolean; disabled: boolean };
type Entry<T> = { fetchedAt: string; key: string; value: T };

export class HttpStatusError extends Error {
  constructor(readonly status: number, readonly code: string | null) {
    super(`request failed with ${status}${code ? ` (${code})` : ""}`);
    this.name = "HttpStatusError";
  }
}

/** The newest question whose answer was stored, by account and cache: an answer to an older one that arrives later is not stored over it. */
let asked = 0; const stored = new Map<string, number>();
export const nextQuestion = (): number => ++asked;
export function storeIfNewest(h: AccountHandle, name: string, question: number, store: () => void): void {
  const slot = `${h.userId}:${name}`; assertCurrent(h);
  if (question > (stored.get(slot) ?? 0)) { stored.set(slot, question); store(); }
}

function readCached<T>(h: AccountHandle | null, name: string, key: string): Entry<T> | null {
  if (!h) return null;
  try {
    const parsed = JSON.parse(readAccountItem(h, name) ?? "null") as Entry<T> | null;
    return parsed && typeof parsed.fetchedAt === "string" && parsed.key === key ? parsed : null;
  } catch { return null; }
}

export async function cachedRead<T>(
  h: AccountHandle, name: string, key: string, url: string, opts: { fetchImpl?: typeof fetch; now?: () => Date; alsoIn?: string; cache?: boolean } = {},
): Promise<CachedRead<T>> {
  const mine = nextQuestion(); let res: Response;
  try {
    res = await accountFetch(h, url, { cache: "no-store" }, { fetchImpl: opts.fetchImpl });
  } catch (e) {
    rethrowAccountChanged(e);
    const cached = opts.cache === false ? null : readCached<T>(h, name, key) ?? (opts.alsoIn ? readCached<T>(h, opts.alsoIn, key) : null);
    return { value: cached?.value ?? null, fetchedAt: cached?.fetchedAt ?? null, offline: true, disabled: false };
  }
  if (await isHealthFeatureOff(res)) return { value: null, fetchedAt: null, offline: false, disabled: true };
  if (!res.ok) throw new HttpStatusError(res.status, (await readErrorBody(res)).code);
  const value = await accountJson<T>(h, res);
  const fetchedAt = (opts.now?.() ?? new Date()).toISOString();
  if (opts.cache !== false) storeIfNewest(h, name, mine, () => {
    writeAccountItem(h, name, JSON.stringify({ fetchedAt, key, value } satisfies Entry<T>));
    if (opts.alsoIn && readCached<T>(h, opts.alsoIn, key)) removeAccountItem(h, opts.alsoIn); // Superseded: it must not come back once this copy is replaced.
  });
  return { value, fetchedAt, offline: false, disabled: false };
}

export async function sendJson<T>(h: AccountHandle, url: string, method: string, body?: unknown, opts: { fetchImpl?: typeof fetch } = {}): Promise<T | null> {
  const res = await accountFetch(h, url, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, { fetchImpl: opts.fetchImpl });
  if (!res.ok) {
    const code = await accountJson<{ error?: unknown } | null>(h, res)
      .then((b) => (typeof b?.error === "string" ? b.error : null))
      .catch((e) => { rethrowAccountChanged(e); return null; });
    throw new HttpStatusError(res.status, code);
  }
  return res.status === 204 ? null : accountJson<T>(h, res);
}
