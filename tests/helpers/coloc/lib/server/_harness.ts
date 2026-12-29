import { vi } from "vitest";
export type Row = Record<string, unknown>;
export type DbRes<T = unknown> = { data: T; error: unknown };
export type TableMap = Record<string, DbRes>;
export const EMPTY_RES: DbRes<Row[]> = { data: [], error: null };
export const NULL_RES: DbRes<null> = { data: null, error: null };
export const ok = <T>(data: T): DbRes<T> => ({ data, error: null });
export const err = (error: unknown): DbRes<null> => ({ data: null, error });
export const req = (path: string, init?: RequestInit) =>
  new Request(path.startsWith("http") ? path : `https://app.test${path}`, init);
export async function withMutedError<T>(fn: (spy: ReturnType<typeof vi.spyOn>) => Promise<T> | T): Promise<T> {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  try { return await fn(spy); } finally { spy.mockRestore(); }
}
type ChainOpts = {
  filterIn?: boolean;
  /** Honours `eq("status", …)`, so that one table can answer the Eats and the Avoid reads differently. */
  filterStatus?: boolean;
  single?: (table: string, pendingWrite: Row | null) => DbRes | Promise<DbRes>;
  onUpdate?: (table: string, patch: Row) => void;
  onAbortSignal?: false | ((signal: AbortSignal) => void);
  rpc?: ReturnType<typeof vi.fn>;
};
export function stubClient(resolve: TableMap | ((t: string) => DbRes | Promise<DbRes>), opts: ChainOpts = {}) {
  const answer = (t: string) => (typeof resolve === "function" ? resolve(t) : (resolve[t] ?? EMPTY_RES));
  const from = vi.fn((table: string) => {
    let pending: Row | null = null;
    let filtered: DbRes | null = null;
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "order", "limit", "is", "range"]) chain[m] = vi.fn(() => chain);
    chain.eq = vi.fn((col: string, value: unknown) => {
      if (opts.filterStatus && col === "status") {
        const res = answer(table) as DbRes;
        filtered = res.error || !Array.isArray(res.data)
          ? res : { ...res, data: (res.data as Row[]).filter((r) => r.status === value) };
      }
      return chain;
    });
    chain.in = vi.fn((col: string, values: unknown[]) => {
      if (opts.filterIn) {
        const res = answer(table) as DbRes;
        const wanted = new Set(values);
        filtered = res.error || !Array.isArray(res.data)
          ? res : { ...res, data: (res.data as Row[]).filter((r) => wanted.has(r[col])) };
      }
      return chain;
    });
    if (opts.onUpdate) chain.update = vi.fn((p: Row) => { pending = p; opts.onUpdate?.(table, p); return chain; });
    if (opts.onAbortSignal !== false) {
      const onAbort = opts.onAbortSignal;
      chain.abortSignal = vi.fn((s: AbortSignal) => { onAbort?.(s); return chain; });
    }
    chain.maybeSingle = vi.fn(async () => {
      const write = pending; pending = null;
      return opts.single ? opts.single(table, write) : answer(table);
    });
    chain.then = (onOk: (v: unknown) => unknown, onErr?: (e: unknown) => unknown) =>
      Promise.resolve(filtered ?? answer(table)).then(onOk, onErr);
    return chain;
  });
  return { from, rpc: opts.rpc ?? vi.fn() };
}
