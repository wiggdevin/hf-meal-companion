/** W026 (B234): 20261231180000_sync_conflict_at adds `at` to apply_sync_op conflicts on Postgres. */
import { readdirSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HAS_PG, startTempPg, type TempPg } from "./_pg-harness";
import { migPair, readMig } from "./_sql-read";

const UP_FILE = "20261231180000_sync_conflict_at.sql";
const DOWN_FILE = "supabase/migrations/down/20261231180000_sync_conflict_at.down.sql";
const LAST_FULL = "20260919090300_phase3_sync_entities.sql";
const [UP, DOWN] = migPair(UP_FILE);
const A = "aaaaaaaa-0000-4000-8000-00000000000a";
const realApplySyncOp = () => {
  const t = readMig(LAST_FULL), s = t.indexOf("create or replace function apply_sync_op(");
  const e = t.indexOf("end; $$;", s);
  if (s < 0 || e < 0) throw new Error(`apply_sync_op not found in ${LAST_FULL}`);
  return t.slice(s, e + "end; $$;".length);
};
const PRELUDE = `
do $$ begin create role anon; create role authenticated; create role service_role;
exception when duplicate_object then null; end $$;
create table change_log (user_id uuid not null, seq bigint not null, entity text not null, entity_key text not null,
  rev integer not null, op text not null, op_id uuid, current jsonb, at timestamptz not null default now(),
  primary key (user_id, seq));
create unique index change_log_op_id on change_log (op_id) where op_id is not null;
create table change_seq (user_id uuid primary key, next_seq bigint not null);
create function next_change_seq(p_user_id uuid) returns bigint language sql as $f$
  insert into change_seq (user_id, next_seq) values (p_user_id, 2)
    on conflict (user_id) do update set next_seq = change_seq.next_seq + 1 returning next_seq - 1; $f$;
create table water_log (user_id uuid not null, local_date date not null, cups integer not null, rev integer not null,
  primary key (user_id, local_date));
create table gut_log (id uuid primary key, user_id uuid not null, note text, rev integer not null,
  updated_at timestamptz not null);
create function _sync_assert_caller(p_user_id uuid) returns void language sql as $f$ select $f$;
create function _sync_assert_key(p_entity text, p_key text) returns void language sql as $f$ select $f$;
create function _sync_current(p_user_id uuid, p_entity text, p_key text) returns jsonb language plpgsql as $f$ begin
  if p_entity = 'water_log' then return (select to_jsonb(w) - 'user_id' from water_log w
    where w.user_id = p_user_id and w.local_date = p_key::date); end if;
  return (select to_jsonb(g) - 'user_id' from gut_log g where g.user_id = p_user_id and g.id = p_key::uuid); end $f$;
create function _sync_upsert(p_user_id uuid, p_entity text, p_key text, p_payload jsonb, p_rev integer) returns jsonb
  language plpgsql as $f$ begin insert into water_log values (p_user_id, p_key::date, (p_payload->>'cups')::integer, p_rev)
    on conflict (user_id, local_date) do update set cups = excluded.cups, rev = excluded.rev;
  return _sync_current(p_user_id, p_entity, p_key); end $f$;
create function _sync_tombstone(p_user_id uuid, p_entity text, p_key text, p_kind text, p_rev integer)
  returns jsonb language sql as $f$ select null::jsonb $f$;`;

describe(`${UP_FILE} (static)`, () => {
  it("patches the last full apply_sync_op safely and grants helper to service_role only", () => {
    const dir = path.join(process.cwd(), "supabase/migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql") && x > LAST_FULL && x !== UP_FILE)) {
      expect(readMig(f), f).not.toMatch(/create (or replace )?function (public\.)?apply_sync_op\b/);
    }
    expect(realApplySyncOp().split("'status', 'conflict'").length - 1).toBe(2);
    for (const s of ["set local lock_timeout = '3s';", "refusing a partial function",
      "revoke all on function public._sync_written_at(uuid, text, text, jsonb) from public, anon, authenticated;"]) {
      expect(UP).toContain(s);
    }
    expect(UP).not.toMatch(/grant [^;]*_sync_written_at[^;]* to (authenticated|anon)/);
    expect(DOWN).toContain("drop function if exists public._sync_written_at(uuid, text, text, jsonb);");
  });
});

describe.skipIf(!HAS_PG)(`${UP_FILE} on Postgres`, () => {
  let pg: TempPg;
  const op = (kind: string, base: number | null, cups = 3, entity = "water_log", key = "2026-10-11") =>
    JSON.parse(pg.must(`select apply_sync_op('${A}', '${JSON.stringify({ op_id: crypto.randomUUID(), entity,
      entity_id: key, kind, base_rev: base, payload: { local_date: key, cups },
      client_ts: new Date().toISOString() })}'::jsonb)`)) as Record<string, unknown>;
  beforeAll(() => {
    pg = startTempPg("sync-conflict-at-pg-", { prelude: `${PRELUDE}\n${realApplySyncOp()}\n`, files: [UP_FILE] });
  }, 60_000);
  afterAll(() => pg?.stop());
  beforeEach(() => pg.must("truncate change_log, change_seq, water_log, gut_log"));

  it("reports conflict `at` from change_log/updated_at/now(), leaves other answers intact, round-trips down", () => {
    expect(op("update", 1)).toEqual({ op_id: expect.any(String), status: "gone" });
    expect(op("create", null)).toEqual({ op_id: expect.any(String), status: "applied", rev: 1, seq: 1 });
    pg.must("update change_log set at = '2026-10-11T07:00:00Z' where seq = 1");
    const atLogged = Date.parse("2026-10-11T07:00:00Z");
    for (const r of [op("create", null), op("update", 0)]) {
      expect([r.status, r.current_rev, Date.parse(String(r.at))]).toEqual(["conflict", 1, atLogged]);
    }
    expect(op("update", 1, 5)).toEqual({ op_id: expect.any(String), status: "applied", rev: 2, seq: 2 });
    const id = crypto.randomUUID();
    pg.must(`insert into gut_log values ('${id}', '${A}', 'x', 1, '2026-10-11T09:30:00Z')`);
    const written = op("update", 0, 3, "gut_log", id);
    expect([written.status, Date.parse(String(written.at))]).toEqual(["conflict", Date.parse("2026-10-11T09:30:00Z")]);
    pg.must(`insert into water_log values ('${A}', '2026-10-12', 1, 4)`);
    const before = Date.now() - 60_000, unlogged = op("update", 1, 3, "water_log", "2026-10-12");
    expect([unlogged.status, Date.parse(String(unlogged.at)) > before]).toEqual(["conflict", true]);
    pg.mustApply(UP_FILE);
    expect(op("create", null)).toHaveProperty("at");
    pg.mustApply(DOWN_FILE);
    const conflict = op("create", null);
    expect([conflict.status, "at" in conflict]).toEqual(["conflict", false]);
    expect(pg.must("select count(*) from pg_proc where proname = '_sync_written_at'")).toBe("0");
    pg.mustApply(UP_FILE);
    expect(op("create", null)).toHaveProperty("at");
  });
});
