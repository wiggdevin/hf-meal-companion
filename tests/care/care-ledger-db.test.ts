import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const NAME = "20270104090000_care_ledger_fixes";
const MIG = path.join(process.cwd(), "supabase/migrations"), fMig = (n: string) => path.join(MIG, n);
const UP = fMig(`${NAME}.sql`), DOWN = fMig(`down/${NAME}.down.sql`);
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
      expect(read(fMig(f)), f).not.toMatch(/function (public\.)?(care_points_sync|care_accolades_sync|care_balance)\b/);
    }
    const up = read(UP);
    expect(up).not.toContain("raise exception 'future_date'");
    for (const s of ["set local lock_timeout = '3s';",
      "revoke all on function public.care_balance(uuid) from public, anon, authenticated;",
      "grant execute on function public.care_balance(uuid) to authenticated, service_role;"]) expect(up).toContain(s);
    expect(read(DOWN)).toContain("drop function if exists public.care_balance(uuid);");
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
create table log_entries (user_id uuid not null, local_date date not null, slot text not null, deleted_at timestamptz);
create table plan_days (user_id uuid not null, local_date date not null, day_complete_at timestamptz, day_type_override text);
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
});
