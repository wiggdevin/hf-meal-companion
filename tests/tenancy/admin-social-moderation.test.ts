import "./local-only";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { moderateSocialText } from "@/lib/social/moderation";
import { HAS_BRANCH, HAS_DB, adminClient, expectAiIsolated, pair, seedAiCanary } from "./_admin-canary-helpers";
const CANARY = `canary-${crypto.randomUUID()}`;
describe.skipIf(!HAS_BRANCH || !HAS_DB)("social moderation isolates user spend and ai_calls rows", () => {
  const c = pair({ purge: true, unstub: true, setup: async ({ b }) => { await seedAiCanary(b.id, "social-text-moderation", CANARY); } });
  beforeEach(() => {
    vi.stubEnv("AI_DAILY_SPEND_CAP_USD", "5"); vi.stubEnv("AI_GLOBAL_DAILY_SPEND_CAP_USD", "1000000");
    vi.stubEnv("HEALTH_CONTEXT_PROVIDER", "gemini"); vi.stubEnv("GEMINI_BILLING_ATTESTED", "1");
  });
  it("A's moderation call succeeds and writes only under A, while B's spend cap blocks B", async () => {
    const callGemini = async () => ({ text: JSON.stringify({ domainOk: true, spectrumScore: 72,
      reasonCodes: ["supportive"] }), inputTokens: 10, outputTokens: 10 });
    const runFor = (userId: string) => moderateSocialText(
      { text: "Great $7 lunch prep!", kind: "comment", isAdultUser: true, userId },
      { admin: adminClient(), generateDeps: { callGemini } });
    await expectAiIsolated(c.a.id, c.b.id, CANARY, () => expect(runFor(c.b.id)).rejects.toMatchObject({ status: 503 }),
      () => runFor(c.a.id), (v) => expect(v).toMatchObject({ passed: true, spectrumScore: 72 }));
  });
});
