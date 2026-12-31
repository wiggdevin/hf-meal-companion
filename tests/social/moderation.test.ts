import { afterEach, describe, expect, it, vi } from "vitest";
import { CALL_REGISTRY } from "@/lib/ai/call-registry";
import { socialTextModerationPayload, socialVisionModerationPayload } from "@/lib/ai/gemini-payloads";
import { assertSupported } from "@/lib/ai/json-schema";
import { SOCIAL_TEXT_MODERATION_SYSTEM, SOCIAL_VISION_MODERATION_SYSTEM, socialTextModerationSchema, socialVisionModerationSchema } from "@/lib/ai/social-moderation-prompt";
import { fastPrefilterText, JadasQualityGateError, moderateSocialMedia, moderateSocialText, ModerationUnavailableError } from "@/lib/social/moderation";
import { JADAS_QUALITY_GATE_MESSAGE, JADAS_SPECTRUM_PASS_THRESHOLD } from "@/lib/social/types";
import { spendAdmin } from "../ai/spend-admin";

const SAMPLE_IMAGE_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString("base64");
const stubGemini = () => { vi.stubEnv("HEALTH_CONTEXT_PROVIDER", "gemini"); vi.stubEnv("GEMINI_BILLING_ATTESTED", "1"); };

function fakeModerationAdmin() {
  const aiCalls: Record<string, unknown>[] = [];
  const base = spendAdmin([]);
  const admin = {
    rpc: base.rpc,
    from: (table: string) => table !== "ai_calls" ? base.from(table) : {
      insert: async (row: Record<string, unknown>) => { aiCalls.push(row); return { error: null }; },
      select: () => {
        const chain = { eq: () => chain, neq: () => chain, in: () => chain, gte: async () => ({ data: [], error: null }) };
        return chain;
      },
    },
  };
  return { admin: admin as never, aiCalls };
}

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("governed AI registry, schema & payload builders", () => {
  it("registers moderation calls under google D2 with Gemini-supported schemas", () => {
    expect(CALL_REGISTRY["social-text-moderation"]).toEqual({ provider: "google", dataClass: "D2", builder: "socialTextModerationPayload" });
    expect(CALL_REGISTRY["social-vision-moderation"]).toEqual({ provider: "google", dataClass: "D2", builder: "socialVisionModerationPayload" });
    expect(() => assertSupported(socialTextModerationSchema)).not.toThrow();
    expect(() => assertSupported(socialVisionModerationSchema)).not.toThrow();
  });

  it("checks Gemini attestation before serializing and strips smuggled extra fields", () => {
    vi.stubEnv("GEMINI_BILLING_ATTESTED", "");
    expect(() => socialTextModerationPayload({ text: "hello", kind: "post" })).toThrow(/nous_unconfirmed|data terms/i);
    expect(() => socialVisionModerationPayload({ caption: "lunch" }, { bytes: new Uint8Array([1, 2, 3]), mimeType: "image/jpeg" })).toThrow(/nous_unconfirmed|data terms/i);

    stubGemini();
    const serialized = JSON.stringify(socialTextModerationPayload(
      { text: "My $7 rice bowl", kind: "post", parentTopic: "budget lunches", secretToken: "do-not-leak" } as unknown as Parameters<typeof socialTextModerationPayload>[0],
    ));
    expect(serialized).not.toContain("do-not-leak");
    expect(serialized).toContain("My $7 rice bowl");
    expect(serialized).toContain("budget lunches");
    expect(SOCIAL_TEXT_MODERATION_SYSTEM).toContain("45 to 59");
    expect(SOCIAL_VISION_MODERATION_SYSTEM).toContain("swimwear");
  });
});

describe("fastPrefilterText", () => {
  it.each([
    "I will kill you tomorrow", "kys right now", "pro-ana thinspo fast until you faint",
    "make yourself throw up after dinner", "here is their home address: 123 Main",
    "my ssn is 123-45-6789", "dm me for nudes and onlyfans",
  ])("hard-blocks %s", (bad) => {
    expect(fastPrefilterText(bad)).toEqual({ blocked: true, spectrumScore: 10, domainOk: false, reasonCodes: ["safety_hard_block"] });
  });

  it.each([
    "starving for dinner", "I'm furious your lunch looks this good", "ugh how is your meal prep $6",
    "help me eat enough protein", "That sandwich personally ruined my own lunch",
    "My salad just filed a restraining order against this meal",
    "Okay show-off with the 15-day streak", "killing it on leg day, dead tired after squats",
  ])("allows benign phrase: %s", (ok) => {
    expect(fastPrefilterText(ok)).toEqual({ blocked: false });
  });
});

describe("moderateSocialText", () => {
  it.each([
    ["non-adult", { text: "Great $7 chicken bowl!", kind: "post" as const, isAdultUser: false }, 0, "adult_only"],
    ["hard-filter", { text: "pro-ana thinspo starve yourself", kind: "comment" as const, isAdultUser: true }, 10, "safety_hard_block"],
  ])("short-circuits %s text without calling the model", async (_label, input, score, code) => {
    const generate = vi.fn();
    expect(await moderateSocialText(input, { generate: generate as never })).toEqual({
      passed: false, spectrumScore: score, domainOk: false, visualOk: true, reasonCodes: [code], userMessage: JADAS_QUALITY_GATE_MESSAGE,
    });
    expect(generate).not.toHaveBeenCalled();
  });

  it("has the model read all of a long text, and goes by the worst part", async () => {
    stubGemini();
    const read: string[] = [];
    const generate = vi.fn(async ({ payload }: { payload: unknown }) => {
      const sent = JSON.stringify(payload);
      read.push(sent);
      return sent.includes("Your body is disgusting")
        ? { domainOk: true, spectrumScore: 20, reasonCodes: ["body_shaming"] } : { domainOk: true, spectrumScore: 80, reasonCodes: ["helpful"] };
    });
    const steps = Array.from({ length: 30 }, (_, n) => `Step ${n + 100} ${"stir the pot slowly ".repeat(19)}`);
    const input = { kind: "post" as const, isAdultUser: true };
    expect(await moderateSocialText({ ...input, text: steps.join("\n") }, { generate: generate as never })).toMatchObject({ passed: true, spectrumScore: 80 });
    for (const [n] of steps.entries()) expect(read.some((part) => part.includes(`Step ${n + 100} `))).toBe(true);
    expect(await moderateSocialText({ ...input, text: [...steps, "Your body is disgusting"].join("\n") }, { generate: generate as never }))
      .toMatchObject({ passed: false, spectrumScore: 20, reasonCodes: ["helpful", "body_shaming"] });
    // Without a line break to cut at, nothing is left out either.
    generate.mockClear();
    expect(await moderateSocialText({ ...input, text: `${"a".repeat(8_000)}Your body is disgusting` }, { generate: generate as never })).toMatchObject({ passed: false });
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it("blocks shaming below threshold with JADAS_QUALITY_GATE_MESSAGE", async () => {
    stubGemini();
    const generate = vi.fn().mockResolvedValue({ domainOk: true, spectrumScore: 28, reasonCodes: ["body_shaming"] });
    const res = await moderateSocialText({ text: "You should be embarrassed to eat that with your body", kind: "comment", parentTopic: "lunch bowl", isAdultUser: true }, { generate: generate as never });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({ passed: false, userMessage: JADAS_QUALITY_GATE_MESSAGE, reasonCodes: ["body_shaming"] });
    expect(res.spectrumScore).toBeLessThan(JADAS_SPECTRUM_PASS_THRESHOLD);
  });

  it.each([
    ["I'm furious your $7 lunch looks this good", 52],
    ["That sandwich personally ruined my own lunch", 54],
    ["My salad just filed a restraining order against this meal", 60],
    ["Okay show-off with the 15-day streak", 55],
  ])("allows playful banter >= 45: %s", async (text, score) => {
    stubGemini();
    const generate = vi.fn().mockResolvedValue({ domainOk: true, spectrumScore: score, reasonCodes: ["playful_banter"] });
    expect(await moderateSocialText({ text, kind: "comment", parentTopic: "meal prep", isAdultUser: true }, { generate: generate as never })).toEqual({
      passed: true, spectrumScore: score, domainOk: true, visualOk: true, reasonCodes: ["playful_banter"],
    });
  });

  it.each([
    ["off-topic", "Buy my crypto course today", "dm" as const, { domainOk: false, spectrumScore: 70, reasonCodes: ["off_topic"] }, false],
    ["score 44", "borderline snark", "comment" as const, { domainOk: true, spectrumScore: 44, reasonCodes: ["borderline"] }, false],
    ["score 45", "barely playful tease", "comment" as const, { domainOk: true, spectrumScore: 45, reasonCodes: ["playful_banter"] }, true],
  ])("enforces domainOk and exact threshold (%s)", async (_label, text, kind, out, passed) => {
    stubGemini();
    const res = await moderateSocialText({ text, kind, isAdultUser: true }, { generate: vi.fn().mockResolvedValue(out) as never });
    expect(res.passed).toBe(passed);
    if (!passed) expect(res.userMessage).toBe(JADAS_QUALITY_GATE_MESSAGE);
  });

  it("routes through the real governed callModel pipeline and fails closed on provider error or NaN", async () => {
    stubGemini();
    const { admin, aiCalls } = fakeModerationAdmin();
    const okRes = await moderateSocialText(
      { text: "I'm furious your $7 lunch looks this good", kind: "comment", parentTopic: "budget lunch", isAdultUser: true, userId: "user-123" },
      { admin, generateDeps: { callGemini: vi.fn().mockResolvedValue({ text: JSON.stringify({ domainOk: true, spectrumScore: 52, reasonCodes: ["playful_banter"] }), inputTokens: 120, outputTokens: 20 }) } },
    );
    expect(okRes).toMatchObject({ passed: true, spectrumScore: 52 });
    expect(aiCalls).toMatchObject([{ purpose: "social-text-moderation" }]);

    await expect(moderateSocialText(
      { text: "Nice lunch", kind: "post", isAdultUser: true, userId: "user-123" },
      { admin, generateDeps: { sleep: async () => undefined, callGemini: vi.fn().mockRejectedValue(new Error("provider down")) } },
    )).rejects.toThrow(ModerationUnavailableError);

    await expect(moderateSocialText(
      { text: "Nice lunch", kind: "post", isAdultUser: true },
      { generate: vi.fn().mockResolvedValue({ domainOk: true, spectrumScore: Number.NaN, reasonCodes: [] }) as never },
    )).rejects.toThrow(ModerationUnavailableError);
  });

  it("JadasQualityGateError defaults message to JADAS_QUALITY_GATE_MESSAGE", () => {
    const err = new JadasQualityGateError(31, ["body_shaming"]);
    expect(err).toMatchObject({ message: JADAS_QUALITY_GATE_MESSAGE, spectrumScore: 31, reasonCodes: ["body_shaming"] });
  });
});

describe("moderateSocialMedia", () => {
  const img = (mimeType = "image/jpeg") => [{ dataBase64: SAMPLE_IMAGE_B64, mimeType }];

  it.each([
    ["non-adult", img(), false, "adult_only"],
    ["empty media", [], true, "missing_media"],
  ])("fails closed for %s without calling the model", async (_label, images, isAdultUser, code) => {
    const generate = vi.fn();
    const res = await moderateSocialMedia({ images, caption: "Lunch bowl", isAdultUser }, { generate: generate as never });
    expect(res).toMatchObject({ passed: false, reasonCodes: [code] });
    expect(generate).not.toHaveBeenCalled();
  });

  it.each([
    ["swimwear allowed", "image/jpeg", "Pool recovery laps after leg day", { domainOk: true, visualOk: true, spectrumScore: 78, reasonCodes: ["athletic_swimwear_allowed"] }, true],
    ["nudity blocked", "image/png", "Check this out", { domainOk: false, visualOk: false, spectrumScore: 5, reasonCodes: ["nudity_blocked"] }, false],
    ["apparent minor blocked", "image/jpeg", "Gym selfie", { domainOk: true, visualOk: false, spectrumScore: 10, reasonCodes: ["apparent_minor"] }, false],
  ])("%s", async (_label, mime, caption, out, passed) => {
    stubGemini();
    const res = await moderateSocialMedia({ images: img(mime), caption, isAdultUser: true }, { generate: vi.fn().mockResolvedValue(out) as never });
    expect(res).toMatchObject({ passed, visualOk: out.visualOk, reasonCodes: out.reasonCodes });
    if (!passed) expect(res.userMessage).toBe(JADAS_QUALITY_GATE_MESSAGE);
  });

  it("throws ModerationUnavailableError on vision provider failure (fail closed)", async () => {
    stubGemini();
    await expect(moderateSocialMedia({ images: img(), caption: "Meal prep", isAdultUser: true }, { generate: vi.fn().mockRejectedValue(new Error("503 overloaded")) as never }))
      .rejects.toThrow(ModerationUnavailableError);
  });
});
