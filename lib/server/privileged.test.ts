import { beforeEach, describe, expect, it, vi } from "vitest";
import { adminClient } from "@/lib/server/admin";
import { hashToken, toBytea } from "@/lib/server/tokens";
import { withTokenUser } from "./privileged";
import { err, ok, req } from "@/tests/helpers/coloc/lib/server/_harness";

vi.mock("@/lib/server/admin", () => ({ adminClient: vi.fn() }));
const rpc = vi.fn();
vi.mocked(adminClient).mockReturnValue({ rpc } as never);
const USER_A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const TOKEN_A = "smc_tokenA";
const tokReq = (auth?: string) => req("/api/mcp", { method: "POST", headers: auth ? { authorization: auth } : {} });
const bearer = () => tokReq(`Bearer ${TOKEN_A}`);
const tok = (scopes: unknown, user_id: string | null = USER_A) => ok([{ id: "tok-1", user_id, scopes }]);
const allow = (scopes: unknown = ["read"]) => rpc.mockResolvedValue(tok(scopes));

describe("withTokenUser", () => {
  beforeEach(() => rpc.mockReset());
  it("looks the token up by hash, never by the raw value", async () => {
    allow(); await withTokenUser(bearer(), "read", async () => "ok");
    expect(rpc).toHaveBeenCalledWith("lookup_api_token", { p_token_hash: toBytea(hashToken(TOKEN_A)) });
    expect(JSON.stringify(rpc.mock.calls)).not.toContain(TOKEN_A);
  });
  it("hands the callback the token's user and the admin client", async () => {
    allow(["read", "log:write"]); const fn = vi.fn().mockResolvedValue("done");
    await expect(withTokenUser(bearer(), "log:write", fn)).resolves.toBe("done");
    expect(fn).toHaveBeenCalledWith({ userId: USER_A, tokenId: "tok-1", scopes: ["read", "log:write"] }, { rpc });
  });
  it.each([
    ["no bearer header", undefined, { status: 401, code: "unauthorized" }],
    ["non-bearer scheme", "Basic abc", { status: 401 }],
  ])("401s on %s without calling rpc or callback", async (_l, auth, exp) => {
    const fn = vi.fn();
    await expect(withTokenUser(tokReq(auth), "read", fn)).rejects.toMatchObject(exp);
    expect(fn).not.toHaveBeenCalled(); expect(rpc).not.toHaveBeenCalled();
  });
  it.each([
    ["no row", ok([]), "read", { status: 401 }],
    ["an RPC error", err({ message: "boom" }), "read", { status: 401 }],
    ["a row with no user_id", tok(["read"], null), "read", { status: 401 }],
    ["missing scope", tok(["read"]), "log:write", { status: 403, code: "forbidden" }],
    ["malformed scopes string", tok("log:write:all"), "log:write", { status: 403, code: "forbidden" }],
  ] as const)("rejects %s without calling callback", async (_l, res, scope, exp) => {
    rpc.mockResolvedValue(res); const fn = vi.fn();
    await expect(withTokenUser(bearer(), scope, fn)).rejects.toMatchObject(exp);
    expect(fn).not.toHaveBeenCalled();
  });
  it("checks every scope a resolver names, after the token lookup", async () => {
    allow(["constraints:write"]); const fn = vi.fn();
    const resolver = vi.fn().mockResolvedValue(["constraints:write", "read"]);
    await expect(withTokenUser(bearer(), resolver, fn))
      .rejects.toMatchObject({ status: 403, message: 'Token lacks the "read" scope.' });
    expect(resolver).toHaveBeenCalledWith({ userId: USER_A, tokenId: "tok-1", scopes: ["constraints:write"] });
    expect(fn).not.toHaveBeenCalled();
  });
  it("requires read when a resolver names nothing, never runs it without a token", async () => {
    allow(["log:write"]); const resolver = vi.fn();
    await expect(withTokenUser(bearer(), async () => [], vi.fn())).rejects.toMatchObject({ status: 403 });
    await expect(withTokenUser(tokReq(), resolver, vi.fn())).rejects.toMatchObject({ status: 401 });
    expect(resolver).not.toHaveBeenCalled();
  });
});
