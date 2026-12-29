import { describe, expect, it } from "vitest";
import { barcodeDraftSchema, proposeDraftSchema } from "@/lib/coach/ui-blocks";
import { barcodeResponse } from "@/tests/coach/editors/fixtures";

// The settings accept 40 avoided allergens, and the policy can add a finding of its own (tuna).
const findings = Array.from({ length: 41 }, (_, i) => ({ allergen: `allergen ${i}`, outcome: "unknown" as const, text: "Check the label" }));
const policy = { verdict: "unverified" as const, allergens: findings.map((f) => ({ ...f, checkable: false })) };

describe("an account that avoids many allergens", () => {
  it("keeps every finding on a scanned card", () => {
    const parsed = barcodeDraftSchema.parse({ ...barcodeResponse, match: { ...barcodeResponse.match, policy } });
    expect(parsed.match.policy.allergens).toHaveLength(41);
  });
  it("keeps every finding on a photo card", () => {
    const parsed = proposeDraftSchema.parse({ draftId: "d1", method: "label", notes: [], spend: { usedToday: 0, softCap: 1 },
      items: [{ seq: 0, label: "Rice", foodRefId: null, catalogFoodRevisionId: null, grams: 1, qty: 1, unit: "g",
        portionId: null, confidence: 1, autoResolved: false, alternatives: [], policy }],
      labelFood: { name: "Rice", per100g: {}, allergenTags: [], allergenWarnings: findings } });
    expect([parsed.items[0].policy.allergens?.length, parsed.labelFood?.allergenWarnings?.length]).toEqual([41, 41]);
  });
});
