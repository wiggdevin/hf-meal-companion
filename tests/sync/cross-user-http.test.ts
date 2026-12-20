// tests/sync/cross-user-http.test.ts
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { GET as getChanges } from "../../app/api/sync/changes/route";
import { POST as postOps } from "../../app/api/sync/ops/route";
import { createTestUsers, HAS_BRANCH } from "../helpers/supabase";
import { applySyncOp, changesRequest, cookieHeaderFor, enableTestSupabaseEnv, opsRequest, syncChanges } from "./_db";
import { ownedWaterOp } from "./_fixtures";

const run = HAS_BRANCH ? describe : describe.skip;
const A_DATE = "2026-09-11";
const updateOp = (owner?: string) => ownedWaterOp(owner, A_DATE, 9, { client_ts: new Date().toISOString() });

run("sync routes cross-user denial", () => {
  let bCookie = ""; let a: { client: SupabaseClient; userId: string }; let bUserId = ""; let admin: SupabaseClient;
  const aCups = async () =>
    (await admin.from("water_log").select("cups").eq("user_id", a.userId).eq("local_date", A_DATE).single()).data?.cups;

  beforeAll(async () => {
    enableTestSupabaseEnv(); const u = await createTestUsers();
    a = u.a; admin = u.admin; bUserId = u.b.userId;
    const created = await applySyncOp(admin, a.userId, { op_id: crypto.randomUUID(), entity: "water_log", entity_id: A_DATE,
      kind: "create", base_rev: null, payload: { local_date: A_DATE, cups: 3 }, client_ts: new Date().toISOString() });
    expect(created.error).toBeNull(); bCookie = await cookieHeaderFor(u.b.client);
  });

  it("401s without session, refuses cross-account/ownerless ops, returns gone on A's key, and hides A's feed", async () => {
    expect([(await postOps(opsRequest([updateOp(a.userId)]))).status, (await getChanges(changesRequest())).status]).toEqual([401, 401]);
    for (const [owner, msg] of [[a.userId, "account_mismatch"], [undefined, "account_unbound"]] as const) {
      const res = await postOps(opsRequest([updateOp(owner)], bCookie));
      expect((await res.json()).results).toMatchObject([{ status: "error", message: msg }]);
      expect(await aCups()).toBe(3);
    }
    expect((await admin.from("water_log").select("cups").eq("user_id", bUserId).eq("local_date", A_DATE).maybeSingle()).data).toBeNull();
    const res = await postOps(opsRequest([updateOp(bUserId)], bCookie));
    expect([res.status, (await res.json()).results, await aCups()]).toMatchObject([200, [{ status: "gone" }], 3]);
    expect((await syncChanges(admin, a.userId, 0)).some((c) => c.entity_key === A_DATE)).toBe(true);
    const body = await (await getChanges(changesRequest(bCookie))).json();
    expect(body.changes.find((c: { entity_key: string }) => c.entity_key === A_DATE)).toBeUndefined();
  });
});
