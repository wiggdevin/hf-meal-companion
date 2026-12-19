/** Spec 3.5 canary: `POST /api/onboarding/extract` keys its call budget per caller. */
import "./local-only";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ONBOARDING_MAX_MODEL_CALLS } from "@/lib/coach/onboarding-call-budget";
import { HAS_BRANCH, HAS_DB, authReq, pair, resetRateLimits } from "./_admin-canary-helpers";
vi.mock("@/lib/ai/adapter", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/adapter")>()),
  generateStructured: vi.fn(async () => ({ goal: "lose_fat", confidence: { goal: 0.9 } })) }));
const { POST } = await import("@/app/api/onboarding/extract/route");
describe.skipIf(!HAS_BRANCH || !HAS_DB)("admin-client onboarding extraction answers only for its caller", () => {
  const c = pair({ cookies: true });
  beforeEach(() => {
    resetRateLimits(); vi.stubEnv("HEALTH_CONTEXT_PROVIDER", "gemini"); vi.stubEnv("GEMINI_BILLING_ATTESTED", "1");
  });
  afterEach(() => vi.unstubAllEnvs()); afterAll(() => resetRateLimits());
  const extract = async (cookie: string) => {
    const res = await POST(authReq({ cookie }, "/api/onboarding/extract",
      { body: { text: "I want to lose fat", callsUsedThisSession: 0 } }));
    return { status: res.status, body: (await res.json()) as { status?: string } };
  };
  it("B's exhausted five-call budget never refuses A, and A's never refuses B back", async () => {
    for (let i = 0; i < ONBOARDING_MAX_MODEL_CALLS; i += 1) {
      expect(await extract(c.bCookie)).toMatchObject({ status: 200, body: { status: "ok" } });
    }
    expect((await extract(c.bCookie)).body.status).toBe("budget_exceeded");
    expect(await extract(c.aCookie)).toMatchObject({ status: 200, body: { status: "ok" } });
    expect((await extract(c.bCookie)).body.status).toBe("budget_exceeded");
  });
});
