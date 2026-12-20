import "./local-only";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HAS_BRANCH, pair } from "./_admin-canary-helpers";
const { GET: devSignIn } = await import("@/app/api/dev/sign-in/route");
const sessionUser = (res: Response): string | null => {
  const raw = res.headers.getSetCookie().filter((c) => c.includes("-auth-token"))
    .map((c) => decodeURIComponent(c.split(";")[0].split("=").slice(1).join("="))).sort().join("");
  return raw.startsWith("base64-")
    ? ((JSON.parse(Buffer.from(raw.slice(7), "base64url").toString("utf8")) as { user?: { id?: string } }).user?.id ?? null) : null;
};
const devBase = (email: string) => {
  vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("VERCEL", ""); vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("DEV_SIGN_IN_EMAIL", email);
};
describe.skipIf(!HAS_BRANCH)("development sign-in signs in only the configured account", () => {
  const c = pair({ point: true }); afterEach(() => vi.unstubAllEnvs());
  it("a request naming B (canary) still gets A's session when A is configured", async () => {
    devBase(c.a.email);
    const res = await devSignIn(new Request(
      `https://app.test/api/dev/sign-in?email=${encodeURIComponent(c.b.email)}&user=${c.b.id}`));
    expect([res.status, sessionUser(res)]).toEqual([303, c.a.id]);
  });
  it.each([{ NODE_ENV: "production" }, { VERCEL: "1" }, { VERCEL_ENV: "preview" }])(
    "does not exist in production or on Vercel (%o)", async (env) => {
      devBase(c.a.email); for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
      const res = await devSignIn(new Request("https://app.test/api/dev/sign-in"));
      expect([res.status, sessionUser(res)]).toEqual([404, null]);
    });
});
