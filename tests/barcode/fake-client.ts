import { vi } from "vitest";
export type TableRows = Record<string, Record<string, unknown>[]>;
type Filter = { column: string; value: unknown } | { column: string; values: unknown[] } | { column: string; is: unknown };
const matches = (row: Record<string, unknown>, filters: Filter[]) => filters.every((f) =>
  "is" in f ? (row[f.column] ?? null) === f.is
    : "values" in f ? f.values.some((v) => String(row[f.column]) === String(v))
      : String(row[f.column]) === String(f.value));

export function fakeClient(tables: TableRows, rpcResults: Record<string, unknown | ((args: unknown) => unknown)> = {}, unreadable: readonly string[] = []) {
  const rpc = vi.fn(async (name: string, args?: unknown) => {
    const entry = rpcResults[name] ?? null;
    return { data: typeof entry === "function" ? (entry as (a: unknown) => unknown)(args) : entry, error: null };
  });
  const upserts: { table: string; rows: unknown }[] = [];
  const from = vi.fn((table: string) => {
    const filters: Filter[] = [];
    const rows = () => (tables[table] ?? []).filter((r) => matches(r, filters));
    const down = unreadable.includes(table) ? { data: null, error: { message: `${table} is down` } } : null;
    const b = {
      select: () => b, order: () => b, range: () => b, limit: () => b, or: () => b,
      eq: (column: string, value: unknown) => (filters.push({ column, value }), b),
      is: (column: string, value: unknown) => (filters.push({ column, is: value }), b),
      in: (column: string, values: unknown[]) => (filters.push({ column, values }), b),
      upsert: (r: unknown) => (upserts.push({ table, rows: r }), Promise.resolve({ error: null })),
      maybeSingle: async () => down ?? { data: rows()[0] ?? null, error: null },
      then: (res: (v: { data: unknown[] | null; error: { message: string } | null }) => unknown) => Promise.resolve(down ?? { data: rows(), error: null }).then(res),
    };
    return b;
  });
  return { client: { from, rpc } as never, from, rpc, upserts };
}
