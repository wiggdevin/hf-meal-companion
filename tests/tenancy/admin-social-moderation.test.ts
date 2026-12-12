/**
 * Spec 3.5 canary for JADAS social moderation (lib/social/moderation.ts):
 * user A's moderation call writes one ai_calls row under A, while user B's spend cap
 * never blocks A and B's canary error text never leaks to A.
 */
import "./local-only";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HAS_BRANCH, HAS_DB, adminClient, ensureUser, type TestUser,
} from "../helpers/supabase";
import { moderateSocialText } from "@/lib/social/moderation";
import { accountSnapshot, purge } from "./seed";
import { assertLocalTargets } from "./target-guard";

const CANARY = `canary-${crypto.randomUUID()}`;

async function aiRows(userId: string): Promise<Record<string, unknown>[]> {
  const { data, error } = await adminClient().from("ai_calls").select("*").eq("user_id", userId);
  if (error) throw new Error(`read ai_calls: ${error.message}`);
  return (data ?? []) as Record<string, unknown>[];
}

describe.skipIf(!HAS_BRANCH || !HAS_DB)("social moderation isolates user spend and ai_calls rows", () => {
  let a: TestUser;
  let b: TestUser;

  beforeAll(async () => {
    assertLocalTargets();
    [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]);
    await purge([a.id, b.id]);
    const { error } = await adminClient().from("ai_calls").insert({
      user_id: b.id,
      purpose: "social-text-moderation",
      provider: "tenancy",
      model_id: CANARY,
      sdk_version: "1",
      status: "ok",
      cost_estimate: 999,
      error: CANARY,
    });
    if (error) throw new Error(error.message);
  });

  beforeEach(() => {
    vi.stubEnv("AI_DAILY_SPEND_CAP_USD", "5");
    vi.stubEnv("AI_GLOBAL_DAILY_SPEND_CAP_USD", "1000000");
    vi.stubEnv("HEALTH_CONTEXT_PROVIDER", "gemini");
    vi.stubEnv("GEMINI_BILLING_ATTESTED", "1");
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await purge([a.id, b.id]);
  });

  it("A's moderation call succeeds and writes only under A, while B's spend cap blocks B", async () => {
    const callGemini = async () => ({
      text: JSON.stringify({ domainOk: true, spectrumScore: 72, reasonCodes: ["supportive"] }),
      inputTokens: 10,
      outputTokens: 10,
    });
    const runFor = (userId: string) => moderateSocialText(
      { text: "Great $7 lunch prep!", kind: "comment", isAdultUser: true, userId },
      { admin: adminClient(), generateDeps: { callGemini } },
    );

    await expect(runFor(b.id)).rejects.toMatchObject({ status: 503 });
    const before = accountSnapshot(b.id);
    const aBefore = (await aiRows(a.id)).length;
    await expect(runFor(a.id)).resolves.toMatchObject({ passed: true, spectrumScore: 72 });
    const aAfter = await aiRows(a.id);
    expect(aAfter).toHaveLength(aBefore + 1);
    expect(JSON.stringify(aAfter)).not.toContain(CANARY);
    expect(accountSnapshot(b.id)).toEqual(before);
  });
});
