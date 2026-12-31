import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const NAME = "20270104090000_care_ledger_fixes";
const MIG = path.join(process.cwd(), "supabase/migrations"), fMig = (n: string) => path.join(MIG, n);
const UP = fMig(`${NAME}.sql`), DOWN = fMig(`down/${NAME}.down.sql`);
const AWARDS = "20270221090000_care_training_awards", A_UP = fMig(`${AWARDS}.sql`), A_DOWN = fMig(`down/${AWARDS}.down.sql`);
const M_UP = fMig("20261225090600_care_items_massage.sql"), M_DOWN = fMig("down/20261225090600_care_items_massage.down.sql");
const read = (f: string) => readFileSync(f, "utf8");

describe("care migrations (static)", () => {
  it("keeps massage seed idempotent, guarded, reversible, and matching catalog when present", () => {
    const up = read(M_UP), down = read(M_DOWN), cat = path.join(process.cwd(), "components/today/care/shop/catalog.ts");
    for (const s of [
      "insert into public.care_items (id, slot, tier, price, asset_key, mascots)",
      "values ('massage', 'care', 'care', 30, '/pet/care/massage-1.webp', array['sprout', 'blueberry', 'mushroom', 'peapod'])",
      "set local lock_timeout = '3s';", "set local statement_timeout = '30s';",
    ]) expect(up).toContain(s);
    expect([/on conflict \(id\) do nothing/.test(up), existsSync(M_DOWN)]).toEqual([true, true]);
    for (const s of ["app.allow_down_data_loss", "delete from public.care_purchase_receipts where item_id = 'massage';",
      "delete from public.care_inventory where item_id = 'massage';", "delete from public.care_items where id = 'massage';"]) {
      expect(down).toContain(s);
    }
    for (const t of ["care_inventory", "care_purchase_receipts"]) {
      expect(down).toMatch(new RegExp(`exists \\(select 1 from public\\.${t} where item_id = 'massage'\\)`));
    }
    if (existsSync(cat)) {
      const e = /\{\s*id:\s*"massage"[\s\S]*?\}/.exec(read(cat))?.[0] ?? "";
      for (const s of ['slot: "care"', "price: 30", 'art: "/pet/care/massage-1.webp"']) expect(e).toContain(s);
    }
  });
  it("keeps care sync fixes latest and grants care_balance properly", () => {
    for (const f of readdirSync(MIG).filter((n) => n.endsWith(".sql") && n > `${NAME}.sql`)) {
      expect(read(fMig(f)), f).not.toMatch(/function (public\.)?(care_points_sync|care_balance)\b/);
      if (f !== `${AWARDS}.sql`) expect(read(fMig(f)), f).not.toMatch(/function (public\.)?care_accolades_sync\b/);
    }
    const up = read(UP);
    expect(up).not.toContain("raise exception 'future_date'");
    for (const s of ["set local lock_timeout = '3s';",
      "revoke all on function public.care_balance(uuid) from public, anon, authenticated;",
      "grant execute on function public.care_balance(uuid) to authenticated, service_role;"]) expect(up).toContain(s);
    expect(read(DOWN)).toContain("drop function if exists public.care_balance(uuid);");
  });
  it("adds the training and note awards to the W067 body, leaves the weight award alone, and goes back to that body", () => {
    const body = (f: string) => /create or replace function public\.care_accolades_sync[\s\S]*?\nend \$\$;/.exec(read(f))![0].split("\n");
    const [was, now, back] = [UP, A_UP, A_DOWN].map(body);
    expect([was.filter((l) => !now.includes(l)), back]).toEqual([[], was]);
    expect(read(A_UP).replace(/^--.*$/gm, "")).not.toContain("weight-milestone");
    expect(read(A_UP)).toContain("revoke all on function public._care_workout_days(uuid) from public, anon, authenticated;");
  });
});

const PG_BIN = process.env.PG_BIN ?? "/opt/homebrew/opt/postgresql@16/bin";
const HAS_PG = existsSync(path.join(PG_BIN, "initdb")) && existsSync(path.join(PG_BIN, "psql"));
const PG_ENV = { ...process.env, LC_ALL: "C", LANG: "C" };
const A = "aaaaaaaa-0000-4000-8000-00000000000a", B = "bbbbbbbb-0000-4000-8000-00000000000b";
const TODAY = "(now() at time zone 'UTC')::date", PREV = `${TODAY} - extract(isodow from ${TODAY})::int - 6`;
const bin = (n: string) => path.join(PG_BIN, n);
let dir = "", port = 0;

const psql = (args: string[]) => {
  const r = spawnSync(bin("psql"), ["-h", dir, "-p", String(port), "-U", "postgres", "-d", "postgres",
    "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", ...args], { encoding: "utf8" });
  return { status: r.status, stdout: r.stdout.trim(), stderr: r.stderr };
};
const sql = (q: string) => { const r = psql(["-c", q]); if (r.status !== 0) throw new Error(r.stderr); return r.stdout; };
const runFile = (f: string) => { const r = psql(["-1", "-f", f]); if (r.status !== 0) throw new Error(r.stderr); };
const json = (q: string) => JSON.parse(sql(q)) as Record<string, unknown>;
const reset = () => sql("truncate care_points_ledger, care_accolades, log_entries");
const r = (fn: () => void) => { reset(); fn(); };
const twoMeals = (d: number) =>
  `insert into log_entries (user_id,local_date,slot) values ('${A}',${TODAY}+${d},'m1'),('${A}',${TODAY}+${d},'m2')`;
const syncPts = (d: number) => `select care_points_sync('${A}', ${TODAY} + ${d}, 'UTC')`;
const syncAcc = (u: string, day: string) => json(`select care_accolades_sync('${u}', ${day}, 'UTC')`).granted as string[];
const seedWeek = (u: string, start: string, last = 6) =>
  sql(`insert into log_entries (user_id,local_date,slot) select '${u}',(${start})+g,'m1' from generate_series(0,${last}) g`);
const dayRec = () => sql(`select string_agg((local_date-${TODAY})::text||':'||status,',' order by local_date)
  from care_points_ledger where user_id='${A}' and kind='day_recorded'`);
const PRELUDE = `
do $$ begin create role anon; create role authenticated; create role service_role; exception when duplicate_object then null; end $$;
create schema auth; create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $f$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $f$;
create function _sync_assert_caller(p_user_id uuid) returns void language plpgsql stable security definer set search_path=public as $f$
declare v uuid := auth.uid(); begin
  if p_user_id is null then raise exception 'user_required' using errcode='22023'; end if;
  if v is not null and v <> p_user_id then raise exception 'forbidden' using errcode='42501'; end if; end; $f$;
create table user_settings (user_id uuid primary key, time_zone text, training_weekdays smallint[], diet_prefs jsonb,
  water_goal_cups_training integer, water_goal_cups_rest integer, weight_kg numeric);
create table log_entries (user_id uuid not null, local_date date not null, slot text not null, note text, deleted_at timestamptz);
create table plan_days (user_id uuid not null, local_date date not null, day_complete_at timestamptz, day_type_override text,
  slot_notes jsonb not null default '{}'::jsonb);
create table health_workouts (id uuid primary key default gen_random_uuid(), user_id uuid not null, source_id uuid, request_id text,
  vendor_workout_id text, modality text not null, start_time timestamptz not null, end_time timestamptz not null, tz text not null default 'UTC',
  rpe integer, notes text, deleted_at timestamptz, created_at timestamptz not null default now());
create table training_import_links (user_id uuid not null, session_id uuid not null, workout_id uuid not null, status text not null);
create table water_log (user_id uuid not null, local_date date not null, cups integer);
create table target_profiles (id uuid primary key default gen_random_uuid(), user_id uuid not null, effective_from date not null,
  rev integer not null, mode text, kcal_train numeric, protein_pct numeric, protein_g numeric, protein_g_min numeric,
  input_weight_kg numeric);
create table daily_totals (user_id uuid not null, local_date date not null, nutrient_code text not null, amount numeric,
  items_with_value integer);
create table health_samples (user_id uuid not null, type text not null, start_time timestamptz not null);
create table recipe_plan_selections (user_id uuid not null);
insert into auth.users values ('${A}'), ('${B}');
insert into user_settings (user_id, time_zone) values ('${A}', 'UTC'), ('${B}', 'UTC');`;

describe.skipIf(!HAS_PG)(`${NAME} on Postgres`, () => {
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "care-ledger-pg-"));
    port = 54_000 + Math.floor(Math.random() * 1_000);
    const run = (cmd: string, args: string[]) => {
      const r = spawnSync(bin(cmd), args, { encoding: "utf8", env: PG_ENV });
      if (r.status !== 0) throw new Error(r.stderr + (cmd === "pg_ctl" ? readFileSync(path.join(dir, "log"), "utf8") : ""));
    };
    run("initdb", ["-D", path.join(dir, "data"), "-U", "postgres", "-A", "trust", "--no-sync"]);
    run("pg_ctl", ["-D", path.join(dir, "data"), "-l", path.join(dir, "log"),
      "-o", `-k ${dir} -p ${port} -c listen_addresses=''`, "-w", "start"]);
    const prelude = path.join(dir, "prelude.sql");
    writeFileSync(prelude, PRELUDE);
    for (const f of [prelude, fMig("20261225090100_care_points_ledger.sql"), fMig("20261225090300_care_accolades.sql"), UP]) runFile(f);
  }, 60_000);
  afterAll(() => {
    if (!dir) return;
    spawnSync(bin("pg_ctl"), ["-D", path.join(dir, "data"), "-m", "immediate", "stop"]);
    rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(reset);

  it("sums care_balance past 1,000 rows and refuses another account", () => {
    const seed = (pfx: string, kind: string, d: number, dt: string, st: string, n: number) => sql(
      `insert into care_points_ledger (user_id,event_key,rule_version,kind,delta,local_date,zone,status)
       select '${A}','${pfx}:'||g,'v1','${kind}',${d},date '${dt}','UTC','${st}' from generate_series(1,${n}) g`);
    seed("seed", "day_recorded", 2, "2026-01-01", "settled", 1001); seed("pend", "water_goal", 1, "2026-01-02", "pending", 3);
    expect([json(`select care_balance('${A}')`), json(`select care_balance('${B}')`)])
      .toEqual([{ balance: 2002, pending: 3 }, { balance: 0, pending: 0 }]);
    const res = psql(["-c", `select set_config('request.jwt.claim.sub','${B}',false); select care_balance('${A}')`]);
    expect([res.status !== 0, res.stderr.includes("forbidden")]).toEqual([true, true]);
  });

  it("syncs one day ahead/behind, drops vanished evidence, and clamps further dates", () => {
    sql(twoMeals(1));
    expect([json(syncPts(1)), dayRec()]).toEqual([expect.objectContaining({ balance: 0, pending: 2 }), "1:pending"]);
    r(() => {
      sql(twoMeals(-1));
      expect([json(syncPts(-1)), dayRec()]).toEqual([expect.objectContaining({ balance: 0, pending: 2 }), "-1:pending"]);
      expect([json(syncPts(0)), dayRec()]).toEqual([expect.objectContaining({ balance: 2, pending: 0 }), "-1:settled"]);
    });
    r(() => {
      sql(twoMeals(-1)); json(syncPts(-1)); sql(`update log_entries set deleted_at = now() where user_id = '${A}'`);
      expect([json(syncPts(0)), dayRec()]).toEqual([expect.objectContaining({ balance: 0, pending: 0 }), ""]);
    });
    r(() => {
      sql(twoMeals(0)); sql(twoMeals(5));
      expect([json(syncPts(5)), json(syncPts(-5)), dayRec()])
        .toEqual([expect.objectContaining({ pending: 2 }), expect.objectContaining({ pending: 2 }), "0:pending"]);
    });
  });

  it("grants full-week and welcome-back only for valid closed weeks and non-null phone days", () => {
    seedWeek(A, PREV);
    expect(syncAcc(A, TODAY)).toContain("full-week");
    expect(sql(`select (evidence->>'week')::date=${PREV} from care_accolades where user_id='${A}' and key='full-week'`)).toBe("t");
    r(() => {
      seedWeek(A, PREV, 5);
      expect(syncAcc(A, TODAY)).not.toContain("full-week");
      for (const [q, want] of [
        ["select _care_accolade_day(date '2026-10-18', date '2026-10-17')", "2026-10-17"],
        ["select _care_full_week_mondays(_care_accolade_day(date '2026-10-18', date '2026-10-17'))", "{2026-10-05}"],
        ["select _care_full_week_mondays(_care_accolade_day(date '2026-10-18', date '2026-10-18'))", "{2026-10-05,2026-10-12}"],
        ["select _care_accolade_day(date '2026-10-16', date '2026-10-17')", "2026-10-16"],
        ["select _care_accolade_day(date '2026-10-20', date '2026-10-17')", "2026-10-17"],
      ]) expect(sql(q)).toBe(want);
    });
    r(() => {
      seedWeek(A, `${TODAY} - extract(isodow from ${TODAY})::int + 1`);
      expect(syncAcc(A, `${TODAY}+1`).includes("full-week")).toBe(sql(`select extract(isodow from ${TODAY})::int=7`) === "t");
    });
    r(() => {
      for (const u of [A, B]) seedWeek(u, PREV);
      expect([syncAcc(A, "null").includes("full-week"), syncAcc(B, TODAY).includes("full-week")]).toEqual([false, true]);
    });
    r(() => {
      const m1 = (u: string) => `insert into log_entries (user_id,local_date,slot) values ('${u}',${TODAY},'m1'),('${u}',${TODAY}-40,'m1')`;
      for (const u of [A, B]) sql(m1(u));
      expect([syncAcc(A, "null").includes("welcome-back"), syncAcc(B, TODAY).includes("welcome-back")]).toEqual([false, true]);
    });
  });

  it("down restores old bodies and up applies again", () => {
    runFile(DOWN);
    expect(psql(["-c", syncPts(1)]).stderr).toContain("future_date");
    const cnt = "select count(*) from pg_proc where proname in ('care_balance','_care_accolade_day','_care_full_week_mondays')";
    expect(sql(cnt)).toBe("0");
    runFile(UP);
    expect(json(syncPts(1))).toHaveProperty("balance");
  });

  describe(AWARDS, () => {
    const SESSION = "11111111-0000-4000-8000-000000000001", WATCH = "22222222-0000-4000-8000-000000000002";
    type Row = { start: string; min?: number; tz?: string; modality?: string; id?: string; session?: string; watch?: boolean; vendor?: string; notes?: string; gone?: boolean };
    const q = (v?: string) => (v === undefined ? "null" : `'${v}'`);
    const trained = (...rows: Row[]) => rows.forEach((w) => sql(`insert into health_workouts
      (id,user_id,source_id,request_id,vendor_workout_id,modality,start_time,end_time,tz,notes,deleted_at) values (${w.id ? q(w.id) : "gen_random_uuid()"},'${A}',
      ${w.watch ? "gen_random_uuid()" : "null"},${q(w.session && `training:${w.session}`)},${q(w.vendor)},'${w.modality ?? "strength"}',timestamptz '${w.start}',
      timestamptz '${w.start}' + interval '${w.min ?? 60} minutes',${q(w.tz ?? "UTC")},${q(w.notes)},${w.gone ? "now()" : "null"})`));
    const link = (status: string) => sql(`insert into training_import_links values ('${A}','${SESSION}','${WATCH}','${status}')`);
    const day = (key: string) => sql(`select evidence->>'day' from care_accolades where user_id='${A}' and key='${key}'`);
    const clear = () => { reset(); sql("truncate health_workouts, training_import_links, plan_days"); };
    const fresh = (fn: () => void) => { clear(); fn(); };
    beforeAll(() => runFile(A_UP));
    beforeEach(clear);

    it("gives the two workout awards once, by the days of the person, for workouts that are over", () => {
      // One day in UTC and two where the person was, then the other way round.
      trained({ start: "2026-03-03T06:00Z", tz: "America/Denver" }, { start: "2026-03-03T20:00Z", tz: "America/Denver" });
      expect([syncAcc(A, TODAY), day("workout-pair"), syncAcc(A, TODAY), syncAcc(B, TODAY)]).toEqual([["workout-pair"], "2026-03-03", [], []]);
      fresh(() => {
        trained({ start: "2026-03-03T20:00Z", tz: "America/Denver" }, { start: "2026-03-04T02:00Z", tz: "America/Denver" });
        expect(syncAcc(A, TODAY)).toEqual([]);
      });
      fresh(() => {
        trained({ start: "2026-03-03T10:00Z" }, { start: "2026-03-04T10:00Z", gone: true }, { start: "2026-03-05T10:00Z", tz: "Not/A_Zone" });
        sql(`insert into health_workouts (user_id,modality,start_time,end_time) select '${A}','strength',now()+g*interval '1 day',
          now()+g*interval '1 day'+interval '1 hour' from generate_series(0,12) g`);
        expect(syncAcc(A, TODAY)).toEqual([]);
      });
      fresh(() => {
        for (let d = 1; d <= 17; d += 2) trained({ start: `2026-03-${String(d).padStart(2, "0")}T10:00Z` });
        trained({ start: "2026-03-17T18:00Z" });
        expect(syncAcc(A, TODAY)).toEqual([]);
        trained({ start: "2026-03-20T10:00Z" }, { start: "2026-03-22T10:00Z" });
        expect([syncAcc(A, TODAY), day("workout-10")]).toEqual([["workout-10"], "2026-03-20"]);
      });
    });

    it("counts a session and the watch's record of it once, also across midnight, unless the person told them apart", () => {
      const pair = (over: Row = { start: "" }) => trained({ start: "2026-03-03T23:50Z", session: SESSION },
        { ...over, start: "2026-03-04T00:05Z", id: WATCH, watch: true });
      pair(); expect(syncAcc(A, TODAY)).toEqual([]);
      link("unlinked"); expect(syncAcc(A, TODAY)).toEqual(["workout-pair"]);
      fresh(() => { pair({ start: "", modality: "other" }); link("linked"); expect(syncAcc(A, TODAY)).toEqual([]); });
      // The person took the watch's record out: the session stands for itself again.
      fresh(() => {
        pair({ start: "", gone: true }); link("linked"); trained({ start: "2026-03-02T10:00Z" });
        expect([syncAcc(A, TODAY), day("workout-pair")]).toEqual([["workout-pair"], "2026-03-03"]);
      });
    });

    it("counts a workout once that a phone sent again from another zone, on its first day, and a link to one row is a link to both", () => {
      const sent = (tz: string): Row => ({ start: "2026-03-04T05:30Z", tz, watch: true, vendor: "HK-1" });
      trained(sent("America/Denver"), sent("America/New_York"));
      expect(syncAcc(A, TODAY)).toEqual([]);
      trained({ start: "2026-03-02T10:00Z" });
      expect([syncAcc(A, TODAY), day("workout-pair")]).toEqual([["workout-pair"], "2026-03-03"]);
      for (const notes of [undefined, "Easy"]) fresh(() => {
        const watch: Row = { start: "2026-03-04T00:05Z", watch: true, vendor: "HK-2" };
        trained({ start: "2026-03-03T23:50Z", session: SESSION }, { ...watch, id: WATCH }, { ...watch, notes });
        expect(syncAcc(A, TODAY)).not.toContain("workout-pair");
        link("unlinked"); expect(syncAcc(A, TODAY)).toContain("workout-pair");
      });
    });

    it("gives the note award for a note on a planned meal, a logged meal or a workout, never for an empty or removed one", () => {
      sql(`insert into plan_days (user_id,local_date,slot_notes) values ('${A}',${TODAY},'{"m1":" "}')`);
      sql(`insert into log_entries (user_id,local_date,slot,note,deleted_at) values ('${A}',${TODAY},'m1','Too salty',now())`);
      trained({ start: "2026-03-03T10:00Z", notes: "Slept badly", gone: true }, { start: "2026-03-03T10:00Z", notes: " " });
      expect(syncAcc(A, TODAY)).toEqual([]);
      for (const add of [
        `insert into plan_days (user_id,local_date,slot_notes) values ('${A}',${TODAY},'{"m1":"Less rice"}')`,
        `insert into log_entries (user_id,local_date,slot,note) values ('${A}',${TODAY},'m1','Too salty')`,
        `insert into health_workouts (user_id,modality,start_time,end_time,notes) values ('${A}','other',now()-interval '1 hour',now(),'Easy')`,
      ]) fresh(() => { sql(add); expect(syncAcc(A, TODAY)).toContain("first-note"); expect(syncAcc(A, TODAY)).toEqual([]); });
    });

    it("goes down with what was given, and up again", () => {
      trained({ start: "2026-03-03T10:00Z" }, { start: "2026-03-04T10:00Z" }); syncAcc(A, TODAY);
      const windows = () => sql("select count(*) from care_accolade_defs where evidence_window like 'not computed%'");
      expect(windows()).toBe("1");
      runFile(A_DOWN);
      expect([windows(), sql("select count(*) from pg_proc where proname = '_care_workout_days'"), day("workout-pair"), syncAcc(A, TODAY)])
        .toEqual(["4", "0", "2026-03-04", []]);
      runFile(A_UP); expect(syncAcc(A, TODAY)).toEqual([]);
    });
  });
});
