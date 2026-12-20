/** [needs local Docker / branch] — Phase 5 ingest/OAuth + source-status/time-zone migrations. */
import { describe, expect, it } from "vitest";
import { adminClient, anonClient, createTestUsers, HAS_BRANCH, HAS_DB } from "../helpers/supabase";
import { readMigration, runRolledBack } from "./_migrations_harness";

describe.skipIf(!HAS_BRANCH)("Phase 5 ingest & OAuth migrations", () => {
  it("20260925000000/20260926000000: enforces checks, grants, RPC revokes, view options, and RLS", async () => {
    const { a, b, admin } = await createTestUsers();
    const { data: source } = await admin.from("health_sources")
      .insert({ user_id: a.userId, kind: "health_auto_export", device_label: "HAE" }).select("id").single();
    const badSample = await admin.from("health_samples").insert({ user_id: a.userId, source_id: source!.id, type: "mood",
      value: 1, unit: "count", start_time: "2026-09-15T13:00:00Z", end_time: "2026-09-15T13:00:00Z", tz: "UTC" });
    expect(badSample.error?.message).toMatch(/health_samples_type_ck/);
    const grants = ((await adminClient().rpc("test_table_grants", { p_tables: ["health_samples", "ingest_events"] }))
      .data ?? []) as { privilege_type: string }[];
    expect([...new Set(grants.map((g) => g.privilege_type))]).toEqual(["SELECT"]);
    expect((await anonClient().rpc("health_ingest_apply",
      { p_user_id: null, p_source_id: null, p_event_id: null, p_samples: [] })).error).not.toBeNull();
    const views = ((await adminClient().rpc("test_view_options")).data ?? []) as { view_name: string; options: string[] }[];
    expect(views.find((v) => v.view_name === "daily_health")?.options).toContain("security_invoker=true");

    const row = { job: "oura-pull", user_id: a.userId, run_key: "2026-09-15", status: "running" };
    await admin.from("job_runs").delete().match({ job: row.job, user_id: row.user_id, run_key: row.run_key });
    expect([(await admin.from("job_runs").insert(row)).error, (await admin.from("job_runs").insert(row)).error?.code])
      .toEqual([null, "23505"]);
    expect((await admin.from("oauth_states").insert({ state_hash: "\\x00", provider: "strava",
      user_id: a.userId, expires_at: "2026-09-15T14:10:00Z" })).error?.message).toMatch(/oauth_states_provider_check/);
    await admin.from("job_runs").upsert({ job: "oura-pull", user_id: a.userId, run_key: "2026-09-16", status: "ok" });
    expect((await b.client.from("job_runs").select("run_key").eq("user_id", a.userId)).data).toEqual([]);
  });
});

describe.skipIf(!HAS_DB)("Health source status & time zone migrations", () => {
  it("20261024093100: returns owned receipts per source and denies cross-user rows", async () => {
    const { a, b } = await createTestUsers();
    const { up, down } = readMigration("20261024093100_health_source_status");
    const [S1, S2, S3] = ["1", "2", "3"].map((n) => `a9310000-0000-4000-8000-00000000000${n}`);
    const evt = (u: string, s: string, tag: string, ts: string) =>
      `('${u}','${s}','applied',decode(md5('${tag}'),'hex'),'${ts}')`;
    const out = runRolledBack([
      down, up, `insert into health_sources (id,user_id,kind,device_label) values`,
      `('${S1}','${a.userId}','health_auto_export','noisy'),('${S2}','${a.userId}','apple_health_shortcut','older'),`,
      `('${S3}','${b.userId}','apple_health_shortcut','other');`,
      `insert into ingest_events (user_id,source_id,status,payload_hash,received_at) values`,
      [evt(a.userId, S1, "n1", "2026-09-20T12:00:00Z"), evt(a.userId, S1, "n2", "2026-09-20T12:01:00Z"),
        evt(a.userId, S2, "o", "2026-09-10T12:00:00Z"), evt(b.userId, S3, "x", "2026-09-20T12:02:00Z")].join(",") + ";",
      `select set_config('request.jwt.claim.sub','${a.userId}',true); set local role authenticated;`,
      `select 'own:' || count(*) from health_source_status where id in ('${S1}','${S2}');`,
      `select 'older:' || last_received_at from health_source_status where id='${S2}';`,
      `select 'cross:' || count(*) from health_source_status where user_id='${b.userId}';`,
      `reset role; select 'invoker:' || coalesce(array_position(reloptions,'security_invoker=true')::text,'0')`,
      `from pg_class where oid='health_source_status'::regclass;`,
      down, `select 'down:' || count(*) from pg_views where schemaname='public' and viewname='health_source_status';`,
    ]).split("\n");
    expect([out.join("|").includes("own:2"), out.some((l) => l.startsWith("older:2026-09-10 12:00:00"))]).toEqual([true, true]);
    for (const t of ["cross:0", "invoker:1", "down:0"]) expect(out).toContain(t);
  });

  it("20261024093000: adds nullable time_zone columns, enforces IANA checks, rolls down", async () => {
    const { a } = await createTestUsers();
    const { up, down } = readMigration("20261024093000_health_time_zones");
    const SRC = "a9300000-0000-4000-8000-000000000001";
    const cols = `from information_schema.columns where table_schema='public' and column_name='time_zone'`
      + ` and table_name in ('user_settings','health_sources');`;
    const out = runRolledBack([
      down, up, `insert into user_settings (user_id,first_opened_at,time_zone) values ('${a.userId}',now(),'America/Chicago')`,
      `on conflict (user_id) do update set time_zone=excluded.time_zone;`,
      `insert into health_sources (id,user_id,kind,device_label) values ('${SRC}','${a.userId}','apple_health_shortcut','mz');`,
      `select set_health_source_time_zone('${a.userId}','${SRC}','America/Denver');`,
      `select 'up:' || count(*) ${cols}`, `select 'source:' || time_zone from health_sources where id='${SRC}';`,
      `select 'context:' || source_time_zone || ':' || user_time_zone from health_ingest_time_zone_context('${a.userId}','${SRC}');`,
      `do $$ begin begin perform set_health_source_time_zone('${a.userId}','${SRC}','Not/A_Time_Zone');`,
      `raise exception 'bad source tz'; exception when sqlstate '22023' then null; end;`,
      `begin update user_settings set time_zone='Not/A_Time_Zone' where user_id='${a.userId}';`,
      `raise exception 'bad user tz'; exception when sqlstate '22023' then null; end; end $$;`,
      down, `select 'down:' || count(*) ${cols}`,
    ]).split("\n");
    for (const t of ["up:2", "source:America/Denver", "context:America/Denver:America/Chicago", "down:0"]) expect(out).toContain(t);
  });
});
