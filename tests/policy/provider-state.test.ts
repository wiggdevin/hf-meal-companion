import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { facetQuestions, facetState } from "@/lib/foods/facet-questions";
import { FACET_RULES, type PolicyPreferenceFlag } from "@/lib/policy/facet-rules";

const FIXTURE = {
  name: "Rice bowl", brand: "Kitchen", description: "Cooked rice and vegetables",
  preparation: "cooked", ingredientsText: "rice, carrot",
  weight: "177.4 lb private canary", conditions: ["ulcerative-colitis-private-canary"],
  notes: "private-gut-note-canary", diet_prefs: { text: "private-diet-text-canary" },
};

describe("F10 policy provider state", () => {
  it("keeps private user fields out of every preference flag facet path", () => {
    for (const flag of Object.keys(FACET_RULES) as PolicyPreferenceFlag[]) {
      const payload = JSON.stringify({ state: facetState(FIXTURE),
        questions: facetQuestions(FIXTURE, FACET_RULES[flag].map((r) => r.facet)) });
      expect(JSON.parse(payload).state).toEqual({ name: "Rice bowl", brand: "Kitchen",
        description: "Cooked rice and vegetables", preparation: "cooked", ingredientsText: "rice, carrot" });
      for (const s of ['"weight"', '"conditions"', '"notes"', '"diet_prefs"', "177.4 lb private canary",
        "ulcerative-colitis-private-canary", "private-gut-note-canary", "private-diet-text-canary"]) {
        expect(payload, flag).not.toContain(s);
      }
    }
  });
});
