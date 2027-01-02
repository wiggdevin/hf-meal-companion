/** Phase 9 slice 1, audit r3 #4: Oura connect binds OAuth state to the account that tapped. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccountChanged, bindAccount, unbindAccount } from "@/lib/device/account";
import { readAppCapabilities } from "@/lib/capabilities";
import { connectOura } from "@/lib/health-client";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { postReq, UUID_A, UUID_B } from "./_oura_harness";

const [getClaims, startOura] = [vi.fn(), vi.fn(async () => ({ url: "https://cloud.ouraring.com/oauth/authorize?state=s" }))];
vi.mock("@/lib/supabase/server", () => ({ createRequestClient: () => ({ auth: { getClaims } }) }));
vi.mock("@/lib/server/oura", () => ({ startOura: (...a: unknown[]) => startOura(...(a as [])) }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({}) }));
const { POST } = await import("@/app/api/health/oura/start/route");
const post = (acct: string) => POST(postReq("/api/health/oura/start", undefined, { "x-smc-account": acct }));
beforeEach(() => {
  resetRateLimits(); startOura.mockClear(); unbindAccount(); vi.stubEnv("HEALTH_INGEST_ENABLED", "1");
  getClaims.mockResolvedValue({ data: { claims: { sub: UUID_B } }, error: null });
});
describe("Oura start account binding", () => {
  it("enforces session match on POST and refuses stale/switched accounts in connectOura", async () => {
    const mismatch = await post(UUID_A);
    expect([mismatch.status, await mismatch.json(), startOura.mock.calls.length])
      .toEqual([409, expect.objectContaining({ error: "account_mismatch" }), 0]);
    const ok = await post(UUID_B);
    expect([ok.status, await ok.json()]).toEqual([200, { url: "https://cloud.ouraring.com/oauth/authorize?state=s" }]);
    expect(startOura).toHaveBeenCalledWith(expect.anything(), UUID_B);
    const [assign, unused] = [vi.fn(), vi.fn()], stale = bindAccount(UUID_A); bindAccount(UUID_B);
    await expect(connectOura(stale, { fetchImpl: unused as never, assign })).rejects.toBeInstanceOf(AccountChanged);
    expect([unused, assign].map((f) => f.mock.calls.length)).toEqual([0, 0]);
    let answer!: (r: Response) => void; const h = bindAccount(UUID_A);
    const pending = connectOura(h, { fetchImpl: vi.fn(() => new Promise<Response>((r) => { answer = r; })) as never, assign });
    bindAccount(UUID_B); answer(Response.json({ url: "https://cloud.ouraring.com/x" }));
    await expect(pending).rejects.toBeInstanceOf(AccountChanged); expect(assign).not.toHaveBeenCalled();
    const fetchOk = vi.fn(async () => Response.json({ url: "https://cloud.ouraring.com/x" }));
    await connectOura(bindAccount(UUID_A), { fetchImpl: fetchOk as never, assign });
    const init = (fetchOk.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect([init.method, new Headers(init.headers).get("x-smc-account")]).toEqual(["POST", UUID_A]);
    expect(assign).toHaveBeenCalledWith("https://cloud.ouraring.com/x");
  });
});

describe("the switch values behind the Connect Oura button", () => {
  it.each(["1", "true", "on", "yes", "0", "false", "", undefined])("offers it for %j exactly when the start route starts", async (flag) => {
    vi.stubEnv("HEALTH_INGEST_ENABLED", flag);
    const offered = readAppCapabilities({ HEALTH_INGEST_ENABLED: flag, OURA_CLIENT_ID: "id",
      OURA_CLIENT_SECRET: "secret", OURA_REDIRECT_URI: "https://app.test/callback" }).device?.ouraConfigured;
    expect(offered).toBe(flag === "1" || flag === "true");
    expect(offered).toBe((await post(UUID_B)).status === 200);
  });
});
