import { expect, it, vi } from "vitest";
import { looksLikeCompleteList } from "@/lib/policy/allergens";
import { recordAllergenEvidence } from "@/lib/server/allergen-evidence";
import { makeQueryBuilder } from "./_helpers";
const KEY = "catalog_revision:71";
const STORED = [{ food_key: KEY, allergen: "wheat", level: "not_listed", label_complete: true }];
const wheatOf = (upsert: ReturnType<typeof vi.fn>) =>
  (upsert.mock.calls[0][0] as { allergen: string; level: string }[]).find((r) => r.allergen === "wheat")?.level;
it.each([
  ["drops stale wheat not_listed when text no longer clears it", "Enriched bleached flour, water, salt.", "Country Loaf", false],
  ["keeps wheat not_listed when text still supports it", "Rice flour, water, salt.", "Rice Loaf", true],
  ["keeps wheat not_listed when there is no text to re-check", null, "Rice Loaf", true],
])("%s", async (_label, ingredientsText, foodName, kept) => {
  const upsert = vi.fn(async (_rows: unknown) => ({ data: null, error: null }));
  const client = { from: (t: string) =>
    makeQueryBuilder((s) => (s.op === "upsert" ? upsert(s.payload) : { data: STORED, error: null }), t) } as never;
  const labelComplete = ingredientsText ? looksLikeCompleteList(ingredientsText) : false;
  await recordAllergenEvidence(client, [{ foodKey: KEY, userId: null, labelComplete, ingredientsText, foodName }]);
  if (kept) expect(wheatOf(upsert)).toBe("not_listed");
  else expect(wheatOf(upsert)).not.toBe("not_listed");
});
