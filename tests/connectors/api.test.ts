import { createClient } from "@supabase/supabase-js";
import { beforeEach, expect, it, vi } from "vitest";
import { CONSENT_VERSION } from "@/lib/ag-ui/connectors";
import { TOKEN_SCOPES } from "@/lib/mcp/scopes";
import { hashToken, toBytea } from "@/lib/server/tokens";

const { db, session } = vi.hoisted(() => ({ db: vi.fn(), session: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: db }));
vi.mock("@/lib/supabase/server", () => ({ createRequestClient: session }));
const { validateConnectorEndpoint } = await import("@/lib/server/agent-connectors");
const [tokens, revoke] = [await import("@/app/api/connectors/tokens/route"), await import("@/app/api/connectors/tokens/[id]/route")];
const [agents, agent] = [await import("@/app/api/connectors/agents/route"), await import("@/app/api/connectors/agents/[id]/route")];
const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
const params = { params: Promise.resolve({ id: B }) };
const config = { kind: "ag_ui", transport: "local_bridge", label: "Device",
  consentVersion: CONSENT_VERSION, endpoint: "http://localhost:3030/agent" };
const saved = { ...config, model: "", allowedData: ["message"], enabled: false, id: B, updated_at: "now" };
const meta = { id: B, label: "Laptop", scopes: ["read"] };
const [rpc, rest] = [vi.fn(), vi.fn()];
const req = (body?: unknown, owner: string | null = A) => new Request("https://app.test/api/connectors",
  { method: body ? "POST" : "GET", body: JSON.stringify(body), headers: owner ? { "x-smc-account": owner } : {} });
beforeEach(() => {
  vi.clearAllMocks();
  session.mockReturnValue({ auth: { getClaims: async () => ({ data: { claims: { sub: A } } }) }, rpc });
  db.mockReturnValue(createClient("https://example.test", "fixture", { global: { fetch: async (url, init) => {
    const { pathname, searchParams } = new URL(String(url));
    return rest(pathname, searchParams, init?.method, JSON.parse(String(init?.body ?? "{}")));
  } } }));
});
const REFUSED_REMOTE = [
  "http://example.com", "https://localhost", "https://127.0.0.1", "https://[::1]", "https://127.1", "https://0x7f000001",
  "https://2130706433", "https://[::ffff:127.0.0.1]", "https://10.2.3.4", "https://172.16.1.1", "https://172.31.55.4",
  "https://192.168.0.1", "https://169.254.169.254", "https://metadata.google.internal", "https://metadata.example.com",
  "https://example.com@localhost", "https://user:pass@example.com", "https://example.com?key=x", "https://127.0.0.1.nip.io",
  "https://foo.localhost", "https://[fe80::1]", "not-a-url", "https://ai.example.com:8443/v1", "https://1.0.0.127.in-addr.arpa",
  "https://api.default.svc", "https://127.0.0.1.xip.io", "https://sub.localtest.me", "https://app.vcap.me",
  "https://app.traefik.me", "https://rebind.rbndr.us",
];
it("validates remote and loopback connector endpoints", () => {
  for (const ep of REFUSED_REMOTE) expect(validateConnectorEndpoint(ep, "approved_remote")).toBe(false);
  for (const url of ["http://localhost", "http://127.0.0.1:1234/v1"]) expect(validateConnectorEndpoint(url, "local_bridge")).toBe(true);
  for (const url of ["http://localhost.evil.com", "http://localhost@external.test", "https://localhost", "http://127.1",
    "http://[::1]", "http://192.168.2.3", "https://example.com"]) expect(validateConnectorEndpoint(url, "local_bridge")).toBe(false);
  for (const url of ["https://ai.example.com/v1", "https://ai.example.com:443/v1"]) {
    expect(validateConnectorEndpoint(url, "approved_remote")).toBe(true);
  }
});
it("requires account headers on all operations before any database access", async () => {
  for (const owner of [null, B]) {
    const r = req(undefined, owner);
    const answers = await Promise.all([tokens.GET(r), tokens.POST(r), revoke.DELETE(r, params),
      agents.GET(r), agents.POST(r), agent.PATCH(r, params), agent.DELETE(r, params)]);
    for (const answer of answers) expect(answer.status).toBe(owner ? 409 : 401);
  }
  expect([db.mock.calls.length, rpc.mock.calls.length]).toEqual([0, 0]);
});
it("mints once, hashes, lists safe metadata, rejects bad requests, enforces cap, and revokes", async () => {
  rest.mockResolvedValueOnce(Response.json(meta)).mockResolvedValueOnce(Response.json([meta]));
  const res = await tokens.POST(req({ label: meta.label, scopes: TOKEN_SCOPES })); const { raw } = await res.json();
  expect([res.status, res.headers.get("cache-control")?.includes("no-store"), raw.startsWith("smc_")]).toEqual([201, true, true]);
  expect(rest.mock.calls[0][3]).toEqual({ user_id: A, token_hash: toBytea(hashToken(raw)), label: meta.label, scopes: TOKEN_SCOPES });
  expect([await (await tokens.GET(req())).json(), rest.mock.calls[1][1].get("user_id")]).toEqual([{ tokens: [meta] }, `eq.${A}`]);
  for (const call of rest.mock.calls) expect(call[1].get("select")).toBe("id,label,scopes,created_at,last_used_at,revoked_at,expires_at");
  rest.mockReset();
  for (const body of [{ scopes: [] }, { scopes: ["admin"] }, { scopes: ["read", "read"] }, { scopes: ["read"], user_id: B },
    { scopes: ["read"], label: "  " }]) expect((await tokens.POST(req({ label: "test", ...body }))).status).toBe(400);
  expect(rest).not.toHaveBeenCalled();
  rest.mockResolvedValueOnce(Response.json({ message: "active_token_limit", code: "P0001" }, { status: 400 }));
  const capped = await tokens.POST(req({ label: "test", scopes: ["read"] }));
  expect([capped.status, "raw" in await capped.json()]).toEqual([409, false]);
  rpc.mockResolvedValueOnce({ data: false }).mockResolvedValueOnce({ data: true });
  expect([(await revoke.DELETE(req(), params)).status, (await revoke.DELETE(req(), params)).status]).toEqual([404, 204]);
  expect(rpc).toHaveBeenCalledWith("revoke_api_token", { p_user_id: A, p_token_id: B });
});
it("validates agent consent/allowlist/keys and scopes CRUD, caps, omitted fields, and transport changes", async () => {
  for (const o of [{ consentVersion: undefined }, { consentVersion: "old" }, { user_id: B }, { allowedData: ["message", "everything"] },
    { allowedData: [] }, { apiKey: "fixture" }, { secret_ciphertext: "fixture" }, { transport: "approved_remote" }]) {
    expect((await agents.POST(req({ ...config, ...o }))).status).toBe(400);
  }
  expect([(await agent.PATCH(req({ enabled: true }), params)).status, rest.mock.calls.length]).toEqual([400, 0]);
  rest.mockResolvedValueOnce(new Response(null, { headers: { "content-range": "*/0" } })).mockResolvedValueOnce(Response.json(saved))
    .mockResolvedValueOnce(Response.json([saved])).mockResolvedValueOnce(Response.json([saved]))
    .mockResolvedValueOnce(Response.json([{ ...saved, enabled: true }])).mockResolvedValueOnce(Response.json([{ id: B }]));
  expect((await agents.POST(req(config))).status).toBe(201);
  expect(rest.mock.calls[1][3]).toMatchObject({ user_id: A, enabled: false, allowed_data: ["message"] });
  expect([await (await agents.GET(req())).json(), rest.mock.calls[2][1].get("limit")]).toEqual([{ connectors: [saved] }, "50"]);
  const patch = await agent.PATCH(req({ enabled: true, consentVersion: CONSENT_VERSION }), params);
  expect([(await patch.json()).connector.enabled, rest.mock.calls[4][1].get("updated_at")]).toEqual([true, "eq.now"]);
  expect((await agent.DELETE(req(), params)).status).toBe(204);
  for (const [, q, m] of rest.mock.calls) {
    if (m !== "POST") expect(q.get("user_id")).toBe(`eq.${A}`);
    expect(q.get("select")).not.toMatch(/\*|secret|key/);
  }
  rest.mockResolvedValueOnce(new Response(null, { headers: { "content-range": "*/20" } }));
  expect((await agents.POST(req(config))).status).toBe(409);
  const active = { ...saved, model: "custom", enabled: true, allowedData: ["message", "targets"] };
  rest.mockReset().mockResolvedValueOnce(Response.json([active])).mockResolvedValueOnce(Response.json([active]));
  expect((await agent.PATCH(req({ label: "Edit", consentVersion: CONSENT_VERSION }), params)).status).toBe(200);
  expect(rest.mock.calls[1][3]).toMatchObject({ label: "Edit", model: "custom", enabled: true, allowed_data: ["message", "targets"] });
  rest.mockReset().mockResolvedValueOnce(Response.json([saved])).mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json([]));
  const body = { transport: "approved_remote", consentVersion: CONSENT_VERSION };
  expect([(await agent.PATCH(req(body), params)).status, (await agent.PATCH(req(body), params)).status,
    (await agent.DELETE(req(), params)).status, rest.mock.calls.map((c) => c[2])]).toEqual([400, 404, 404, ["GET", "GET", "DELETE"]]);
});
