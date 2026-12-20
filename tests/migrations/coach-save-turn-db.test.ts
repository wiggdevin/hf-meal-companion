/** W088 (audit B070): `coach_save_turn` (20270104120000) on a throwaway Postgres. */
import { spawn } from "node:child_process";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HAS_PG, PG_ENV, pgBin, startTempPg, type TempPg } from "./_pg-harness";

const MIGRATION = "20270104120000_coach_save_turn.sql";
const [A, B] = ["aaaaaaaa-0000-4000-8000-00000000000a", "bbbbbbbb-0000-4000-8000-00000000000b"];
const [T1, T2] = ["3f1b1a2c-0000-4000-8000-000000000001", "3f1b1a2c-0000-4000-8000-000000000002"];
const [Q, R] = ["3f1b1a2c-0000-4000-8000-0000000000a1", "3f1b1a2c-0000-4000-8000-0000000000a2"];
const PRELUDE = String.raw`
do $$ begin create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
exception when duplicate_object then null; end $$;
create extension if not exists pgcrypto; create schema auth;
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create table public.coach_threads (id uuid primary key default gen_random_uuid(), title text, user_id uuid not null,
  kind text not null default 'chat', rev int not null default 1, last_message_at timestamptz, deleted_at timestamptz,
  summary text constraint coach_threads_summary_len check (summary is null or length(summary) <= 600),
  created_at timestamptz not null default now());
create table public.coach_messages (id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.coach_threads(id) on delete cascade, user_id uuid not null,
  role text not null check (role in ('user','assistant','tool')), content text not null default '', seq integer not null,
  tool_calls jsonb not null default '[]', policy_checks jsonb not null default '[]', deflected boolean not null default false,
  model_id text, ai_call_id uuid, review_week date, created_at timestamptz not null default now(),
  constraint coach_messages_thread_seq unique (thread_id, seq));
create function public._cap() returns trigger language plpgsql as $$ begin
  if new.kind = 'chat' and (select count(*) from public.coach_threads
      where user_id = new.user_id and kind = 'chat' and deleted_at is null) >= 8 then
    raise exception 'coach_chat_limit' using errcode = 'P0001'; end if; return new; end $$;
create trigger cap before insert on public.coach_threads for each row execute function public._cap();
create function public._hooks() returns trigger language plpgsql as $$ begin
  if new.content = 'boom' then raise exception 'forced failure'; end if;
  if new.content = 'slow' then perform pg_sleep(1); end if;
  if new.content = 'squat' then insert into public.coach_messages (thread_id, user_id, role, content, seq)
    values (new.thread_id, new.user_id, 'assistant', 'other', new.seq + 1); end if; return new; end $$;
create trigger hooks before insert on public.coach_messages for each row execute function public._hooks();`;
type Row = Record<string, unknown>;
type Args = { user?: string; thread?: string; kind?: string; title?: string | null; rows: Row[]; summary?: string | null };
const row = (id: string, role: "user" | "assistant", seq: number, extra: Row = {}, user = A, thread = T1): Row => ({
  id, thread_id: thread, user_id: user, role, content: role, seq, tool_calls: [], policy_checks: [],
  deflected: false, model_id: null, ai_call_id: null, ...extra,
});
const lit = (v: string | null | undefined) => (v == null ? "null" : `'${v.replace(/'/g, "''")}'`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const saveSql = (a: Args) => `select public.coach_save_turn(${lit(a.user ?? A)}::uuid, ${lit(a.thread ?? T1)}::uuid,` +
  ` ${lit(a.kind ?? "chat")}, ${lit(a.title === undefined ? "Hi" : a.title)},` +
  ` ${lit(JSON.stringify(a.rows))}::jsonb, ${lit(a.summary ?? null)})`;

describe.skipIf(!HAS_PG)("coach_save_turn on Postgres (W088)", () => {
  let pg: TempPg;
  const save = (args: Args, role = "service_role") => pg.sql(saveSql(args), { role });
  const err = (args: Args, msg: string, role = "service_role") => expect(save(args, role).err).toContain(msg);
  const count = (t: string) => Number(pg.must(`select count(*) from public.${t}`));
  const seed = (user = A) => pg.must(`insert into public.coach_threads (id, user_id) values ('${T1}', '${user}')`);
  const ins = (seq: number) =>
    `insert into public.coach_messages (thread_id, user_id, role, seq) values ('${T1}', '${A}', 'assistant', ${seq})`;
  const bg = (text: string) => new Promise<{ code: number | null; err: string }>((resolve) => {
    const child = spawn(pgBin("psql"), ["-h", pg.dir, "-p", String(pg.port), "-U", "postgres", "-d", "postgres",
      "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-c", text], { env: PG_ENV });
    let outErr = "";
    child.stderr.on("data", (c) => { outErr += String(c); });
    child.on("close", (code) => resolve({ code, err: outErr }));
  });
  const untilWaiting = async () => {
    for (let i = 0; i < 100; i += 1) {
      if (Number(pg.must("select count(*) from pg_stat_activity where wait_event_type = 'Lock'")) > 0) return;
      await sleep(50);
    }
    throw new Error("no session ever waited on a lock");
  };
  beforeAll(() => { pg = startTempPg("coach-save-turn-", { prelude: PRELUDE, files: [MIGRATION] }); });
  afterAll(() => pg?.stop());
  beforeEach(() => pg.must("truncate public.coach_messages, public.coach_threads"));

  it("creates thread + turn together, clamps summary to 600, and rolls back on failure/cap", () => {
    const ok = save({ rows: [row(Q, "user", 1), row(R, "assistant", 2)], summary: "sum" });
    expect(ok.err).toBe("");
    expect(JSON.parse(ok.out)).toEqual([{ id: Q, seq: 1 }, { id: R, seq: 2 }]);
    expect(pg.must("select user_id, kind, title, summary, last_message_at is not null from public.coach_threads"))
      .toBe(`${A}|chat|Hi|sum|t`);
    expect(pg.must("select role || ':' || seq from public.coach_messages order by seq")).toBe("user:1\nassistant:2");
    pg.must("truncate public.coach_messages, public.coach_threads");
    const bad = save({ rows: [row(Q, "user", 1), row(R, "assistant", 2, { content: "boom" })] });
    expect(bad.ok).toBe(false);
    expect(bad.err).toContain("forced failure");
    expect([count("coach_threads"), count("coach_messages")]).toEqual([0, 0]);
    expect(save({ rows: [row(Q, "user", 1)], summary: "s".repeat(700) }).err).toBe("");
    expect(pg.must("select length(summary) from public.coach_threads")).toBe("600");
    pg.must("truncate public.coach_messages, public.coach_threads");
    pg.must(`insert into public.coach_threads (user_id, kind) select '${A}', 'chat' from generate_series(1, 8)`);
    err({ rows: [row(Q, "user", 1)] }, "coach_chat_limit");
    expect([count("coach_threads"), count("coach_messages")]).toEqual([8, 0]);
    expect(save({ kind: "plan", rows: [row(Q, "user", 1)] }).ok).toBe(true);
  });

  it("retries past occupied seqs, appends past gaps, and gives up as coach_seq_busy after 3 conflicts", () => {
    seed();
    pg.must(ins(6));
    const r = save({ title: null, rows: [row(Q, "user", 5), row(R, "assistant", 6)] });
    expect(r.err).toBe("");
    expect(JSON.parse(r.out)).toEqual([{ id: Q, seq: 7 }, { id: R, seq: 8 }]);
    expect(pg.must("select seq from public.coach_messages order by seq")).toBe("6\n7\n8");
    pg.must("truncate public.coach_messages");
    pg.must(ins(10));
    expect(JSON.parse(save({ title: null, rows: [row(Q, "user", 5), row(R, "assistant", 6)] }).out))
      .toEqual([{ id: Q, seq: 11 }, { id: R, seq: 12 }]);
    pg.must("truncate public.coach_messages");
    err({ title: null, rows: [row(Q, "user", 1, { content: "squat" }), row(R, "assistant", 2)] }, "coach_seq_busy");
    expect(count("coach_messages")).toBe(0);
  });

  it("serializes concurrent inserts and saves without deadlock (Sol BLOCK + FK check + same-seq)", async () => {
    seed();
    const direct = bg(`begin; ${ins(1)}; select pg_sleep(1); commit;`); await sleep(300);
    const saved = bg(saveSql({ title: null, rows: [row(Q, "user", 1), row(R, "assistant", 2)] }));
    expect(await Promise.all([direct, saved])).toEqual([{ code: 0, err: "" }, { code: 0, err: "" }]);
    expect(pg.must("select role || ':' || seq from public.coach_messages order by seq"))
      .toBe("assistant:1\nuser:2\nassistant:3");
    pg.must("truncate public.coach_messages");
    const slow = bg(saveSql({ title: null, rows: [row(Q, "user", 1, { content: "slow" })] })); await sleep(300);
    expect([await bg(ins(1)), await slow]).toEqual([{ code: 0, err: "" }, { code: 0, err: "" }]);
    expect(pg.must("select role || ':' || seq from public.coach_messages order by seq")).toBe("assistant:1\nuser:2");
    pg.must("truncate public.coach_messages");
    let held = bg(`begin; ${saveSql({ title: null, rows: [row(Q, "user", 1)] })}; select pg_sleep(1); commit;`);
    await sleep(300); const started = Date.now(); expect(pg.sql(ins(50)).err).toBe("");
    expect(Date.now() - started).toBeLessThan(700); expect(await held).toEqual({ code: 0, err: "" });
    pg.must("truncate public.coach_messages");
    held = bg(`begin; ${saveSql({ title: null, rows: [row(Q, "user", 1)] })}; select pg_sleep(1); commit;`);
    await sleep(300); const raced = bg(ins(1)); await untilWaiting();
    const [ok, other] = await Promise.all([held, raced]);
    expect(ok).toEqual({ code: 0, err: "" });
    expect(other.err).toContain("coach_messages_thread_seq");
    expect(other.err).not.toContain("deadlock");
  }, 20_000);

  it("enforces duplicate id, thread ownership, turn shape, and service_role-only access", () => {
    seed(B);
    err({ rows: [row(Q, "user", 1)] }, "coach_thread_exists");
    err({ title: null, rows: [row(Q, "user", 1)] }, "coach_thread_not_found");
    err({ title: null, thread: T2, rows: [row(Q, "user", 1, {}, A, T2)] }, "coach_thread_not_found");
    expect(count("coach_messages")).toBe(0);
    pg.must("truncate public.coach_messages, public.coach_threads");
    const bad: Row[][] = [[], [row(R, "assistant", 1)], [row(Q, "user", 1, {}, B)], [row(Q, "user", 1, {}, A, T2)],
      [row(Q, "user", 1, { model_id: "m" })], [row(Q, "user", 1, { tool_calls: { actions: [] } })],
      [row(Q, "user", 1), { ...row(R, "assistant", 2), role: undefined }]];
    for (const rows of bad) err({ rows }, "coach_turn_invalid");
    expect(count("coach_threads")).toBe(0);
    for (const role of ["authenticated", "anon"]) err({ rows: [row(Q, "user", 1)] }, "permission denied", role);
    expect(save({ rows: [row(Q, "user", 1, { tool_calls: { attachments: [] } })] }).ok).toBe(true);
    err({ title: null, rows: [row(Q, "user", 2)] }, "coach_message_exists");
  });
});
