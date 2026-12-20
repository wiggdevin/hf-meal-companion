/** T8 §2 write path: exercises `health_weigh_in` as `authenticated` inside a rolled-back transaction. */
import { describe, expect, it } from "vitest";
import { HAS_DB } from "../helpers/supabase";
import { readMigration, runRolledBack } from "./_migrations_harness";

const NAME = "20261019090000_manual_weigh_in";
const { down: DOWN } = readMigration(NAME);
const [A, B, OURA] = ["1", "2", "3"].map((n) => `${n.repeat(8)}-${n.repeat(4)}-4${n.repeat(3)}-8${n.repeat(3)}-${n.repeat(12)}`);
const [TZ, SIG] = ["America/Los_Angeles", "health_weigh_in(date,text,numeric)"];
const user = (id: string, email: string) =>
  `insert into auth.users (id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values ` +
  `('${id}','00000000-0000-0000-0000-000000000000','authenticated','authenticated','${email}','x',now(),now());`;
const signIn = (id: string) =>
  `reset role; set local request.jwt.claims = '{"sub":"${id}","role":"authenticated"}'; set local role authenticated;`;
const weigh = (k: string, d: string, w: number) => `select '${k}:' || kg from health_weigh_in('${d}','${TZ}',${w});`;
const tw = (k: string, d: string, z: string, w: number) => `select '${k}:' || pg_temp.try_weigh(${d},'${z}',${w});`;
const SCENARIO = [
  user(A, "t8-a@meal-companion.test"), user(B, "t8-b@meal-companion.test"),
  `create function pg_temp.try_weigh(d date,z text,k numeric) returns text language plpgsql as $f1$ begin`,
  `perform * from health_weigh_in(d,z,k); return 'accepted'; exception when others then return 'refused:' || sqlerrm; end $f1$;`,
  `create function pg_temp.try_source(u uuid) returns text language plpgsql security definer as $f2$ begin`,
  `insert into health_sources (user_id,kind) values (u,'manual'); return 'allowed';`,
  `exception when unique_violation then return 'refused:one_manual'; end $f2$;`,
  signIn(A),
  `select 'cannot_insert:' || has_table_privilege('authenticated','health_samples','insert');`,
  `select 'can_exec:' || has_function_privilege('authenticated','${SIG}','execute');`,
  `select 'anon_exec:' || has_function_privilege('anon','${SIG}','execute');`,
  weigh("typed", "2026-09-17", 77.111),
  `select 'stamp:' || to_char(start_time at time zone '${TZ}','YYYY-MM-DD HH24:MI') || '|' ||`,
  `vendor_sample_id || '|' || unit || '|' || type from health_samples where type='body_mass';`,
  weigh("retyped", "2026-09-17", 77.564),
  `select 'after_second:' || count(*) || '|' || max(value) from health_samples where type='body_mass';`,
  `select 'dup_source:' || pg_temp.try_source('${A}');`, weigh("reuse", "2026-09-15", 77.2),
  `select 'a_sources:' || count(*) from health_sources where kind='manual';`,
  tw("interval_tz", "'2026-09-17'", "15:00", 77.1), tw("unknown_tz", "'2026-09-17'", "Mars/Olympus", 77.1),
  tw("edge_low_in", "'2026-09-14'", TZ, 20.0), tw("edge_high_in", "'2026-09-13'", TZ, 400.0),
  tw("edge_low_out", "'2026-09-12'", TZ, 19.999), tw("edge_high_out", "'2026-09-11'", TZ, 400.001),
  tw("low", "'2026-09-17'", TZ, 4.536), tw("high", "'2026-09-17'", TZ, 500),
  tw("ahead", `(now() at time zone '${TZ}')::date + 2`, TZ, 77.1),
  tw("tomorrow", `(now() at time zone '${TZ}')::date + 1`, TZ, 77.1),
  `select 'weigh_ins:' || count(*) || '|' || max(value) from weigh_ins where local_date='2026-09-17';`,
  "reset role;", `insert into health_sources (id,user_id,kind,device_label) values ('${OURA}','${A}','oura','Oura');`,
  `insert into health_samples (user_id,source_id,type,value,unit,start_time,end_time,tz,vendor_sample_id) values`,
  `('${A}','${OURA}','body_mass',80,'kg',timestamptz '2026-09-17 06:00 ${TZ}',`,
  `timestamptz '2026-09-17 06:00 ${TZ}','${TZ}','oura:2026-09-17');`,
  `select 'merged:' || body_mass_kg from daily_health where user_id='${A}' and local_date='2026-09-17';`,
  `select 'merged_manual_day:' || body_mass_kg from daily_health where user_id='${A}' and local_date='2026-09-15';`,
  signIn(B), weigh("b_typed", "2026-09-17", 60),
  `select 'b_rows:' || count(*) from health_samples where user_id='${B}';`,
  `select 'b_sees_a:' || count(*) from health_samples where user_id='${A}';`,
  "reset role;", `select 'a_rows:' || count(*) from health_samples where user_id='${A}';`,
  DOWN, tw("down_fn", "'2026-09-17'", TZ, 77.1),
  `select 'down_merged:' || body_mass_kg from daily_health where user_id='${A}' and local_date='2026-09-17';`,
  `select 'down_dup_source:' || pg_temp.try_source('${B}');`,
];
const EXPECTS = [
  "cannot_insert:false", "can_exec:true", "anon_exec:false", "typed:77.111",
  "stamp:2026-09-17 07:00|manual:2026-09-17|kg|body_mass", "retyped:77.564", "after_second:1|77.564",
  "dup_source:refused:one_manual", "reuse:77.2", "a_sources:1", "interval_tz:refused:bad_tz", "unknown_tz:refused:bad_tz",
  "edge_low_in:accepted", "edge_high_in:accepted", "edge_low_out:refused:weight_out_of_range",
  "edge_high_out:refused:weight_out_of_range", "low:refused:weight_out_of_range", "high:refused:weight_out_of_range",
  "ahead:refused:future_date", "tomorrow:accepted", "weigh_ins:1|77.564", "merged:80", "merged_manual_day:77.2",
  "down_fn:refused:function health_weigh_in(date, text, numeric) does not exist",
  "down_merged:77.564", "down_dup_source:allowed", "b_typed:60", "b_rows:1", "b_sees_a:0", "a_rows:6",
];
describe.skipIf(!HAS_DB)(`${NAME} against a real database`, () => {
  it("enforces privileges, bounds, tz checks, precedence, isolation, and rollback", () => {
    const out = runRolledBack(SCENARIO);
    for (const token of EXPECTS) expect(out).toContain(token);
  });
});
describe(`${NAME}.down.sql`, () => {
  it("leaves every sample where it is", () => {
    expect(DOWN).not.toContain("delete from health_samples");
    expect(DOWN).not.toContain("drop table");
  });
});
