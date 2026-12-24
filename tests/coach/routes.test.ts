import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CoachRateLimited } from "@/lib/server/coach";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { jsonRes, postJson } from "./_w4c3_streak_harness";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/server/coach-turn", async (orig) => ({ ...(await orig<typeof import("@/lib/server/coach-turn")>()), runTurn: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({
  adminClient: () => ({ from: () => ({ select: () => ({ gte: async () => ({ data: [], error: null }) }) }) }),
}));

const { requireUser } = await import("@/lib/server/auth");
const { runTurn } = await import("@/lib/server/coach-turn");
const { systemOne } = await import("@/lib/ai/typesafe");
const { verifyPayload } = await import("@/lib/ai/payloads");
const { POST } = await import("@/app/api/coach/route");

const BODY = { threadId: null, messageId: "3f1b1a2c-0000-4000-8000-000000000030", text: "what should I eat" };
const TURN_OK = { threadId: "t1", suggestions: [], actions: [], messages: [], draft: null, deflected: false,
  toolsUsed: [], model: { provider: "gemini" as const, modelId: "gemini-3.8-flash" } };
const post = (b: unknown) => postJson("https://app.test/api/coach", b);

describe("POST /api/coach", () => {
  beforeEach(() => {
    resetRateLimits();
    vi.stubEnv("COACH_ENABLED", "1");
    vi.mocked(requireUser).mockResolvedValue({ userId: "u1", client: {} as never });
    vi.mocked(runTurn).mockResolvedValue(TURN_OK);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("enforces flag 404, auth order, 24KB cap, schema 400, and CoachRateLimited 429", async () => {
    vi.stubEnv("COACH_ENABLED", "");
    expect((await POST(post(BODY))).status).toBe(404);
    expect(requireUser).not.toHaveBeenCalled();
    vi.stubEnv("COACH_ENABLED", "1");
    expect((await POST(post(BODY))).status).toBe(200);
    expect(requireUser).toHaveBeenCalledTimes(1);
    expect((await POST(post({ ...BODY, text: "x".repeat(25_000) }))).status).toBe(413);
    expect((await POST(post({ ...BODY, padding: "x".repeat(20_000) }))).status).toBe(200);
    expect((await POST(post({ threadId: null, messageId: "nope", text: "hi" }))).status).toBe(400);
    vi.mocked(runTurn).mockRejectedValue(new CoachRateLimited(1800));
    const limited = await POST(post(BODY));
    expect([limited.status, limited.headers.get("retry-after")]).toEqual([429, "1800"]);
    expect(await limited.json()).toMatchObject({ error: "rate_limited", retryAfterSeconds: 1800 });
  });

  it("shares three logical Jev calls inside one POST and resets them for the next POST", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "test-typesafe-key");
    const fetchMock = vi.fn().mockImplementation(async () => jsonRes({
      model: "jev-test", answers: { claims_unlisted_action: { type: "noul", noul: 1 } }, usage: { input_tokens: 1, output_tokens: 1 },
    }));
    vi.stubGlobal("fetch", fetchMock);
    const byReq: unknown[][] = [];
    vi.mocked(runTurn).mockImplementation(async () => {
      const results = [];
      for (let call = 1; call <= 4; call += 1) {
        results.push(await systemOne(verifyPayload({ reply: `call ${call}`, actions: [], toolNames: [] })));
      }
      byReq.push(results);
      return TURN_OK;
    });
    expect([(await POST(post(BODY))).status, (await POST(post(BODY))).status]).toEqual([200, 200]);
    expect(byReq).toHaveLength(2);
    expect(byReq[0].slice(0, 3).every((r) => r !== null)).toBe(true);
    expect([byReq[0][3] === null, byReq[1][0] !== null, byReq[1][3] === null]).toEqual([true, true, true]);
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });
});
