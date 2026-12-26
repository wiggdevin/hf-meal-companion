/** The coach's memory (20270128090000) on a throwaway Postgres: one write path, one account at a time, saved with the turn. */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HAS_PG, migPath, PG_ENV, pgBin, startTempPg, type TempPg } from "./_pg-harness";

const UP = "20270128090000_coach_memories.sql", DOWN = "supabase/migrations/down/20270128090000_coach_memories.down.sql";
const [A, B] = ["aaaaaaaa-0000-4000-8000-00000000000a", "bbbbbbbb-0000-4000-8000-00000000000b"];
const T = "3f1b1a2c-0000-4000-8000-000000000001", id = (n: number) => `3f1b1a2c-0000-4000-8000-${String(n).padStart(12, "0")}`;
const PRELUDE = String.raw`
do $$ begin create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
exception when duplicate_object then null; end $$;
create schema auth; create table auth.users (id uuid primary key);
insert into auth.users values ('${A}'), ('${B}');
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to authenticated, service_role; grant execute on function auth.uid() to authenticated, service_role;
create table public.coach_threads (id uuid primary key, title text, user_id uuid not null, kind text not null default 'chat',
  last_message_at timestamptz, summary text, deleted_at timestamptz);
create table public.coach_messages (id uuid primary key, thread_id uuid not null, user_id uuid not null, role text not null,
  content text not null, seq integer not null, tool_calls jsonb not null, policy_checks jsonb not null, deflected boolean not null,
  model_id text, ai_call_id uuid, created_at timestamptz not null, constraint coach_messages_thread_seq unique (thread_id, seq));`;
type Op = Record<string, unknown>;
const add = (n: number, body: string, over: Op = {}): Op => ({ op: "add", id: id(n), topic: "schedule", body, basis: "said", ...over });
const lit = (v: unknown) => `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`;
const row = (n: number, role: "user" | "assistant", tool_calls: unknown, content: string = role) =>
  ({ id: id(n), thread_id: T, user_id: A, role, content, seq: 1, tool_calls, policy_checks: [], deflected: false, model_id: null, ai_call_id: null });

describe.skipIf(!HAS_PG)("coach memory on Postgres", () => {
  let pg: TempPg;
  const sqlOf = (ops: Op[], user = A) => `select public.coach_memory_write('${user}', ${lit(ops)})`;
  const write = (ops: Op[], user = A) => (JSON.parse(pg.must(sqlOf(ops, user), { role: "service_role" })) as { status: string; rev: number | null }[]).map((r) => [r.status, r.rev]);
  const facts = (user = A) => pg.must(`select body || '|' || basis || '|' || rev || '|' || dismissed from public.coach_memories where user_id = '${user}' order by body`);
  const save = (ops: Op[], tool_calls: unknown = { actions: [] }, content = "ok") => pg.sql(`select public.coach_save_turn_memory('${A}', '${T}', 'chat', 'Hi', ${lit([row(901, "user", []), row(902, "assistant", tool_calls, content)])}, null, ${lit(ops)})`, { role: "service_role" });
  const stored = () => JSON.parse(pg.must(`select tool_calls from public.coach_messages where role = 'assistant'`));
  beforeAll(() => {
    pg = startTempPg("coach-memories-", { prelude: PRELUDE, files: ["20270104120000_coach_save_turn.sql"] });
    const later = readFileSync(migPath("20270106090200_extensions_schema_save_turn_deleted.sql"), "utf8"), at = later.indexOf("create or replace function public.coach_save_turn(");
    pg.must(later.slice(at, later.indexOf("end $$;", at) + 7)); // Its present body.
    pg.mustApply(UP); pg.mustApply(UP); // It can run again.
  });
  afterAll(() => pg?.stop());
  beforeEach(() => pg.must("truncate public.coach_memories, public.coach_memory_settings, public.coach_messages, public.coach_threads"));

  it("adds a fact once, replaces it, and undoes one step, for one account only", () => {
    expect(write([add(1, "Trains at 6 am"), add(1, "Trains at 6 am"), add(2, "trains at 6 AM"), add(1, "Trains at noon")]))
      .toEqual([["kept", 1], ["kept", 1], ["known", null], ["changed", 1]]);
    const noon = { op: "replace", id: id(1), rev: 1, topic: "training", body: "Trains at noon", basis: "said" };
    expect(write([noon, noon, { ...noon, body: "Trains at night" }])).toEqual([["kept", 2], ["kept", 2], ["changed", 2]]);
    expect(write([noon, { op: "undo", id: id(1), rev: 2 }, { op: "remove", id: id(1) }], B), "another account").toEqual([["gone", null], ["gone", null], ["gone", null]]);
    expect(write([{ op: "undo", id: id(1), rev: 1 }]), "an old card").toEqual([["changed", 2]]);
    expect(write([{ op: "undo", id: id(1), rev: 2 }])).toEqual([["undone", 3]]);
    expect(pg.must("select topic || '|' || body || '|' || (previous is null) from public.coach_memories")).toBe("schedule|Trains at 6 am|true");
    expect(write([{ op: "undo", id: id(1), rev: 3 }]), "one step only: the first fact stays").toEqual([["changed", 3]]);
    expect(write([{ op: "remove", id: id(1), rev: 2 }]), "a delete from an old screen").toEqual([["changed", 3]]);
    expect(write([add(5, "Lives in Leeds"), { op: "undo", id: id(5), rev: 1 }, { op: "undo", id: id(5), rev: 1 }]), "a new fact").toEqual([["kept", 1], ["undone", null], ["gone", null]]);
    expect(facts()).toBe("Trains at 6 am|said|3|false");
  });
  it("never leaves the same words twice, nor a fact that its own correction made false", () => {
    const to = (body: string, rev: number): Op => ({ op: "replace", id: id(1), rev, topic: "schedule", body, basis: "said" });
    expect(write([add(1, "Eats late"), to("Eats early", 1), add(2, "Eats late"), { op: "undo", id: id(1), rev: 2 }])).toEqual([["kept", 1], ["kept", 2], ["kept", 1], ["undone", null]]);
    expect(facts()).toBe("Eats late|said|1|false");
    expect(write([add(1, "Eats at six"), to("Eats LATE", 1)])).toEqual([["kept", 1], ["known", null]]);
    expect(facts()).toBe("Eats late|said|1|false");
  });
  it("removes a fact with its older words, and never offers a turned down pattern again", () => {
    write([add(1, "Eats late"), { op: "replace", id: id(1), rev: 1, topic: "schedule", body: "Eats early", basis: "typed" }]);
    expect(write([{ op: "remove", id: id(1) }, { op: "remove", id: id(1) }])).toEqual([["kept", null], ["gone", null]]);
    expect(facts()).toBe("");
    const seen = (n: number, key: string) => add(n, `Pattern ${key}`, { basis: "pattern", pattern_key: key });
    expect(write([{ op: "dismiss", id: id(2), pattern_key: "k1" }, seen(3, "k1"), seen(4, "k2"), { op: "remove", id: id(4) }, seen(5, "k2")]))
      .toEqual([["kept", 1], ["known", null], ["kept", 1], ["kept", 2], ["known", null]]);
    expect(facts()).toBe("|pattern|1|true\n|pattern|2|true");
    expect(write([seen(4, "k2"), seen(4, "k2")]), "the undo of that removal").toEqual([["kept", 3], ["kept", 3]]);
    expect(write([add(6, "Eats fruit first"), { ...seen(7, "k3"), body: "eats fruit first" }, seen(8, "k3")]), "a pattern the person had told").toEqual([["kept", 1], ["known", null], ["known", null]]);
    expect(pg.must(`select body from public.coach_memories where pattern_key = 'k3'`)).toBe("Eats fruit first");
  });
  it("holds 60 facts, and refuses words that are not one clean line", () => {
    for (let n = 0; n < 60; n += 8) write(Array.from({ length: Math.min(8, 60 - n) }, (_, i) => add(n + i + 1, `Fact ${n + i}`)));
    expect(write([add(100, "One more"), { op: "remove", id: id(1) }, add(100, "One more")])).toEqual([["full", null], ["kept", null], ["kept", 1]]);
    for (const bad of [add(200, ""), add(200, "x".repeat(141)), add(200, " a"), add(200, "a\nb"), add(200, "a", { topic: "secret" }), add(200, "a", { basis: "guess" }), { op: "drop", id: id(1) }, { op: "add" }])
      expect(pg.sql(sqlOf([bad], B), { role: "service_role" }).ok, JSON.stringify(bad)).toBe(false);
    expect(pg.sql(sqlOf(Array.from({ length: 9 }, (_, i) => add(300 + i, `Many ${i}`))), { role: "service_role" }).err).toContain("coach_memory_invalid");
  });
  it("saves the facts with the turn and writes on the message what became of each", () => {
    const out = save([add(1, "Trains at 6 am"), add(2, "Trains at 6 am")]);
    expect(out.err).toBe("");
    const memory = [[1, "kept", 1], [2, "known", null]].map(([n, status, rev]) => ({ id: id(n as number), op: "add", status, rev, body: "Trains at 6 am" }));
    expect(JSON.parse(out.out)).toEqual({ memory, rows: [{ id: id(901), seq: 1 }, { id: id(902), seq: 2 }] });
    expect(stored()).toEqual({ actions: [], memory });
  });
  it("keeps the turn when a fact fails, and no fact when the turn fails or memory is off", () => {
    const claimed = { actions: [], memory: [{ status: "kept" }] }; // Only the database says what was kept.
    expect(JSON.parse(save([add(1, "Good"), add(2, "x".repeat(141))], claimed).out)).toMatchObject({ memory: null, rows: [{ seq: 1 }, { seq: 2 }] });
    expect([facts(), stored()]).toEqual(["", { actions: [] }]);
    expect(save([add(1, "Good")]).err, "the same turn again").toContain("coach_thread_exists"); expect(facts()).toBe("");
    pg.must(`truncate public.coach_messages, public.coach_threads; insert into public.coach_memory_settings (user_id, learning) values ('${A}', false)`);
    expect(JSON.parse(save([add(1, "Good")], claimed).out)).toMatchObject({ memory: null }); expect([facts(), stored()]).toEqual(["", { actions: [] }]);
  });
  it("lets the owner read, and only the server write", () => {
    write([add(1, "Mine")]); write([add(1, "Theirs")], B);
    const as = (text: string, user = A) => pg.sql(text, { user });
    expect(as("select body from public.coach_memories").out).toContain("Mine"); expect(as("select body from public.coach_memories").out).not.toContain("Theirs");
    for (const text of [sqlOf([add(2, "x")]), `insert into public.coach_memories (user_id, id, topic, body, basis) values ('${A}', '${id(9)}', 'food', 'x', 'said')`,
      "update public.coach_memories set body = 'x'", "delete from public.coach_memories", `insert into public.coach_memory_settings (user_id) values ('${A}')`])
      expect(as(text).err, text).toContain("permission denied");
    expect(pg.sql("select body from public.coach_memories", { role: "anon" }).err).toContain("permission denied");
  });
  const bg = (text: string) => new Promise<number | null>((done) => spawn(pgBin("psql"), ["-h", pg.dir, "-p", String(pg.port), "-U", "postgres", "-d", "postgres", "-X", "-q", "-c", text], { env: PG_ENV }).on("close", done));
  it("saves the turn without its fact when another write holds the account too long", async () => {
    const holds = bg(`begin; ${sqlOf([add(1, "First")])}; select pg_sleep(2); commit;`);
    await new Promise((r) => setTimeout(r, 300));
    expect(JSON.parse(save([add(2, "Second")]).out)).toMatchObject({ memory: null, rows: [{ seq: 1 }, { seq: 2 }] });
    await holds; expect(facts()).toBe("First|said|1|false");
  });
  it("runs two writes of one account one after the other", async () => {
    await Promise.all([bg(`begin; ${sqlOf([add(1, "Same fact")])}; select pg_sleep(0.4); commit;`), new Promise((r) => setTimeout(r, 150)).then(() => bg(sqlOf([add(2, "same fact")])))]);
    expect(facts()).toBe("Same fact|said|1|false");
  });
  it("goes away whole", () => {
    pg.mustApply(DOWN);
    expect(pg.must("select count(*) from pg_proc where proname in ('coach_memory_write', 'coach_save_turn_memory')")).toBe("0");
    expect(pg.must("select coalesce(to_regclass('public.coach_memories')::text, 'none')")).toBe("none"); pg.mustApply(UP);
  });
});
