/** JADOS 05a: 20270116090000 `training_sessions` and `store_training_session` (rolled back). */
import { describe, expect, it } from "vitest";
import { HAS_DB } from "../helpers/supabase";
import { migPair, readDown, stripComments } from "./_sql-read";
import { asAuthDo, privSql, seededR } from "./_mig-a-helpers";

const [UP, DOWN] = migPair("20270116090000_jados_training_sessions.sql");
const LINKS_DOWN = readDown("20270118090000_jados_training_import_links.down.sql");
const [A, B] = ["a0000000-0000-4000-8000-0000000005a1", "a0000000-0000-4000-8000-0000000005a2"];
const [TS, HW] = ["public.training_sessions", "public.health_workouts"];
const sid = (n: number) => `c0000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const code = stripComments(UP);

describe("training_sessions migration text", () => {
  it("adds one table/invoker function with one-live index, owner RLS, no trigger, no delete", () => {
    expect([...code.matchAll(/create table if not exists public\.(\w+)/g)].map((m) => m[1])).toEqual(["training_sessions"]);
    expect([...code.matchAll(/create or replace function public\.(\w+)/g)].map((m) => m[1])).toEqual(["store_training_session"]);
    expect(code).not.toMatch(/create (or replace )?trigger|security definer/i);
    expect([...code.matchAll(/alter table public\.(\w+)\s+(\w+ \w+)/g)].map((m) => [m[1], m[2]])).toEqual([
      ["training_sessions", "drop column"], ["training_sessions", "drop constraint"],
      ["training_sessions", "add constraint"], ["training_sessions", "enable row"]]);
    expect(code).toMatch(/returns boolean language plpgsql security invoker set search_path = ''/);
    expect(code).toMatch(
      /revoke all on function public\.store_training_session\(jsonb, integer, jsonb, jsonb\) from public, anon, authenticated;/);
    expect([...code.matchAll(/grant execute on function public\.(\w+)\([^)]*\) to ([^;]+);/g)].map((m) => [m[1], m[2]]))
      .toEqual([["store_training_session", "authenticated"]]);
    expect(code).toMatch(/create unique index if not exists training_sessions_one_live on public\.training_sessions/i);
    expect(code).toMatch(/training_sessions \(user_id\)\s+where status in \('active', 'paused'\)/);
    expect(code).toMatch(/revoke all on table public\.training_sessions from public, anon, authenticated;/);
    expect([...code.matchAll(/\bgrant (.*?) on table .*? to (\w+);/g)].map((m) => [m[1], m[2]]))
      .toEqual([["select, insert, update", "authenticated"]]);
    expect([...code.matchAll(/create policy \w+ on public\.training_sessions for (\w+) to (\w+)/g)].map((m) => [m[1], m[2]]))
      .toEqual([["select", "authenticated"], ["insert", "authenticated"], ["update", "authenticated"]]);
  });
});

const seeded = (...s: string[]) => seededR(UP, [[A, "jados-05a-a@meal-companion.test"], [B, "jados-05a-b@meal-companion.test"]], s);
const [S0, END] = ["'2027-03-10T18:00:00Z'", "'2027-03-10T19:00:00Z'"];
const rv = (v: string) => `insert into r (v) values (${v});`;
const rs = (e: string) => `insert into r (v) select ${e};`;
const row = (u: string, id: string, st: string, end = "null", x: { kind?: string; distance?: string } = {}) =>
  `insert into ${TS} (user_id,id,kind,origin,tz,status,started_at,ended_at,distance_m) ` +
  `values ('${u}','${id}','${x.kind ?? "lift"}','web','America/New_York','${st}',${S0},${end},${x.distance ?? "null"});`;
const att = (nm: string, stmt: string) => `begin ${stmt} ${rv(`'${nm}:allowed'`)} exception ` +
  `when unique_violation then ${rv(`'${nm}:unique'`)} when check_violation then ${rv(`'${nm}:check'`)} ` +
  `when insufficient_privilege then ${rv(`'${nm}:refused'`)} end;`;
const sess = (u: string, rev: number, over: Record<string, unknown> = {}) => JSON.stringify({
  user_id: u, id: sid(1), kind: "lift", origin: "web", tz: "America/New_York", status: "active", started_at: "2027-03-10T18:00:00Z",
  ended_at: null, details_rev: 1, pauses: [], sets: [], history: [], exercise_keys: ["squat"], rev,
  updated_at: "2027-03-10T19:00:00Z", ...over });
const fin = { status: "finished", ended_at: "2027-03-10T19:00:00Z" };
const wk = { modality: "strength", start_time: "2027-03-10T18:00:00Z", end_time: "2027-03-10T19:00:00Z", tz: "America/New_York" };
const j = (v: unknown) => (v === null ? "null" : `'${JSON.stringify(v)}'::jsonb`);
const st = (nm: string, r: string, base: number | null, ld: unknown = null, cr: unknown = null) =>
  `begin ${rs(`'${nm}:' || public.store_training_session('${r}'::jsonb,${base ?? "null"},${j(ld)},${j(cr)})`)} ` +
  `exception when others then ${rv(`'${nm}:' || sqlstate || ':' || case when sqlstate='P0001' then sqlerrm else '' end`)} end;`;
const state = rs(`coalesce((select s.status || ' ' || s.rev || ' ' || coalesce(s.rpe::text,'-') from ${TS} s where s.user_id='${A}'),` +
  `'no session') || ' | ' || coalesce((select h.rev || ' ' || coalesce(h.rpe::text,'-') || ' ' || coalesce(h.notes,'-') || ` +
  `case when h.deleted_at is null then '' else ' removed' end from ${HW} h where h.user_id='${A}'),'no workout')`);
const taken = `insert into ${HW} (user_id,request_id,modality,start_time,end_time,tz,notes) ` +
  `values ('${A}','training:${sid(1)}','hiit','2027-03-09T18:00:00Z','2027-03-09T19:00:00Z','UTC','other');`;
const at = (rev: number, rpe = 7) => sess(A, rev, { ...fin, rpe });

describe.skipIf(!HAS_DB)("training_sessions migration (rolled back)", () => {
  it("enforces one live session, owner RLS, grants, dates, checks, cascade, down, and store_training_session", () => {
    const upd = (l: string) => `update ${TS} set notes='x'; get diagnostics n=row_count; ${rv(`'${l}:' || n`)}`;
    const fn = "store_training_session(jsonb, integer, jsonb, jsonb)";
    const dt = (b: string, e: string) => row(A, sid(1), "finished", e).replace(S0, b);
    expect(seeded(asAuthDo(A, [att("active", row(A, sid(1), "active")), att("second active", row(A, sid(2), "active")),
      att("second paused", row(A, sid(3), "paused")), att("finished", row(A, sid(4), "finished", END)),
      att("discarded", row(A, sid(5), "discarded")),
      `update ${TS} set status='finished',ended_at=${END},rev=2 where id='${sid(1)}' and rev=1;`,
      att("after finish", row(A, sid(6), "active"))].join("\n")), asAuthDo(B, att("other account", row(B, sid(1), "active")))))
      .toEqual(["active:allowed", "second active:unique", "second paused:unique", "finished:allowed",
        "discarded:allowed", "after finish:allowed", "other account:allowed"]);
    expect(seeded(row(A, sid(1), "active"), asAuthDo(B, [rs(`'read:' || count(*) from ${TS}`), upd("update"),
      att("insert as A", row(A, sid(2), "discarded")), att("delete", `delete from ${TS};`)].join("\n")),
    asAuthDo(A, [rs(`'own read:' || count(*) from ${TS}`), upd("own update"),
      att("own to B", `update ${TS} set user_id='${B}';`), att("own delete", `delete from ${TS};`)].join("\n"))))
      .toEqual(["read:0", "update:0", "insert as A:refused", "delete:refused", "own read:1", "own update:1",
        "own to B:refused", "own delete:refused"]);
    expect(seeded(rs(`role || ':' || has_function_privilege(role,'public.${fn}','execute') ` +
      "from unnest(array['anon','authenticated']) with ordinality as t(role,n) order by n"),
    rs(`'public:' || exists(select 1 from pg_proc p,aclexplode(p.proacl) g where p.oid='public.${fn}'::regprocedure and g.grantee=0)`)))
      .toEqual(["anon:false", "authenticated:true", "public:false"]);
    expect(seeded(`do $$ begin ${att("start", dt("'-infinity'", END))} ${att("end", dt(S0, "'infinity'"))} ` +
      `${att("dates", dt(S0, END))} end $$;`)).toEqual(["start:check", "end:check", "dates:allowed"]);
    expect(seeded(rs(`${privSql("anon", "training_sessions", "select, insert, update, delete", "table")}::text`))).toEqual(["false"]);
    expect(seeded(`do $$ begin ${att("finished without end", row(A, sid(1), "finished"))} ` +
      `${att("live with end", row(A, sid(2), "active", END))} ${att("no length", row(A, sid(3), "finished", S0))} ` +
      `${att("lift distance", row(A, sid(4), "finished", END, { distance: "5000" }))} ` +
      `${att("run distance", row(A, sid(5), "finished", END, { kind: "run", distance: "5000" }))} end $$;`))
      .toEqual(["finished without end:check", "live with end:check", "no length:check", "lift distance:check",
        "run distance:allowed"]);
    expect(seeded(row(A, sid(1), "active"), row(B, sid(1), "active"), `delete from auth.users where id='${A}';`,
      rs(`user_id::text from ${TS} where user_id in ('${A}','${B}')`))).toEqual([B]);
    expect(seeded(LINKS_DOWN, DOWN, rs(`(to_regclass('${TS}') is null)::text || ` +
      `(to_regproc('public.store_training_session') is null)::text || (to_regclass('${HW}') is not null)::text`)))
      .toEqual(["truetruetrue"]);
    const cases: [string[], string[]][] = [
      [[st("added finished, bad workout", sess(A, 1, fin), null, { ...wk, modality: "not a kind" }), state,
        st("start", sess(A, 1), null), state, st("finish, bad workout", sess(A, 2, fin), 1, { ...wk, end_time: wk.start_time }),
        state, st("finish", sess(A, 2, fin), 1, wk), state],
      ["added finished, bad workout:23514:", "no session | no workout", "start:true", "active 1 - | no workout",
        "finish, bad workout:23514:", "active 1 - | no workout", "finish:true", "finished 2 - | 1 - -"]],
      [[st("added finished", sess(A, 1, fin), null, wk),
        `update ${HW} set notes='by hand',start_time='2027-03-10T18:50:00Z',rev=2;`,
        st("correction", at(2, 7), 1, null, { rpe: 7 }), state, st("the same rev again", at(2, 8), 1, null, { rpe: 8 }), state,
        st("impossible window", at(3, 8), 2, null, { rpe: 8, end_time: "2027-03-10T18:40:00Z" }), state,
        `update ${HW} set deleted_at=now();`, st("removed workout", at(3, 9), 2, null, { rpe: 9 }), state],
      ["added finished:true", "correction:true", "finished 2 7 | 3 7 by hand", "the same rev again:false",
        "finished 2 7 | 3 7 by hand", "impossible window:P0001:workout_window", "finished 2 7 | 3 7 by hand",
        "removed workout:true", "finished 3 9 | 3 7 by hand removed"]],
      [[taken, st("added finished", sess(A, 1, fin), null, wk), state, st("start", sess(A, 1), null),
        st("finish", sess(A, 2, fin), 1, wk), state],
      ["added finished:P0001:workout_taken", "no session | 1 - other", "start:true",
        "finish:P0001:workout_taken", "active 1 - | 1 - other"]],
      [[st("added finished", sess(A, 1, fin), null, wk), `update ${HW} set start_time='2027-03-09T18:30:00Z',rev=2;`,
        st("a minute over a day", at(2), 1, null, { end_time: "2027-03-10T18:31:00Z" }), state,
        st("one day", at(2), 1, null, { end_time: "2027-03-10T18:30:00Z" }),
        `update ${HW} set start_time='2027-03-08T18:30:00Z',rev=4;`, st("effort of a long one", at(3), 2, null, { rpe: 7 }), state],
      ["added finished:true", "a minute over a day:P0001:workout_window", "finished 1 - | 2 - -", "one day:true",
        "effort of a long one:true", "finished 3 7 | 5 7 -"]],
      [[st("finished, no workout", sess(A, 1, fin), null), state, st("start", sess(A, 3), null),
        st("same rev", sess(A, 3, { rpe: 5 }), 3), st("older rev", sess(A, 2, { rpe: 5 }), 3), state],
      ["finished, no workout:22023:", "no session | no workout", "start:true", "same rev:22023:",
        "older rev:22023:", "active 3 - | no workout"]],
    ];
    for (const [body, want] of cases) expect(seeded(asAuthDo(A, body.join("\n")))).toEqual(want);
    expect(seeded(asAuthDo(A, st("own", sess(A, 1, fin), null, wk)), asAuthDo(B, [
      st("change", sess(A, 2, { ...fin, rpe: 1 }), 1, null, { rpe: 1 }), st("add", sess(A, 1, { ...fin, id: sid(2) }), null, wk),
      st("same id, own account", sess(B, 2, { ...fin, rpe: 1 }), 1, null, { rpe: 1 })].join("\n")), state))
      .toEqual(["own:true", "change:false", "add:42501:", "same id, own account:false", "finished 1 - | 1 - -"]);
  });
});
