import { vi } from "vitest";

export type Row = Record<string, unknown>;
export type TableOpts = { strictEq?: boolean; error?: { message: string } | null; onSelect?: (cols: string) => void };
export type QueryState = { table: string; eq: [string, unknown][]; ascending: boolean; limit: number };

export function fakeTable(rows: Row[], opts: TableOpts = {}, state?: QueryState) {
  const filters: ((row: Row) => boolean)[] = [];
  let sort: { col: string; ascending: boolean }[] = [];
  let cap = Infinity;
  const run = () => {
    let out = rows.filter((r) => filters.every((f) => f(r)));
    for (const { col, ascending } of [...sort].reverse()) {
      out = [...out].sort((a, b) => (ascending ? 1 : -1)
        * String(a[col]).localeCompare(String(b[col]), "en", { numeric: true }));
    }
    return out.slice(0, cap);
  };
  const result = () => (opts.error ? { data: null, error: opts.error } : { data: run(), error: null });
  const builder = {
    select: (cols = "*") => { opts.onSelect?.(cols); return builder; },
    eq: (col: string, v: unknown) => {
      state?.eq.push([col, v]);
      filters.push((r) => (opts.strictEq ? r[col] === v : !(col in r) || r[col] === v));
      return builder;
    },
    gte: (col: string, v: string) => { filters.push((r) => String(r[col]) >= v); return builder; },
    lte: (col: string, v: string) => { filters.push((r) => String(r[col]) <= v); return builder; },
    in: (col: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[col])); return builder; },
    is: (col: string, v: unknown) => { filters.push((r) => (r[col] ?? null) === v); return builder; },
    not: (col: string) => { filters.push((r) => r[col] != null); return builder; },
    order: (col: string, { ascending }: { ascending: boolean }) => {
      if (state) state.ascending = ascending;
      sort = [...sort, { col, ascending }]; return builder;
    },
    limit: (n: number) => { if (state) state.limit = n; cap = n; return builder; },
    maybeSingle: async () => (opts.error ? { data: null, error: opts.error } : { data: run()[0] ?? null, error: null }),
    then: (resolve: (v: ReturnType<typeof result>) => unknown) => Promise.resolve(result()).then(resolve),
  };
  return builder;
}

export function fakeDb(tables: Record<string, Row[]>, opts: TableOpts & { rpcData?: unknown } = {}) {
  const { rpcData = "e1", ...tableOpts } = opts;
  const rpc = vi.fn().mockResolvedValue({ data: rpcData, error: null });
  const from = vi.fn((name: string) => fakeTable(tables[name] ?? [], tableOpts));
  return { admin: { from, rpc } as never, from, rpc };
}
