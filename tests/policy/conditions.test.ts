import { describe, expect, it } from "vitest";
import { CONDITION_RULES } from "@/lib/policy/condition-rules";
import { evaluatePolicy } from "@/lib/policy/constraints";
import { advisoryFlags, enforcedFlags, PREFERENCE_FLAGS } from "@/lib/profile/onboarding-state";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import { policyEv } from "./_helpers";

describe("condition and onboarding policy boundaries", () => {
  it("keeps CONDITION_RULES empty and all real app preferences enforced", () => {
    const ev = policyEv({ allergenTags: [], category: [], onEatsList: true });
    expect(CONDITION_RULES).toEqual([]);
    expect(evaluatePolicy({ ...TEST_PROFILE, conditions: ["ulcerative colitis"] }, ev))
      .toEqual(evaluatePolicy(TEST_PROFILE, ev));
    expect(enforcedFlags()).toEqual(PREFERENCE_FLAGS);
    expect(advisoryFlags()).toEqual([]);
  });
});
