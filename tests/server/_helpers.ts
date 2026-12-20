import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect } from "vitest";
import { ACCOUNT_HEADER, HttpError } from "@/lib/server/auth";

export type DbRow = Record<string, unknown>;
type DbError = { code?: string; message?: string; details?: string; hint?: string } | null;
export type DbResult<T = unknown> = { data: T; error: DbError; count?: number | null };
type Filter = { op: string; col: string; val: unknown; neg?: boolean };
type QueryOp = "select" | "insert" | "update" | "upsert" | "delete";

export interface QueryState {
  schema: string;
  table: string;
  op: QueryOp;
  selectCols: string | null;
  selectOpts: { count?: string; head?: boolean };
  payload: unknown;
  upsertOpts?: { onConflict?: string };
  filters: Filter[];
  orExprs: string[];
  orders: { col: string; asc: boolean; nullsFirst?: boolean }[];
  range: [number, number] | null;
  limit: number | null;
  mode: "many" | "single" | "maybeSingle";
}

export const repeatUuid = (c: string): string =>
  `${c.repeat(8)}-${c.repeat(4)}-4${c.repeat(3)}-8${c.repeat(3)}-${c.repeat(12)}`;

export const claimsOf = (sub: string) => ({ data: { claims: { sub } }, error: null });

export async function expectHttpError(p: Promise<unknown>, status: number, code?: string): Promise<HttpError> {
  try {
    await p;
    throw new Error(`expected HttpError(${status}${code ? `, ${code}` : ""})`);
  } catch (err) {
    expect(err).toBeInstanceOf(HttpError);
    const http = err as HttpError;
    expect(http.status).toBe(status);
    if (code !== undefined) expect(http.code).toBe(code);
    return http;
  }
}

interface ReqOpts {
  method?: string;
  headers?: Record<string, string>;
  account?: string;
  token?: string;
}

export function jsonReq(url: string, body?: unknown, opts: ReqOpts = {}): Request {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.account) headers[ACCOUNT_HEADER] = opts.account;
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const hasBody = body !== undefined;
  if (hasBody && !Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) {
    headers["content-type"] = "application/json";
  }
  return new Request(url, {
    method: opts.method ?? (hasBody ? "POST" : "GET"),
    headers,
    body: !hasBody ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

export const cronReq = (url: string, method: "GET" | "POST" = "GET", token?: string): Request =>
  new Request(url, { method, headers: token ? { authorization: `Bearer ${token}` } : {} });

export async function expectJson<T = DbRow>(res: Response, status: number): Promise<T> {
  expect(res.status).toBe(status);
  return (await res.json()) as T;
}

export async function* asyncGen<T>(items: Iterable<T>): AsyncGenerator<T> {
  yield* items;
}

export function listingChain(rows: DbRow[]) {
  let after: string | null = null;
  const chain = {
    eq: () => chain, is: () => chain, lt: () => chain, order: () => chain,
    gt: (_k: string, v: string) => { after = v; return chain; },
    range: async () => ({ data: after === null ? rows : [], error: null }),
    limit: async () => ({ data: after === null ? rows : [], error: null }),
  };
  return chain;
}

export const noopJobCursors = (job = "backup") => {
  const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: null, error: null }) };
  const saved = { eq: () => saved, select: async () => ({ data: [{ job }], error: null }) };
  return { ...chain, upsert: async () => ({ error: null }), update: () => saved };
};

export function makeQueryBuilder(resolve: (state: QueryState) => DbResult | Promise<DbResult>, table: string, schema = "public") {
  const s: QueryState = {
    schema, table, op: "select", selectCols: null, selectOpts: {}, payload: undefined,
    filters: [], orExprs: [], orders: [], range: null, limit: null, mode: "many",
  };
  const run = (mode = s.mode) => { s.mode = mode; return Promise.resolve(resolve(s)); };
  const q: Record<string, unknown> = {
    select: (cols = "*", opts: { count?: string; head?: boolean } = {}) => {
      if (s.op === "select") s.selectCols = cols;
      s.selectOpts = opts;
      return q;
    },
    insert: (payload: unknown) => { s.op = "insert"; s.payload = payload; return q; },
    update: (payload: unknown) => { s.op = "update"; s.payload = payload; return q; },
    upsert: (payload: unknown, upsertOpts?: { onConflict?: string }) => {
      s.op = "upsert"; s.payload = payload; s.upsertOpts = upsertOpts; return q;
    },
    delete: () => { s.op = "delete"; return q; },
    not: (col: string, op: string, val: unknown) => { s.filters.push({ op, col, val, neg: true }); return q; },
    match: (obj: DbRow) => {
      for (const [col, val] of Object.entries(obj)) s.filters.push({ op: "eq", col, val });
      return q;
    },
    or: (expr: string) => { s.orExprs.push(expr); return q; },
    order: (col: string, opts?: { ascending?: boolean; nullsFirst?: boolean }) => {
      s.orders.push({ col, asc: opts?.ascending !== false, nullsFirst: opts?.nullsFirst });
      return q;
    },
    limit: (n: number) => { s.limit = n; return q; },
    range: (from: number, to: number) => { s.range = [from, to]; return q; },
    returns: () => q,
    abortSignal: () => q,
    single: () => run("single"),
    maybeSingle: () => run("maybeSingle"),
    then: (onFulfilled?: (v: DbResult) => unknown, onRejected?: (e: unknown) => unknown) =>
      run().then(onFulfilled, onRejected),
  };
  for (const op of ["eq", "neq", "gt", "gte", "lt", "lte", "is", "in", "contains", "overlaps", "ilike", "like"]) {
    q[op] = (col: string, val: unknown) => { s.filters.push({ op, col, val }); return q; };
  }
  return q;
}

const cmp = (a: unknown, b: unknown): number =>
  typeof a === "number" && typeof b === "number" ? a - b : String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;

export function matchFilter(row: DbRow, f: Filter): boolean {
  const held = row[f.col];
  let ok = true;
  if (f.op === "eq") ok = held === f.val;
  else if (f.op === "neq") ok = held !== f.val;
  else if (f.op === "is") ok = (held ?? null) === f.val;
  else if (f.op === "in") ok = new Set((f.val as unknown[]).map(String)).has(String(held));
  else if (f.op === "gt") ok = held != null && cmp(held, f.val) > 0;
  else if (f.op === "gte") ok = held != null && cmp(held, f.val) >= 0;
  else if (f.op === "lt") ok = held != null && cmp(held, f.val) < 0;
  else if (f.op === "lte") ok = held != null && cmp(held, f.val) <= 0;
  else if (f.op === "contains" && Array.isArray(held) && Array.isArray(f.val)) {
    ok = f.val.every((v) => held.includes(v));
  } else if (f.op === "overlaps" && Array.isArray(held) && Array.isArray(f.val)) {
    ok = f.val.some((v) => held.includes(v));
  }
  return f.neg ? !ok : ok;
}

export const makePostgrestClient = (
  answer: (url: URL, init?: RequestInit) => Promise<Response> | Response,
  getClaims?: SupabaseClient["auth"]["getClaims"],
): SupabaseClient => {
  const db = createClient("https://example.test", "fixture", {
    global: { fetch: async (url, init) => answer(new URL(String(url)), init) },
  });
  if (getClaims) db.auth.getClaims = getClaims;
  return db;
};

export interface FakeDbOpts {
  cap?: number;
  rpc?: (fn: string, args: DbRow) => DbResult | Promise<DbResult>;
  onQuery?: (state: QueryState) => DbResult | Promise<DbResult> | undefined;
  auth?: Partial<SupabaseClient["auth"]>;
}

export function makeFakeSupabase(tables: Record<string, DbRow[]> = {}, opts: FakeDbOpts = {}): SupabaseClient {
  const cap = opts.cap ?? 1000;
  const resolve = (s: QueryState): DbResult | Promise<DbResult> => {
    if (opts.onQuery) {
      const hit = opts.onQuery(s);
      if (hit !== undefined) return hit;
    }
    const list = (tables[s.table] ??= []);
    const matched = () => list.filter((r) => s.filters.every((f) => matchFilter(r, f)));
    let out: DbRow[];
    if (s.op === "insert") {
      const items = (Array.isArray(s.payload) ? s.payload : [s.payload]) as DbRow[];
      out = items.map((r) => ({ ...r }));
      list.push(...out);
    } else if (s.op === "upsert") {
      const items = (Array.isArray(s.payload) ? s.payload : [s.payload]) as DbRow[];
      const keys = s.upsertOpts?.onConflict?.split(",").map((k) => k.trim()).filter(Boolean) ?? [];
      out = items.map((item) => {
        const idx = keys.length ? list.findIndex((r) => keys.every((k) => r[k] === item[k])) : -1;
        if (idx >= 0) { list[idx] = { ...list[idx], ...item }; return list[idx]; }
        const copy = { ...item };
        list.push(copy);
        return copy;
      });
    } else if (s.op === "update") {
      out = matched();
      const patch = s.payload as DbRow;
      for (const r of out) Object.assign(r, patch);
    } else if (s.op === "delete") {
      out = matched();
      const drop = new Set(out);
      tables[s.table] = list.filter((r) => !drop.has(r));
    } else {
      out = matched();
    }
    if (s.orders.length) {
      out = [...out].sort((a, b) => {
        for (const o of s.orders) {
          const d = cmp(a[o.col], b[o.col]);
          if (d !== 0) return o.asc ? d : -d;
        }
        return 0;
      });
    }
    const total = out.length;
    const [from, to] = s.range ?? [0, (s.limit ?? cap) - 1];
    const sliced = out.slice(from, Math.min(to, from + cap - 1) + 1);
    const count = s.selectOpts.count ? total : undefined;
    if (s.selectOpts.head) return { data: null, error: null, count };
    if (s.mode === "single") {
      return sliced.length === 1
        ? { data: sliced[0], error: null, count }
        : { data: null, error: { code: "PGRST116", message: "The result contains 0 rows" }, count };
    }
    if (s.mode === "maybeSingle") return { data: sliced[0] ?? null, error: null, count };
    return { data: sliced, error: null, count };
  };
  const fromIn = (schema: string) => (table: string) => makeQueryBuilder(resolve, table, schema);
  return {
    from: fromIn("public"),
    schema: (name: string) => ({ from: fromIn(name) }),
    rpc: async (fn: string, args: DbRow = {}) =>
      opts.rpc ? opts.rpc(fn, args) : { data: null, error: { message: `unexpected rpc ${fn}` } },
    auth: opts.auth ?? {},
  } as unknown as SupabaseClient;
}
