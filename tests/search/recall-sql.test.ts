import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { runSql } from "../helpers/supabase";
import { execFileSync } from "node:child_process";
import { pgProc } from "./_helpers";
const runLoadSynonyms = (): void => {
  execFileSync("pnpm", ["exec", "tsx", "scripts/load-synonyms.ts"], { encoding: "utf8", env: { ...process.env,
    SUPABASE_URL: process.env.SUPABASE_TEST_URL, SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_TEST_SERVICE_ROLE_KEY } });
};
import { exec, HAS_DB, sql } from "./fixtures";
import { HAS_SQL, readSynonymsCsv } from "./recall-shared";

const [SEARCH_SIG, EXPAND_SIG] = ["public.catalog_search(text,text,text,integer)", "public.catalog_expand_query(text)"];
const DOWN = "supabase/migrations/down/20260921090000_catalog_synonyms.down.sql";
const T1_DOWN = "supabase/migrations/down/20261018090200_catalog_search_policy_categories.down.sql";
const fnPriv = (role: string, sig: string) => sql(`select has_function_privilege('${role}', '${sig}', 'execute')`);
const tblPriv = (role: string, priv: string) =>
  sql(`select has_table_privilege('${role}','public.catalog_synonyms','${priv}')`);
describe.skipIf(!HAS_DB)("catalog_search security", () => {
  it("exists once with §2 signature, invoker security, pinned search_path, and auth-only execute", () => {
    expect([pgProc("catalog_search", "count(*)"), pgProc("catalog_search", "prosecdef"),
      sql(`select pg_get_function_identity_arguments('${SEARCH_SIG}'::regprocedure)`),
      fnPriv("authenticated", SEARCH_SIG), fnPriv("anon", SEARCH_SIG)])
      .toEqual(["1", "f", "p_q text, p_brand text, p_prep text, p_limit integer", "t", "f"]);
    expect(pgProc("catalog_search", "array_to_string(proconfig, ' ')")).toContain("search_path=public, extensions, pg_temp");
  });
});
describe.skipIf(!HAS_SQL)("catalog_synonyms, expansion, shape, down migration, and loader", () => {
  beforeAll(() => exec(`create table if not exists public.catalog_synonyms (
      term text primary key, expansion text not null, source text not null default 'curated');
    delete from public.catalog_synonyms where source = 'unit';
    insert into public.catalog_synonyms (term, expansion, source) values
      ('albacore','tuna white','unit'),('canned albacore','tuna white canned','unit'),
      ('egg','egg whole','unit'),('egg whites','egg white raw','unit'),('chkn','chicken','unit'),('brst','breast','unit')
    on conflict (term) do update set expansion = excluded.expansion, source = 'unit';`));
  it("matches catalog_synonyms §7 schema/privileges and catalog_expand_query behaviour/security", () => {
    expect(sql(`select string_agg(column_name || ':' || data_type, ',' order by ordinal_position)
      from information_schema.columns where table_schema = 'public' and table_name = 'catalog_synonyms'`))
      .toBe("term:text,expansion:text,source:text");
    expect([sql(`select count(*) from pg_index i join pg_class c on c.oid = i.indrelid
        where c.relname = 'catalog_synonyms' and i.indisprimary`),
      sql(`select column_default from information_schema.columns
        where table_name = 'catalog_synonyms' and column_name = 'source'`),
      ...([["authenticated", "select"], ["authenticated", "insert"], ["authenticated", "update"],
        ["authenticated", "delete"], ["anon", "select"], ["service_role", "insert"]] as const)
        .map(([r, p]) => tblPriv(r, p))]).toEqual(["1", "'curated'::text", "t", "f", "f", "f", "f", "t"]);
    for (const [input, expected] of [["  GRILLED   Halibut ", "grilled halibut"], ["Crème", "creme"],
      ["chkn brst", "chicken breast"], ["egg whites", "egg white raw"],
      ["canned albacore chkn", "tuna white canned chicken"], ["   ", ""]]) {
      expect(sql(`select public.catalog_expand_query('${input.replace(/'/g, "''")}')`)).toBe(expected);
    }
    expect([sql(`select coalesce(public.catalog_expand_query(null), '<null>')`),
      pgProc("catalog_expand_query", "provolatile::text || prosecdef::text"),
      fnPriv("authenticated", EXPAND_SIG), fnPriv("anon", EXPAND_SIG)]).toEqual(["", "sfalse", "t", "f"]);
  });
  it("keeps catalog_search shape, trigram thresholds, score formula, and tsq/raw split", () => {
    expect(sql(`select pg_get_function_result('${SEARCH_SIG}'::regprocedure)`).replace(/\s+/g, " ")).toBe(
      "TABLE(catalog_food_id bigint, revision_id bigint, description text, brand text, source text, "
      + "quality_class text, quality_flags text[], prep_state text, score numeric, pref_status text, "
      + "category text, policy_categories text[], f_lexical numeric, f_trigram numeric, f_brand numeric, "
      + "f_prep numeric, f_prior numeric, f_quality numeric, f_eats numeric)");
    const cfg = pgProc("catalog_search", "array_to_string(proconfig, ' ')");
    for (const s of ["search_path=public, extensions, pg_temp", "pg_trgm.similarity_threshold=0.25",
      "pg_trgm.word_similarity_threshold=0.45"]) expect(cfg).toContain(s);
    const body = pgProc("catalog_search", "prosrc");
    expect(body.replace(/\s+/g, " ")).toContain("round(0.35 * f_lexical + 0.20 * f_trigram + 0.15 * f_brand "
      + "+ 0.10 * f_prep + 0.10 * f_prior + 0.05 * f_quality + 0.05 * f_eats, 6) as score");
    expect(body).toContain("websearch_to_tsquery('english', unaccent(public.catalog_expand_query(p_q)))");
    expect(body).toContain("unaccent(lower(coalesce(p_q, '')))                           as raw");
    expect(body.replace(/\s+/g, " ")).toContain("(r.search_doc @@ q.tsq or r.description % q.raw or q.raw <% r.description)");
  });
  it("rolls back T1 + Lane O down migrations cleanly and syncs synonyms via load-synonyms", () => {
    const out = runSql(`begin; ${readFileSync(T1_DOWN, "utf8")} ${readFileSync(DOWN, "utf8")}
      select json_build_object('body', (select prosrc from pg_proc where oid = '${SEARCH_SIG}'::regprocedure),
        'config', (select array_to_string(proconfig, ' ') from pg_proc where oid = '${SEARCH_SIG}'::regprocedure),
        'helpers', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'catalog_expand_query'),
        'removed', to_regclass('public.catalog_synonyms') is null); rollback;`);
    const st = JSON.parse(out.split("\n").find((line) => line.startsWith("{"))!);
    expect([st.body.includes("websearch_to_tsquery('english', unaccent(coalesce(p_q, '')))"),
      st.body.includes("catalog_expand_query"), st.config.includes("word_similarity_threshold"),
      st.body.replace(/\s+/g, " ").includes("(r.search_doc @@ q.tsq or r.description % q.raw)"),
      st.helpers, st.removed, sql(`select to_regclass('public.catalog_synonyms') is null`)])
      .toEqual([true, false, false, true, 0, true, "f"]);
    exec(`insert into public.catalog_synonyms (term, expansion, source) values ('zzz-stale', 'nothing', 'unit')
      on conflict (term) do update set expansion = 'nothing'`);
    runLoadSynonyms();
    expect([sql(`select count(*) from public.catalog_synonyms`),
      sql(`select expansion from public.catalog_synonyms where term = 'albacore'`),
      sql(`select count(*) from public.catalog_synonyms where term = 'zzz-stale'`)]).toEqual([
      String(readSynonymsCsv().length), "tuna white", "0"]);
  });
});
