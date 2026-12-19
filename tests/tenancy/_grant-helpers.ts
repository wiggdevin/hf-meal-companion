import { readFileSync } from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { expect } from "vitest";

export const readFile = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");
export const [readUp, readDown] = [
  (n: string) => readFile(`supabase/migrations/${n}.sql`), (n: string) => readFile(`supabase/migrations/down/${n}.down.sql`)];
export const sqlOnly = (t: string) => t.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");
export const claimsSql = (sub: string) => `select set_config('request.jwt.claims', '{"sub":"${sub}","role":"authenticated"}', true);`;
export const plRefused = (stmt: string, tag: string) =>
  `do $t$ begin ${stmt}; raise exception 'reachable_${tag}'; exception when insufficient_privilege then null; end $t$;`;
export const plRefusedRecord = (table: string, label: string, call: string) =>
  `do $t$ begin perform ${call}; insert into ${table} values ('${label}', false); `
  + `exception when insufficient_privilege then insert into ${table} values ('${label}', true); end $t$;`;
export const fnExecSql = (label: string, role: string, names: readonly string[]) =>
  `select '${label}:' || string_agg(p.proname || '=' || has_function_privilege('${role}', p.oid, 'execute'), ',' `
  + `order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace `
  + `where n.nspname = 'public' and p.proname in (${names.map((n) => `'${n}'`).join(",")});`;
export const SYNC_NAMES = ["_sync_current", "_sync_upsert", "_sync_tombstone"] as const;
export const SYNC_SIGS = ["_sync_current(uuid, text, text)", "_sync_upsert(uuid, text, text, jsonb, integer)",
  "_sync_tombstone(uuid, text, text, text, integer)"] as const;
export const SYNC_FILTER = "from pg_proc p join pg_namespace n on n.oid = p.pronamespace "
  + "where n.nspname = 'public' and p.proname in ('_sync_current', '_sync_upsert', '_sync_tombstone')";
export const expectRevoked = (upSql: string, sigs: readonly string[]) => {
  for (const sig of sigs) {
    expect(upSql).toContain(`revoke execute on function public.${sig} from public, anon, authenticated;`);
    expect(upSql).toContain(`grant execute on function public.${sig} to service_role;`);
  }
};
export const randDay = (year = 2041) => `${year}-${String(1 + Math.floor(Math.random() * 12)).padStart(2, "0")}-${
  String(1 + Math.floor(Math.random() * 28)).padStart(2, "0")}`;
export async function syncCreate(admin: SupabaseClient, owner: string, entity: string, key: string, payload: object) {
  const { error } = await admin.rpc("apply_sync_op", { p_user_id: owner, p_op: { op_id: crypto.randomUUID(),
    entity, entity_id: key, kind: "create", base_rev: null, payload, client_ts: new Date().toISOString() } });
  if (error) throw new Error(`seed ${entity}: ${error.message}`);
}
export async function readRow(admin: SupabaseClient, table: string, match: Record<string, unknown>) {
  const { data, error } = await admin.from(table).select("*").match(match).maybeSingle();
  if (error) throw new Error(`read ${table}: ${error.message}`);
  return data as Record<string, unknown> | null;
}
