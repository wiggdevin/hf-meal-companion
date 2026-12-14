import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/prototype/shares/route";

const { auth, limit, admin } = vi.hoisted(() => ({ auth: vi.fn(), limit: vi.fn(), admin: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createRequestClient: () => ({ auth: { getClaims: auth } }) }));
vi.mock("@/lib/server/admin", () => ({ adminClient: admin }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: limit }));

const user = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const url = "http://localhost:3524/api/prototype/shares";
const headers = { "x-smc-account": user };
const post = (body: unknown) => POST(new Request(url, { method: "POST", headers, body: JSON.stringify(body) }));
beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("NEXT_PUBLIC_CRAFT_DEMO", "1");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:57321");
  vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:57321");
  auth.mockResolvedValue({ data: { claims: { sub: user } }, error: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it.each([
  ["NODE_ENV", "production"], ["VERCEL", "1"], ["VERCEL_ENV", "preview"], ["NEXT_PUBLIC_CRAFT_DEMO", ""],
  ["NEXT_PUBLIC_SUPABASE_URL", "https://other.example.test"], ["SUPABASE_URL", "https://other.example.test"],
])("refuses both reads and writes with %s=%s", async (key, value) => {
  vi.stubEnv(key, value);
  for (const res of [await GET(new Request(url, { headers })), await post({ action: "revoke", id: user })]) {
    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  }
  expect(limit).not.toHaveBeenCalled();
  expect(admin).not.toHaveBeenCalled();
});

it("accepts no supplied card, identity, raw locations or notes", async () => {
  const draft = { kind: "lift", id: user, viewer: "craft_viewer" };
  for (const data of [{ action: "preview", draft: { ...draft, notes: "canary" } },
    { action: "share", draft, revision: "a".repeat(64), requestId: user, preview: { segments: [] } },
    { action: "revoke", id: user, owner_id: user }]) {
    const res = await post(data);
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain("canary");
  }
  expect((await post("x".repeat(4096))).status).toBe(413);
  expect(admin).not.toHaveBeenCalled();
});
