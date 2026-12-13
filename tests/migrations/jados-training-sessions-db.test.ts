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
 * - store_training_session keeps both the session and its workout, or neither; it writes nothing on a
 *   `rev` that moved, nothing of another account, and nothing to a workout the person removed. It
 *   refuses a place that another workout has, a workout over a day long, a finished session with no
 *   workout and a `rev` that does not move on.
 * - The down file removes the table and the function and leaves health_workouts.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";

const UP = readFileSync("supabase/migrations/20270116090000_jados_training_sessions.sql", "utf8");
const DOWN = readFileSync("supabase/migrations/down/20270116090000_jados_training_sessions.down.sql", "utf8");
/** The import links point at the sessions, so their own down file runs first: newest first. */
const LINKS_DOWN = readFileSync("supabase/migrations/down/20270118090000_jados_training_import_links.down.sql", "utf8");
const A = "a0000000-0000-4000-8000-0000000005a1";
const B = "a0000000-0000-4000-8000-0000000005a2";
const sid = (n: number) => `c0000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const code = UP.replace(/--.*$/gm, "");

describe("training_sessions migration text", () => {
  it("adds one table and one function, and no trigger or change to another table", () => {
    expect([...code.matchAll(/create table if not exists public\.(\w+)/g)].map((m) => m[1])).toEqual(["training_sessions"]);
    expect([...code.matchAll(/create or replace function public\.(\w+)/g)].map((m) => m[1])).toEqual(["store_training_session"]);
    expect(code).not.toMatch(/create (or replace )?trigger|security definer/i);
    expect([...code.matchAll(/alter table public\.(\w+)\s+(\w+ \w+)/g)].map((m) => [m[1], m[2]])).toEqual([
      ["training_sessions", "drop column"], ["training_sessions", "drop constraint"], ["training_sessions", "add constraint"], ["training_sessions", "enable row"]]);
  });

  it("runs the function as the caller, with a fixed search path, for signed-in people only", () => {
    expect(code).toMatch(/returns boolean language plpgsql security invoker set search_path = ''/);
    expect(code).toMatch(/revoke all on function public\.store_training_session\(jsonb, integer, jsonb, jsonb\) from public, anon, authenticated;/);
    expect([...code.matchAll(/grant execute on function public\.(\w+)\([^)]*\) to ([^;]+);/g)].map((m) => [m[1], m[2]]))
      .toEqual([["store_training_session", "authenticated"]]);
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

/** The file runs every time: it can be repeated, and the database may hold an earlier copy of it. */
function seeded(...statements: string[]): string[] {
  const sql = [
    "begin;",
    UP,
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

  it("lets only a signed-in person run the function", () => {
    const fn = "public.store_training_session(jsonb, integer, jsonb, jsonb)";
    expect(seeded(`insert into r (v) select role || ':' || has_function_privilege(role, '${fn}', 'execute')
      from unnest(array['anon', 'authenticated']) with ordinality as t(role, n) order by n;`,
    `insert into r (v) select 'public:' || exists(select 1 from pg_proc p, aclexplode(p.proacl) g
      where p.oid = '${fn}'::regprocedure and g.grantee = 0);`)).toEqual(["anon:false", "authenticated:true", "public:false"]);
  });

  it("refuses a time that is no date", () => {
    const at = (begin: string, end: string) => row(A, sid(1), "finished", end).replace("'2027-03-10T18:00:00Z'", begin);
    expect(seeded(`do $$ begin
      ${attempt("start", at("'-infinity'", END))}
      ${attempt("end", at("'2027-03-10T18:00:00Z'", "'infinity'"))}
      ${attempt("dates", at("'2027-03-10T18:00:00Z'", END))}
    end $$;`)).toEqual(["start:check", "end:check", "dates:allowed"]);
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
      `insert into r (v) select user_id::text from public.training_sessions where user_id in ('${A}', '${B}');`)).toEqual([B]);
  });

  describe("store_training_session", () => {
    const session = (user: string, rev: number, over: Record<string, unknown> = {}) => JSON.stringify({ user_id: user, id: sid(1),
      kind: "lift", origin: "web", tz: "America/New_York", status: "active", started_at: "2027-03-10T18:00:00Z", ended_at: null,
      details_rev: 1, pauses: [], sets: [], history: [], exercise_keys: ["squat"], rev,
      updated_at: "2027-03-10T19:00:00Z", ...over });
    const finished = { status: "finished", ended_at: "2027-03-10T19:00:00Z" };
    const workout = { modality: "strength", start_time: "2027-03-10T18:00:00Z", end_time: "2027-03-10T19:00:00Z", tz: "America/New_York" };
    const json = (v: unknown) => (v === null ? "null" : `'${JSON.stringify(v)}'::jsonb`);
    /** Runs the function in a block of its own and records its answer, or the error and that all of it was undone. */
    const store = (name: string, row: string, base: number | null, landed: unknown = null, correction: unknown = null) => `
      begin
        insert into r (v) select '${name}:' || public.store_training_session('${row}'::jsonb, ${base ?? "null"}, ${json(landed)}, ${json(correction)});
      exception when others then insert into r (v) values ('${name}:' || sqlstate || ':' || case when sqlstate = 'P0001' then sqlerrm else '' end);
      end;`;
    const state = `insert into r (v) select coalesce((select s.status || ' ' || s.rev || ' ' || coalesce(s.rpe::text, '-')
        from public.training_sessions s where s.user_id = '${A}'), 'no session') || ' | ' || coalesce((select h.rev || ' '
        || coalesce(h.rpe::text, '-') || ' ' || coalesce(h.notes, '-') || case when h.deleted_at is null then '' else ' removed' end
        from public.health_workouts h where h.user_id = '${A}'), 'no workout');`;

    it("keeps a finish and its workout, or neither", () => {
      expect(seeded(asUser(A, [
        store("added finished, bad workout", session(A, 1, finished), null, { ...workout, modality: "not a kind" }), state,
        store("start", session(A, 1), null), state,
        store("finish, bad workout", session(A, 2, finished), 1, { ...workout, end_time: workout.start_time }), state,
        store("finish", session(A, 2, finished), 1, workout), state,
      ].join("\n")))).toEqual(["added finished, bad workout:23514:", "no session | no workout", "start:true", "active 1 - | no workout",
        "finish, bad workout:23514:", "active 1 - | no workout", "finish:true", "finished 2 - | 1 - -"]);
    });

    it("a correction changes only the columns it names, once, and not at all when its window is impossible", () => {
      const at = (rev: number, rpe: number) => session(A, rev, { ...finished, rpe });
      expect(seeded(asUser(A, [
        store("added finished", session(A, 1, finished), null, workout),
        "update public.health_workouts set notes = 'by hand', start_time = '2027-03-10T18:50:00Z', rev = 2;",
        store("correction", at(2, 7), 1, null, { rpe: 7 }), state,
        store("the same rev again", at(2, 8), 1, null, { rpe: 8 }), state,
        store("impossible window", at(3, 8), 2, null, { rpe: 8, end_time: "2027-03-10T18:40:00Z" }), state,
        "update public.health_workouts set deleted_at = now();",
        store("removed workout", at(3, 9), 2, null, { rpe: 9 }), state,
      ].join("\n")))).toEqual(["added finished:true", "correction:true", "finished 2 7 | 3 7 by hand",
        "the same rev again:false", "finished 2 7 | 3 7 by hand",
        "impossible window:P0001:workout_window", "finished 2 7 | 3 7 by hand",
        "removed workout:true", "finished 3 9 | 3 7 by hand removed"]);
    });

    it("refuses a finish when another workout has its place, and keeps that one", () => {
      const taken = `insert into public.health_workouts (user_id, request_id, modality, start_time, end_time, tz, notes)
        values ('${A}', 'training:${sid(1)}', 'hiit', '2027-03-09T18:00:00Z', '2027-03-09T19:00:00Z', 'UTC', 'other');`;
      expect(seeded(asUser(A, [
        taken, store("added finished", session(A, 1, finished), null, workout), state,
        store("start", session(A, 1), null), store("finish", session(A, 2, finished), 1, workout), state,
      ].join("\n")))).toEqual(["added finished:P0001:workout_taken", "no session | 1 - other",
        "start:true", "finish:P0001:workout_taken", "active 1 - | 1 - other"]);
    });

    it("checks the length of the workout as it becomes, only when a time is corrected", () => {
      const at = (rev: number) => session(A, rev, { ...finished, rpe: 7 });
      expect(seeded(asUser(A, [
        store("added finished", session(A, 1, finished), null, workout),
        "update public.health_workouts set start_time = '2027-03-09T18:30:00Z', rev = 2;",
        store("a minute over a day", at(2), 1, null, { end_time: "2027-03-10T18:31:00Z" }), state,
        store("one day", at(2), 1, null, { end_time: "2027-03-10T18:30:00Z" }),
        "update public.health_workouts set start_time = '2027-03-08T18:30:00Z', rev = 4;",
        store("effort of a long one", at(3), 2, null, { rpe: 7 }), state,
      ].join("\n")))).toEqual(["added finished:true", "a minute over a day:P0001:workout_window", "finished 1 - | 2 - -",
        "one day:true", "effort of a long one:true", "finished 3 7 | 5 7 -"]);
    });

    it("refuses a finished session with no workout and a rev that does not move on", () => {
      expect(seeded(asUser(A, [
        store("finished, no workout", session(A, 1, finished), null), state,
        store("start", session(A, 3), null),
        store("same rev", session(A, 3, { rpe: 5 }), 3), store("older rev", session(A, 2, { rpe: 5 }), 3), state,
      ].join("\n")))).toEqual(["finished, no workout:22023:", "no session | no workout", "start:true",
        "same rev:22023:", "older rev:22023:", "active 3 - | no workout"]);
    });

    it("writes nothing of another account", () => {
      expect(seeded(
        asUser(A, store("own", session(A, 1, finished), null, workout)),
        asUser(B, [
          store("change", session(A, 2, { ...finished, rpe: 1 }), 1, null, { rpe: 1 }),
          store("add", session(A, 1, { ...finished, id: sid(2) }), null, workout),
          store("same id, own account", session(B, 2, { ...finished, rpe: 1 }), 1, null, { rpe: 1 }),
        ].join("\n")),
        state,
      )).toEqual(["own:true", "change:false", "add:42501:", "same id, own account:false", "finished 1 - | 1 - -"]);
    });
  });

  it("removes the table and the function with the down file and leaves the workouts", () => {
    expect(seeded(LINKS_DOWN, DOWN, `insert into r (v) select (to_regclass('public.training_sessions') is null)::text
      || (to_regproc('public.store_training_session') is null)::text
      || (to_regclass('public.health_workouts') is not null)::text;`)).toEqual(["truetruetrue"]);
  });
});
