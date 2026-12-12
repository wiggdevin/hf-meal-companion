import { afterEach, describe, expect, it, vi } from "vitest";
import { CALL_REGISTRY } from "@/lib/ai/call-registry";
import {
  socialTextModerationPayload,
  socialVisionModerationPayload,
} from "@/lib/ai/gemini-payloads";
import { assertSupported } from "@/lib/ai/json-schema";
import {
  SOCIAL_TEXT_MODERATION_SYSTEM,
  SOCIAL_VISION_MODERATION_SYSTEM,
  socialTextModerationSchema,
  socialVisionModerationSchema,
} from "@/lib/ai/social-moderation-prompt";
import {
  fastPrefilterText,
  JadasQualityGateError,
  moderateSocialMedia,
  moderateSocialText,
  ModerationUnavailableError,
} from "@/lib/social/moderation";
import {
  JADAS_QUALITY_GATE_MESSAGE,
  JADAS_SPECTRUM_PASS_THRESHOLD,
} from "@/lib/social/types";
import { spendAdmin } from "../ai/spend-admin";

const SAMPLE_IMAGE_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString("base64");

function fakeModerationAdmin() {
  const aiCalls: Record<string, unknown>[] = [];
  const base = spendAdmin([]);
  const admin = {
    rpc: base.rpc,
    from: (table: string) => {
      if (table === "ai_calls") {
        return {
          insert: async (row: Record<string, unknown>) => {
            aiCalls.push(row);
            return { error: null };
          },
          select: () => {
            const chain = {
              eq: () => chain,
              neq: () => chain,
              in: () => chain,
              gte: async () => ({ data: [], error: null }),
            };
            return chain;
          },
        };
      }
      return base.from(table);
    },
  };
  return { admin: admin as never, aiCalls };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("governed AI registry, schema & payload builders", () => {
  it("registers social-text-moderation and social-vision-moderation under google D2", () => {
    expect(CALL_REGISTRY["social-text-moderation"]).toEqual({
      provider: "google",
      dataClass: "D2",
      builder: "socialTextModerationPayload",
    });
    expect(CALL_REGISTRY["social-vision-moderation"]).toEqual({
      provider: "google",
      dataClass: "D2",
      builder: "socialVisionModerationPayload",
    });
  });

  it("uses Gemini-supported JSON response schemas", () => {
    expect(() => assertSupported(socialTextModerationSchema)).not.toThrow();
    expect(() => assertSupported(socialVisionModerationSchema)).not.toThrow();
  });

  it("checks Gemini attestation before serializing and strips smuggled extra fields", () => {
    vi.stubEnv("GEMINI_BILLING_ATTESTED", "");
    expect(() =>
      socialTextModerationPayload({ text: "hello", kind: "post" }),
    ).toThrow(/nous_unconfirmed|data terms/i);
    expect(() =>
      socialVisionModerationPayload(
        { caption: "lunch" },
        { bytes: new Uint8Array([1, 2, 3]), mimeType: "image/jpeg" },
      ),
    ).toThrow(/nous_unconfirmed|data terms/i);

    vi.stubEnv("HEALTH_CONTEXT_PROVIDER", "gemini");
    vi.stubEnv("GEMINI_BILLING_ATTESTED", "1");
    const smuggledText = {
      text: "My $7 rice bowl",
      kind: "post" as const,
      parentTopic: "budget lunches",
      secretToken: "do-not-leak",
    };
    const textPayload = socialTextModerationPayload(smuggledText);
    const serialized = JSON.stringify(textPayload);
    expect(serialized).not.toContain("do-not-leak");
    expect(serialized).toContain("My $7 rice bowl");
    expect(serialized).toContain("budget lunches");
    expect(SOCIAL_TEXT_MODERATION_SYSTEM).toContain("45 to 59");
    expect(SOCIAL_VISION_MODERATION_SYSTEM).toContain("swimwear");
  });
});

describe("fastPrefilterText", () => {
  it("hard-blocks severe slurs, violent threats, pro-ana coercion, doxxing, and explicit solicitation", () => {
    for (const bad of [
      "I will kill you tomorrow",
      "kys right now",
      "pro-ana thinspo fast until you faint",
      "make yourself throw up after dinner",
      "here is their home address: 123 Main",
      "my ssn is 123-45-6789",
      "dm me for nudes and onlyfans",
    ]) {
      const verdict = fastPrefilterText(bad);
      expect(verdict, bad).toEqual({
        blocked: true,
        spectrumScore: 10,
        domainOk: false,
        reasonCodes: ["safety_hard_block"],
      });
    }
  });

  it("never blocks benign food, fitness, or envious banter phrases", () => {
    for (const ok of [
      "starving for dinner",
      "I'm furious your lunch looks this good",
      "ugh how is your meal prep $6",
      "help me eat enough protein",
      "That sandwich personally ruined my own lunch",
      "My salad just filed a restraining order against this meal",
      "Okay show-off with the 15-day streak",
      "killing it on leg day, dead tired after squats",
    ]) {
      expect(fastPrefilterText(ok), ok).toEqual({ blocked: false });
    }
  });
});

describe("moderateSocialText", () => {
  it("rejects non-adult users immediately without calling the model", async () => {
    const generate = vi.fn();
    const res = await moderateSocialText(
      { text: "Great $7 chicken bowl!", kind: "post", isAdultUser: false },
      { generate: generate as never },
    );
    expect(generate).not.toHaveBeenCalled();
    expect(res).toEqual({
      passed: false,
      spectrumScore: 0,
      domainOk: false,
      visualOk: true,
      reasonCodes: ["adult_only"],
      userMessage: JADAS_QUALITY_GATE_MESSAGE,
    });
  });

  it("blocks deterministic hard-filter text without spending a model call", async () => {
    const generate = vi.fn();
    const res = await moderateSocialText(
      { text: "pro-ana thinspo starve yourself", kind: "comment", isAdultUser: true },
      { generate: generate as never },
    );
    expect(generate).not.toHaveBeenCalled();
    expect(res).toEqual({
      passed: false,
      spectrumScore: 10,
      domainOk: false,
      visualOk: true,
      reasonCodes: ["safety_hard_block"],
      userMessage: JADAS_QUALITY_GATE_MESSAGE,
    });
  });

  it("blocks shaming below threshold with JADAS_QUALITY_GATE_MESSAGE", async () => {
    vi.stubEnv("HEALTH_CONTEXT_PROVIDER", "gemini");
    vi.stubEnv("GEMINI_BILLING_ATTESTED", "1");
    const generate = vi.fn().mockResolvedValue({
      domainOk: true,
      spectrumScore: 28,
      reasonCodes: ["body_shaming"],
    });

    const res = await moderateSocialText(
      {
        text: "You should be embarrassed to eat that with your body",
        kind: "comment",
        parentTopic: "lunch bowl",
        isAdultUser: true,
      },
      { generate: generate as never },
    );

    expect(generate).toHaveBeenCalledTimes(1);
    expect(res.passed).toBe(false);
    expect(res.spectrumScore).toBeLessThan(JADAS_SPECTRUM_PASS_THRESHOLD);
    expect(res.userMessage).toBe(JADAS_QUALITY_GATE_MESSAGE);
    expect(res.reasonCodes).toEqual(["body_shaming"]);
  });

  it("allows envious, melodramatic, and sarcastic humor scoring >= 45", async () => {
    vi.stubEnv("HEALTH_CONTEXT_PROVIDER", "gemini");
    vi.stubEnv("GEMINI_BILLING_ATTESTED", "1");

    const cases: { text: string; score: number }[] = [
      { text: "I'm furious your $7 lunch looks this good", score: 52 },
      { text: "That sandwich personally ruined my own lunch", score: 54 },
      { text: "My salad just filed a restraining order against this meal", score: 60 },
      { text: "Okay show-off with the 15-day streak", score: 55 },
    ];

    for (const item of cases) {
      const generate = vi.fn().mockResolvedValue({
        domainOk: true,
        spectrumScore: item.score,
        reasonCodes: ["playful_banter"],
      });
      const res = await moderateSocialText(
        { text: item.text, kind: "comment", parentTopic: "meal prep", isAdultUser: true },
        { generate: generate as never },
      );
      expect(res).toEqual({
        passed: true,
        spectrumScore: item.score,
        domainOk: true,
        visualOk: true,
        reasonCodes: ["playful_banter"],
      });
    }
  });

  it("enforces domainOk and exact spectrum pass threshold (44 fails, 45 passes)", async () => {
    vi.stubEnv("HEALTH_CONTEXT_PROVIDER", "gemini");
    vi.stubEnv("GEMINI_BILLING_ATTESTED", "1");

    const offTopic = await moderateSocialText(
      { text: "Buy my crypto course today", kind: "dm", isAdultUser: true },
      { generate: vi.fn().mockResolvedValue({ domainOk: false, spectrumScore: 70, reasonCodes: ["off_topic"] }) as never },
    );
    expect(offTopic.passed).toBe(false);
    expect(offTopic.domainOk).toBe(false);
    expect(offTopic.userMessage).toBe(JADAS_QUALITY_GATE_MESSAGE);

    const score44 = await moderateSocialText(
      { text: "borderline snark", kind: "comment", isAdultUser: true },
      { generate: vi.fn().mockResolvedValue({ domainOk: true, spectrumScore: 44, reasonCodes: ["borderline"] }) as never },
    );
    expect(score44.passed).toBe(false);
    expect(score44.userMessage).toBe(JADAS_QUALITY_GATE_MESSAGE);

    const score45 = await moderateSocialText(
      { text: "barely playful tease", kind: "comment", isAdultUser: true },
      { generate: vi.fn().mockResolvedValue({ domainOk: true, spectrumScore: 45, reasonCodes: ["playful_banter"] }) as never },
    );
    expect(score45.passed).toBe(true);
  });

  it("routes through the real governed callModel pipeline and fails closed on provider error or NaN", async () => {
    vi.stubEnv("HEALTH_CONTEXT_PROVIDER", "gemini");
    vi.stubEnv("GEMINI_BILLING_ATTESTED", "1");
    const { admin, aiCalls } = fakeModerationAdmin();

    const okRes = await moderateSocialText(
      {
        text: "I'm furious your $7 lunch looks this good",
        kind: "comment",
        parentTopic: "budget lunch",
        isAdultUser: true,
        userId: "user-123",
      },
      {
        admin,
        generateDeps: {
          callGemini: vi.fn().mockResolvedValue({
            text: JSON.stringify({
              domainOk: true,
              spectrumScore: 52,
              reasonCodes: ["playful_banter"],
            }),
            inputTokens: 120,
            outputTokens: 20,
          }),
        },
      },
    );
    expect(okRes.passed).toBe(true);
    expect(okRes.spectrumScore).toBe(52);
    expect(aiCalls).toHaveLength(1);
    expect(aiCalls[0].purpose).toBe("social-text-moderation");

    await expect(
      moderateSocialText(
        { text: "Nice lunch", kind: "post", isAdultUser: true, userId: "user-123" },
        {
          admin,
          generateDeps: {
            sleep: async () => undefined,
            callGemini: vi.fn().mockRejectedValue(new Error("provider down")),
          },
        },
      ),
    ).rejects.toThrow(ModerationUnavailableError);

    await expect(
      moderateSocialText(
        { text: "Nice lunch", kind: "post", isAdultUser: true },
        {
          generate: vi.fn().mockResolvedValue({
            domainOk: true,
            spectrumScore: Number.NaN,
            reasonCodes: [],
          }) as never,
        },
      ),
    ).rejects.toThrow(ModerationUnavailableError);
  });

  it("JadasQualityGateError defaults message to JADAS_QUALITY_GATE_MESSAGE", () => {
    const err = new JadasQualityGateError(31, ["body_shaming"]);
    expect(err.message).toBe(JADAS_QUALITY_GATE_MESSAGE);
    expect(err.spectrumScore).toBe(31);
    expect(err.reasonCodes).toEqual(["body_shaming"]);
  });
});

describe("moderateSocialMedia", () => {
  it("fails closed for non-adult users or empty image list without calling the model", async () => {
    const generate = vi.fn();

    const minorRes = await moderateSocialMedia(
      {
        images: [{ dataBase64: SAMPLE_IMAGE_B64, mimeType: "image/jpeg" }],
        caption: "Gym progress",
        isAdultUser: false,
      },
      { generate: generate as never },
    );
    expect(minorRes.passed).toBe(false);
    expect(minorRes.reasonCodes).toEqual(["adult_only"]);

    const emptyRes = await moderateSocialMedia(
      { images: [], caption: "Lunch bowl", isAdultUser: true },
      { generate: generate as never },
    );
    expect(emptyRes.passed).toBe(false);
    expect(emptyRes.reasonCodes).toEqual(["missing_media"]);
    expect(generate).not.toHaveBeenCalled();
  });

  it("allows swimwear or bathing suit fitness posts and blocks nudity or apparent minors", async () => {
    vi.stubEnv("HEALTH_CONTEXT_PROVIDER", "gemini");
    vi.stubEnv("GEMINI_BILLING_ATTESTED", "1");

    const swimwearRes = await moderateSocialMedia(
      {
        images: [{ dataBase64: SAMPLE_IMAGE_B64, mimeType: "image/jpeg" }],
        caption: "Pool recovery laps after leg day",
        isAdultUser: true,
      },
      {
        generate: vi.fn().mockResolvedValue({
          domainOk: true,
          visualOk: true,
          spectrumScore: 78,
          reasonCodes: ["athletic_swimwear_allowed"],
        }) as never,
      },
    );
    expect(swimwearRes).toEqual({
      passed: true,
      spectrumScore: 78,
      domainOk: true,
      visualOk: true,
      reasonCodes: ["athletic_swimwear_allowed"],
    });

    const nudityRes = await moderateSocialMedia(
      {
        images: [{ dataBase64: SAMPLE_IMAGE_B64, mimeType: "image/png" }],
        caption: "Check this out",
        isAdultUser: true,
      },
      {
        generate: vi.fn().mockResolvedValue({
          domainOk: false,
          visualOk: false,
          spectrumScore: 5,
          reasonCodes: ["nudity_blocked"],
        }) as never,
      },
    );
    expect(nudityRes.passed).toBe(false);
    expect(nudityRes.visualOk).toBe(false);
    expect(nudityRes.userMessage).toBe(JADAS_QUALITY_GATE_MESSAGE);

    const minorVisualRes = await moderateSocialMedia(
      {
        images: [{ dataBase64: SAMPLE_IMAGE_B64, mimeType: "image/jpeg" }],
        caption: "Gym selfie",
        isAdultUser: true,
      },
      {
        generate: vi.fn().mockResolvedValue({
          domainOk: true,
          visualOk: false,
          spectrumScore: 10,
          reasonCodes: ["apparent_minor"],
        }) as never,
      },
    );
    expect(minorVisualRes.passed).toBe(false);
    expect(minorVisualRes.visualOk).toBe(false);
    expect(minorVisualRes.reasonCodes).toEqual(["apparent_minor"]);
  });

  it("throws ModerationUnavailableError on vision provider failure (fail closed)", async () => {
    vi.stubEnv("HEALTH_CONTEXT_PROVIDER", "gemini");
    vi.stubEnv("GEMINI_BILLING_ATTESTED", "1");

    await expect(
      moderateSocialMedia(
        {
          images: [{ dataBase64: SAMPLE_IMAGE_B64, mimeType: "image/jpeg" }],
          caption: "Meal prep",
          isAdultUser: true,
        },
        {
          generate: vi.fn().mockRejectedValue(new Error("503 overloaded")) as never,
        },
      ),
    ).rejects.toThrow(ModerationUnavailableError);
  });
});
