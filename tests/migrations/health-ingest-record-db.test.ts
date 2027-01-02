/** W010 (A009, A081, A095, A050): 20261230091000 `health_ingest_record` (throwaway PG + local stack). */
import "../tenancy/local-only";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { hasPg, PG_BIN, startTempPg, type TempPg } from "./_pg-harness";
import { ringSamples } from "@/lib/health/ring-signals";
import { migPair, sqlCode } from "./_sql-read";

const MIGRATION = "20261230091000_health_ingest_record.sql";
const [UP, DOWN] = migPair(MIGRATION);
const A = "aaaaaaaa-0000-4000-8000-00000000000a";
const [SRC, SCALE, MANUAL] = [1, 2, 3].map((n) => `5e5e5e5e-0000-4000-8000-00000000000${n}`);
const PRELUDE = String.raw`
do $roles$ begin if not exists (select 1 from pg_roles where rolname = 'authenticated') then
  create role authenticated nologin; create role anon nologin; create role service_role nologin bypassrls;
end if; end $roles$; create extension if not exists pgcrypto;
create table health_sources (id uuid primary key default gen_random_uuid(), user_id uuid not null,
  kind text not null, device_label text, revoked_at timestamptz);
create table ingest_events (id uuid primary key default gen_random_uuid(), status text not null, user_id uuid not null,
  error text, source_id uuid not null references health_sources(id), payload_hash bytea not null,
  received_at timestamptz not null default now(), unique (source_id, payload_hash));
create table health_samples (id uuid primary key default gen_random_uuid(), type text not null, user_id uuid not null,
  value numeric not null, source_id uuid not null references health_sources(id), unit text not null,
  vendor_sample_id text, vendor_version text, vendor_updated_at timestamptz, start_time timestamptz not null,
  end_time timestamptz not null, tz text not null, received_at timestamptz not null default now(),
  ingest_event_id uuid references ingest_events(id), device_label text, constraint health_samples_type_ck check (type in
    ('body_mass','step_count','active_energy','basal_energy','sleep_asleep','sleep_in_bed',
     'resting_heart_rate','hrv_sdnn','readiness_score')));
alter table health_samples add column dedupe_key text generated always as (type || ':' || coalesce(vendor_sample_id,
  (extract(epoch from (start_time - timestamptz 'epoch')))::bigint::text || '|' ||
  (extract(epoch from (end_time - timestamptz 'epoch')))::bigint::text || '|' || coalesce(device_label, ''))) stored;
create unique index health_samples_dedupe on health_samples (user_id, source_id, dedupe_key);
create view weigh_ins with (security_invoker = true) as select user_id, id, start_time,
  (start_time at time zone tz)::date as local_date, value, unit from health_samples where type = 'body_mass';
grant select on weigh_ins to authenticated;
create function health_ingest_event(p_user_id uuid, p_source_id uuid, p_payload_hash bytea, p_status text)
  returns table(id uuid, is_new boolean) language plpgsql security definer set search_path = public as $$ begin
  if p_user_id is null or p_source_id is null then raise exception 'user_required' using errcode = '22023'; end if;
  if not exists (select 1 from health_sources s where s.id = p_source_id and s.user_id = p_user_id) then
    raise exception 'forbidden' using errcode = '42501'; end if;
  return query insert into ingest_events (user_id, source_id, payload_hash, status) values
    (p_user_id, p_source_id, p_payload_hash, coalesce(p_status, 'applied')) on conflict (source_id, payload_hash)
    do update set status = 'duplicate' returning ingest_events.id, (xmax = 0); end; $$;
create table fail_switch (on_ boolean primary key);
create function fail_when_switched() returns trigger language plpgsql as $$ begin
  if exists (select 1 from fail_switch) then raise exception 'simulated apply failure'; end if; return new; end $$;
create trigger fail_when_switched before insert on health_samples for each row execute function fail_when_switched();
insert into health_sources (id, user_id, kind, device_label) values ('${SRC}', '${A}', 'health_auto_export', 'HAE'),
  ('${SCALE}', '${A}', 'health_auto_export', 'Withings'), ('${MANUAL}', '${A}', 'manual', 'manual');`;

const sample = (over: Record<string, unknown> = {}) => ({
  type: "step_count", value: 6200, unit: "count", start_time: "2026-09-19T06:00:00Z",
  end_time: "2026-09-19T07:00:00Z", tz: "America/Denver", vendor_sample_id: "hae:step_count:2026-09-19",
  vendor_updated_at: "2026-09-20T08:00:00Z", device_label: "Apple Watch", ...over,
});
const sleep = (over: Record<string, unknown>) => sample({
  type: "sleep_asleep", unit: "min", vendor_sample_id: "hae:sleep_asleep:2026-09-19",
  end_time: "2026-09-19T12:00:00Z", ...over,
});

describe("20261230091000 health_ingest_record (text)", () => {
  it("is live-safe, service_role only, updates start_time/tz, and reverts cleanly", () => {
    const [upCode, downCode] = [sqlCode(UP), sqlCode(DOWN)];
    expect(UP).toContain("set local lock_timeout = '3s';");
    expect(upCode).toContain(
      "revoke execute on function health_ingest_record(uuid, uuid, bytea, jsonb)\n  from public, anon, authenticated;");
    expect(upCode).toContain(
      "grant execute on function health_ingest_record(uuid, uuid, bytea, jsonb) to service_role;");
    expect(upCode).toMatch(new RegExp("do update\\s+set value = excluded\\.value, unit = excluded\\.unit," +
      "\\s+start_time = excluded\\.start_time, end_time = excluded\\.end_time, tz = excluded\\.tz,"));
    expect(downCode).toContain("drop function if exists health_ingest_record(uuid, uuid, bytea, jsonb);");
    expect(downCode).not.toContain("start_time = excluded.start_time");
    expect(downCode).toContain("create view weigh_ins with (security_invoker = true)");
  });
});

describe.skipIf(!hasPg(PG_BIN))("20261230091000 health_ingest_record on Postgres", () => {
  let pg: TempPg;
  const rec = (hash: string, samples: object[], src = SRC) => pg.sql(
    `select event_id, is_new, accepted, updated, skipped from health_ingest_record(` +
    `'${A}', '${src}', '\\x${hash}'::bytea, '${JSON.stringify(samples)}'::jsonb)`);
  const eq = (q: string, v: string) => expect(pg.must(q)).toBe(v);
  beforeAll(() => { pg = startTempPg("health-ingest-pg-", { prelude: PRELUDE, files: [MIGRATION] }); }, 60_000);
  afterAll(() => pg?.stop());
  beforeEach(() => pg.must("truncate fail_switch, health_samples, ingest_events"));

  it("saves ring signals through the existing ingestion function, correcting by source and date", () => {
    const migration = "20270226093000_ring_signals.sql";
    const [up, down] = migPair(migration);
    const ring = (sleepScore: number) => ringSamples([{ date: "2027-03-01", source: "oura_sync", sleep: null,
      hrv: null, readiness: null, pulse: null, detail: { sleepScore, stressSummary: "restored", tempDelta: -0.3 } }]);
    const source = "00000000-0000-4000-8000-000000000017";
    pg.must(`begin; ${up}
      insert into health_sources(id,user_id,kind) values ('${source}', '${A}', 'oura'); commit;`);
    try {
      expect(rec("51", ring(87), source).out.split("|").slice(1)).toEqual(["t","3","0","0"]);
      expect(rec("52", ring(82), source).out.split("|").slice(1)).toEqual(["t","0","3","0"]);
      eq("select value from health_samples where type='sleep_score'", "82");
      eq("select value from health_samples where type='stress_summary'", "0");
      eq("select value from health_samples where type='temperature_deviation'", "-0.3");
      pg.must(`update health_sources set revoked_at=now() where id='${source}'`);
      expect(rec("53", ring(99), source).ok).toBe(false);
      eq("select value from health_samples where type='sleep_score'", "82");
    } finally {
      pg.must(`begin; truncate health_samples, ingest_events; delete from health_sources where id='${source}'; ${down} commit;`);
    }
  });
  it("commits event+samples atomically, retries after failure, dedupes resend, enforces ownership", () => {
    const ok = rec("01", [sample()]);
    expect(ok.ok).toBe(true); expect(ok.out.split("|").slice(1)).toEqual(["t", "1", "0", "0"]);
    expect([pg.must("select count(*) from ingest_events"),
      pg.must("select count(*) from health_samples where ingest_event_id is not null")]).toEqual(["1", "1"]);
    pg.must("truncate fail_switch, health_samples, ingest_events; insert into fail_switch values (true)");
    const failed = rec("02", [sample()]);
    expect(failed.ok).toBe(false); expect(failed.err).toContain("simulated apply failure");
    expect([pg.must("select count(*) from ingest_events"), pg.must("select count(*) from health_samples")])
      .toEqual(["0", "0"]);
    pg.must("truncate fail_switch"); const retry = rec("02", [sample()]);
    expect(retry.ok).toBe(true); expect(retry.out.split("|").slice(1)).toEqual(["t", "1", "0", "0"]);
    eq("select value from health_samples", "6200");
    const before = pg.must("select id, value, ingest_event_id from health_samples");
    const again = rec("02", [sample({ value: 9999 })]);
    expect(again.ok).toBe(true); expect(again.out.split("|").slice(1)).toEqual(["f", "0", "0", "0"]);
    expect([pg.must("select id, value, ingest_event_id from health_samples"),
      pg.must("select count(*) from ingest_events")]).toEqual([before, "1"]);
    pg.must("truncate health_samples, ingest_events");
    const foreign = pg.sql(`select * from health_ingest_record('bbbbbbbb-0000-4000-8000-00000000000b',
      '${SRC}', '\\x04'::bytea, '[]'::jsonb)`);
    expect(foreign.ok).toBe(false); expect(foreign.err).toContain("forbidden");
    eq("select count(*) from ingest_events", "0");
  });

  it("moves start_time/tz on correction, tags weigh_ins.source_kind, locks ACLs, applies down", () => {
    rec("05", [sleep({ value: 420, start_time: "2026-09-19T05:00:00Z", tz: "America/Denver" })]);
    const upd = rec("06", [sleep({ value: 480, start_time: "2026-09-19T04:00:00Z",
      tz: "America/Chicago", vendor_updated_at: "2026-09-21T08:00:00Z" })]);
    expect(upd.out.split("|").slice(1)).toEqual(["t", "0", "1", "0"]);
    eq("select value, start_time at time zone 'UTC', tz from health_samples",
      "480|2026-09-19 04:00:00|America/Chicago");
    rec("07", [sample({ type: "body_mass", value: 80.1, unit: "kg", vendor_sample_id: "hae:body_mass:2026-09-19",
      start_time: "2026-09-19T13:00:00Z", end_time: "2026-09-19T13:00:00Z" })], SCALE);
    pg.must(`insert into health_samples (user_id, source_id, type, value, unit, start_time, end_time, tz,
      vendor_sample_id) values ('${A}', '${MANUAL}', 'body_mass', 80.4, 'kg', '2026-09-19T13:00:00Z',
      '2026-09-19T13:00:00Z', 'America/Denver', 'manual:2026-09-19')`);
    eq("select local_date, value, unit, source_kind from weigh_ins order by source_kind",
      "2026-09-19|80.1|kg|health_auto_export\n2026-09-19|80.4|kg|manual");
    eq("select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns" +
      " where table_name = 'weigh_ins'", "user_id,id,start_time,local_date,value,unit,source_kind");
    eq("select reloptions::text from pg_class where relname = 'weigh_ins'", "{security_invoker=true}");
    const fn = "health_ingest_record(uuid, uuid, bytea, jsonb)";
    expect(["authenticated", "anon", "service_role"]
      .map((r) => pg.must(`select has_function_privilege('${r}', '${fn}', 'execute')`))).toEqual(["f", "f", "t"]);
    const down = pg.sql(`begin;\n${DOWN}\nrollback;`);
    expect([down.err, down.ok]).toEqual(["", true]);
  });
});

describe.skipIf(!HAS_DB)("20261230091000 health_ingest_record on the migrated stack", () => {
  const [U, S] = ["c0c0c0c0-0010-4000-8000-0000000000a1", "c0c0c0c0-0010-4000-8000-0000000000b1"];
  const call = (h: string, s: object[]) => `pg_temp.try_record('\\x${h}'::bytea, '${JSON.stringify(s)}'::jsonb)`;
  it("a failed apply leaves no event, the retry applies, a resend is a duplicate (A009, A081)", () => {
    const out = runSql(`begin;
      insert into auth.users (id, instance_id, aud, role, email, encrypted_password, created_at, updated_at) values
        ('${U}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'w010-ingest@meal-companion.test', 'x', now(), now());
      insert into health_sources (id, user_id, kind, device_label) values ('${S}', '${U}', 'health_auto_export', 'HAE');
      create function pg_temp.try_record(h bytea, s jsonb) returns text language plpgsql as $f$ declare r record;
        begin select * into r from health_ingest_record('${U}', '${S}', h, s);
          return 'ok:' || r.is_new || '|' || r.accepted || '|' || r.updated || '|' || r.skipped;
        exception when others then return 'failed:' || sqlerrm; end $f$;
      create function public.w010_test_fail_apply() returns trigger language plpgsql as $f$
        begin raise exception 'simulated apply failure'; end $f$;
      create trigger w010_test_fail_apply before insert on health_samples
        for each row execute function public.w010_test_fail_apply();
      select 'failed=' || ${call("0a10", [sample()])};
      select 'events_after_fail=' || count(*) from ingest_events where source_id = '${S}';
      select 'samples_after_fail=' || count(*) from health_samples where source_id = '${S}';
      drop trigger w010_test_fail_apply on health_samples;
      select 'retry=' || ${call("0a10", [sample()])};
      select 'stored=' || value from health_samples where source_id = '${S}';
      select 'resend=' || ${call("0a10", [sample({ value: 9999 })])};
      select 'after_resend=' || count(*) || '|' || max(value) from health_samples where source_id = '${S}';
      select 'events=' || count(*) from ingest_events where source_id = '${S}';
      select 'first_sleep=' || ${call("0a11", [sleep({ value: 420,
        start_time: "2026-09-19T05:00:00Z", tz: "America/Denver" })])};
      select 'correction=' || ${call("0a12", [sleep({ value: 480, start_time: "2026-09-19T04:00:00Z",
        tz: "America/Chicago", vendor_updated_at: "2026-09-21T08:00:00Z" })])};
      select 'sleep_row=' || value || '|' || to_char(start_time at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || '|' || tz
        from health_samples where source_id = '${S}' and type = 'sleep_asleep';
      select 'weigh_ins_kind=' || exists (select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'weigh_ins' and column_name = 'source_kind');
      select 'grants=' || has_function_privilege('anon', 'health_ingest_record(uuid,uuid,bytea,jsonb)', 'execute')
        || '|' || has_function_privilege('authenticated', 'health_ingest_record(uuid,uuid,bytea,jsonb)', 'execute')
        || '|' || has_function_privilege('service_role', 'health_ingest_record(uuid,uuid,bytea,jsonb)', 'execute');
      rollback;`);
    const got = Object.fromEntries(out.split("\n").filter((l) => l.includes("="))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
    expect(got).toEqual({
      failed: "failed:simulated apply failure", events_after_fail: "0", samples_after_fail: "0",
      retry: "ok:true|1|0|0", stored: "6200", resend: "ok:false|0|0|0", after_resend: "1|6200", events: "1",
      first_sleep: "ok:true|1|0|0", correction: "ok:true|0|1|0", sleep_row: "480|2026-09-19 04:00|America/Chicago",
      weigh_ins_kind: "true", grants: "false|false|true",
    });
  });
});
