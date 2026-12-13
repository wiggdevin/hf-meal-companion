import "./local-only";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { adminClient, createTestUsers, HAS_BRANCH, HAS_DB } from "../helpers/supabase";
import { pointRequestClientAtBranch, sessionCookieFor } from "../log/fixtures";
import { accountHeaderFromCookie } from "../helpers/account-header";
import { assertLocalTargets } from "./target-guard";
import { purge } from "./seed";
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

describe.skipIf(!HAS_DB || !HAS_BRANCH)("connector route canary", () => {
  const canary = crypto.randomUUID();
  let a: string, b: string;
  let owners: string[] = [];
  beforeAll(async () => {
    assertLocalTargets();
    pointRequestClientAtBranch();
    vi.stubEnv("COACH_ENABLED", "true");
    const { a: userA, b: userB } = await createTestUsers();
    owners = [userA.userId, userB.userId];
    await purge(owners);
    [a, b] = await Promise.all([sessionCookieFor(userA.client), sessionCookieFor(userB.client)]);
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (owners.length) await purge(owners);
  });
  const request = (cookie: string, body?: object) => new Request("https://app.test/api/connectors", {
    method: body ? "POST" : "GET", headers: { cookie, ...accountHeaderFromCookie(cookie) },
    body: JSON.stringify(body),
  });

  it("keeps B's token and connector invisible and immutable for A", async () => {
    const token = await (await tokens.POST(request(b, { label: canary, scopes: ["read"] }))).json();
    const added = await (await agents.POST(request(b, { label: canary, kind: "ag_ui",
      consentVersion: CONSENT_VERSION, transport: "local_bridge", endpoint: "http://localhost" }))).json();
    const params = { params: Promise.resolve({ id: added.connector.id }) };
    expect((await revoke(request(a), { params: Promise.resolve({ id: token.token.id }) })).status).toBe(404);
    expect((await PATCH(request(a, { consentVersion: CONSENT_VERSION, enabled: true }), params)).status).toBe(404);
    expect((await remove(request(a), params)).status).toBe(404);
    for (const list of [tokens.GET, agents.GET]) {
      expect(await (await list(request(a))).text()).not.toContain(canary);
      expect(await (await list(request(b))).text()).toContain(canary);
    }
    expect((await (await tokens.GET(request(b))).json()).tokens[0].revoked_at).toBeNull();
    expect((await (await agents.GET(request(b))).json()).connectors[0].enabled).toBe(false);
  });

  it("derives the AG-UI snapshot from the signed-in account", async () => {
    const { error } = await adminClient().from("water_log").insert({
      user_id: owners[1], local_date: new Date().toISOString().slice(0, 10), cups: 17,
    });
    if (error) throw error;
    const input = { threadId: "shared", runId: "r", messages: [{ id: "m", role: "user", content: "Hi" }] };
    const snapshot = async (cookie: string) => {
      const response = await ask(request(cookie, input));
      expect(response.status).toBe(200);
      return JSON.parse((await response.text()).split("\n\n")[1].slice(6)).snapshot;
    };
    expect((await snapshot(b)).water.cups).toBe(17);
    expect((await snapshot(a)).water).toBeNull();
  });
});
