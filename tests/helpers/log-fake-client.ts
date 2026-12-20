/** Shared fake Supabase client and request fixtures for lib/server/log*.test.ts. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { vi } from "vitest";
import { NUTRIENT_CODES } from "@/lib/nutrients/codes";
export type Row = Record<string, unknown>;
type Filter = { column: string; value: unknown } | { column: string; values: unknown[] };
const matches = (row: Row, filters: Filter[]) => filters.every((f) => ("values" in f
  ? f.values.some((v) => String(row[f.column]) === String(v)) : String(row[f.column]) === String(f.value)));
export function fakeClient(opts: {
  tables?: Record<string, Row[]>; rpc?: Record<string, unknown | ((args: unknown) => unknown)>;
  insertError?: Record<string, { code: string; message: string }>;
} = {}) {
  const { tables = {}, rpc: rpcResults = {} } = opts; const inserted: { table: string; row: Row }[] = [];
  const rpc = vi.fn(async (name: string, args?: unknown) => {
    const entry = rpcResults[name];
    return { data: typeof entry === "function" ? (entry as (a: unknown) => unknown)(args) : entry ?? null, error: null };
  });
  const from = vi.fn((table: string) => {
    const filters: Filter[] = []; const rows = () => tables[table] ?? [];
    const b: Record<string, unknown> = { select: () => b, order: () => b, range: () => b, limit: () => b, like: () => b, is: () => b,
      eq: (column: string, value: unknown) => (filters.push({ column, value }), b),
      in: (column: string, values: unknown[]) => (filters.push({ column, values }), b),
      maybeSingle: async () => ({ data: rows().find((r) => matches(r, filters)) ?? null, error: null }),
      insert: (row: Row) => {
        inserted.push({ table, row }); const err = opts.insertError?.[table];
        const res = err ? { data: null, error: err } : { data: { id: `${table}-new` }, error: null };
        return { select: () => ({ single: async () => res }) };
      },
      then: (ok: (v: { data: unknown[]; error: null }) => unknown) =>
        Promise.resolve({ data: rows().filter((r) => matches(r, filters)), error: null }).then(ok) };
    return b;
  });
  return { client: { from, rpc } as unknown as SupabaseClient, inserted, rpc };
}
export const [ITEM_ID, ENTRY_ID] = ["10000000-0000-4000-8000-000000000001", "20000000-0000-4000-8000-000000000001"];
export const [REF_A, DRAFT_ID] = ["30000000-0000-4000-8000-000000000001", "40000000-0000-4000-8000-000000000001"];
export const req = (items: Row[], over: Row = {}) => ({ entry_id: ENTRY_ID, eaten_at: "2026-09-11T16:00:00.000Z", tz: "UTC",
  local_date: "2026-09-11", slot: "meal-1", method: "search", items, ...over });
export const PER_100G = Object.fromEntries(NUTRIENT_CODES.map((c) => [c, null])) as Record<string, number | null>;
