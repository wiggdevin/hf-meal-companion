// Refuses any non-local database before anything else runs (PR #247 review r9).
import "./local-only";
import { describe, expect, it } from "vitest";
import { HAS_BRANCH, HAS_DB, ensureUser, runSql } from "../helpers/supabase";
import {
  SYNC_FILTER, SYNC_NAMES, SYNC_SIGS, claimsSql, fnExecSql, plRefusedRecord, readDown, readUp, sqlOnly, } from "./_grant-helpers";

const M = {
  guard: "20261103090000_sync_internals_revoke_authenticated", sameOwner: "20261103090100_same_owner_references",
  bodyFat: "20261028090000_body_fat_provenance", rateGoals: "20261029090000_rate_goals",
  mealLayout: "20261125090000_meal_layout", profileSync: "20261217090200_profile_sync_cuisines_country",
  mascot: "20261225090000_user_settings_mascot", mascotVal: "20261225090010_user_settings_mascot_validate",
  companions: "20270107090000_user_settings_companions_hidden",
  companionsVal: "20270107090100_user_settings_companions_hidden_validate", } as const;
const REVOKE_UPSERT =
  "revoke execute on function public._sync_upsert(uuid, text, text, jsonb, integer) from public, anon, authenticated;";
const UPSERT = "_sync_upsert(uuid,text,text,jsonb,integer)";

describe("PR #241 migrations keep the PR #249 guard (static)", () => {
  it.each([M.bodyFat, M.rateGoals])("%s revokes authenticated after adding caller guard", (name) => {
    const UP = sqlOnly(readUp(name));
    expect(UP).toContain(REVOKE_UPSERT);
    expect(UP).toContain("grant execute on function public._sync_upsert(uuid, text, text, jsonb, integer) to service_role;");
    expect(UP).not.toMatch(/grant execute on function (public\.)?_sync_upsert[^;]*(authenticated|anon|public)/);
    expect(UP.lastIndexOf(REVOKE_UPSERT)).toBeGreaterThan(UP.lastIndexOf("p9_sync_caller_guard"));
    expect(UP).toContain("perform _sync_assert_caller(p_user_id); -- p9_sync_caller_guard");
    expect(UP).toMatch(/position\('p9_sync_caller_guard' in definition\) = 0/);
  });
});
function stepBackSql(): string[] {
  const col = (k: string, n: string) => `select '${k}:' || exists (select 1 from information_schema.columns `
    + `where table_schema = 'public' and table_name = 'user_settings' and column_name = '${n}');`;
  const has = (k: string, sig: string, needle: string) =>
    `select '${k}:' || (position('${needle}' in pg_get_functiondef('public.${sig}'::regprocedure)) > 0);`;
  const out = runSql([col("bf", "body_fat_source"), col("rg", "goal_rate_bp_week"), col("ml", "meals_per_day"),
    has("gd", "_sync_current(uuid,text,text)", "p9_sync_caller_guard"),
    "select 'so:' || exists (select 1 from pg_trigger where tgname = 'same_owner');",
    has("ps", UPSERT, "cuisines"), has("ms", UPSERT, "mascot"), has("cp", UPSERT, "companions_hidden"), ].join("\n")).split("\n");
  const flag = (k: string) => out.includes(`${k}:true`);
  return ([[flag("cp"), M.companionsVal], [flag("cp"), M.companions], [flag("ms"), M.mascotVal], [flag("ms"), M.mascot],
    [flag("ps"), M.profileSync], [flag("ml"), M.mealLayout], [flag("so"), M.sameOwner], [flag("gd"), M.guard],
    [flag("rg"), M.rateGoals], [flag("bf"), M.bodyFat],
  ] as [boolean, string][]).filter(([on]) => on).map(([, name]) => readDown(name));
}
describe.skipIf(!(HAS_DB && HAS_BRANCH))("PR #241 applied in production order, after PR #249 and #250", () => {
  it("keeps the revoke, the guard, the same-owner triggers and policies; approvals still work", async () => {
    const owner = (await ensureUser("a")).id;
    const [a, b] = ["00000000-0000-4000-8000-0000000241a1", "00000000-0000-4000-8000-0000000241b2"];
    const tag = (k: string, sql: string) => `select '${k}:' || (${sql});`;
    const ref = (k: string, call: string) => plRefusedRecord("prod_order_result", k, call);
    const out = runSql(["begin;", "set local app.allow_down_data_loss = 'on';", ...stepBackSql(),
      ...SYNC_SIGS.map((sig) => `grant execute on function public.${sig} to authenticated;`),
      tag("before_auth_exec", `select bool_and(has_function_privilege('authenticated', p.oid, 'execute')) ${SYNC_FILTER}`),
      readUp(M.guard), readUp(M.sameOwner), readUp(M.bodyFat), readUp(M.rateGoals), readUp(M.guard),
      fnExecSql("auth_exec", "authenticated", SYNC_NAMES),
      tag("anon_exec", `select bool_or(has_function_privilege('anon', p.oid, 'execute')) ${SYNC_FILTER}`),
      tag("guard", "select string_agg(p.proname || '=' || (select count(*) from regexp_matches("
        + `p.prosrc, 'p9_sync_caller_guard', 'g')), ',' order by p.proname) ${SYNC_FILTER}`),
      tag("upsert_patched", "select position('goal_rate_bp_week' in p.prosrc) > 0 and "
        + `position('body_fat_measured_on' in p.prosrc) > 0 from pg_proc p where p.oid = 'public.${UPSERT}'::regprocedure`),
      tag("target_writers_guarded", "select bool_and(position('_sync_assert_caller(p_user_id)' in p.prosrc) > 0) "
        + "from pg_proc p where p.oid in ('public.write_target_revision(uuid,jsonb)'::regprocedure, "
        + "'public.approve_target_proposal(uuid,uuid)'::regprocedure)"),
      tag("same_owner", "select count(*) from pg_trigger where tgname = 'same_owner' and tgenabled = 'O' and not tgisinternal"),
      tag("owner_fixed", "select count(*) from pg_trigger where tgname = 'owner_fixed' and tgenabled = 'O' and not tgisinternal"),
      tag("same_owner_tables", "select string_agg(c.relname, ',' order by c.relname) "
        + "from pg_trigger t join pg_class c on c.oid = t.tgrelid where t.tgname = 'same_owner'"),
      tag("coach_policy", "select position('auth.uid()' in qual) > 0 and position('user_id' in qual) < position('EXISTS' in qual) "
        + "from pg_policies where schemaname = 'public' and tablename = 'coach_messages' and policyname = 'coach_messages_rw'"),
      tag("plan_days_delete", "select has_table_privilege('authenticated', 'public.plan_days', 'delete')"),
      `insert into user_settings (user_id, first_opened_at, time_zone, height_cm, birth_year, sex, weight_kg, `
        + `activity_level, goal, training_weekdays) values ('${owner}', now(), 'America/Denver', 150, 1980, `
        + `'female', 70, 'moderate', 'maintain', '{1,3,5}') on conflict (user_id) do update set `
        + `height_cm = 150, birth_year = 1980, sex = 'female', weight_kg = 70, goal = 'maintain';`,
      "create temp table prod_order_ids on commit drop as select gen_random_uuid() as estimate, gen_random_uuid() as proposal;",
      `insert into expenditure_estimates (id, user_id, local_date, status, tdee_kcal, confidence, engine_version, weight_trend_kg) `
        + `select estimate, '${owner}', '2041-03-04', 'estimating', 2250, 1, 'exp-1.0.0', 80.4 from prod_order_ids;`,
      `insert into target_profiles (user_id, effective_from, kcal_train, kcal_rest, authored_by, mode, protein_g, fat_g, `
        + `carb_g, protein_g_min) values ('${owner}', '2026-09-01', 2200, 1750, 'user', 'grams', 135, 85, 200, 135);`,
      `insert into target_proposals (id, user_id, week_start, status, proposed, based_on_estimate_id, base_target_profile_id) `
        + `select proposal, '${owner}', '2041-03-04', 'pending', '{"kcalTrain":2250,"kcalRest":1800,"proteinG":135,"fatG":85,`
        + `"carbG":236}'::jsonb, estimate, (select t.id from target_profiles t where t.user_id = '${owner}' and `
        + `t.effective_from <= public._account_local_date('${owner}') order by t.effective_from desc, t.rev desc limit 1) `
        + "from prod_order_ids;",
      tag("approval", "select r->>'status' || '/' || coalesce(r->'profile'->>'input_weight_source', 'none') "
        + `from (select approve_target_proposal('${owner}', proposal) as r from prod_order_ids) x`),
      "create temp table prod_order_result (label text, refused boolean) on commit drop;",
      "grant insert on prod_order_result to authenticated;", claimsSql(a),
      ref("guard_upsert", `_sync_upsert('${b}', 'water_log', '2041-02-02', '{"cups":1}'::jsonb, 1)`), ref("guard_upsert_settings",
        `_sync_upsert('${b}', 'user_settings', '${b}', '{"goal_rate_bp_week":-50,"body_fat_source":"dexa"}'::jsonb, 1)`),
      ref("guard_current", `_sync_current('${b}', 'water_log', '2041-02-02')`),
      ref("guard_tombstone", `_sync_tombstone('${b}', 'user_foods', '${b}', 'delete', 2)`), "set local role authenticated;",
      ref("auth_upsert_self", `_sync_upsert('${a}', 'water_log', '2041-02-02', '{"cups":1}'::jsonb, 1)`),
      ref("auth_current_self", `_sync_current('${a}', 'water_log', '2041-02-02')`),
      ref("auth_tombstone_self", `_sync_tombstone('${a}', 'user_foods', '${a}', 'delete', 2)`),
      "reset role; select 'refused:' || string_agg(label || '=' || refused, ',' order by label) from prod_order_result; rollback;",
    ].join("\n"));
    expect(out.split("\n")).toEqual(expect.arrayContaining([
      "before_auth_exec:true", "auth_exec:_sync_current=false,_sync_tombstone=false,_sync_upsert=false",
      "anon_exec:false", "guard:_sync_current=1,_sync_tombstone=1,_sync_upsert=1",
      "upsert_patched:true", "target_writers_guarded:true", "same_owner:13", "owner_fixed:12",
      "coach_policy:true", "plan_days_delete:false", "approval:approved/trend",
      "same_owner_tables:coach_messages,duplicate_group_members,duplicate_groups,favorites_foods,"
        + "favorites_meal_items,favorites_recipes,health_samples,ingest_events,log_items,media_objects,"
        + "recipe_items,target_proposals,user_food_prefs",
      "refused:auth_current_self=true,auth_tombstone_self=true,auth_upsert_self=true,"
        + "guard_current=true,guard_tombstone=true,guard_upsert=true,guard_upsert_settings=true", ]));
  });
  it("on their own, the PR's migrations write the guard and revoke authenticated", () => {
    const out = runSql(["begin;", "set local app.allow_down_data_loss = 'on';", ...stepBackSql(),
      "grant execute on function public._sync_upsert(uuid, text, text, jsonb, integer) to authenticated;",
      readUp(M.bodyFat), readUp(M.rateGoals),
      `select 'guard:' || (select count(*) from regexp_matches(pg_get_functiondef('public.${UPSERT}'::regprocedure), `
        + "'p9_sync_caller_guard', 'g'));",
      `select 'auth_exec:' || has_function_privilege('authenticated', 'public.${UPSERT}', 'execute'); rollback;`, ].join("\n"));
    expect(out.split("\n")).toEqual(expect.arrayContaining(["guard:1", "auth_exec:false"]));
  });
});
