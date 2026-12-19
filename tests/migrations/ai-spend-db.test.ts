/** Scale S2: 20261218090100 `ai_spend_reservations` (local-only; text half always runs). */
import "../tenancy/local-only";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HAS_BRANCH, HAS_DB, anonClient, ensureUser, runSql, type TestUser } from "../helpers/supabase";
import { migPair, readMig, sqlCode } from "./_sql-read";
import { SPEND_GD as GD, SPEND_T as T, SPEND_UD as UD, dropSpend, expectCap, expectRoundTrip, expectTimeouts, expireHold,
  fnBody, hasAll, privSql, reserveBasic as resv, resetSpend, rpcOk, settleSpend as settle, sqlNum, sweepSpend, userSpent,
  type SpendReserve } from "./_mig-a-helpers";

const [UP, DOWN] = migPair("20261218090100_ai_spend_reservations.sql"); const INDEXES = readMig("20261218090200_user_id_fk_indexes.sql");
const FK = ["api_tokens", "client_timings", "favorites_meals", "ingest_events", "job_runs",
  "media_objects", "oauth_states", "recipes", "target_profiles"];
const FNS = ["ai_spend_reserve(uuid,numeric,numeric,numeric,integer)", "ai_spend_settle(uuid,numeric)", "ai_spend_sweep(integer)"];
const C = "public.ai_calls";
describe("20261218090100 ai_spend_reservations + 20270104140000 seed (text)", () => {
  it("is live-safe, service_role only, locks global before user, indexes 9 FKs, and seeds unreserved only", () => {
    expectTimeouts([UP, DOWN, INDEXES]); const c = sqlCode(UP);
    hasAll(c, ["ai_spend_reserve(uuid, numeric, numeric, numeric, integer)",
      "ai_spend_settle(uuid, numeric)", "ai_spend_sweep(integer)"].map((f) => `revoke all on function public.${f}`));
    expect(c).toMatch(/from public, anon, authenticated;/);
    const lock = fnBody(UP, "_ai_spend_lock_day");
    expect(lock.indexOf("_ai_spend_shard(p_user_id) for update") > -1
      && lock.indexOf("ai_spend_global_days") < lock.indexOf("ai_spend_user_days")).toBe(true);
    for (const fn of ["ai_spend_reserve", "ai_spend_settle", "ai_spend_sweep"]) {
      expect(c.slice(c.indexOf(`create function public.${fn}`))).toContain("_ai_spend_lock_day(");
    }
    const rb = fnBody(UP, "ai_spend_reserve"); expect(rb).not.toMatch(/ai_spend_sweep/);
    expect(UP).toContain("a cap can be exceeded by at most one call's overrun beyond its estimate");
    const stmt = rb.slice(rb.indexOf("select u.spent_usd,")).split(";")[0];
    expect(stmt).toMatch(/ai_spend_global_days/); expect(stmt).toMatch(/r\.day = v_day and r\.settled_at is null/);
    expect(rb.match(/from public\.ai_spend_global_days/g)).toHaveLength(2);
    hasAll(sqlCode(INDEXES), FK.map((t) => `create index if not exists ${t}_user_id on public.${t} (user_id);`));
    expect(INDEXES).toMatch(/not CONCURRENTLY/i);
    const [SEED, SEED_DOWN] = migPair("20270104140000_ai_spend_seed_unreserved.sql"); expectTimeouts([SEED, SEED_DOWN]);
    expect(sqlCode(SEED).match(/c\.spend_reservation_id is null/g)).toHaveLength(2);
    expect(sqlCode(SEED)).toContain("create or replace function public._ai_spend_lock_day");
    expect(sqlCode(SEED_DOWN)).not.toContain("spend_reservation_id");
  });
});
describe.skipIf(!HAS_DB || !HAS_BRANCH)("20261218090100 ai_spend_reservations (database)", () => {
  let [a, b] = [] as TestUser[];
  const Q = runSql; const extra = () => `delete from ${C} where user_id in ('${a.id}','${b.id}') and purpose='spend-db-test';`;
  const rst = () => resetSpend([a.id, b.id], extra());
  const [ra, rb] = [(amt: number, u = 1, g = 1000) => resv(a.id, amt, u, g), (amt: number, u = 1000, g = 1) => resv(b.id, amt, u, g)];
  const call = (u: string, cost: number, rid: string | null) => Q(`insert into ${C} (user_id,purpose,provider,model_id,` +
    `sdk_version,cost_estimate,spend_reservation_id) values ('${u}','spend-db-test','test','m','1',${cost},'${rid}')`);
  const par = (n: number, fn: (i: number) => Promise<SpendReserve>) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
  const close = (v: number, w: number) => expect(v).toBeCloseTo(w, 6);
  beforeAll(async () => { [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]); });
  beforeEach(rst); afterAll(() => dropSpend([a.id, b.id], extra()));
  it("enforces caps, settle diff/overrun, abandoned holds, sweep, shard race, and history pruning", async () => {
    expectCap(await par(30, () => ra(0.1)), 10, "user_cap");
    rst(); const res = await par(40, (i) => resv(i % 2 ? a.id : b.id, 0.1, 1000, 1));
    const shards = sqlNum(`select count(distinct public._ai_spend_shard(u)) from unnest(array['${a.id}'::uuid,'${b.id}'::uuid]) u`);
    const ok = res.filter((r) => r.allowed).length;
    expect(ok >= 10 && ok <= 10 + (shards - 1) && res.filter((r) => !r.allowed).every((r) => r.reason === "global_cap")).toBe(true);
    rst(); const held = await ra(0.8);
    expect([held.allowed, (await ra(0.3)).allowed]).toEqual([true, false]);
    expect([await settle(held.reservation_id!, 0.2), await settle(held.reservation_id!, 0.9)]).toEqual([true, false]);
    const after = await ra(0.3); expect([after.allowed, userSpent(a.id)]).toEqual([true, 0.2]);
    close(Number(after.user_committed_usd), 0.5);
    rst(); expect(await settle((await ra(0.5)).reservation_id!, 1.2)).toBe(true); close(userSpent(a.id), 1.2);
    expect([(await ra(0)).reason, (await ra(0.01)).reason]).toEqual(["user_cap", "user_cap"]);
    rst(); const holds = [await ra(0.5), await ra(0.5)];
    expect((await ra(0.1)).reason).toBe("user_cap");
    for (const h of holds) { call(a.id, 0.05, h.reservation_id); expireHold(h.reservation_id); }
    expect((await ra(0.1)).allowed).toBe(true); close(userSpent(a.id), 0.1);
    const ids = holds.map((h) => `'${h.reservation_id}'`).join(",");
    expect(Q(`select string_agg(distinct settled_by,',') from ${T} where id in (${ids})`)).toBe("reconcile");
    rst(); expireHold((await ra(0.9)).reservation_id);
    expect((await ra(0.5)).reason).toBe("user_cap"); close(userSpent(a.id), 0.9);
    rst(); const bh = await par(3, () => rb(0.3));
    expect([bh.every((h) => h.allowed), (await ra(0.2, 1000, 1)).reason]).toEqual([true, "global_cap"]);
    for (const h of bh) { call(b.id, 0.01, h.reservation_id); expireHold(h.reservation_id); }
    expect((await ra(0.2, 1000, 1)).reason).toBe("global_cap");
    expect(sqlNum("select public.ai_spend_expired_count()")).toBeGreaterThanOrEqual(3); await sweepSpend();
    expect([sqlNum("select public.ai_spend_expired_count()"), (await ra(0.2, 1000, 1)).allowed]).toEqual([0, true]);
    rst(); const pieces = await par(10, () => rb(0.1)); expect(pieces.every((p) => p.allowed)).toBe(true);
    const race = await Promise.all([...pieces.map((p) => settle(p.reservation_id!, 0.1).then(() => null)),
      ...Array.from({ length: 60 }, () => ra(0.001, 1000, 1))]);
    expect(race.filter((r) => r !== null && r.allowed)).toEqual([]);
    const old = "2020-02-02"; const cnt = () => [T, UD, GD].map((t) => Q(`select count(*) from ${t} where day='${old}'`));
    const purge = () => Q(`delete from ${T} where day='${old}'; delete from ${UD} where day='${old}'; ` +
      `delete from ${GD} where day='${old}'; delete from ${C} where purpose='spend-db-old'`);
    purge();
    Q(`insert into ${GD} (day,shard,spent_usd) select '${old}',g,0 from generate_series(0,15) g; insert into ${UD} ` +
      `(user_id,day,spent_usd) values ('${a.id}','${old}',0); insert into ${T} (id,user_id,day,amount_usd,created_at,expires_at) ` +
      `values ('00000000-0000-4000-8000-000000000001','${a.id}','${old}',0.4,now()-interval '1 hour',now()-interval '30 minutes')`);
    await sweepSpend();
    expect([Q(`select settled_by || ':' || actual_usd from ${T} where day='${old}'`),
      Q(`select spent_usd from ${UD} where day='${old}' and user_id='${a.id}'`)]).toEqual(["reconcile:0.4", "0.4"]);
    Q(`update ${T} set created_at='${old}T10:00:00Z' where day='${old}'`); await sweepSpend(); expect(cnt()).toEqual(["0", "0", "0"]);
    Q(`insert into ${C} (user_id,purpose,provider,model_id,sdk_version,cost_estimate,created_at) values ` +
      `('${a.id}','spend-db-old','test','m','1',5,'${old}T09:00:00Z'); insert into ${T} (user_id,day,amount_usd,created_at,` +
      `expires_at) values ('${a.id}','${old}',0.4,now()-interval '1 hour',now()-interval '30 minutes')`);
    await sweepSpend();
    expect([Q(`select settled_by from ${T} where day='${old}'`), ...cnt().slice(1)]).toEqual(["reconcile", "0", "0"]); purge();
  });
  it.each([["with ledger row", 0.3, 0.3, null], ["without ledger row, late settle adjusts", null, 0.9, 0.25],
    ["settle before sweep leaves it alone", "pre", 0.4, null]] as const)("sweep reconciliation: %s", async (_, m, exp, late) => {
    const h = await ra(0.9); if (m === 0.3) call(a.id, 0.3, h.reservation_id);
    if (m === "pre") expect(await settle(h.reservation_id!, 0.4)).toBe(true);
    expireHold(h.reservation_id); await sweepSpend(); close(userSpent(a.id), exp);
    if (m === 0.3) expect((await ra(0.6)).allowed).toBe(true);
    if (late !== null) {
      expect([await settle(h.reservation_id!, late), await settle(h.reservation_id!, 0.8)]).toEqual([true, false]);
      await sweepSpend(); close(userSpent(a.id), late);
    }
  });
  it("benchmark: 100 parallel reserve + settle pairs (p50/p95/max logged)", async () => {
    const tm = async (fn: () => Promise<unknown>) => { const t0 = performance.now(); await fn(); return performance.now() - t0; };
    const pair = (i: number) => tm(async () => settle((await resv(i % 2 ? a.id : b.id, 0.001, 1000, 1000)).reservation_id!, 0.0005));
    const hit = () => rpcOk("rate_limit_hit", { p_key: `bench:${crypto.randomUUID()}`, p_limit: 5, p_window_seconds: 60 });
    const stats = (xs: number[]) => {
      const s = [...xs].sort((x, y) => x - y); const at = (q: number) => Math.round(s[Math.min(s.length - 1, Math.floor(q * s.length))]);
      return { p50: at(0.5), p95: at(0.95), max: Math.round(s.at(-1) ?? 0) };
    };
    await Promise.all(Array.from({ length: 10 }, (_, i) => pair(i)));
    const spend = stats(await Promise.all(Array.from({ length: 100 }, (_, i) => pair(i))));
    const base = stats(await Promise.all(Array.from({ length: 100 }, () => tm(async () => { await hit(); await hit(); }))));
    console.log("ai_spend reserve+settle x100 parallel (ms)", spend, "| two uncontended rate_limit_hit calls x100 parallel (ms)", base);
    close(userSpent(a.id) + userSpent(b.id), 0.0005 * 110);
  });
  it("seeds unreserved ai_calls, blocks client roles, sweeps old rows, round-trips, and indexes 9 FKs", async () => {
    Q(`delete from ${UD} where user_id='${b.id}'; delete from ${C} where user_id='${b.id}'; insert into ${C} ` +
      `(user_id,purpose,provider,model_id,sdk_version,cost_estimate) values ('${b.id}','spend-db-test','test','m','1',0.95)`);
    const r = await rb(0.1, 1, 1000); expect(r).toMatchObject({ allowed: false, reason: "user_cap" });
    close(Number(r.user_committed_usd), 0.95); expect((await ra(0.01, 0, 1000)).reason).toBe("user_cap");
    const d = "2020-01-02"; const ds = `day='${d}'`;
    Q(`delete from ${UD} where user_id='${b.id}' and ${ds}; delete from ${GD} where ${ds}; delete from ${C} where user_id='${b.id}'; ` +
      `insert into ${C} (user_id,purpose,provider,model_id,sdk_version,cost_estimate,created_at,spend_reservation_id) values ` +
      `('${b.id}','spend-db-test','test','m','1',0.40,'${d} 00:05:00+00',gen_random_uuid()),` +
      `('${b.id}','spend-db-test','test','m','1',0.10,'${d} 00:06:00+00',null)`);
    close(sqlNum(`select user_spent from public._ai_spend_lock_day('${b.id}',date '${d}',true)`), 0.1);
    close(sqlNum(`select sum(spent_usd) from ${GD} where ${ds}`), 0.1);
    Q(`delete from ${C} where user_id='${b.id}' and purpose='spend-db-test'; delete from ${UD} where user_id='${b.id}' and ${ds}; ` +
      `delete from ${GD} where ${ds}`);
    expect((await anonClient().rpc("ai_spend_reserve", { p_user_id: a.id, p_amount_usd: 0, p_user_cap_usd: 1,
      p_global_cap_usd: 1, p_ttl_seconds: 300 })).error).not.toBeNull();
    const tbls = ["ai_spend_reservations", "ai_spend_user_days", "ai_spend_global_days"];
    for (const role of ["anon", "authenticated"]) {
      const checks = [...FNS.map((f) => `(${privSql(role, f, "execute")})`),
        ...tbls.map((t) => `(${privSql(role, t, "select", "table")})`)];
      expect(Q(`select bool_or(x) from (values ${checks.join(",")}) v(x)`)).toBe("f");
    }
    Q(`insert into ${T} (user_id,day,amount_usd,created_at,expires_at,settled_at,actual_usd,settled_by) values ` +
      `('${a.id}','2020-01-01',0.1,now()-interval '3 days',now()-interval '3 days',now()-interval '3 days',0.1,'client')`);
    expect([Number(await sweepSpend(5000)) >= 1, Q(`select count(*) from ${T} where day='2020-01-01'`)]).toEqual([true, "0"]);
    expectRoundTrip(DOWN, UP, `to_regclass('${T}')`);
    expect(Q(`select string_agg(t,',') from unnest(array[${FK.map((t) => `'${t}'`).join(",")}]) t where not exists (` +
      "select 1 from pg_index i join pg_class c on c.oid=i.indrelid join pg_attribute att on att.attrelid=c.oid " +
      "and att.attnum=i.indkey[0] where c.relname=t and c.relnamespace='public'::regnamespace and att.attname='user_id')")).toBe("");
  });
});
