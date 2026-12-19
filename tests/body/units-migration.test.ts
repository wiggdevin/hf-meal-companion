import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ensureUser, HAS_BRANCH, HAS_DB, runSql } from "../helpers/supabase";
import { expectText } from "./_fixtures";

const NAME = "20261025090100_user_settings_units";
const [UP, DOWN, PREVIOUS] = [
  readFileSync(`supabase/migrations/${NAME}.sql`, "utf8"),
  readFileSync(`supabase/migrations/down/${NAME}.down.sql`, "utf8"),
  readFileSync("supabase/migrations/20261022090000_profile_targets.sql", "utf8"),
];
const syncFunction = (sql: string) => {
  const start = sql.indexOf("create or replace function _sync_upsert");
  const end = sql.indexOf("end; $$;", start);
  if (start < 0 || end < 0) throw new Error("migration has no full _sync_upsert definition");
  return sql.slice(start, end + "end; $$;".length);
};

describe(`${NAME}.sql`, () => {
  it("adds constrained columns, replaces full _sync_upsert with omit/null rules, and keeps privileges", () => {
    expectText(UP, [
      "add column height_unit text", "add column weight_unit text",
      "height_unit in ('ft_in', 'cm')", "weight_unit in ('lb', 'kg')",
      "elsif p_entity = 'log_entries' then", "elsif p_entity = 'favorites_meals' then",
      "return _sync_current(p_user_id, p_entity, p_key);", "height_unit, weight_unit, rev)",
      "p_payload->>'height_unit', p_payload->>'weight_unit', p_rev)",
      "height_unit = case when p_payload ? 'height_unit'", "else user_settings.height_unit end",
      "weight_unit = case when p_payload ? 'weight_unit'", "else user_settings.weight_unit end",
      "revoke execute on function _sync_upsert(uuid, text, text, jsonb, integer) from public, anon;",
    ], ["rename to _sync_upsert_without_unit_preferences", "_sync_upsert_without_unit_preferences(",
      "grant execute on function _sync_upsert"]);
    expect(UP.match(/create or replace function _sync_upsert/g) ?? []).toHaveLength(1);
    expect(syncFunction(DOWN)).toBe(syncFunction(PREVIOUS));
    expect(DOWN.indexOf("create or replace function _sync_upsert")).toBeLessThan(DOWN.indexOf("drop column height_unit"));
    expectText(DOWN, ["drop column weight_unit"], ["rename to _sync_upsert"]);
  });
});

describe.skipIf(!(HAS_BRANCH && HAS_DB))(`${NAME} against the local database`, () => {
  it("round-trips one full function with expected privileges and omit/null behavior", async () => {
    const user = await ensureUser("b");
    const sig = "public._sync_upsert(uuid,text,text,jsonb,integer)";
    const fnHash = (m: string) => `select '${m}:' || md5(pg_get_functiondef('${sig}'::regprocedure));`;
    const proc = (m: string, name: string) => `select '${m}:' || count(*) from pg_proc p join pg_namespace n `
      + `on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = '${name}';`;
    const priv = (m: string, role: string) => `select '${m}:' || has_function_privilege('${role}', '${sig}', 'execute');`;
    const upsert = (json: string, rev: number) =>
      `select _sync_upsert('${user.id}', 'user_settings', 'settings', '${json}'::jsonb, ${rev});`;
    const out = runSql([
      "begin;", DOWN, fnHash("units_before"), UP, proc("units_function_count", "_sync_upsert"),
      proc("units_helper_count", "_sync_upsert_without_unit_preferences"), priv("units_service", "service_role"),
      priv("units_authenticated", "authenticated"), priv("units_anon", "anon"),
      `delete from user_settings where user_id = '${user.id}';`,
      upsert('{"first_opened_at":"2026-09-01T00:00:00.000Z","height_unit":"cm","weight_unit":"kg"}', 1),
      `select 'units_created:' || height_unit || '/' || weight_unit from user_settings where user_id = '${user.id}';`,
      upsert('{"training_kcal":2400}', 2),
      `select 'units_omitted:' || height_unit || '/' || weight_unit from user_settings where user_id = '${user.id}';`,
      upsert('{"height_unit":null,"weight_unit":null}', 3),
      "select 'units_cleared:' || coalesce(height_unit, 'null') || '/' || coalesce(weight_unit, 'null') "
        + `from user_settings where user_id = '${user.id}';`,
      DOWN, fnHash("units_after"),
      "select 'units_columns_after_down:' || count(*) from information_schema.columns where table_schema = 'public' "
        + "and table_name = 'user_settings' and column_name in ('height_unit', 'weight_unit');",
      proc("units_helper_after_down", "_sync_upsert_without_unit_preferences"), "rollback;",
    ].join("\n"));
    expectText(out, [
      "units_function_count:1", "units_helper_count:0", "units_service:true", "units_authenticated:false",
      "units_anon:false", "units_created:cm/kg", "units_omitted:cm/kg", "units_cleared:null/null",
      "units_columns_after_down:0", "units_helper_after_down:0",
    ]);
    const before = out.match(/units_before:([0-9a-f]+)/)?.[1];
    expect(before).toBeTruthy();
    expect(out.match(/units_after:([0-9a-f]+)/)?.[1]).toBe(before);
  });
});
