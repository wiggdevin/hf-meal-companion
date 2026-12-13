/**
 * JADOS 05a migration (supabase/migrations/20270116090000_jados_training_sessions.sql).
 *
 * The first half reads the SQL text and always runs. The second half runs it on a real Postgres,
 * needs SUPABASE_TEST_DB_URL (a local stack) and is skipped without it: one rolled-back transaction
 * per case.
 *
 * - One live session per account; ended ones do not count, and two accounts do not affect each other.
 * - The owner reads, adds and changes their own rows, never another account's, and deletes none.
 * - A finished row has an end after its start, an open one has none, and a lift has no distance.
 * - The same id under two accounts is no conflict. Deleting the account removes its sessions.
 * - The down file removes the table and leaves health_workouts.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";

const UP = readFileSync("supabase/migrations/20270116090000_jados_training_sessions.sql", "utf8");
const DOWN = readFileSync("supabase/migrations/down/20270116090000_jados_training_sessions.down.sql", "utf8");
const A = "a0000000-0000-4000-8000-0000000005a1";
const B = "a0000000-0000-4000-8000-0000000005a2";
const sid = (n: number) => `c0000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const code = UP.replace(/--.*$/gm, "");

describe("training_sessions migration text", () => {
  it("adds one table and no function, trigger or change to another table", () => {
    expect([...code.matchAll(/create table if not exists public\.(\w+)/g)].map((m) => m[1])).toEqual(["training_sessions"]);
    expect(code).not.toMatch(/create (or replace )?(function|trigger)|security definer/i);
    expect([...code.matchAll(/alter table public\.(\w+) (.*);/g)].map((m) => [m[1], m[2]]))
      .toEqual([["training_sessions", "enable row level security"]]);
  });

  it("keeps one live session per account and gives the owner no delete", () => {
    expect(code).toMatch(/create unique index if not exists training_sessions_one_live on public\.training_sessions \(user_id\)\s+where status in \('active', 'paused'\)/);
    expect(code).toMatch(/revoke all on table public\.training_sessions from public, anon, authenticated;/);
    expect([...code.matchAll(/\bgrant (.*?) on table .*? to (\w+);/g)].map((m) => [m[1], m[2]]))
      .toEqual([["select, insert, update", "authenticated"]]);
    expect([...code.matchAll(/create policy \w+ on public\.training_sessions for (\w+) to (\w+)/g)].map((m) => [m[1], m[2]]))
      .toEqual([["select", "authenticated"], ["insert", "authenticated"], ["update", "authenticated"]]);
  });
});

const already = () => runSql("select to_regclass('public.training_sessions') is not null;") === "t";

function seeded(...statements: string[]): string[] {
  const sql = [
    "begin;",
    already() ? "" : UP,
    `insert into auth.users (id, email) values ('${A}', 'jados-05a-a@meal-companion.test'), ('${B}', 'jados-05a-b@meal-companion.test');`,
    "create temp table r (n serial, v text) on commit drop;",
    "grant all on r to authenticated;",
    "grant usage on sequence r_n_seq to authenticated;",
    ...statements,
    "select 'R:' || v from r order by n;",
    "rollback;",
  ].join("\n");
  return runSql(sql).split("\n").filter((line) => line.startsWith("R:")).map((line) => line.slice(2));
}
const asUser = (user: string, body: string) => `
  do $$ declare n integer; begin
    perform set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true);
    set local role authenticated;
    ${body}
    reset role;
  end $$;`;

/** A session row that began at 18:00Z; `end` is an SQL value. */
const row = (user: string, id: string, status: string, end = "null", extra: { kind?: string; distance?: string } = {}) =>
  `insert into public.training_sessions (user_id, id, kind, origin, tz, status, started_at, ended_at, distance_m)
   values ('${user}', '${id}', '${extra.kind ?? "lift"}', 'web', 'America/New_York', '${status}',
     '2027-03-10T18:00:00Z', ${end}, ${extra.distance ?? "null"});`;
const END = "'2027-03-10T19:00:00Z'";
/** Runs one statement in a block of its own and records how it ended. */
const attempt = (name: string, statement: string) => `
  begin
    ${statement}
    insert into r (v) values ('${name}:allowed');
  exception
    when unique_violation then insert into r (v) values ('${name}:unique');
    when check_violation then insert into r (v) values ('${name}:check');
    when insufficient_privilege then insert into r (v) values ('${name}:refused');
  end;`;

describe.skipIf(!HAS_DB)("training_sessions migration (rolled back)", () => {
  it("refuses a second live session for an account, also as the owner, and only for that account", () => {
    expect(seeded(
      asUser(A, [
        attempt("active", row(A, sid(1), "active")),
        attempt("second active", row(A, sid(2), "active")),
        attempt("second paused", row(A, sid(3), "paused")),
        attempt("finished", row(A, sid(4), "finished", END)),
        attempt("discarded", row(A, sid(5), "discarded")),
        `update public.training_sessions set status = 'finished', ended_at = ${END}, rev = 2 where id = '${sid(1)}' and rev = 1;`,
        attempt("after finish", row(A, sid(6), "active")),
      ].join("\n")),
      asUser(B, attempt("other account", row(B, sid(1), "active"))),
    )).toEqual(["active:allowed", "second active:unique", "second paused:unique", "finished:allowed",
      "discarded:allowed", "after finish:allowed", "other account:allowed"]);
  });

  it("shows, adds and changes only the owner's rows, and deletes none", () => {
    expect(seeded(
      row(A, sid(1), "active"),
      asUser(B, [
        "insert into r (v) select 'read:' || count(*) from public.training_sessions;",
        "update public.training_sessions set notes = 'x'; get diagnostics n = row_count; insert into r (v) values ('update:' || n);",
        attempt("insert as A", row(A, sid(2), "discarded")),
        attempt("delete", "delete from public.training_sessions;"),
      ].join("\n")),
      asUser(A, [
        "insert into r (v) select 'own read:' || count(*) from public.training_sessions;",
        "update public.training_sessions set notes = 'x'; get diagnostics n = row_count; insert into r (v) values ('own update:' || n);",
        attempt("own to B", `update public.training_sessions set user_id = '${B}';`),
        attempt("own delete", "delete from public.training_sessions;"),
      ].join("\n")),
    )).toEqual(["read:0", "update:0", "insert as A:refused", "delete:refused",
      "own read:1", "own update:1", "own to B:refused", "own delete:refused"]);
  });

  it("gives anon nothing", () => {
    expect(seeded("insert into r (v) select has_table_privilege('anon', 'public.training_sessions', 'select, insert, update, delete')::text;"))
      .toEqual(["false"]);
  });

  it("keeps the end, the window and the distance consistent", () => {
    expect(seeded(`do $$ begin
      ${attempt("finished without end", row(A, sid(1), "finished"))}
      ${attempt("live with end", row(A, sid(2), "active", END))}
      ${attempt("no length", row(A, sid(3), "finished", "'2027-03-10T18:00:00Z'"))}
      ${attempt("lift distance", row(A, sid(4), "finished", END, { distance: "5000" }))}
      ${attempt("run distance", row(A, sid(5), "finished", END, { kind: "run", distance: "5000" }))}
    end $$;`)).toEqual(["finished without end:check", "live with end:check", "no length:check",
      "lift distance:check", "run distance:allowed"]);
  });

  it("removes an account's sessions with the account", () => {
    expect(seeded(row(A, sid(1), "active"), row(B, sid(1), "active"),
      `delete from auth.users where id = '${A}';`,
      "insert into r (v) select user_id::text from public.training_sessions;")).toEqual([B]);
  });

  it("removes the table with the down file and leaves the workouts", () => {
    expect(seeded(DOWN, `insert into r (v) select (to_regclass('public.training_sessions') is null)::text
      || (to_regclass('public.health_workouts') is not null)::text;`)).toEqual(["truetrue"]);
  });
});
