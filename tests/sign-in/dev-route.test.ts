import { afterEach, describe, expect, it, vi } from "vitest";
const generateLink = vi.fn();
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ auth: { admin: { generateLink } } }) }));
afterEach(() => { vi.unstubAllEnvs(); generateLink.mockReset(); });

describe("GET /api/dev/sign-in", () => {
  it.each([
    ["production", { NODE_ENV: "production", DEV_SIGN_IN_EMAIL: "a@example.com" }],
    ["Vercel", { NODE_ENV: "development", VERCEL: "1", DEV_SIGN_IN_EMAIL: "a@example.com" }],
    ["missing email", { NODE_ENV: "development", VERCEL: undefined, DEV_SIGN_IN_EMAIL: undefined }],
    ["NODE_ENV=test", { NODE_ENV: "test", VERCEL: undefined, DEV_SIGN_IN_EMAIL: "a@example.com" }],
    ["NODE_ENV unset", { NODE_ENV: undefined, VERCEL: undefined, DEV_SIGN_IN_EMAIL: "a@example.com" }],
    ["VERCEL_ENV set", { NODE_ENV: "development", VERCEL_ENV: "preview", DEV_SIGN_IN_EMAIL: "a@example.com" }],
  ])("is 404 for %s", async (_label, env) => {
    vi.resetModules();
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as string);
    const { GET } = await import("@/app/api/dev/sign-in/route");
    expect((await GET(new Request("https://x.test/api/dev/sign-in"))).status).toBe(404);
    expect(generateLink).not.toHaveBeenCalled();
  });
});
