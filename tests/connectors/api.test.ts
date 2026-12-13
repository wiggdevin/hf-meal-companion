import { createClient } from "@supabase/supabase-js";
import { beforeEach, expect, it, vi } from "vitest";
import { CONSENT_VERSION } from "@/lib/ag-ui/connectors";
import { TOKEN_SCOPES } from "@/lib/mcp/scopes";
import { hashToken, toBytea } from "@/lib/server/tokens";

const { db, session } = vi.hoisted(() => ({ db: vi.fn(), session: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: db }));
vi.mock("@/lib/supabase/server", () => ({ createRequestClient: session }));
const { validateConnectorEndpoint } = await import("@/lib/server/agent-connectors");
const tokens = await import("@/app/api/connectors/tokens/route");
const revoke = await import("@/app/api/connectors/tokens/[id]/route");
const agents = await import("@/app/api/connectors/agents/route");
const agent = await import("@/app/api/connectors/agents/[id]/route");

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const params = { params: Promise.resolve({ id: B }) };
const config = { kind: "ag_ui", transport: "local_bridge", label: "Device",
  consentVersion: CONSENT_VERSION, endpoint: "http://localhost:3030/agent" };
const saved = { ...config, model: "", allowedData: ["message"], enabled: false, id: B, updated_at: "now" };
const meta = { id: B, label: "Laptop", scopes: ["read"] };
const rpc = vi.fn();
const rest = vi.fn();
function req(body?: unknown, owner: string | null = A) {
  return new Request("https://app.test/api/connectors", {
    method: body ? "POST" : "GET", body: JSON.stringify(body),
    headers: owner ? { "x-smc-account": owner } : {},
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  session.mockReturnValue({ auth: { getClaims: async () => ({ data: { claims: { sub: A } } }) }, rpc });
  db.mockReturnValue(createClient("https://example.test", "fixture", { global: { fetch: async (url, init) => {
    const { pathname, searchParams } = new URL(String(url));
    return rest(pathname, searchParams, init?.method, JSON.parse(String(init?.body ?? "{}")));
  } } }));
});

it.each(["http://example.com", "https://localhost", "https://127.0.0.1", "https://[::1]",
  "https://127.1", "https://0x7f000001", "https://2130706433", "https://[::ffff:127.0.0.1]",
  "https://10.2.3.4", "https://172.16.1.1", "https://172.31.55.4", "https://192.168.0.1",
  "https://169.254.169.254", "https://metadata.google.internal", "https://metadata.example.com",
  "https://example.com@localhost", "https://user:pass@example.com", "https://example.com?key=x",
  "https://127.0.0.1.nip.io", "https://foo.localhost", "https://[fe80::1]", "not-a-url",
  "https://ai.example.com:8443/v1", "https://1.0.0.127.in-addr.arpa", "https://api.default.svc",
  "https://127.0.0.1.xip.io", "https://sub.localtest.me", "https://app.vcap.me",
  "https://app.traefik.me", "https://rebind.rbndr.us",
])("refuses remote endpoint %s", endpoint => {
  expect(validateConnectorEndpoint(endpoint, "approved_remote")).toBe(false);
});

it("accepts only the intended explicit loopback transports", () => {
  for (const url of ["http://localhost", "http://127.0.0.1:1234/v1"]) {
    expect(validateConnectorEndpoint(url, "local_bridge")).toBe(true);
  }
  for (const url of ["http://localhost.evil.com", "http://localhost@external.test", "https://localhost",
    "http://127.1", "http://[::1]", "http://192.168.2.3", "https://example.com"]) {
    expect(validateConnectorEndpoint(url, "local_bridge")).toBe(false);
  }
  expect(validateConnectorEndpoint("https://ai.example.com/v1", "approved_remote")).toBe(true);
  expect(validateConnectorEndpoint("https://ai.example.com:443/v1", "approved_remote")).toBe(true);
});

it("requires account headers on all operations before any database access", async () => {
  for (const owner of [null, B]) {
    const request = req(undefined, owner);
    const answers = await Promise.all([tokens.GET(request), tokens.POST(request), revoke.DELETE(request, params),
      agents.GET(request), agents.POST(request), agent.PATCH(request, params), agent.DELETE(request, params)]);
    for (const answer of answers) expect(answer.status).toBe(owner ? 409 : 401);
  }
  expect(db).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});

it("mints once for the authenticated owner, stores only the hash and lists safe metadata", async () => {
  rest.mockResolvedValueOnce(Response.json(meta)).mockResolvedValueOnce(Response.json([meta]));
  const response = await tokens.POST(req({ label: meta.label, scopes: TOKEN_SCOPES }));
  expect(response.status).toBe(201);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const { raw } = await response.json();
  expect(raw.startsWith("smc_")).toBe(true);
  expect(rest.mock.calls[0][3]).toEqual({ user_id: A, token_hash: toBytea(hashToken(raw)),
    label: meta.label, scopes: TOKEN_SCOPES });
  const list = await tokens.GET(req());
  expect(await list.json()).toEqual({ tokens: [meta] });
  expect(rest.mock.calls[1][1].get("user_id")).toBe(`eq.${A}`);
  for (const call of rest.mock.calls) {
    expect(call[1].get("select")).toBe("id,label,scopes,created_at,last_used_at,revoked_at,expires_at");
  }
});

it("rejects empty, unknown, duplicate or forged requests and surfaces the database cap", async () => {
  for (const body of [{ scopes: [] }, { scopes: ["admin"] }, { scopes: ["read", "read"] },
    { scopes: ["read"], user_id: B }, { scopes: ["read"], label: "  " }]) {
    expect((await tokens.POST(req({ label: "test", ...body }))).status).toBe(400);
  }
  expect(rest).not.toHaveBeenCalled();
  rest.mockResolvedValueOnce(Response.json({ message: "active_token_limit", code: "P0001" }, { status: 400 }));
  const res = await tokens.POST(req({ label: "test", scopes: ["read"] }));
  expect(res.status).toBe(409);
  expect(await res.json()).not.toHaveProperty("raw");
});

it("revokes with the verified account and refuses an invisible token", async () => {
  rpc.mockResolvedValueOnce({ data: false }).mockResolvedValueOnce({ data: true });
  expect((await revoke.DELETE(req(), params)).status).toBe(404);
  expect(rpc).toHaveBeenCalledWith("revoke_api_token", { p_user_id: A, p_token_id: B });
  expect((await revoke.DELETE(req(), params)).status).toBe(204);
});

it("requires current consent and allowlisted data and rejects keys or identity fields", async () => {
  for (const overrides of [{ consentVersion: undefined }, { consentVersion: "old" },
    { user_id: B }, { allowedData: ["message", "everything"] }, { allowedData: [] },
    { apiKey: "fixture" }, { secret_ciphertext: "fixture" }, { transport: "approved_remote" }]) {
    expect((await agents.POST(req({ ...config, ...overrides }))).status).toBe(400);
  }
  expect((await agent.PATCH(req({ enabled: true }), params)).status).toBe(400);
  expect(rest).not.toHaveBeenCalled();
});

it("creates disabled by default, caps connectors at 20, limits list to 50, and scopes every read, edit and delete to the session", async () => {
  rest.mockResolvedValueOnce(new Response(null, { headers: { "content-range": "*/0" } }))
    .mockResolvedValueOnce(Response.json(saved)).mockResolvedValueOnce(Response.json([saved]))
    .mockResolvedValueOnce(Response.json([saved])).mockResolvedValueOnce(Response.json([{ ...saved, enabled: true }]))
    .mockResolvedValueOnce(Response.json([{ id: B }]));
  expect((await agents.POST(req(config))).status).toBe(201);
  expect(rest.mock.calls[1][3]).toMatchObject({ user_id: A, enabled: false, allowed_data: ["message"] });
  expect(await (await agents.GET(req())).json()).toEqual({ connectors: [saved] });
  expect(rest.mock.calls[2][1].get("limit")).toBe("50");
  const edited = await agent.PATCH(req({ enabled: true, consentVersion: CONSENT_VERSION }), params);
  expect((await edited.json()).connector.enabled).toBe(true);
  expect(rest.mock.calls[4][1].get("updated_at")).toBe("eq.now");
  expect((await agent.DELETE(req(), params)).status).toBe(204);
  for (const [, query, method] of rest.mock.calls) {
    if (method !== "POST") expect(query.get("user_id")).toBe(`eq.${A}`);
    expect(query.get("select")).not.toMatch(/\*|secret|key/);
  }
  rest.mockResolvedValueOnce(new Response(null, { headers: { "content-range": "*/20" } }));
  expect((await agents.POST(req(config))).status).toBe(409);
});

it("keeps omitted fields on PATCH, including consent selections and enabled state", async () => {
  const active = { ...saved, model: "custom", enabled: true, allowedData: ["message", "targets"] };
  rest.mockResolvedValueOnce(Response.json([active])).mockResolvedValueOnce(Response.json([active]));
  expect((await agent.PATCH(req({ label: "Edit", consentVersion: CONSENT_VERSION }), params)).status).toBe(200);
  expect(rest.mock.calls[1][3]).toMatchObject({ label: "Edit", model: "custom", enabled: true,
    allowed_data: ["message", "targets"] });
});

it("validates a partial transport change against the persisted URL and refuses foreign ids", async () => {
  rest.mockResolvedValueOnce(Response.json([saved])).mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json([]));
  const body = { transport: "approved_remote", consentVersion: CONSENT_VERSION };
  expect((await agent.PATCH(req(body), params)).status).toBe(400);
  expect((await agent.PATCH(req(body), params)).status).toBe(404);
  expect((await agent.DELETE(req(), params)).status).toBe(404);
  expect(rest.mock.calls.map(c => c[2])).toEqual(["GET", "GET", "DELETE"]);
});
