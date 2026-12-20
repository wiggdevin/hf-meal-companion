import { vi } from "vitest";
import { runTurn } from "@/tests/coach/fixtures/run-turn";

export type Row = Record<string, unknown>;
export type Write = { table: string; row: unknown };
export type FakeQuery = {
  table: string; columns: string; equals: Record<string, unknown>; limit: number | null;
  orders: { column: string; ascending: boolean }[];
  gte?: Record<string, unknown>; lte?: Record<string, unknown>; gt?: Record<string, unknown>;
  lt?: Record<string, unknown>; in?: Record<string, readonly unknown[]>; is?: Record<string, unknown>;
};
export type FakeDbOptions = {
  tables?: Record<string, Row[]>;
  readErrors?: Record<string, { message: string }>;
  answer?: (query: FakeQuery) => { data: unknown; error: unknown };
  filterAnswer?: boolean; sortMessages?: boolean; skipUndefinedFilter?: boolean;
  rpc?: (...args: unknown[]) => Promise<{ data: unknown; error: unknown }>;
};

const cmp = (a: unknown, b: unknown) =>
  typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b));

export function matchesQuery(q: FakeQuery, row: unknown, skipMissing = false): boolean {
  if (!row || typeof row !== "object") return true;
  const r = row as Row;
  const ok = (c: string, fn: (v: unknown) => boolean) =>
    (skipMissing && !Object.prototype.hasOwnProperty.call(r, c)) || fn(r[c]);
  return Object.entries(q.equals).every(([c, v]) => ok(c, (x) => x === v))
    && Object.entries(q.is ?? {}).every(([c, v]) => ok(c, (x) => x === v || (v === null && x === undefined)))
    && Object.entries(q.gte ?? {}).every(([c, v]) => ok(c, (x) => cmp(x, v) >= 0))
    && Object.entries(q.lte ?? {}).every(([c, v]) => ok(c, (x) => cmp(x, v) <= 0))
    && Object.entries(q.gt ?? {}).every(([c, v]) => ok(c, (x) => cmp(x, v) > 0))
    && Object.entries(q.lt ?? {}).every(([c, v]) => ok(c, (x) => cmp(x, v) < 0))
    && Object.entries(q.in ?? {}).every(([c, vs]) => ok(c, (x) => vs.map(String).includes(String(x))));
}

/** Shared Postgrest test double supporting table seeds, dynamic `answer`, errors, writes and query capture. */
export function makeFakeDb(opts: FakeDbOptions = {}) {
  const tables: Record<string, Row[]> = Object.fromEntries(
    Object.entries(opts.tables ?? {}).map(([k, v]) => [k, v.map((r) => ({ ...r }))]),
  );
  const writes: Write[] = [];
  const queries: FakeQuery[] = [];
  const snap = (q: FakeQuery): FakeQuery => ({
    ...q, equals: { ...q.equals }, orders: [...q.orders],
    ...(q.gte ? { gte: { ...q.gte } } : {}), ...(q.lte ? { lte: { ...q.lte } } : {}),
    ...(q.gt ? { gt: { ...q.gt } } : {}), ...(q.lt ? { lt: { ...q.lt } } : {}),
    ...(q.in ? { in: { ...q.in } } : {}), ...(q.is ? { is: { ...q.is } } : {}),
  });
  const run = (q: FakeQuery, countOnly: boolean) => {
    const err = opts.readErrors?.[q.table];
    if (err) return { data: null, error: err, count: null };
    if (opts.answer) {
      const res = opts.answer(q);
      if (res.error || !Array.isArray(res.data) || opts.filterAnswer === false) return res;
      const rows = res.data.filter((r) => matchesQuery(q, r, opts.skipUndefinedFilter ?? true));
      return { ...res, data: q.limit === null ? rows : rows.slice(0, q.limit) };
    }
    const rows = (tables[q.table] ?? []).filter((r) => matchesQuery(q, r, false));
    if (opts.sortMessages !== false && q.table === "coach_messages") {
      const ord = q.orders.find((o) => o.column === "seq");
      if (ord) rows.sort((a, b) => (Number(a.seq) - Number(b.seq)) * (ord.ascending ? 1 : -1));
    }
    return { data: q.limit === null ? rows : rows.slice(0, q.limit), count: countOnly ? rows.length : null, error: null };
  };
  const from = (table: string) => {
    const q: FakeQuery = { table, columns: "", equals: {}, limit: null, orders: [] };
    let countOnly = false;
    const chain: Record<string, unknown> = {};
    const rec = (k: "gte" | "lte" | "gt" | "lt" | "is", c: string, v: unknown) => {
      q[k] = { ...q[k], [c]: v }; return chain;
    };
    const one = async () => {
      const res = run(q, false);
      return { data: Array.isArray(res.data) ? (res.data[0] ?? null) : (res.data ?? null), error: res.error };
    };
    const write = (row: unknown) => { writes.push({ table, row }); return chain; };
    Object.assign(chain, {
      select: (columns = "", o?: { head?: boolean }) => { q.columns = columns; countOnly = o?.head === true; return chain; },
      eq: (c: string, v: unknown) => { q.equals[c] = v; return chain; },
      neq: () => chain, not: () => chain, or: () => chain, range: () => chain,
      gte: (c: string, v: unknown) => rec("gte", c, v), lte: (c: string, v: unknown) => rec("lte", c, v),
      gt: (c: string, v: unknown) => rec("gt", c, v), lt: (c: string, v: unknown) => rec("lt", c, v),
      is: (c: string, v: unknown) => rec("is", c, v),
      in: (c: string, vs: readonly unknown[]) => { q.in = { ...q.in, [c]: [...vs] }; return chain; },
      order: (column: string, o?: { ascending?: boolean }) => {
        q.orders.push({ column, ascending: o?.ascending ?? true }); return chain;
      },
      limit: (n: number) => { q.limit = n; return chain; },
      maybeSingle: one, single: one, update: write, upsert: write, delete: () => write({}),
      insert: (row: unknown) => {
        const list = (tables[table] ??= []);
        if (Array.isArray(row)) list.push(...(row as Row[]));
        else if (row && typeof row === "object") list.push(row as Row);
        return write(row);
      },
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
        queries.push(snap(q));
        return Promise.resolve(run(q, countOnly)).then(res, rej);
      },
    });
    return chain;
  };
  return { client: { from, rpc: opts.rpc ?? (async () => ({ data: [], error: null })) } as never, tables, writes, queries };
}

export const savedAssistant = (writes: Write[]): Row | undefined =>
  writes.filter((w) => w.table === "coach_messages")
    .flatMap((w) => (Array.isArray(w.row) ? w.row : [w.row]) as Row[])
    .findLast((r) => !r.role || r.role === "assistant");

export const emptyCoachPorts = {
  dayTotals: async () => ({ local_date: "2026-09-19", nutrients: [] }), weekTotals: async () => [],
  activeTargets: async () => ({ kcal_train: 2200, protein_g: 135 }),
  latestEstimate: async () => ({ status: "burn_in", tdeeKcal: null }), searchFoods: async () => [],
  getConstraints: async () => ({ avoid_allergens: [] }), recentGut: async () => [], newDraftId: () => "draft-1",
};

export function runFakeTurn(
  client: never, userId: string, req: Parameters<typeof runTurn>[3], deps: Parameters<typeof runTurn>[4] = {},
) {
  let n = 0;
  return runTurn(client, client, userId, req, {
    classifyIntent: vi.fn().mockResolvedValue(null) as never,
    verifyReply: vi.fn().mockResolvedValue({ flagged: false, p: null }) as never,
    newId: () => `generated-${++n}`, ...deps,
  });
}
