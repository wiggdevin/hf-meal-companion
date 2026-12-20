import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ensureUser, HAS_BRANCH, HAS_DB, runSql } from "../helpers/supabase";
import { expectText } from "./_fixtures";

const readSql = (rel: string) => readFileSync(`supabase/migrations/${rel}.sql`, "utf8");
const NAME = "20261013090000_body_profile";
const [UP, DOWN] = [readSql(NAME), readSql(`down/${NAME}.down`)];
const T6 = readSql("20261012090000_water_goal_by_day_type");
const T6_FN = T6.slice(T6.indexOf("create or replace function _sync_upsert"), T6.indexOf("revoke execute on function _sync_upsert"));
const COLS = ["height_cm", "birth_year", "sex", "body_fat_pct"];
const DROP_TRIGGER = "drop trigger if exists user_settings_body_fat_provenance on user_settings;";
const PROMPT_NAME = "20261024093300_activity_prompt_dismissal";
const [PROMPT_UP, PROMPT_DOWN] = [readSql(PROMPT_NAME), readSql(`down/${PROMPT_NAME}.down`)];
const colCount = (m: string, table: string, cols: string[]) => `select '${m}:' || count(*) from information_schema.columns `
  + `where table_name = '${table}' and column_name in (${cols.map((c) => `'${c}'`).join(", ")});`;

describe(`${NAME}.sql and ${PROMPT_NAME}.sql`, () => {
  it("defines nullable profile columns, key-presence _sync_upsert, view append, and reversible downs", () => {
    expectText(UP, [
      "add column height_cm numeric", "add column birth_year integer",
      "birth_year between 1900 and extract(year from current_date)::integer",
      "add column sex text", "check (sex in ('female','male'))", "add column body_fat_pct numeric",
      "water_goal_cups_training, water_goal_cups_rest, height_cm, birth_year,", "sex, body_fat_pct, rev)",
      "revoke execute on function _sync_upsert(uuid, text, text, jsonb, integer)",
      "(p_payload->>'height_cm')::numeric", "(p_payload->>'birth_year')::integer",
      "p_payload->>'sex'", "(p_payload->>'body_fat_pct')::numeric",
      "raise exception 'water_goal_null:", "water_goal_cups_training = case when p_payload ? 'water_goal_cups_training'",
      "create or replace view daily_health with (security_invoker = true)",
      "(min(value) filter (where type = 'resting_heart_rate'))::numeric as resting_heart_rate",
      "(avg(value) filter (where type = 'hrv_sdnn'))::numeric", "as hrv_sdnn",
      "(array_agg(value order by end_time desc) filter (where type = 'readiness_score'))[1])::numeric",
      "as readiness_score", "grant select on daily_health to authenticated",
    ], ["birth_year between 1900 and 2100"]);
    expect(UP.match(/create or replace function _sync_upsert/g) ?? []).toHaveLength(1);
    for (const col of COLS) {
      expectText(UP, [`${col} = case when p_payload ? '${col}'`, `else user_settings.${col} end`],
        [`${col} not null`, `${col} = excluded.${col}`]);
    }
    const view = UP.slice(UP.indexOf("create or replace view daily_health"));
    expect(view).not.toMatch(/round\s*\(/);
    const order = ["as steps", "as active_kcal", "as sleep_minutes", "as body_mass_kg",
      "as resting_heart_rate", "as hrv_sdnn", "as readiness_score"];
    for (let i = 1; i < order.length; i += 1) expect(view.indexOf(order[i - 1])).toBeLessThan(view.indexOf(order[i]));

    expectText(DOWN, ["create or replace function _sync_upsert",
      "water_goal_cups_training = case when p_payload ? 'water_goal_cups_training'",
      "raise exception 'water_goal_null:", ...COLS.map((c) => `drop column ${c}`)],
      ["height_cm = case when", "drop column water_goal_cups "]);
    expect(DOWN.indexOf("create or replace function _sync_upsert")).toBeLessThan(DOWN.indexOf("drop column height_cm"));
    expectText(PROMPT_UP, ["alter table user_settings", "add column activity_prompt_dismissed_until timestamptz"], ["not null"]);
    expect(PROMPT_DOWN).toContain("drop column if exists activity_prompt_dismissed_until");
  });
});

describe.skipIf(!(HAS_BRANCH && HAS_DB))("body migrations on a live branch", () => {
  it("inserts/keeps/clears profile columns, rejects future birth_year, and restores view and T6 fn on down", async () => {
    const user = await ensureUser("b");
    const base = { first_opened_at: "2026-09-01T00:00:00.000Z" };
    const row = (m: string) => `select '${m}:' || ${COLS.map((c) => `coalesce(${c}::text,'∅')`).join(" || '/' || ")} `
      + `from user_settings where user_id = '${user.id}';`;
    const upsert = (p: object, rev: number) =>
      `select _sync_upsert('${user.id}', 'user_settings', 'settings', '${JSON.stringify(p)}'::jsonb, ${rev});`;
    const out = runSql([
      "begin;", DROP_TRIGGER, DOWN, colCount("t11b_pre_cols", "user_settings", COLS), UP,
      colCount("t11b_cols", "user_settings", COLS),
      colCount("t11b_view_cols", "daily_health", ["resting_heart_rate", "hrv_sdnn", "readiness_score"]),
      "select 't11b_sex_constraint:' || count(*) from pg_constraint c join pg_class t on t.oid = c.conrelid "
        + "where t.relname = 'user_settings' and c.contype = 'c' and pg_get_constraintdef(c.oid) like '%sex%';",
      `delete from user_settings where user_id = '${user.id}';`,
      upsert({ ...base, water_goal_cups: 10, height_cm: 165, birth_year: 1996, sex: "female", body_fat_pct: 25 }, 1),
      row("t11b_inserted"), upsert({ ...base, training_kcal: 2400 }, 2), row("t11b_kept"),
      upsert({ ...base, height_cm: null, body_fat_pct: null, sex: "male" }, 3), row("t11b_cleared"),
      "create temporary table t12b_assertions (marker text);",
      `do $$ begin perform _sync_upsert('${user.id}', 'user_settings', 'settings', `
        + "jsonb_build_object('first_opened_at', '2026-09-01T00:00:00.000Z', 'birth_year', "
        + "extract(year from current_date)::integer + 1), 4); insert into t12b_assertions values ('accepted_future_birth_year'); "
        + "exception when check_violation then insert into t12b_assertions values ('rejected_future_birth_year'); end $$;",
      "select marker from t12b_assertions;", "rollback;",
    ].join("\n"));
    expectText(out, ["t11b_pre_cols:0", "t11b_cols:4", "t11b_view_cols:3", "t11b_inserted:165/1996/female/25",
      "t11b_kept:165/1996/female/25", "t11b_cleared:∅/1996/male/∅", "rejected_future_birth_year"],
      ["t11b_sex_constraint:0", "t11b_cleared:165", "accepted_future_birth_year"]);

    const fnHash = (m: string) => `select '${m}:' || md5(pg_get_functiondef('_sync_upsert'::regproc));`;
    const downOut = runSql([
      "begin;", DROP_TRIGGER, DOWN, T6_FN, fnHash("t11b_fn_before"), UP,
      colCount("t11b_view_up", "daily_health", ["resting_heart_rate", "hrv_sdnn", "readiness_score"]),
      DOWN, fnHash("t11b_fn_after"),
      "select 't11b_view_down:' || count(*) from information_schema.columns where table_name = 'daily_health';",
      colCount("t11b_view_hearts", "daily_health", ["resting_heart_rate", "hrv_sdnn"]),
      colCount("t11b_view_readiness", "daily_health", ["readiness_score"]),
      "select 't11b_view_order:' || string_agg(column_name, ',' order by ordinal_position) "
        + "from information_schema.columns where table_name = 'daily_health';",
      "select 't11b_view_invoker:' || coalesce((select array_to_string(reloptions, ',') "
        + "from pg_class where relname = 'daily_health'), 'none');",
      "select 't11b_view_grant:' || count(*) from information_schema.role_table_grants "
        + "where table_name = 'daily_health' and grantee = 'authenticated' and privilege_type = 'SELECT';",
      "rollback;",
    ].join("\n"));
    expectText(downOut, ["t11b_view_up:3", "t11b_view_down:6", "t11b_view_hearts:0", "t11b_view_readiness:0",
      "t11b_view_order:user_id,local_date,steps,active_kcal,sleep_minutes,body_mass_kg",
      "t11b_view_invoker:security_invoker=true", "t11b_view_grant:1"]);
    const before = downOut.match(/t11b_fn_before:([0-9a-f]+)/)?.[1];
    expect(before).toBeTruthy();
    expect(downOut.match(/t11b_fn_after:([0-9a-f]+)/)?.[1]).toBe(before);
  });

  it(`${PROMPT_NAME} applies, stores a dismissal, and rolls back`, async () => {
    const user = await ensureUser("b");
    const count = (m: string) => `select '${m}:' || count(*) from information_schema.columns where table_schema='public' `
      + "and table_name='user_settings' and column_name='activity_prompt_dismissed_until';";
    const out = runSql([
      "begin;", PROMPT_DOWN, count("prompt_before"), PROMPT_UP, count("prompt_after_up"),
      `insert into user_settings (user_id, first_opened_at) values ('${user.id}', now()) on conflict (user_id) do nothing;`,
      `update user_settings set activity_prompt_dismissed_until='2026-10-20T18:00:00Z' where user_id='${user.id}';`,
      `select 'prompt_value:' || activity_prompt_dismissed_until::text from user_settings where user_id='${user.id}';`,
      PROMPT_DOWN, count("prompt_after_down"), "rollback;",
    ].join("\n"));
    expectText(out, ["prompt_before:0", "prompt_after_up:1", "prompt_value:2026-10-20 18:00:00+00", "prompt_after_down:0"]);
  });
});
