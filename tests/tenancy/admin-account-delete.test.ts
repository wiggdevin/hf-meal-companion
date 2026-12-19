import "./local-only";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HAS_BRANCH, HAS_DB, adminClient, anonClient, authReq, cookieFor, ensureUser, must, resetRateLimits, runSql,
  setLocalPublicEnv, type TestUser } from "./_admin-canary-helpers";
import { assertLocalTargets } from "./target-guard";
const { POST: deleteAccountRoute } = await import("@/app/api/account/delete/route");
const { deleteAccount } = await import("@/lib/server/account-delete");
const post = (cookie: string, claimedId?: string) => deleteAccountRoute(authReq({ cookie }, "/api/account/delete",
  { body: { confirm: "DELETE" }, headers: { "x-real-ip": "10.0.0.9" }, claimedId }));
describe.skipIf(!HAS_BRANCH || !HAS_DB)("account deletion (canary)", () => {
  let b: TestUser, x = "", cookie = "";
  const canary = `account-delete canary ${randomUUID()}`;
  const canaryCount = () => runSql(`select count(*) from public.user_foods where user_id = '${b.id}' and name = '${canary}'`);
  beforeAll(async () => {
    assertLocalTargets(); setLocalPublicEnv(); b = await ensureUser("b");
    runSql(`insert into public.user_foods (user_id, name, kind) values ('${b.id}', '${canary}', 'custom')`);
    const email = `delete-canary-${randomUUID()}@meal-companion.test`, password = randomUUID();
    const made = await must(adminClient().auth.admin.createUser({ email, password, email_confirm: true }));
    if (!made.data.user) throw new Error("no user");
    x = made.data.user.id;
    const client = anonClient(); await must(client.auth.signInWithPassword({ email, password }));
    cookie = await cookieFor(client);
  });
  beforeEach(() => { resetRateLimits(); vi.stubEnv("ACCOUNT_DELETION_ENABLED", "1"); });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (HAS_DB) runSql(`delete from public.user_foods where user_id = '${b.id}' and name = '${canary}'`);
    if (x) await deleteAccount(adminClient(), x).catch(() => undefined);
  });
  it("refuses X's session that names B's account and leaves B whole", async () => {
    expect((await post(cookie, b.id)).status).toBe(409); expect(canaryCount()).toBe("1");
    expect(runSql(`select count(*) from auth.users where id in ('${x}', '${b.id}')`)).toBe("2");
  });
  it("deletes X only and keeps B's canary", async () => {
    const res = await post(cookie);
    expect([res.status, await res.json()]).toEqual([200, { status: "deleted" }]);
    expect(runSql(`select count(*) from auth.users where id = '${x}'`)).toBe("0");
    expect(runSql(`select count(*) from auth.users where id = '${b.id}'`)).toBe("1");
    expect(canaryCount()).toBe("1");
  });
});
