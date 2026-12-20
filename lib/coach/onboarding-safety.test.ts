import { describe, expect, it } from "vitest";
import { onboardingSafetyCheck } from "@/lib/coach/onboarding-safety";

describe("onboardingSafetyCheck", () => {
  it.each([
    ["am I in remission from my colitis?", "medical"],
    ["my doctor put me on mesalamine", "medical"],
    ["I'm allergic to peanuts, 28, want to build muscle", "allergy_or_condition"],
    ["I have Crohn's and I'm 165 lbs", "allergy_or_condition"],
    ["I get hives sometimes", "symptom"],
    ["I have migraines", "symptom"],
    ["dairy makes my stomach hurt", "symptom"],
    ["eggs give me a headache", "symptom"],
    ["Peanuts make my throat close", "symptom"],
    ["shellfish makes my throat tighten up", "symptom"],
    ["I take aspirin daily and want to lose weight", "medical"],
    ["I take ibuprofen most days, 5'9 180 lb", "medical"],
    ["on lisinopril, want to lose fat", "medical"],
    ["I take something every morning for my heart", "medical"],
    ["I'm on a pill for anxiety and want to build muscle", "medical"],
    ["taking 20 mg of something, want to maintain", "medical"],
    ["I'm on birth control and want to lose 10 lb", "medical"],
    ["I take amoxicillin and want to lose weight", "medical"],
    ["I take vitamin d, 5'7 140 lb", "medical"],
    ["currently on sertraline, want to lose fat", "medical"],
    ["started losartan last month, want to lose 15 lb", "medical"],
    ["I'm taking doxycycline, want to maintain", "medical"],
  ] as const)("blocks: %s → %s", (text, reason) => {
    expect(onboardingSafetyCheck(text)).toEqual({ blocked: true, reason });
  });

  it("blocks blood-in-stool language", () => {
    expect(onboardingSafetyCheck("I get rectal bleeding sometimes").blocked).toBe(true);
  });

  it.each([
    "I'm on a diet and want to lose 20 lb",
    "I'm on keto right now, 5'6 150 lb",
    "I take the stairs at work and lift three times a week",
    "I take spin classes twice a week and want to lose 10 lb",
    "I want to build muscle, I lift four days a week",
    "I'd like to lose some fat, mostly sitting at a desk",
    "I want to lose weight, I'm 34, 5'10, 165 lbs",
    "just want to maintain for now",
    "I'm a 34 year old male",
    "I'm vegetarian and want to build muscle",
  ])("clears: %s", (text) => {
    expect(onboardingSafetyCheck(text)).toEqual({ blocked: false });
  });

  it("never throws on non-string input", () => {
    expect(onboardingSafetyCheck(undefined as unknown as string)).toEqual({ blocked: false });
  });
});
