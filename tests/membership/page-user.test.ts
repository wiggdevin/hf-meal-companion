import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pageUserId } from "@/lib/server/page-user";

const USER = "11111111-1111-4111-8111-111111111111";
const fetchMock = vi.fn();
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
/** A stored sign-in. The token is signed with a shared secret, so the auth server is asked whether it is good. */
const headers = (secondsLeft: number) => {
  const exp = Math.floor(Date.now() / 1000) + secondsLeft;
  const access_token = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER, exp })}.${b64("signature")}`;
  const stored = { access_token, refresh_token: "marker-refresh", expires_at: exp, expires_in: secondsLeft, token_type: "bearer", user: { id: USER } };
  return new Headers({ cookie: `other=1; sb-example-auth-token=base64-${b64(stored)}` });
};
const paths = () => fetchMock.mock.calls.map(([input]) => new URL(String(input)).pathname);

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock.mockReset().mockImplementation(async () => Response.json({ id: USER })));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co"); vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "pk");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("pageUserId", () => {
  it("is nobody without a stored sign-in, and asks no server", async () => {
    expect([await pageUserId(new Headers()), await pageUserId(new Headers({ cookie: "theme=dark" }))]).toEqual([null, null]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is the account that the auth server confirms", async () => {
    expect(await pageUserId(headers(3600))).toBe(USER);
    expect(paths()).toEqual(["/auth/v1/user"]);
  });

  it("is unknown for a refused or unreadable sign-in", async () => {
    fetchMock.mockImplementation(async () => Response.json({ code: 403, error_code: "bad_jwt" }, { status: 403 }));
    expect(await pageUserId(headers(3600))).toBeUndefined();
    expect(await pageUserId(new Headers({ cookie: "sb-example-auth-token=broken" }))).toBeUndefined();
  });

  it("never renews one that has run out, because the page could not hand the new one to the phone", async () => {
    expect(await pageUserId(headers(-60))).toBeUndefined();
    expect(paths()).not.toContain("/auth/v1/token");
  });
});
