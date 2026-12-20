import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";
import { postJson } from "./_w4c3_streak_harness";

vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/server/coach-transcribe", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/coach-transcribe")>()), transcribeAudio: vi.fn(),
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({}) }));

const { requireUser } = await import("@/lib/server/auth");
const { transcribeAudio } = await import("@/lib/server/coach-transcribe");
const { POST } = await import("@/app/api/coach/transcribe/route");

const BODY = { path: "media/11111111-1111-4111-8111-111111111111/3f1b1a2c-0000-4000-8000-000000000030.m4a" };
const post = (b: unknown, headers: Record<string, string> = {}) => postJson("https://app.test/api/coach/transcribe", b, headers);

describe("POST /api/coach/transcribe", () => {
  beforeEach(() => {
    resetRateLimits();
    vi.mocked(requireUser).mockResolvedValue({ userId: "u1", client: {} as never });
    vi.mocked(transcribeAudio).mockResolvedValue({ text: "Add watermelon to my avoid list.", ms: 1200 });
  });

  it("returns transcript+ms and enforces 413, 400, 401, and error passthrough", async () => {
    const ok = await POST(post(BODY));
    expect([ok.status, await ok.json()]).toEqual([200, { text: "Add watermelon to my avoid list.", ms: 1200 }]);
    expect([(await POST(post({ path: "x".repeat(9_000) }))).status, (await POST(post({}))).status]).toEqual([413, 400]);
    for (const [status, code] of [[415, "unsupported_media"], [422, "too_long"], [503, "provider"]] as const) {
      vi.mocked(transcribeAudio).mockRejectedValueOnce(new HttpError(status, code, "no"));
      const res = await POST(post(BODY));
      expect(res.status).toBe(status);
      expect(await res.json()).toMatchObject({ error: code });
    }
    vi.mocked(transcribeAudio).mockClear();
    vi.mocked(requireUser).mockRejectedValue(new HttpError(401, "unauthorized", "Sign in to continue."));
    const unauth = await POST(post(BODY));
    expect(unauth.status).toBe(401);
    expect(await unauth.json()).toMatchObject({ error: "unauthorized" });
    expect(transcribeAudio).not.toHaveBeenCalled();
  });

  it("limits each account to 10/min across IPs, isolates accounts, brakes floods, and fails closed on store error", async () => {
    for (let i = 0; i < 10; i += 1) expect((await POST(post(BODY, { "x-real-ip": `10.0.0.${i}` }))).status).toBe(200);
    const limited = await POST(post(BODY, { "x-real-ip": "10.0.1.1" }));
    expect([limited.status, limited.headers.get("retry-after") !== null]).toEqual([429, true]);
    expect(transcribeAudio).toHaveBeenCalledTimes(10);
    vi.mocked(requireUser).mockResolvedValue({ userId: "u2", client: {} as never });
    expect((await POST(post(BODY, { "x-real-ip": "10.0.1.1" }))).status).toBe(200);
    resetRateLimits();
    for (let i = 0; i < 120; i += 1) await POST(post(BODY));
    expect((await POST(post(BODY))).status).toBe(429);
    resetRateLimits();
    vi.mocked(transcribeAudio).mockClear();
    setRateLimitStore({ hit: async (key) => {
      if (key.startsWith("coach:transcribe:user:")) throw new Error("db down");
      return { allowed: true, remaining: 1, resetAt: Date.now() + 60_000 };
    } });
    try {
      const res = await POST(post(BODY));
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ error: "rate_limit_unavailable" });
      expect(transcribeAudio).not.toHaveBeenCalled();
    } finally { setRateLimitStore(null); }
  });
});
