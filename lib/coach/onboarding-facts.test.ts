import { describe, expect, it } from "vitest";
import { ONBOARDING_MAX_MODEL_CALLS, onboardingCallBudgetRemaining } from "@/lib/coach/onboarding-call-budget";
import { onboardingConfidenceBand, onboardingFactsSchema, onboardingModelFactsSchema } from "@/lib/coach/ui-blocks";

describe("onboardingFactsSchema", () => {
  it.each([
    [{ confidence: {} }, true],
    [{ goal: "lose_fat", confidence: { goal: 0.9 } }, true],
    [{ goal: "lose_fat", confidence: {} }, false],
    [{ goal: "lose_fat", confidence: { sex: 0.9 } }, false],
    [{ dietFlags: ["vegetarian"], confidence: {} }, false],
    [{ dietFlags: ["vegetarian"], confidence: { dietFlags: 0.8 } }, true],
    [{ sex: "unspecified", confidence: { sex: 0.9 } }, true],
    [{ confidence: {}, nonsense: true }, false],
  ])("parses %j → %s", (input, ok) => {
    expect(onboardingFactsSchema.safeParse(input).success).toBe(ok);
  });
});

describe("onboardingModelFactsSchema", () => {
  it("accepts only the model's four fields and enforces matching confidence", () => {
    expect(onboardingModelFactsSchema.safeParse({
      goal: "lose_fat", activity: "moderate", cookingEffort: "minimal", dietFlags: ["vegetarian"],
      confidence: { goal: 0.9, activity: 0.6, cookingEffort: 0.6, dietFlags: 0.8 },
    }).success).toBe(true);
    expect(onboardingModelFactsSchema.safeParse({ goal: "lose_fat", confidence: {} }).success).toBe(false);
  });

  it.each([
    { sex: "female", confidence: { sex: 0.9 } },
    { birthYear: 1992, confidence: { birthYear: 0.9 } },
    { heightCm: 178, confidence: { heightCm: 0.9 } },
    { weightKg: 75, confidence: { weightKg: 0.9 } },
  ])("rejects demographic field %j even with confidence", (input) => {
    expect(onboardingModelFactsSchema.safeParse(input as never).success).toBe(false);
  });
});

describe("onboardingConfidenceBand & onboardingCallBudgetRemaining", () => {
  it.each([
    [0.85, "high"], [0.86, "high"], [0.84, "ghost"], [0.51, "ghost"],
    [0.5, "dropped"], [0, "dropped"], [undefined, "none"],
    [NaN, "none"], [Infinity, "none"], [-Infinity, "none"],
  ] as const)("bands %s → %s", (score, band) => {
    expect(onboardingConfidenceBand(score)).toBe(band);
  });

  it("allows calls strictly under the cap and refuses at/past cap or non-finite", () => {
    for (let used = 0; used < ONBOARDING_MAX_MODEL_CALLS; used += 1) {
      expect(onboardingCallBudgetRemaining(used)).toBe(true);
    }
    for (const bad of [ONBOARDING_MAX_MODEL_CALLS, ONBOARDING_MAX_MODEL_CALLS + 1, NaN, Infinity]) {
      expect(onboardingCallBudgetRemaining(bad)).toBe(false);
    }
  });
});
