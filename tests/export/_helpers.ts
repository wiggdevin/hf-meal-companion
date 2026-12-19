import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { accountHeaderFromCookie } from "@/tests/helpers/account-header";
import { makeFakeSupabase, matchFilter, type DbResult, type DbRow, type FakeDbOpts, type QueryState } from "../server/_helpers";

export type { DbRow, QueryState };
export { makeFakeSupabase, makeQueryBuilder, cronReq, expectJson, claimsOf } from "../server/_helpers";
export const csvLines = async (res: Response): Promise<string[]> => (await res.text()).trim().split("\r\n");
export const exportReq = (query: string, cookie?: string): Request => new Request(`https://app.test/api/export?${query}`,
  { headers: cookie ? { cookie, ...accountHeaderFromCookie(cookie) } : {} });
export async function syncOp(client: SupabaseClient, userId: string, entity: string, entityId: string,
  kind: "create" | "update" | "delete" | "restore", baseRev: number | null, payload: DbRow = {}): Promise<void> {
  const { data, error } = await client.rpc("apply_sync_op", { p_user_id: userId, p_op: {
    op_id: randomUUID(), entity, entity_id: entityId, kind, base_rev: baseRev, payload, client_ts: new Date().toISOString() } });
  if (error) throw error;
  const status = (data as { status: string }).status;
  if (status !== "applied") throw new Error(`${entity} ${kind}: ${status}`);
}
export const cmpAny = (a: unknown, b: unknown): number => {
  if (typeof a === "number" && (typeof b === "number" || typeof b === "string")) return a - Number(b);
  const [x, y] = [String(a ?? ""), String(b ?? "")];
  return x < y ? -1 : x > y ? 1 : 0;
};
function splitTop(expr: string): string[] {
  const out: string[] = [];
  let depth = 0, quoted = false, start = 0;
  for (let i = 0; i < expr.length; i += 1) {
    const c = expr[i];
    if (quoted) { if (c === "\\") i += 1; else if (c === "\"") quoted = false; }
    else if (c === "\"") quoted = true;
    else if (c === "(") depth += 1;
    else if (c === ")") depth -= 1;
    else if (c === "," && depth === 0) { out.push(expr.slice(start, i)); start = i + 1; }
  }
  return [...out, expr.slice(start)];
}
/** Validates PostgREST tuple keyset `or()` filters: quoted arbitrary columns or strict unquoted `cols`. */
export function keysetOr(expr: string, cols?: string[]): (row: DbRow) => boolean {
  const re = cols ? /^([a-z_0-9]+)\.(gt|eq)\.([^,()"]+)$/ : /^([a-z_0-9]+)\.(gt|eq)\."((?:[^"\\]|\\.)*)"$/;
  const parts = splitTop(expr);
  if (cols && parts.length !== cols.length) throw new Error(`unsupported or(): ${expr}`);
  const anyOf = parts.map((part, i) => {
    const wrapped = part.startsWith("and(") && part.endsWith(")"), raw = wrapped ? splitTop(part.slice(4, -1)) : [part];
    if (cols && (wrapped !== (i > 0) || raw.length !== i + 1)) throw new Error(`unsupported or(): ${expr}`);
    const terms = raw.map((text, j) => {
      const m = re.exec(text);
      if (!m) throw new Error(`unexpected filter term ${text}`);
      if (cols && (m[1] !== cols[j] || m[2] !== (j < i ? "eq" : "gt"))) throw new Error(`unsupported or(): ${expr}`);
      const val = cols ? m[3] : m[3].replace(/\\(.)/g, "$1");
      return (row: DbRow) => (m[2] === "gt" ? cmpAny(row[m[1]], val) > 0 : cmpAny(row[m[1]], val) === 0);
    });
    return (row: DbRow) => terms.every((t) => t(row));
  });
  return (row) => anyOf.some((t) => t(row));
}
export function makeExportDb(tables: Record<string, DbRow[]>, opts: { cap?: number; orCols?: string[];
  rpc?: FakeDbOpts["rpc"]; onQuery?: (s: QueryState) => DbResult | Promise<DbResult> | undefined } = {}) {
  const calls: QueryState[] = [], cap = opts.cap ?? 1000;
  const client = makeFakeSupabase(tables, { cap, rpc: opts.rpc, onQuery: (s) => {
    calls.push(s);
    const hit = opts.onQuery?.(s);
    if (hit !== undefined) return hit;
    if (s.op !== "select" || !s.orExprs.length) return undefined;
    const orFns = s.orExprs.map((e) => keysetOr(e, opts.orCols));
    const out = (tables[s.table] ?? []).filter((r) => s.filters.every((f) => matchFilter(r, f)) && orFns.every((f) => f(r)))
      .sort((a, b) => {
        for (const o of s.orders) { const d = cmpAny(a[o.col], b[o.col]); if (d !== 0) return o.asc ? d : -d; }
        return 0;
      });
    const [from, to] = s.range ?? [0, (s.limit ?? cap) - 1], sliced = out.slice(from, Math.min(to, from + cap - 1) + 1);
    return { data: s.mode === "maybeSingle" ? (sliced[0] ?? null) : sliced, error: null };
  } });
  return { client, calls };
}
export const inSizesOf = (calls: QueryState[], table: string): number[] =>
  calls.filter((c) => c.table === table)
    .flatMap((c) => c.filters.filter((f) => f.op === "in").map((f) => (f.val as unknown[]).length));
