/** Small PostgREST double that logs every query and explicit filters (does not model RLS). */
import type { SupabaseClient } from "@supabase/supabase-js";
export type Row = Record<string, unknown>;
type Filter = (row: Row) => boolean;
export type QueryLog = { table: string; op: "select" | "update" | "upsert"; filters: string[] };
export function fakeDb(tables: Record<string, Row[]>, rpc: (name: string, args: Record<string, unknown>) => unknown = () => null) {
  const queries: QueryLog[] = [];
  const from = (table: string) => {
    const [filters, named]: [Filter[], string[]] = [[], []];
    let patch: Row | null = null; let upserted: { rows: Row[]; keys: string[] } | null = null;
    const sorts: { column: string; ascending: boolean }[] = [];
    const rows = () => (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
    const add = (name: string, f: Filter) => (named.push(name), filters.push(f), b);
    const run = () => {
      queries.push({ table, op: upserted ? "upsert" : patch ? "update" : "select", filters: named });
      if (upserted) {
        const list = (tables[table] ??= []);
        for (const row of upserted.rows) {
          const hit = list.find((old) => upserted!.keys.every((k) => old[k] === row[k]));
          if (hit) Object.assign(hit, row); else list.push({ ...row });
        }
        return { data: upserted.rows.map((r) => ({ ...r })), error: null };
      }
      if (patch) { const hit = rows(); hit.forEach((r) => Object.assign(r, patch)); return { data: hit, error: null }; }
      const sorted = [...rows()].sort((a, b2) => {
        for (const { column, ascending } of sorts) {
          const [x, y] = [String(a[column]), String(b2[column])];
          if (x !== y) return (x < y ? -1 : 1) * (ascending ? 1 : -1);
        }
        return 0;
      });
      return { data: sorted.map((r) => ({ ...r })), error: null };
    };
    const b: Record<string, unknown> = { select: () => b, limit: () => b, range: () => b,
      order: (column: string, opts?: { ascending?: boolean }) => (sorts.push({ column, ascending: opts?.ascending ?? true }), b),
      update: (values: Row) => (patch = values, b),
      upsert: (values: Row | Row[], opts?: { onConflict?: string }) => (upserted = { rows: Array.isArray(values) ? values : [values],
        keys: (opts?.onConflict ?? "user_id").split(",").map((k) => k.trim()) }, b),
      eq: (c: string, v: unknown) => add(`eq:${c}`, (r) => r[c] === v),
      in: (c: string, vs: unknown[]) => add(`in:${c}`, (r) => vs.includes(r[c])),
      is: (c: string, v: null) => add(`is:${c}`, (r) => (r[c] ?? null) === v),
      not: (c: string, op: string, v: null) => add(`not:${c}`, (r) => (op === "is" ? (r[c] ?? null) !== v : true)),
      gte: (c: string, v: string) => add(`gte:${c}`, (r) => String(r[c]) >= v),
      lte: (c: string, v: string) => add(`lte:${c}`, (r) => String(r[c]) <= v),
      gt: (c: string, v: string) => add(`gt:${c}`, (r) => r[c] != null && Date.parse(String(r[c])) > Date.parse(v)),
      maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad) };
    return b;
  };
  const client = { from, rpc: async (name: string, args: Record<string, unknown>) => {
    try { return { data: rpc(name, args), error: null }; } catch (error) { return { data: null, error }; }
  } } as unknown as SupabaseClient;
  return { client, tables, queries };
}
