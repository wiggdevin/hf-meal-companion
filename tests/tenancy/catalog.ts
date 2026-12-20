import { runSql } from "../helpers/supabase";

export type OwnedTable = { table: string; parent: string | null; fk: string | null };
export type CrossRef = { table: string; column: string; references: string };
const queryRows = (sql: string) => runSql(sql).split("\n").filter(Boolean).map((l) => l.split("|"));

export function ownedTables(): OwnedTable[] {
  return queryRows(`with recursive direct as (
    select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attname = 'user_id' and not a.attisdropped
    where n.nspname = 'public' and c.relkind = 'r'
  ), owned(oid, parent, fk, depth) as (
    select oid, null::text collate "C", null::text collate "C", 0 from direct union
    select ch.oid, o_rel.relname::text collate "C", att.attname::text collate "C", o.depth + 1 from owned o
    join pg_class o_rel on o_rel.oid = o.oid join pg_constraint k on k.confrelid = o.oid and k.contype = 'f'
      and array_length(k.conkey, 1) = 1 and k.confdeltype = 'c'
    join pg_class ch on ch.oid = k.conrelid and ch.relkind = 'r'
    join pg_namespace n on n.oid = ch.relnamespace and n.nspname = 'public'
    join pg_attribute att on att.attrelid = ch.oid and att.attnum = k.conkey[1]
    where ch.oid not in (select oid from direct) and o.depth < 5
  ) select distinct on (c.relname) c.relname || '|' || coalesce(o.parent, '') || '|' || coalesce(o.fk, '')
    from owned o join pg_class c on c.oid = o.oid order by c.relname, o.depth, o.parent, o.fk`)
    .map(([table, parent, fk]) => ({ table, parent: parent || null, fk: fk || null }));
}
export function crossRefs(): CrossRef[] {
  const owned = ownedTables();
  const names = owned.map((t) => `'${t.table}'`).join(",");
  const edges = new Set(owned.filter((t) => t.fk).map((t) => `${t.table}.${t.fk}`));
  return queryRows(`select c.relname || '|' || a.attname || '|' || p.relname from pg_constraint k
    join pg_class c on c.oid = k.conrelid join pg_class p on p.oid = k.confrelid
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    join pg_namespace pn on pn.oid = p.relnamespace and pn.nspname = 'public'
    join pg_attribute a on a.attrelid = c.oid and a.attnum = k.conkey[1]
    where k.contype = 'f' and array_length(k.conkey, 1) = 1 and c.relname in (${names}) and p.relname in (${names}) order by 1`)
    .map(([table, column, references]) => ({ table, column, references }))
    .filter((r) => !edges.has(`${r.table}.${r.column}`));
}
export const userTables = (): string[] => ownedTables().map((t) => t.table).sort();
export const rlsState = (tables: string[]): { table: string; rlsEnabled: boolean; anonPolicies: number }[] =>
  queryRows(`select c.relname || '|' || c.relrowsecurity || '|' ||
    (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname
      and ('anon' = any(p.roles) or 'public' = any(p.roles)))
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname in (${tables.map((t) => `'${t}'`).join(",")}) order by 1`)
    .map(([table, rls, anon]) => ({ table, rlsEnabled: rls === "true", anonPolicies: Number(anon) }));
export const authenticatedFunctions = (): { signature: string; securityDefiner: boolean }[] =>
  queryRows(`select p.oid::regprocedure::text || '|' || p.prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute') and not exists
      (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e') order by 1`)
    .map(([signature, definer]) => ({ signature, securityDefiner: definer === "true" }));
