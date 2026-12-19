/** Readiness audit A1: 20270108090000 `feedback` (service_role writes only; local-only). */
import "../tenancy/local-only";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HAS_BRANCH, HAS_DB, ensureUser, runSql, userClient, type TestUser } from "../helpers/supabase";
import { assertLocalTargets } from "../tenancy/target-guard";
import { migPair, sqlCode } from "./_sql-read";
import { hasAll } from "./_mig-a-helpers";

const [UP, DOWN] = migPair("20270108090000_feedback.sql").map(sqlCode);
describe("20270108090000 feedback (text)", () => {
  it("runs under a 3 s lock timeout, is service_role only, caps message at 2000, and down drops it", () => {
    for (const s of [UP, DOWN]) expect(s).toContain("set local lock_timeout = '3s';");
    hasAll(UP, ["alter table public.feedback enable row level security;",
      "revoke all on table public.feedback from public, anon, authenticated;", "check (char_length(message) between 1 and 2000)"]);
    expect(UP).not.toMatch(/create policy|grant[^;]*to (anon|authenticated)/);
    expect(UP).toMatch(
      /grant insert \(user_id, message, screen, app_build\), select, delete\s+on table public\.feedback to service_role;/);
    expect(DOWN).toContain("drop table if exists public.feedback;");
  });
});
describe.skipIf(!HAS_BRANCH || !HAS_DB)("feedback grants (database)", () => {
  let a: TestUser; const clear = () => runSql(`delete from public.feedback where user_id='${a.id}'`);
  beforeAll(async () => { assertLocalTargets(); a = await ensureUser("a"); clear(); }); afterAll(clear);
  it("refuses direct account insert/read, allows service_role insert, enforces length check", async () => {
    const c = await userClient(a);
    expect((await c.from("feedback").insert({ user_id: a.id, message: "hello" })).error?.code).toBe("42501");
    expect((await c.from("feedback").select("*")).error?.code ?? null).toBe("42501");
    expect(runSql(`select count(*) from public.feedback where user_id='${a.id}'`)).toBe("0");
    expect(runSql(`set role service_role; insert into public.feedback (user_id,message,screen) ` +
      `values ('${a.id}','hello','/foods') returning 'ok'`)).toContain("ok");
    expect(() => runSql(`insert into public.feedback (user_id,message) values ('${a.id}',repeat('x',2001))`))
      .toThrow(/feedback_message_check|check constraint/);
  });
});
