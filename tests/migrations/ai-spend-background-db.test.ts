/** OD01: 20270103090000 `ai_spend_background_split` (local-only; text half always runs). */
import "../tenancy/local-only";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HAS_BRANCH, HAS_DB, ensureUser, runSql, type TestUser } from "../helpers/supabase";
import { migPair, sqlCode } from "./_sql-read";
import { SPEND_T, dropSpend, expectCap, expectRoundTrip, expectTimeouts, fnBody, hasAll, reserveBasic,
  reserveSplit as rs, resetSpend, settleSpend } from "./_mig-a-helpers";

const [UP, DOWN] = migPair("20270103090000_ai_spend_background_split.sql");
const SPLIT = "ai_spend_reserve_split(uuid, numeric, numeric, numeric, integer,\n  boolean, numeric, numeric)";
const BG_DEL = `delete from ${SPEND_T} where background;`;
describe("20270103090000 ai_spend_background_split (text)", () => {
  it("is live-safe, service_role only, keeps legacy entry point, and checks in one statement", () => {
    expectTimeouts([UP, DOWN]);
    const c = sqlCode(UP);
    hasAll(c, [`revoke all on function public.${SPLIT} from public, anon, authenticated;`,
      `grant execute on function public.${SPLIT} to service_role;`]);
    expect(c).toMatch(/add column background boolean not null default false;/);
    expect(c).toMatch(/p_global_cap_usd, p_ttl_seconds, false, 0, 0\);/);
    const body = fnBody(UP, "ai_spend_reserve_split"); expect(body).toContain("_ai_spend_lock_day(p_user_id, v_day, true)");
    const stmt = body.slice(body.indexOf("select u.spent_usd,")).split(";")[0];
    expect(stmt).toMatch(/r\.background and r\.day = v_day and r\.user_id = p_user_id/);
    expect(stmt).toMatch(/r\.background and r\.day = v_day\)/); expect(UP).toMatch(/APPLY TO PRODUCTION BEFORE THE CODE MERGES/);
  });
});
describe.skipIf(!HAS_DB || !HAS_BRANCH)("20270103090000 ai_spend_background_split (database)", () => {
  let [a, b] = [] as TestUser[]; const rst = () => resetSpend([a.id, b.id], BG_DEL);
  const deny = (reason: string) => ({ allowed: false, reason });
  beforeAll(async () => { [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]); });
  beforeEach(rst); afterAll(() => dropSpend([a.id, b.id], BG_DEL));
  it("isolates background reserve from interactive turns, enforces global cap, overrun, 5-arg RPC & round-trip", async () => {
    expectCap(await Promise.all(Array.from({ length: 20 }, () => rs(a.id, 0.1, true))), 10, "background_user_cap");
    expectCap(await Promise.all(Array.from({ length: 12 }, () => rs(a.id, 0.1, false))), 10, "user_cap");
    rst(); const o = { backgroundCap: 0.8 };
    expect((await rs(a.id, 0.5, true, o)).allowed).toBe(true);
    expect(await rs(b.id, 0.4, true, o)).toMatchObject(deny("background_cap"));
    expect((await rs(b.id, 0.4, false, o)).allowed).toBe(true);
    await settleSpend(runSql(`select id from ${SPEND_T} where background and user_id='${a.id}'`), 0.1);
    expect((await rs(b.id, 0.4, true, o)).allowed).toBe(true);
    rst(); expect(await rs(a.id, 0, true, { reserveUsd: 2 })).toMatchObject(deny("background_user_cap"));
    expect((await rs(a.id, 0.1, false, { reserveUsd: 2 })).allowed).toBe(true);
    rst(); await settleSpend((await rs(a.id, 0.2, true)).reservation_id!, 0.9);
    expect(await rs(a.id, 0.2, true)).toMatchObject(deny("background_user_cap"));
    rst(); expect((await reserveBasic(a.id, 0.1, 2, 1000)).allowed).toBe(true);
    expect(runSql(`select bool_or(background) from ${SPEND_T} where user_id='${a.id}'`)).toBe("f");
    expectRoundTrip(DOWN, UP,
      "to_regprocedure('public.ai_spend_reserve_split(uuid,numeric,numeric,numeric,integer,boolean,numeric,numeric)')");
  });
});
