import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ensureUser, HAS_BRANCH, HAS_DB, resetUser, runSql, userClient } from "../helpers/supabase";

const NAME = "20261012090000_water_goal_by_day_type";
const UP = readFileSync(`supabase/migrations/${NAME}.sql`, "utf8");
const DOWN = readFileSync(`supabase/migrations/down/${NAME}.down.sql`, "utf8");
const UP_PARTS = [
  "add column water_goal_cups_training integer not null default 8",
  "check (water_goal_cups_training between 1 and 30)",
  "add column water_goal_cups_rest integer not null default 8",
  "check (water_goal_cups_rest between 1 and 30)",
  "set water_goal_cups_training = water_goal_cups", "water_goal_cups_rest = water_goal_cups",
  "coalesce((p_payload->>'water_goal_cups')::integer, 8)",
  "water_goal_cups_training, water_goal_cups_rest, rev)",
  "coalesce((p_payload->>'water_goal_cups_training')::integer,",
  "coalesce((p_payload->>'water_goal_cups_rest')::integer,",
  "revoke execute on function _sync_upsert(uuid, text, text, jsonb, integer)",
  "water_goal_cups_training = case when p_payload ? 'water_goal_cups_training'",
  "then (p_payload->>'water_goal_cups_training')::integer", "else user_settings.water_goal_cups_training end",
  "water_goal_cups_rest = case when p_payload ? 'water_goal_cups_rest'",
  "then (p_payload->>'water_goal_cups_rest')::integer", "else user_settings.water_goal_cups_rest end",
  "water_goal_cups = excluded.water_goal_cups",
  "if p_payload ? 'water_goal_cups_training'", "if p_payload ? 'water_goal_cups_rest'",
  "raise exception 'water_goal_null:", "errcode = '22023'",
];

describe(`${NAME}.sql`, () => {
  it("checks UP and DOWN DDL, backfill order, key-presence updates, and explicit-null refusal", () => {
    for (const s of UP_PARTS) expect(UP).toContain(s);
    for (const s of ["drop column water_goal_cups",
      "water_goal_cups_training = excluded.water_goal_cups_training",
      "water_goal_cups_rest = excluded.water_goal_cups_rest"]) expect(UP).not.toContain(s);
    expect(UP.match(/create or replace function _sync_upsert/g) ?? []).toHaveLength(1);
    expect(UP.indexOf("add column water_goal_cups_training")).toBeLessThan(UP.indexOf("update user_settings"));
    expect(UP.indexOf("raise exception 'water_goal_null:")).toBeLessThan(UP.indexOf("insert into user_settings"));
    for (const s of ["create or replace function _sync_upsert", "drop column water_goal_cups_training",
      "drop column water_goal_cups_rest"]) expect(DOWN).toContain(s);
    for (const s of ["water_goal_cups_training = excluded", "water_goal_null", "drop table"]) expect(DOWN).not.toContain(s);
    expect(DOWN.indexOf("create or replace function _sync_upsert")).toBeLessThan(DOWN.indexOf("drop column water_goal_cups_training"));
  });
});

describe.skipIf(!(HAS_BRANCH && HAS_DB))("backfill of a row that predates the migration", () => {
  it("carries a legacy 10 cups onto both day-type goals", async () => {
    const user = await ensureUser("b");
    const payload = JSON.stringify({ first_opened_at: "2026-09-01T00:00:00.000Z", water_goal_cups: 10 });
    const out = runSql([
      "begin;", DOWN, `delete from user_settings where user_id = '${user.id}';`,
      `select _sync_upsert('${user.id}', 'user_settings', 'settings', '${payload}'::jsonb, 1);`,
      `select 't6_pre_cols:' || count(*) from information_schema.columns where table_name = 'user_settings'
        and column_name in ('water_goal_cups', 'water_goal_cups_training', 'water_goal_cups_rest');`,
      `select 't6_seeded:' || water_goal_cups from user_settings where user_id = '${user.id}';`, UP,
      `select 't6_backfilled:' || water_goal_cups_training || '/' || water_goal_cups_rest
        from user_settings where user_id = '${user.id}';`, "rollback;",
    ].join("\n"));
    for (const m of ["t6_pre_cols:1", "t6_seeded:10", "t6_backfilled:10/10"]) expect(out).toContain(m);
  });
});

type Result = Record<string, unknown> & { status: string; rev: number };
const op = async (c: SupabaseClient, userId: string, kind: "create" | "update", baseRev: number | null,
  payload: Record<string, unknown>): Promise<Result> => {
  const { data, error } = await c.rpc("apply_sync_op", { p_user_id: userId, p_op: {
    op_id: randomUUID(), entity: "user_settings", entity_id: "settings", kind, base_rev: baseRev,
    payload, client_ts: new Date().toISOString(),
  } });
  if (error) throw error;
  return data as Result;
};
const readSettings = async (c: SupabaseClient, userId: string) => {
  const { data, error } = await c.rpc("sync_changes", { p_user_id: userId, p_since: 0, p_limit: 500 });
  if (error) throw error;
  const last = ((data ?? []) as { entity: string; entity_key: string; current: Record<string, unknown> | null }[])
    .filter((r) => r.entity === "user_settings" && r.entity_key === "settings").at(-1);
  if (!last?.current) throw new Error("no user_settings change was logged");
  return last.current;
};

const run = HAS_BRANCH ? describe : describe.skip;
run("a legacy-only settings row through _sync_upsert", () => {
  it("falls back on insert, keeps split goals against an old phone, and refuses explicit null", async () => {
    const a = await ensureUser("a"); await resetUser(a.id); const ca = await userClient(a);
    const c1 = await op(ca, a.id, "create", null, { first_opened_at: "2026-09-01T00:00:00.000Z", water_goal_cups: 10 });
    expect(c1.status).toBe("applied");
    expect(await readSettings(ca, a.id)).toMatchObject({ water_goal_cups: 10, water_goal_cups_training: 10, water_goal_cups_rest: 10 });
    const d1 = await op(ca, a.id, "update", c1.rev, { water_goal_cups: 10, water_goal_cups_training: 12, water_goal_cups_rest: 9 });
    expect(d1.status).toBe("applied");
    await op(ca, a.id, "update", d1.rev, { water_goal_cups: 10, training_kcal: 2400, rest_kcal: 2100, protein_g: 150 });
    expect(await readSettings(ca, a.id)).toMatchObject({ water_goal_cups: 10, water_goal_cups_training: 12, water_goal_cups_rest: 9 });

    const b = await ensureUser("b"); await resetUser(b.id); const cb = await userClient(b);
    const c2 = await op(cb, b.id, "create", null, { first_opened_at: "2026-09-01T00:00:00.000Z", water_goal_cups: 9 });
    await expect(op(cb, b.id, "update", c2.rev, { water_goal_cups: 9, water_goal_cups_rest: null }))
      .rejects.toThrow(/water_goal_null/);
    expect(await readSettings(cb, b.id)).toMatchObject({ water_goal_cups_training: 9, water_goal_cups_rest: 9 });
  });
});

describe("runSql keeps the database password out of argv", () => {
  const URL_WITH_SECRET =
    "postgresql://postgres.abc:p%40ss%2Fword@aws-0-us-west-1.pooler.supabase.com:5432/postgres?sslmode=require";
  it("splits a connection URL into psql PG* env and keeps the secret off argv", async () => {
    const { pgEnvFromUrl } = await import("../helpers/supabase");
    expect(pgEnvFromUrl(URL_WITH_SECRET)).toEqual({ PGHOST: "aws-0-us-west-1.pooler.supabase.com",
      PGPORT: "5432", PGDATABASE: "postgres", PGUSER: "postgres.abc", PGPASSWORD: "p@ss/word", PGSSLMODE: "require" });
    vi.stubEnv("SUPABASE_TEST_DB_URL", URL_WITH_SECRET);
    vi.resetModules();
    const execFileSync = vi.fn(() => "ok\n");
    vi.doMock("node:child_process", () => ({ execFileSync }));
    try {
      const { runSql: runMocked } = await import("../helpers/supabase");
      expect(runMocked("select 1")).toBe("ok");
      const [bin, argv, opts] = execFileSync.mock.calls[0] as unknown as [string, string[], { env: Record<string, string> }];
      expect([execFileSync.mock.calls.length, bin]).toEqual([1, "psql"]);
      for (const secret of ["postgresql://", "p@ss/word", "p%40ss"]) expect(argv.join(" ")).not.toContain(secret);
      expect(opts.env).toMatchObject({ PGPASSWORD: "p@ss/word", PGHOST: "aws-0-us-west-1.pooler.supabase.com" });
    } finally {
      vi.doUnmock("node:child_process"); vi.unstubAllEnvs(); vi.resetModules();
    }
  });
});
