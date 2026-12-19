import "./local-only";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestUsers } from "../helpers/supabase";
import { pointRequestClientAtBranch, sessionCookieFor } from "../log/fixtures";
import { HAS_BRANCH, HAS_DB, adminClient, authReq, mustInsert, purge } from "./_admin-canary-helpers";
import { assertLocalTargets } from "./target-guard";
import { CONSENT_VERSION } from "@/lib/ag-ui/connectors";
import { POST as ask } from "@/app/api/ag-ui/route";
import * as tokens from "@/app/api/connectors/tokens/route";
import { DELETE as revoke } from "@/app/api/connectors/tokens/[id]/route";
import * as agents from "@/app/api/connectors/agents/route";
import { DELETE as remove, PATCH } from "@/app/api/connectors/agents/[id]/route";
vi.mock("@/lib/server/admin", () => ({ adminClient: () => adminClient() }));
vi.mock("@/lib/server/coach-turn", () => ({
  runTurn: async () => ({ messages: [{ id: "reply", role: "assistant", content: "Test" }] }),
}));
const req = (cookie: string, body?: object) => authReq({ cookie }, "/api/connectors", { body });
describe.skipIf(!HAS_DB || !HAS_BRANCH)("connector route canary", () => {
  const canary = crypto.randomUUID();
  let a = "", b = "", owners: string[] = [];
  beforeAll(async () => {
    assertLocalTargets(); pointRequestClientAtBranch(); vi.stubEnv("COACH_ENABLED", "true");
    const { a: userA, b: userB } = await createTestUsers(); owners = [userA.userId, userB.userId]; await purge(owners);
    [a, b] = await Promise.all([sessionCookieFor(userA.client), sessionCookieFor(userB.client)]);
  });
  afterAll(async () => { vi.unstubAllEnvs(); if (owners.length) await purge(owners); });
  it("keeps B's token and connector invisible and immutable for A", async () => {
    const token = await (await tokens.POST(req(b, { label: canary, scopes: ["read"] }))).json();
    const added = await (await agents.POST(req(b, { label: canary, kind: "ag_ui",
      consentVersion: CONSENT_VERSION, transport: "local_bridge", endpoint: "http://localhost" }))).json();
    const params = { params: Promise.resolve({ id: added.connector.id }) };
    expect([
      (await revoke(req(a), { params: Promise.resolve({ id: token.token.id }) })).status,
      (await PATCH(req(a, { consentVersion: CONSENT_VERSION, enabled: true }), params)).status,
      (await remove(req(a), params)).status,
    ]).toEqual([404, 404, 404]);
    for (const list of [tokens.GET, agents.GET]) {
      expect(await (await list(req(a))).text()).not.toContain(canary);
      expect(await (await list(req(b))).text()).toContain(canary);
    }
    expect((await (await tokens.GET(req(b))).json()).tokens[0].revoked_at).toBeNull();
    expect((await (await agents.GET(req(b))).json()).connectors[0].enabled).toBe(false);
  });
  it("derives the AG-UI snapshot from the signed-in account", async () => {
    await mustInsert("water_log", { user_id: owners[1], local_date: new Date().toISOString().slice(0, 10), cups: 17 });
    const input = { threadId: "shared", runId: "r", messages: [{ id: "m", role: "user", content: "Hi" }] };
    const snap = async (cookie: string) => {
      const res = await ask(req(cookie, input)); expect(res.status).toBe(200);
      return JSON.parse((await res.text()).split("\n\n")[1].slice(6)).snapshot;
    };
    expect([(await snap(b)).water.cups, (await snap(a)).water]).toEqual([17, null]);
  });
});
