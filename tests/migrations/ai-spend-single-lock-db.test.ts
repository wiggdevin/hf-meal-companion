/** W043: 20270109090100 `ai_spend_single_lock` (local-only; text half always runs). */
import "../tenancy/local-only";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HAS_BRANCH, HAS_DB, adminClient, ensureUser, runSql, type TestUser } from "../helpers/supabase";
import { migPair, sqlCode } from "./_sql-read";
import { SPEND_GD as GD, SPEND_T as T, SPEND_UD as UD, TODAY_UTC, dropSpend, expectCap, expectTimeouts, fnBody,
  hasAll, privSql, reserveSplit, resetSpend, settleSpend, sqlNum, sweepSpend, type SpendReserve, type SplitOpts } from "./_mig-a-helpers";

const [UP, DOWN] = migPair("20270109090100_ai_spend_single_lock.sql");
const SIGS = ["ai_spend_reserve_split(uuid, numeric, numeric, numeric, integer, boolean, numeric, numeric)",
  "ai_spend_reserve(uuid, numeric, numeric, numeric, integer)", "ai_spend_settle(uuid, numeric)",
  "ai_spend_sweep(integer)", "ai_spend_expired_count()", "delete_account(uuid)"];
const r = (u: string, amt: number, bg = false, o: SplitOpts = {}) => reserveSplit(u, amt, bg, { globalCap: 1, ...o });
const deny = (reason: string) => ({ allowed: false, reason });
describe("20270109090100 ai_spend_single_lock (text)", () => {
  it("is live-safe, body-only, lock-first, single-clock, no-expiry totals, service_role only, reversible", () => {
    expectTimeouts([UP, DOWN]); const [c, d] = [sqlCode(UP), sqlCode(DOWN)];
    for (const cf of [c, d]) expect(cf).not.toMatch(/create table|alter table/i);
    hasAll(c, ["ai_spend_reserve_split(", "ai_spend_settle(uuid, numeric)", "delete_account(uuid)"]
      .map((s) => `to_regprocedure('public.${s}`));
    expect(c.indexOf("to_regprocedure")).toBeLessThan(c.indexOf("create function public._ai_spend_lock()"));
    for (const fn of ["ai_spend_reserve_split", "ai_spend_settle", "ai_spend_sweep", "delete_account"]) {
      const [b, lock] = [fnBody(UP, fn), fnBody(UP, fn).indexOf("public._ai_spend_lock()")]; expect(lock).toBeGreaterThan(-1);
      for (const later of ["_ai_spend_lock_day(", "for update", "from public.ai_spend_", "update public.", "delete from",
        "insert into", "_ai_spend_reconcile(", "clock_timestamp()", "auth.users"]) {
        const at = b.indexOf(later); if (at !== -1) expect(lock, `${fn}: lock before ${later}`).toBeLessThan(at);
      }
    }
    for (const fn of ["ai_spend_reserve_split", "ai_spend_settle", "ai_spend_sweep"]) {
      const b = fnBody(UP, fn); expect([b.match(/clock_timestamp\(\)/g)?.length, /\bnow\(\)/.test(b)], fn).toEqual([1, false]);
    }
    expect(c).not.toMatch(/expires_at\s*>\s*(now\(\)|clock_timestamp\(\)|v_now)|expires_at\s*<\s/);
    for (const [fn, s] of [["ai_spend_reserve_split", "r.expires_at <= v_now"], ["ai_spend_sweep", "x.expires_at <= v_now"],
      ["_ai_spend_reconcile", "r.expires_at <= p_now"], ["ai_spend_expired_count", "expires_at <= clock_timestamp()"],
      ["ai_spend_reserve_split", "v_now + make_interval(secs => p_ttl_seconds)"]] as const) expect(fnBody(UP, fn)).toContain(s);
    const rs = fnBody(UP, "ai_spend_reserve_split");
    expect(rs.slice(rs.indexOf("select u.spent_usd,")).split(";")[0]).not.toMatch(/expires_at/);
    for (const cf of [c, d]) { const last = cf.lastIndexOf("create ");
      for (const nm of SIGS.map((s) => s.split("(")[0])) { const rev = cf.indexOf(`revoke all on function public.${nm}(`);
        expect(rev > last && cf.indexOf(`grant execute on function public.${nm}(`, rev) > rev, nm).toBe(true); }
      expect(cf).toMatch(/from public, anon, authenticated;/); expect(cf).not.toMatch(/grant execute[^;]*to (public|anon|authenticated)/); }
    hasAll(d, ["create or replace function public._ai_spend_reconcile(p_reservation_id uuid)",
      "pg_try_advisory_xact_lock(hashtext('public.ai_spend_sweep'))", "create or replace function public.delete_account(p_user_id uuid)",
      "drop function public._ai_spend_reconcile(uuid, timestamptz);", "drop function public._ai_spend_lock();"]);
    expect(d).not.toMatch(/perform public\._ai_spend_lock\(\)/);
  });
});
describe.skipIf(!HAS_DB || !HAS_BRANCH)("20270109090100 ai_spend_single_lock (database)", () => {
  let [a, b] = [] as TestUser[];
  const [Q, bg, reset] = [runSql, { globalCap: 1000, backgroundCap: 0.8 }, () => resetSpend([a.id, b.id], "*")];
  beforeAll(async () => { [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]); });
  beforeEach(reset); afterAll(() => dropSpend([a.id, b.id], "*"));
  it("enforces grants, expired/settled holds, reserve isolation, TTL, and down/up grant restoration", async () => {
    for (const sig of [...SIGS, "_ai_spend_lock()", "_ai_spend_reconcile(uuid, timestamptz)"]) {
      for (const role of ["anon", "authenticated"]) expect(Q(`select ${privSql(role, sig, "execute")}`), `${role} ${sig}`).toBe("f");
      expect(Q(`select ${privSql("service_role", sig, "execute")}`), sig).toBe(sig.startsWith("_ai_spend_") ? "f" : "t");
      const acl = `select count(*) from pg_proc p,aclexplode(p.proacl) x where p.oid='public.${sig}'::regprocedure and x.grantee=0`;
      expect(Q(acl), sig).toBe("0");
    }
    for (const [isBg, o, hold, over, reason, sw] of [[false, {}, 0.9, 0.5, "global_cap", true],
      [true, bg, 0.5, 0.4, "background_cap", false]] as const) {
      reset(); expect((await r(a.id, hold, isBg, o)).allowed).toBe(true);
      Q(`update ${T} set expires_at=now()-interval '1 minute' where user_id='${a.id}' and settled_at is null`);
      expect(await r(b.id, over, isBg, o)).toMatchObject(deny(reason));
      if (sw) { await sweepSpend(); expect(await r(b.id, over, isBg, o)).toMatchObject(deny(reason)); }
    }
    for (const [lbl, isBg, o, settled, over, reason, fits] of [["interactive", false, {}, 0.9, 0.5, "global_cap", 0.1],
      ["background", true, bg, 0.7, 0.2, "background_cap", 0.1]] as const) {
      reset(); await settleSpend((await r(a.id, 0.5, isBg, o)).reservation_id!, settled);
      Q(`update ${T} set expires_at=now()-interval '2 hours',created_at=now()-interval '3 hours',` +
        `settled_at=now()-interval '2 hours' where user_id='${a.id}' and settled_at is not null`);
      if (lbl === "interactive") {
        expect(Q(`select count(*) from ${T} where user_id='${a.id}' and settled_at is not null and expires_at<now()-interval '1 hour'`))
          .toBe("1");
      }
      expect([await r(b.id, over, isBg, o), (await r(b.id, fits, isBg, o)).allowed]).toMatchObject([deny(reason), true]);
    }
    reset(); expect((await r(a.id, 0.8, true, bg)).allowed).toBe(true);
    expect([await r(b.id, 0.1, true, bg), (await r(b.id, 0.1, false, bg)).allowed]).toMatchObject([deny("background_cap"), true]);
    reset(); const o = { globalCap: 1000, backgroundCap: 1000, userCap: 2, reserveUsd: 1.4 };
    expect((await r(a.id, 0.6, true, o)).allowed).toBe(true);
    expect(await r(a.id, 0.01, true, o)).toMatchObject(deny("background_user_cap"));
    expect([(await r(a.id, 1.4, false, o)).allowed, await r(a.id, 0.01, false, o)]).toMatchObject([true, deny("user_cap")]);
    reset();
    for (const ttl of [90, 300]) {
      const { data, error } = await adminClient().rpc("ai_spend_reserve_split", { p_user_id: a.id, p_amount_usd: 0.01,
        p_user_cap_usd: 2, p_global_cap_usd: 1000, p_ttl_seconds: ttl, p_background: ttl === 300,
        p_background_cap_usd: 1000, p_interactive_reserve_usd: 0 });
      expect(error).toBeNull(); const id = (data as SpendReserve[])[0].reservation_id;
      const s = sqlNum(`select extract(epoch from expires_at-created_at) from ${T} where id='${id}'`);
      expect(s >= ttl && s < ttl + 5).toBe(true);
    }
    const rt = Q(`begin; ${DOWN} select 't'; select 'down:' || ${privSql("anon", "ai_spend_settle(uuid, numeric)", "execute")} ` +
      `|| ${privSql("authenticated", "ai_spend_sweep(integer)", "execute")} ` +
      `|| ${privSql("service_role", SIGS[0], "execute")}; ${UP} select 't'; rollback;`);
    expect([rt.split("\n").filter((l) => l === "t").length, rt.includes("down:falsefalsetrue")]).toEqual([2, true]);
  });
  describe("cross-shard concurrency (ONE lock across every shard)", () => {
    const N = 24; let ids: string[] = []; const list = () => ids.map((i) => `'${i}'`).join(",");
    const makeUsers = () => {
      ids = Q(`insert into auth.users (id,aud,role,email) select gen_random_uuid(),'authenticated','authenticated',` +
        `'lock-' || g || '@meal-companion.test' from generate_series(1,${N}) g returning id`)
        .split("\n").filter((l) => /^[0-9a-f-]{36}$/.test(l)); expect(ids).toHaveLength(N);
    };
    const dropUsers = () => { if (!ids.length) return; Q(`delete from ${T} where user_id in (${list()}); ` +
      `delete from ${UD} where user_id in (${list()}); delete from auth.users where id in (${list()})`); ids = []; };
    beforeAll(() => { Q("delete from auth.users where email like 'lock-%@meal-companion.test'"); makeUsers(); }); afterAll(dropUsers);
    it("spans >=8 shards, holds caps, avoids deadlocks vs delete_account, and never loses spend on sweep", async () => {
      const sh = `select count(distinct public._ai_spend_shard(u)) from unnest(array[${ids.map((i) => `'${i}'::uuid`).join(",")}]) u`;
      expect(sqlNum(sh)).toBeGreaterThanOrEqual(8); const go = { globalCap: 1, userCap: 5 };
      expectCap(await Promise.all(ids.flatMap((id) => [r(id, 0.1, false, go), r(id, 0.1, false, go)])), 10, "global_cap");
      expect(sqlNum(`select coalesce(sum(amount_usd),0) from ${T} where day=${TODAY_UTC} and settled_at is null`)).toBeLessThanOrEqual(1);
      reset(); const bo = { globalCap: 1000, backgroundCap: 0.8, userCap: 5, reserveUsd: 0 };
      expectCap(await Promise.all(ids.flatMap((id) => [r(id, 0.1, true, bo), r(id, 0.1, true, bo)])), 8, "background_cap");
      expect((await r(ids[0], 0.1, false, bo)).allowed).toBe(true);
      const o = { globalCap: 1000, userCap: 5 };
      for (let round = 0; round < 4; round += 1) {
        reset(); const victim = ids[round];
        const holds = await Promise.all([0, 1, 2].map(() => r(victim, 0.01, false, o)));
        const res = await Promise.all([
          ...holds.map((h) => adminClient().rpc("ai_spend_settle", { p_reservation_id: h.reservation_id, p_actual_usd: 0.005 })),
          adminClient().rpc("delete_account", { p_user_id: victim }), ...ids.slice(10, 14).map((id) => r(id, 0.01, false, o))]);
        for (const x of res) expect((x as { error?: { message?: string; code?: string } | null }).error?.code).not.toBe("40P01");
        dropUsers(); makeUsers();
      }
      reset(); const held = await Promise.all(ids.map((id) => r(id, 0.1, false, o)));
      Q(`update ${T} set expires_at=now()-interval '1 minute' where user_id in (${list()}) and settled_at is null`);
      await Promise.all([sweepSpend(), ...ids.map((id) => r(id, 0.1, false, o))]);
      expect(held.every((h) => h.allowed)).toBe(true);
      expect(sqlNum(`select coalesce(sum(spent_usd),0) from ${GD} where day=${TODAY_UTC}`)).toBeCloseTo(0.1 * N, 6);
    });
  });
});
