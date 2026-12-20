import { HttpError } from "@/lib/server/auth";

export type Row = Record<string, unknown>;
export type Db = Record<string, Row[]>;
export type FakeResult = { data: Row[] | null; error: unknown; count?: number };
export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const routeParams = (id: string) => ({ params: Promise.resolve({ id }) });
export async function httpStatus(promise: Promise<unknown>): Promise<[number, string]> {
  try { await promise; return [200, "ok"]; }
  catch (e) { if (e instanceof HttpError) return [e.status, e.code]; throw e; }
}
export interface FakeSupabaseOpts {
  uid?: string; reads?: string[]; failing?: Set<string>; failUpdate?: Set<string>;
  or?: (expr: string) => ((row: Row) => boolean) | null;
  rpc?: (name: string, args: Row) => Promise<{ data: unknown; error: unknown }>;
}

/** Shared in-memory supabase-js query builder for undo/thread unit & route tests. */
export function makeFakeSupabase(db: Db, opts: FakeSupabaseOpts = {}) {
  const from = (table: string) => {
    opts.reads?.push(table);
    const filters: ((r: Row) => boolean)[] = opts.uid ? [(r) => r.user_id === opts.uid] : [];
    const orders: [string, boolean][] = [];
    let mode: "select" | "update" | "delete" = "select";
    let patch: Row = {};
    let head = false;
    let win: [number, number] = [0, Infinity];
    const run = (): FakeResult => {
      if (mode === "update" && opts.failUpdate?.has(table)) return { data: null, error: { message: "down" } };
      if (opts.failing?.has(table)) return { data: null, error: { message: `${table} read failed` } };
      const rows = (db[table] ?? []).filter((r) => filters.every((f) => f(r)));
      if (mode === "update") { rows.forEach((r) => Object.assign(r, patch)); return { data: rows, error: null }; }
      if (mode === "delete") { db[table] = (db[table] ?? []).filter((r) => !rows.includes(r)); return { data: rows, error: null }; }
      if (orders.length) rows.sort((x, y) => {
        for (const [col, asc] of orders) {
          const c = String(x[col]).localeCompare(String(y[col]));
          if (c) return asc ? c : -c;
        }
        return 0;
      });
      return head ? { data: null, error: null, count: rows.length }
        : { data: rows.slice(win[0], win[1] + 1).map((r) => ({ ...r })), error: null };
    };
    const push = (f: (r: Row) => boolean) => { filters.push(f); return chain; };
    const chain: Record<string, unknown> = {
      select: (_c?: string, o?: { head?: boolean; count?: string }) => { head = o?.head === true && o.count === "exact"; return chain; },
      update: (p: Row) => { mode = "update"; patch = p; return chain; },
      delete: () => { mode = "delete"; return chain; },
      eq: (c: string, v: unknown) => push((r) => r[c] === v),
      is: (c: string, v: unknown) => push((r) => (r[c] ?? null) === v),
      in: (c: string, vs: unknown[]) => push((r) => vs.includes(r[c])),
      lt: (c: string, v: number) => push((r) => Number(r[c]) < v),
      gte: (c: string, v: number) => push((r) => Number(r[c]) >= v),
      lte: (c: string, v: string) => push((r) => r[c] != null && Date.parse(String(r[c])) <= Date.parse(v)),
      not: (c: string, op: string, v: unknown) => {
        if (op !== "is" || v !== null) throw new Error(`unsupported not(${op})`);
        return push((r) => (r[c] ?? null) !== null);
      },
      ilike: (c: string, v: string) => push((r) => String(r[c]).toLowerCase() === v.toLowerCase()),
      textSearch: (c: string, q: string) => {
        const n = q.toLocaleLowerCase("en-US");
        return push((r) => String(r[c] ?? "").toLocaleLowerCase("en-US").includes(n));
      },
      or: (expr: string) => { const p = opts.or?.(expr); return p ? push(p) : chain; },
      order: (c: string, o?: { ascending?: boolean }) => { orders.push([c, o?.ascending !== false]); return chain; },
      limit: (n: number) => { win = [0, n - 1]; return chain; },
      range: (lo: number, hi: number) => { win = [lo, hi]; return chain; },
      maybeSingle: async () => { const r = run(); return { data: r.data?.[0] ?? null, error: r.error }; },
      then: (res: (v: FakeResult) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
    };
    return chain;
  };
  return (opts.rpc ? { from, rpc: opts.rpc } : { from }) as never;
}
