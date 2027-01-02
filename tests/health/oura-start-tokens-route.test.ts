import { beforeEach, describe, expect, it, vi } from "vitest";
import { requireUser } from "@/lib/server/auth";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { chainOf, dbOk, ORIGIN, postReq, stubOuraEnv } from "./_oura_harness";

vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
const [insert, update] = [vi.fn(), vi.fn()];
const srcRow = { id: "src-9", kind: "health_auto_export", device_label: "HAE" };
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ from: (t: string) => ({
  insert: (r: unknown) => { insert(r); return t === "oauth_states" ? Promise.resolve({ error: null }) : chainOf(() => dbOk(srcRow)); },
  update: (p: unknown) => { update(p); return chainOf(() => dbOk({ id: "src-9" })); },
}) }) }));
const startRoute = await import("@/app/api/health/oura/start/route");
const { POST: tokensPOST } = await import("@/app/api/health/tokens/route");
const { DELETE: tokensDELETE } = await import("@/app/api/health/tokens/[id]/route");
const user = vi.mocked(requireUser);
const startPost = (b?: unknown) => startRoute.POST(postReq("/api/health/oura/start", b));
const tokPost = (b: unknown) => tokensPOST(postReq("/api/health/tokens", b));
const tokDel = (id: string) => tokensDELETE(new Request(`${ORIGIN}/api/health/tokens/${id}`, { method: "DELETE" }),
  { params: Promise.resolve({ id }) });
beforeEach(() => {
  resetRateLimits(); insert.mockClear(); update.mockClear();
  stubOuraEnv(); vi.stubEnv("HEALTH_INGEST_ENABLED", "1");
  user.mockReset().mockResolvedValue({ userId: "user-1", client: {} as never });
});

describe("oura/start and source-token routes", () => {
  it("requests only daily data unless the user opts in to oxygen", async () => {
    const scope = async (body: unknown) => new URL((await (await startPost(body)).json()).url).searchParams;
    expect((await scope({ scope: "email spo2" })).get("scope")).toBe("daily");
    expect((await scope({ spo2: false })).get("scope")).toBe("daily");
    const optedIn = await scope({ spo2: true });
    expect(optedIn.get("scope")).toBe("daily spo2");
    expect(optedIn.get("state")).toMatch(/\.spo2$/);
    expect((await startPost({ spo2: "false" })).status).toBe(400);
    expect((await scope({ workout: true })).get("scope")).toBe("daily workout");
    expect((await scope({ workout: true, spo2: true })).get("scope")).toBe("daily spo2 workout");
    expect((await startPost({ workout: "true" })).status).toBe(400);
  });
  it("exposes no GET, omits PKCE, fails closed without env, and binds only safe returnTo", async () => {
    expect((startRoute as Record<string, unknown>).GET).toBeUndefined();
    const res = await startPost(), url = new URL(((await res.json()) as { url: string }).url);
    expect([res.status, url.origin + url.pathname, Boolean(url.searchParams.get("state")),
      url.searchParams.has("code_challenge"), url.searchParams.has("code_challenge_method")])
      .toEqual([200, "https://cloud.ouraring.com/oauth/authorize", true, false, false]);
    for (const k of ["OURA_CLIENT_ID", "OURA_REDIRECT_URI"]) {
      vi.stubEnv(k, ""); const off = await startPost();
      expect([off.status >= 400, ((await off.json()) as { url?: string }).url]).toEqual([true, undefined]); stubOuraEnv();
    }
    const ok = await startPost({ returnTo: "/body?tab=sleep" });
    const state = new URL(((await ok.json()) as { url: string }).url).searchParams.get("state")!;
    expect([ok.status, Buffer.from(state.split(".")[1], "base64url").toString()]).toEqual([200, "/body?tab=sleep"]);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ state_hash: expect.any(String) }));
    insert.mockClear();
    expect([(await startPost({ returnTo: "https://evil.test/" })).status, insert.mock.calls.length]).toEqual([400, 0]);
  });
  it("returns plaintext smh_ token once, validates input, revokes, and rejects bad ids", async () => {
    const res = await tokPost({ kind: "health_auto_export", device_label: "HAE", time_zone: "America/Denver" });
    const json = (await res.json()) as { token: string; source: { id: string } };
    const row = insert.mock.calls[0][0] as Record<string, unknown>;
    expect([res.status, json.token.startsWith("smh_"), json.source.id, row.user_id, row.time_zone,
      String(row.token_hash).startsWith("\\x"), JSON.stringify(row).includes(json.token)])
      .toEqual([200, true, "src-9", "user-1", "America/Denver", true, false]);
    insert.mockClear();
    for (const bad of [{ kind: "fitbit" }, { kind: "health_auto_export", time_zone: "Mountain Time-ish" }]) {
      expect((await tokPost(bad)).status).toBe(400);
    }
    expect([insert.mock.calls.length, (await tokDel("00000000-0000-4000-8000-000000000009")).status]).toEqual([0, 200]);
    expect(update.mock.calls[0][0]).toMatchObject({ revoked_at: expect.any(String) });
    expect((await tokDel("x")).status).toBe(400);
  });
});
