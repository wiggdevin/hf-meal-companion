/** W054 + W126: 20270106090000 FK indexes and 20270106090200 extensions schema (local-only). */
import "../tenancy/local-only";
import { describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { migPair, sqlCode } from "./_sql-read";
import { hasAll } from "./_mig-a-helpers";

const [INDEXES, INDEXES_DOWN] = migPair("20270106090000_fk_indexes_concurrently.sql");
const [UP, DOWN] = migPair("20270106090200_extensions_schema_save_turn_deleted.sql");
const stmts = (s: string) => sqlCode(s).split(";").map((x) => x.trim()).filter(Boolean);
const UNINDEXED_FKS = "select c.conrelid::regclass || '.' || c.conname from pg_constraint c join pg_class r on r.oid=c.conrelid " +
  "where c.contype='f' and r.relnamespace='public'::regnamespace and not exists (select 1 from pg_index i where i.indrelid=c.conrelid " +
  "and (i.indkey::int2[])[0:array_length(c.conkey,1)-1] @> c.conkey and (i.indkey::int2[])[0:array_length(c.conkey,1)-1] <@ c.conkey) " +
  "order by 1";

describe("20270106090000 FK indexes + 20270106090200 extensions schema (text)", () => {
  it("validates concurrent indexes/downs, extension moves, unaccent refs, deleted-thread guard & grants", () => {
    const up = stmts(INDEXES);
    expect(up).toHaveLength(30);
    for (const s of up) expect(s).toMatch(/^create index concurrently if not exists \w+\n {2}on public\.\w+ \([\w, ]+\)$/);
    expect(sqlCode(INDEXES)).not.toMatch(/\b(begin|commit|set local)\b/i);
    hasAll(sqlCode(INDEXES), ["on public.recipe_plan_selections (target_revision_id, user_id)",
      "on public.shopping_purchase_windows (line_id, user_id, period_id)"]);
    expect(stmts(INDEXES_DOWN)).toEqual(up.map((s) => `drop index concurrently if exists public.${s.split(/\s+/)[6]}`));
    const [u, d] = [sqlCode(UP), sqlCode(DOWN)];
    hasAll(u, ["set local lock_timeout = '3s';", "alter extension pg_trgm set schema extensions;",
      "alter extension unaccent set schema extensions;", "raise exception 'coach_thread_deleted'",
      "select th.user_id, th.deleted_at into v_owner, v_deleted from public.coach_threads th\n" +
        "   where th.id = p_thread_id for no key update;"]);
    hasAll(d, ["alter extension pg_trgm set schema public;", "alter extension unaccent set schema public;"]);
    expect([u.includes("public.unaccent"), d.includes("coach_thread_deleted")]).toEqual([false, false]);
    expect([u.match(/extensions\.unaccent\(/g)?.length, d.match(/public\.unaccent\(/g)?.length]).toEqual([4, 4]);
    for (const c of [u, d]) {
      hasAll(c, ["revoke all on function public.coach_save_turn(uuid, uuid, text, text, jsonb, text)\n" +
        "  from public, anon, authenticated;",
      "grant execute on function public.coach_save_turn(uuid, uuid, text, text, jsonb, text)\n  to service_role;"]);
    }
  });
});
describe.skipIf(!HAS_DB)("20270106090000 + 20270106090200 (database)", () => {
  it("keeps all FKs indexed/valid, extensions in extensions, unaccent working, and blocks deleted-thread turns", () => {
    expect(runSql(UNINDEXED_FKS)).toBe("");
    expect(runSql("select indexrelid::regclass from pg_index where not indisvalid")).toBe("");
    expect(runSql("select string_agg(extname || ':' || extnamespace::regnamespace,',' order by extname) " +
      "from pg_extension where extname in ('pg_trgm','unaccent')")).toBe("pg_trgm:extensions,unaccent:extensions");
    expect(runSql("select public.food_name_norm('Crème Brûlée, vanilla')")).toBe("creme brulee");
    expect(runSql("select public.catalog_search_doc('Jalapeño',null,null)::text")).toContain("'jalapeno':1A");
    expect(runSql("begin; set local role authenticated; select 'ok' from (select count(*) from " +
      "public.catalog_search('creme',null,null,5)) s; rollback;").split("\n")).toContain("ok");
    const [u, th] = [crypto.randomUUID(), crypto.randomUUID()];
    const row = JSON.stringify([{ id: crypto.randomUUID(), thread_id: th, user_id: u, role: "user",
      content: "hi", seq: 1, tool_calls: [] }]);
    const out = runSql(`begin; insert into auth.users (id) values ('${u}'); insert into public.coach_threads ` +
      `(id,user_id,kind,deleted_at) values ('${th}','${u}','chat',now()); do $$ begin perform public.coach_save_turn(` +
      `'${u}','${th}','chat',null,'${row}'::jsonb,null); raise notice 'saved'; exception when others then ` +
      `perform set_config('w126.err',sqlerrm,true); end $$; select current_setting('w126.err',true) || '|' || ` +
      `(select count(*) from public.coach_messages where thread_id='${th}'); rollback;`);
    expect(out.split("\n").filter((l) => l.includes("|"))).toEqual(["coach_thread_deleted|0"]);
  });
});
