import { beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { HttpError, requireUser } from "@/lib/server/auth";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { signUpload } from "@/lib/server/media";
import { signAndUpload } from "@/lib/capture-client";
import { DuplicateRequest, proposeDraft } from "@/lib/server/capture";
import { POST as sign } from "@/app/api/media/sign/route";
import { POST as propose } from "@/app/api/log/propose/route";
import { TEST_USER } from "@/tests/helpers/account";
import { BASE_REQ, uId } from "./_helpers";

vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/server/media", async (orig) => ({ ...(await orig<typeof import("@/lib/server/media")>()), signUpload: vi.fn() }));
vi.mock("@/lib/server/capture", async (orig) => ({ ...(await orig<typeof import("@/lib/server/capture")>()), proposeDraft: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({}) }));

const user = vi.mocked(requireUser);
const mockedSign = vi.mocked(signUpload);
const mockedPropose = vi.mocked(proposeDraft);
const post = (path: string, body: unknown) => new Request(`https://a.test/api/${path}`, {
  method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", "x-forwarded-for": "1.1.1.1" },
});
const IMG = { kind: "image", contentType: "image/jpeg", bytes: 10 };

beforeEach(() => {
  resetRateLimits();
  user.mockReset().mockResolvedValue({ userId: "u1", client: {} as never });
  mockedSign.mockReset(); mockedPropose.mockReset();
  unbindAccount(); bindAccount(TEST_USER);
});

describe("POST /api/media/sign", () => {
  it("client uploads nothing on refusal, and route refuses without attestation", async () => {
    const h = bindAccount("u1");
    try {
      const fetchFn = vi.fn(async () => new Response(JSON.stringify({ error: "nous_unconfirmed", message: "off" }),
        { status: 503, headers: { "content-type": "application/json" } }));
      expect((await signAndUpload("audio", new Blob([new Uint8Array(4)], { type: "audio/wav" }),
        fetchFn as never, { account: h })).kind).toBe("failed");
      expect(fetchFn).toHaveBeenCalledOnce();
    } finally { unbindAccount(); }
    vi.stubEnv("GEMINI_BILLING_ATTESTED", "");
    const res = await sign(post("media/sign", { kind: "audio", contentType: "audio/wav", bytes: 10 }));
    vi.unstubAllEnvs();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "nous_unconfirmed" });
    expect(mockedSign).not.toHaveBeenCalled();
  });
  it("signs for caller only, 401s without session, and 400s invalid body", async () => {
    mockedSign.mockResolvedValue({ path: "media/u1/a.jpg", uploadUrl: "https://s.test/u", expiresInSeconds: 60 });
    expect((await sign(post("media/sign", { ...IMG, userId: "u2" }))).status).toBe(200);
    expect(mockedSign).toHaveBeenCalledWith({}, "u1", IMG);
    expect((await sign(post("media/sign", { kind: "video" }))).status).toBe(400);
    user.mockRejectedValue(new HttpError(401, "unauthorized", "Sign in to continue."));
    expect((await sign(post("media/sign", IMG))).status).toBe(401);
  });
});

describe("POST /api/log/propose", () => {
  it("returns draft, 409s duplicates with aiCallId, and 413s bodies over 8 KB", async () => {
    mockedPropose.mockResolvedValue({ draftId: "d1", method: "text", items: [], notes: [], spend: { usedToday: 1, softCap: 30 } });
    const ok = await propose(post("log/propose", BASE_REQ));
    expect(ok.status).toBe(200); expect((await ok.json()).draftId).toBe("d1");
    mockedPropose.mockRejectedValue(new DuplicateRequest("call-1"));
    const dup = await propose(post("log/propose", BASE_REQ));
    expect(dup.status).toBe(409);
    expect(await dup.json()).toEqual({ error: "duplicate_request", message: expect.any(String), aiCallId: "call-1" });
    mockedPropose.mockRejectedValue(new DuplicateRequest(null, uId(1)));
    const again = await propose(post("log/propose", { ...BASE_REQ, again: uId(1) }));
    expect(mockedPropose.mock.lastCall?.[3]).toEqual({ ...BASE_REQ, again: uId(1) });
    expect([again.status, await again.json()]).toEqual([409, { error: "duplicate_request", message: "You logged this a few minutes ago.", aiCallId: null, entryId: uId(1) }]);
    expect((await propose(post("log/propose", { ...BASE_REQ, text: "a".repeat(9000) }))).status).toBe(413);
  });
  it.each([
    [404, "method_disabled", "off"], [403, "media_not_owned", "not yours"], [415, "unsupported_media", "bad bytes"],
    [422, "schema_invalid", "bad shape"], [429, "spend_cap", "enough for today"], [503, "provider_unavailable", "try later"],
  ])("maps a %s onto the spec error table", async (status, code, message) => {
    mockedPropose.mockRejectedValue(new HttpError(status, code, message));
    const res = await propose(post("log/propose", BASE_REQ));
    expect(res.status).toBe(status);
    expect(Object.keys(await res.json()).sort()).toEqual(["error", "message"]);
  });
});
