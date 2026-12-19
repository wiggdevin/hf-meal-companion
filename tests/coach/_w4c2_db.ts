import { vi } from "vitest";
import { withSpendRpc } from "@/tests/ai/spend-admin";
import { withCoachSaveTurn } from "@/tests/helpers/coach-save-turn";

export type Row = Record<string, unknown>;
export type Write = { table: string; row: Row };
export type Read = { table: string; filters: Row; search?: string };
const sqlLike = (pat: string) => new RegExp(`^${pat.replace(/\\(.)|([%_])|([^\\%_])/g,
  (_a, esc?: string, wild?: string, plain?: string) => wild ? (wild === "%" ? ".*" : ".")
    : (esc ?? plain ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))}$`, "i");
export type FakeDbOpts = {
  tables?: Record<string, Row[]>; filterTables?: string[]; filterAll?: boolean; scopeUser?: string;
  maxRows?: number; delayMs?: number; spend?: boolean; saveTurn?: boolean;
  rpc?: (name: string, args: Row) => Promise<unknown>;
  onInsert?: (table: string, row: Row, store: Record<string, Row[]>) => Row | void;
  fail?: (table: string, offset: number) => boolean;
};
export function fakeDb(opts: FakeDbOpts = {}) {
  const [writes, reads, store, maxRows] = [[] as Write[], [] as Read[], { ...opts.tables } as Record<string, Row[]>, opts.maxRows ?? 1000];
  const filt = (t: string) => opts.filterAll || !!opts.filterTables?.includes(t);
  const wait = () => (opts.delayMs ? new Promise<void>((r) => setTimeout(r, opts.delayMs)) : Promise.resolve());
  const from = (table: string) => {
    let pending: Row | null = null;
    const read: Read = { table, filters: {} }; reads.push(read);
    const preds: ((r: Row) => boolean)[] = opts.scopeUser && table !== "catalog_food_revisions" ? [(r) => r.user_id === opts.scopeUser] : [];
    let sort: { col: string; asc: boolean } | null = null;
    let lim = maxRows; let page: [number, number] | null = null;
    const rowsOf = () => {
      let rows = [...(store[table] ?? [])];
      if (filt(table) || opts.scopeUser) rows = rows.filter((r) => preds.every((fn) => fn(r)));
      if (sort && filt(table)) rows.sort((a, b) => ((a[sort!.col] as number | string) > (b[sort!.col] as number | string) ? 1 : -1) * (sort!.asc ? 1 : -1));
      return page ? rows.slice(page[0], Math.min(page[1] + 1, page[0] + maxRows)) : rows.slice(0, lim);
    };
    const ans = async (single = false) => {
      await wait();
      if (opts.fail?.(table, page?.[0] ?? 0)) return { data: null, error: { message: "down" } };
      const rows = rowsOf(); return { data: single ? pending ?? rows[0] ?? null : rows, count: null, error: null };
    };
    const where = (fn: (r: Row) => boolean) => { preds.push(fn); return chain; };
    const chain: Record<string, unknown> = {
      select: () => chain, or: () => chain, neq: () => chain, lt: () => chain, delete: () => chain,
      eq: (c: string, v: unknown) => { read.filters[c] = v; return where((r) => r[c] === v); },
      in: (c: string, vs: readonly unknown[]) => { read.filters[c] = vs; return where((r) => vs.includes(r[c])); },
      is: (c: string, v: unknown) => { read.filters[c] = v; return where((r) => (r[c] ?? null) === v); },
      gte: (c: string, v: unknown) => where((r) => (r[c] as string | number) >= (v as string | number)),
      lte: (c: string, v: unknown) => where((r) => (r[c] as string | number) <= (v as string | number)),
      ilike: (c: string, v: string) => where((r) => sqlLike(v).test(String(r[c]))),
      textSearch: (c: string, q: string) => {
        read.search = q; return where((r) => q.split(" OR ").some((t) => String(r[c]).toLowerCase().includes(t.toLowerCase())));
      },
      order: (col: string, o?: { ascending?: boolean }) => { sort = { col, asc: o?.ascending ?? true }; return chain; },
      limit: (n: number) => { lim = n; return chain; }, range: (a: number, b: number) => { page = [a, b]; return chain; },
      insert: (row: Row) => {
        const stored = opts.onInsert?.(table, row, store) ?? row;
        pending = stored; writes.push({ table, row }); store[table] = [...(store[table] ?? []), stored]; return chain;
      },
      update: (row: Row) => { writes.push({ table, row }); return chain; },
      maybeSingle: () => ans(true), single: () => ans(true),
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => ans(false).then(res, rej),
    };
    return chain;
  };
  let client: unknown = { from, rpc: async (name: string, args: Row) => { await wait(); return opts.rpc ? opts.rpc(name, args) : { data: [], error: null }; } };
  if (opts.saveTurn) client = withCoachSaveTurn(client);
  if (opts.spend) client = withSpendRpc(client as never);
  return { client: client as never, store, writes, reads };
}

export function stubLocalStorage() {
  const map = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => { map.clear(); },
  });
  return map;
}

export const noClassify = () => vi.fn().mockResolvedValue(null) as never;
export const okRows = (writes: Write[]) => writes.filter((w) => w.table === "ai_calls" && w.row.status === "ok");
export const emptyPorts = (over: Record<string, unknown> = {}) => ({
  dayTotals: async () => ({ local_date: "2026-09-16", nutrients: [] }),
  weekTotals: async () => [], activeTargets: async () => ({ kcal_train: 2200 }),
  latestEstimate: async () => ({ status: "burn_in", tdeeKcal: null }), searchFoods: async () => [],
  getConstraints: async () => ({ avoid_allergens: [] }), recentGut: async () => [],
  dayPlan: async () => ({ slots: [] }), dayEntries: async () => [],
  compose: async () => ({ wish: "", slot: null, items: [], totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
    target: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, flagged: [], fitsTarget: false }),
  newDraftId: () => "draft-1", ...over,
});
export const stubEnv = (vars: Record<string, string>) => {
  for (const [k, v] of Object.entries(vars)) vi.stubEnv(k, v);
};
export const OPENROUTER_ENV = {
  COACH_PROVIDER: "openrouter", OPENROUTER_API_KEY: "test-openrouter-key", OPENROUTER_ATTESTED: "1",
};
