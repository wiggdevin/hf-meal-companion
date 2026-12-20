/** recordAllergenEvidence: failed pre-write read/write safety and account-scoped withEvidence coverage. */
import { describe, expect, it } from "vitest";
import { recordAllergenEvidence } from "@/lib/server/allergen-evidence";
import { mockDb } from "./_helpers";

const FOOD = { foodKey: "k1", userId: null, ingredientsText: "Water, sugar, salt.", labelComplete: true };
const DAIRY = { foodKey: "k1", userId: null, ingredientsText: "Milk, sugar", labelComplete: false };
const BOTH = { foodKey: "k1", userId: null, ingredientsText: "Milk, peanuts, sugar", labelComplete: false };
const EMPTY = { foodKey: "k1", userId: null, ingredientsText: null, labelComplete: false };

describe("recordAllergenEvidence write safety & coverage", () => {
  it("never writes on failed pre-write read and zeroes withEvidence on failed upsert", async () => {
    for (const batch of [[FOOD], [FOOD, { ...FOOD, foodKey: "k2" }, { ...FOOD, foodKey: "k3" }]]) {
      const { client, rows, upsert } = mockDb({ readError: () => ({ message: "read timed out" }) });
      const res = await recordAllergenEvidence(client, batch);
      expect(upsert).not.toHaveBeenCalled();
      expect(rows).toEqual([]);
      expect(res).toEqual({ written: 0, errors: batch.length, withEvidence: 0 });
    }
    const fail = mockDb({ upsertError: { message: "write failed" } });
    expect(await recordAllergenEvidence(fail.client, [DAIRY])).toEqual({ written: 0, errors: 1, withEvidence: 0 });
  });

  it("computes withEvidence for unscoped, fixed, empty, mixed, and custom-only rule scopes", async () => {
    for (const [food, scope, exp] of [
      [DAIRY, undefined, 1], [DAIRY, ["dairy", "peanut"], 0], [BOTH, ["dairy", "peanut"], 1],
      [EMPTY, [], 1], [DAIRY, [], 1], [DAIRY, ["dairy", "mustard"], 1], [DAIRY, ["mustard"], 0], [BOTH, ["mustard"], 0],
    ] as const) {
      expect((await recordAllergenEvidence(mockDb().client, [food], scope ? [...scope] : undefined)).withEvidence)
        .toBe(exp);
    }
  });
});
