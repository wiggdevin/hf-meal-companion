import type { SupabaseClient } from "@supabase/supabase-js";

export type Row = Record<string, unknown>;
type Opts = {
  tables?: Record<string, Row[]>;
  failOnceAt?: string;
  onWrite?: (table: string, kind: "insert" | "update", body: unknown) => void;
  rangeLog?: Record<string, [number, number][]>;
  filterLog?: { table: string; filters: unknown[] }[];
  dynamic?: (table: string, ids: string[] | null) => Row[] | null;
};

export function createFakeSupabase(opts: Opts = {}) {
  const tables: Record<string, Row[]> = opts.tables ?? {};
  const writes: string[] = [];
  let failOnceAt = opts.failOnceAt;
  let nextId = 1;
  const from = (table: string) => {
    const filters: ((r: Row) => boolean)[] = [];
    const call = { table, filters: [] as unknown[] };
    opts.filterLog?.push(call);
    let ids: string[] | null = null;
    let [start, end, limitCount] = [0, Infinity, Infinity];
    let action: "read" | "insert" | "update" = "read";
    let payload: Row | Row[] = {};
    const rowsFor = () => {
      const dyn = opts.dynamic?.(table, ids);
      const base = dyn ?? (tables[table] ??= []);
      return base.filter((r) => filters.every((f) => f(r)));
    };
    const exec = () => {
      if (action === "read") {
        const sliced = end === Infinity ? rowsFor() : rowsFor().slice(start, end + 1);
        return { data: sliced.slice(0, limitCount), error: null as Error | null };
      }
      writes.push(`${table}:${action}`);
      opts.onWrite?.(table, action, payload);
      if (failOnceAt === `${table}:${action}`) {
        failOnceAt = undefined;
        return { data: [] as Row[], error: new Error("injected write failure") };
      }
      if (action === "insert") {
        const rows = (Array.isArray(payload) ? payload : [payload]).map((r) => ({ ...r, id: r.id ?? `id-${nextId++}` }));
        (tables[table] ??= []).push(...rows);
        return { data: rows, error: null as Error | null };
      }
      const rows = rowsFor();
      for (const r of rows) Object.assign(r, payload);
      return { data: rows, error: null as Error | null };
    };
    const q = {
      select: () => q, order: () => q, not: () => q,
      eq: (k: string, v: unknown) => { call.filters.push(["eq", k, v]); filters.push((r) => r[k] === v); return q; },
      in: (k: string, vs: unknown[]) => {
        call.filters.push(["in", k, vs]);
        if (k === "id" || k === "recipe_revision_id") ids = vs as string[];
        filters.push((r) => vs.includes(r[k]));
        return q;
      },
      range: (a: number, b: number) => {
        if (opts.rangeLog) (opts.rangeLog[table] ??= []).push([a, b]);
        [start, end] = [a, b];
        return q;
      },
      limit: (n: number) => { limitCount = n; return q; },
      insert: (b: Row | Row[]) => { action = "insert"; payload = b; return q; },
      update: (b: Row) => { action = "update"; payload = b; return q; },
      maybeSingle: async () => { const r = exec(); return { data: r.data[0] ?? null, error: r.error }; },
      single: async () => { const r = exec(); return { data: r.data[0] ?? null, error: r.error }; },
      then: (res: (v: { data: Row[]; error: Error | null }) => void) => Promise.resolve(exec()).then(res),
    };
    return q;
  };
  return { client: { from } as unknown as SupabaseClient, tables, writes };
}
