/** W006 (A075, A098, P20): 20261231130000 account-day approval and first-mark date on Postgres. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HAS_PG, startTempPg, type TempPg } from "./_pg-harness";
import { migPair, readMig } from "./_sql-read";

const UP_FILE = "20261231130000_w006_account_day_approval_marks.sql";
const DOWN_FILE = "supabase/migrations/down/20261231130000_w006_account_day_approval_marks.down.sql";
const [UP, DOWN] = migPair(UP_FILE);
const USER = "00000000-0000-4000-8000-0000000000a1";
const trig = readMig("20261209090100_plan_days_day_complete.sql");
const PRELUDE = `
create role anon nologin; create role authenticated nologin; create role service_role nologin;
create table user_settings (user_id uuid primary key, time_zone text, training_weekdays int[],
  activity_level text, goal text, day_marks_started_on date);
create table target_profiles (id uuid primary key, user_id uuid, effective_from date, rev int, kcal_min int,
  protein_g_min numeric, fat_g_min numeric, carb_g_min numeric, goal_rate_bp_week int, max_weekly_kcal_step int,
  kcal_min_source text);
create table expenditure_estimates (id uuid primary key, user_id uuid, weight_trend_kg numeric);
create table target_proposals (id uuid primary key, user_id uuid, status text, week_start date,
  proposed jsonb, based_on_estimate_id uuid, decided_at timestamptz, decided_by uuid);
create table change_log (user_id uuid, seq bigint, entity text, entity_key text, rev int, op text, op_id uuid,
  current jsonb);
create table written (payload jsonb);
create table plan_days (user_id uuid, local_date date, day_complete_at timestamptz, primary key (user_id, local_date));
create function _sync_assert_caller(p uuid) returns void language sql as $$ select $$;
create function next_change_seq(p uuid) returns bigint language sql as $$ select 1::bigint $$;
create function write_target_revision(p_user_id uuid, p_row jsonb) returns jsonb language plpgsql as $$ begin
  insert into written values (p_row);
  return jsonb_build_object('id', gen_random_uuid(), 'user_id', p_user_id, 'effective_from', p_row->>'effective_from',
    'rev', 3); end $$;
${trig.slice(trig.indexOf("create function public.plan_days_record_first_mark()"))}`;

describe(`${UP_FILE} (static)`, () => {
  it("patches by anchor, refuses a partial patch, and grants only service_role", () => {
    for (const s of ["refusing a partial function", "set local lock_timeout = '3s';"]) expect(UP).toContain(s);
    expect(UP).not.toMatch(/grant [^;]* to (authenticated|anon|public)/);
    expect(DOWN).toContain("drop function if exists public._account_local_date(uuid);");
    expect(DOWN).not.toMatch(/grant [^;]* to (authenticated|anon|public)/);
  });
});

describe.skipIf(!HAS_PG)(`${UP_FILE} on a throwaway Postgres`, () => {
  let pg: TempPg;
  const scenario = (zone: string | null) => {
    const zLit = zone === null ? "null" : `'${zone}'`;
    pg.must(`truncate target_profiles, target_proposals, written, change_log, plan_days, user_settings;
      insert into user_settings (user_id, time_zone, training_weekdays) values ('${USER}', ${zLit}, '{1,3}');`);
    const today = pg.must(`select (now() at time zone ${zone === null ? "'UTC'" : zLit})::date;`);
    pg.must(`insert into target_profiles (id, user_id, effective_from, rev, kcal_min) values
      (gen_random_uuid(), '${USER}', '${today}'::date - 30, 1, 1500),
      (gen_random_uuid(), '${USER}', '${today}'::date + 1, 2, 1900);
      insert into target_proposals (id, user_id, status, week_start, proposed) values
      ('00000000-0000-4000-8000-0000000000b1', '${USER}', 'pending', '${today}'::date - 10,
        '{"kcalTrain":2000,"kcalRest":1800,"proteinG":120,"fatG":60,"carbG":245}');`);
    return today;
  };
  const approve = () => JSON.parse(pg.must(
    `select approve_target_proposal('${USER}', '00000000-0000-4000-8000-0000000000b1');`)) as { status: string };
  const written = () => JSON.parse(pg.must("select payload from written;")) as Record<string, unknown>;
  beforeAll(() => {
    pg = startTempPg("w006-pg-", { prelude: PRELUDE, files: ["20261023090500_approve_proposal_via_revision.sql"] });
  }, 60_000);
  afterAll(() => pg?.stop());

  it("fixes past week_start & back-dated mark defects, falls back to UTC, round-trips down", () => {
    let today = scenario("America/Los_Angeles");
    expect(approve().status).toBe("approved");
    expect(written().effective_from).toBe(pg.must(`select ('${today}'::date - 10)::text;`));
    scenario(null);
    pg.must(`insert into plan_days values ('${USER}', '2020-01-15', now());`);
    expect(pg.must("select day_marks_started_on from user_settings;")).toBe("2020-01-15");
    pg.mustApply(UP_FILE);
    pg.mustApply(UP_FILE);
    expect(pg.must("select count(*) from pg_proc where proname = 'approve_target_proposal';")).toBe("1");
    expect(["approve_target_proposal(uuid,uuid)", "_account_local_date(uuid)"]
      .map((f) => pg.must(`select has_function_privilege('authenticated', '${f}', 'execute');`))).toEqual(["f", "f"]);
    for (const z of ["America/Los_Angeles", "Pacific/Kiritimati", "Etc/GMT+12"]) {
      today = scenario(z);
      expect(approve().status).toBe("approved");
      expect(written()).toMatchObject({ effective_from: today, kcal_min: 1500 });
    }
    const utc = pg.must("select (now() at time zone 'UTC')::date;");
    for (const z of ["Not/A_Zone", null]) {
      scenario(null);
      pg.must(`update user_settings set time_zone = ${z === null ? "null" : `'${z}'`};`);
      expect(pg.must(`select public._account_local_date('${USER}');`)).toBe(utc);
    }
    today = scenario("Pacific/Kiritimati");
    pg.must(`insert into plan_days values ('${USER}', '2020-01-15', now()), ('${USER}', '2019-06-01', now());
      update plan_days set day_complete_at = null where local_date = '2020-01-15';`);
    expect(pg.must("select day_marks_started_on from user_settings;")).toBe(today);
    pg.mustApply(DOWN_FILE);
    expect(pg.must("select count(*) from pg_proc where proname = '_account_local_date';")).toBe("0");
    today = scenario("America/Los_Angeles");
    expect(approve().status).toBe("approved");
    expect(written().effective_from).toBe(pg.must(`select ('${today}'::date - 10)::text;`));
    pg.mustApply(UP_FILE);
  });
});
