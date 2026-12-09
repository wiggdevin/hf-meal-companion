/**
 * AI-2 (PR #303 review): a stored `not_listed` that the food's own ingredient text no longer
 * derives (an older, looser parser read "flour" as wheat-free) is not carried forward by the
 * writer. The database trigger (migration 20261212090000) still keeps the stored level until a
 * migration changes it; readers re-check the text meanwhile (tests/policy/fail-closed-review).
 */
import { describe, expect, it, vi } from "vitest";
import { recordAllergenEvidence } from "@/lib/server/allergen-evidence";
import { looksLikeCompleteList } from "@/lib/policy/allergens";

const KEY = "catalog_revision:71";

function writerWithStored(stored: { allergen: string; level: string; label_complete: boolean }[]) {
  const upsert = vi.fn(async (_rows: unknown) => ({ error: null }));
  const from = () => {
    const chain: Record<string, unknown> = {};
    Object.assign(chain, {
      select: () => chain, in: () => chain, order: () => chain, range: () => chain, upsert,
      then: (resolve: (v: { data: unknown; error: null }) => unknown) =>
        Promise.resolve({ data: stored.map((row) => ({ food_key: KEY, ...row })), error: null })
          .then(resolve),
    });
    return chain;
  };
  return { client: { from } as never, upsert };
}

const written = (upsert: ReturnType<typeof vi.fn>, allergen: string) =>
  (upsert.mock.calls[0][0] as { allergen: string; level: string }[])
    .find((row) => row.allergen === allergen);

describe("recordAllergenEvidence: a stale stored clear", () => {
  it("does not write a stored wheat not_listed back when the text no longer clears it", async () => {
    const { client, upsert } = writerWithStored([{ allergen: "wheat", level: "not_listed", label_complete: true }]);
    // Callers pass the completeness the current parser finds (lib/foods/catalog-ingredients.ts).
    const text = "Enriched bleached flour, water, salt.";
    await recordAllergenEvidence(client, [{ foodKey: KEY, userId: null,
      labelComplete: looksLikeCompleteList(text), ingredientsText: text, foodName: "Country Loaf" }]);
    expect(written(upsert, "wheat")?.level).not.toBe("not_listed");
  });

  it("control: a stored clear the text still supports stays not_listed", async () => {
    const { client, upsert } = writerWithStored([{ allergen: "wheat", level: "not_listed", label_complete: true }]);
    const text = "Rice flour, water, salt.";
    await recordAllergenEvidence(client, [{ foodKey: KEY, userId: null,
      labelComplete: looksLikeCompleteList(text), ingredientsText: text, foodName: "Rice Loaf" }]);
    expect(written(upsert, "wheat")?.level).toBe("not_listed");
  });

  it("control: a stored clear with no text to re-check is kept", async () => {
    const { client, upsert } = writerWithStored([{ allergen: "wheat", level: "not_listed", label_complete: true }]);
    await recordAllergenEvidence(client, [{ foodKey: KEY, userId: null, labelComplete: false,
      ingredientsText: null, foodName: "Rice Loaf" }]);
    expect(written(upsert, "wheat")?.level).toBe("not_listed");
  });
});
