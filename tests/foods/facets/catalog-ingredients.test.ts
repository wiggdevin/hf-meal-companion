import { describe, expect, it, vi } from "vitest";
import { allYes, makeFacetAdmin } from "./_helpers";

vi.mock("server-only", () => ({}));
const { catalogIngredientsText, catalogWarmFood } = await import("@/lib/foods/catalog-ingredients");
const { ensureFacets } = await import("@/lib/foods/facet-warm");
const { inputHash } = await import("@/lib/foods/facet-keys");
const { FACETS } = await import("@/lib/foods/facets");
const spy = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai/typesafe", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/typesafe")>()),
  systemOne: (p: { state: unknown; questions: unknown; purpose: string }, o?: object) =>
    spy(p.state, p.questions, { ...o, purpose: p.purpose }) }));

describe("catalog ingredient mapping", () => {
  it("keeps every row in sequence so a row-two allergen reaches provider state and the hash", async () => {
    spy.mockImplementation(async (_s, qs) => allYes(qs, 0.9));
    const row = { id: 21, description: "Trail mix", brand: null, category: "snacks", prep_state: null, catalog_portions: [],
      catalog_ingredients: [{ seq: 3, name: "salt", raw_text: null }, { seq: 1, name: "raisins", raw_text: "raisins" },
        { seq: 2, name: "peanuts", raw_text: "peanut pieces" }] };
    const db = makeFacetAdmin();
    expect(catalogIngredientsText(row.catalog_ingredients)).toBe("raisins, peanut pieces, salt");
    await ensureFacets([catalogWarmFood(row)], { admin: db.client, userId: "accounting-user" });
    expect(spy.mock.calls[0][0]).toEqual({
      foods: [{ name: "Trail mix", description: "snacks", ingredientsText: "raisins, peanut pieces, salt" }],
    });
    const rows = db.upsert.mock.calls[0][0] as unknown as { input_hash: string }[];
    expect(rows).toHaveLength(FACETS.length);
    expect(rows[0].input_hash).toBe(inputHash({ name: "Trail mix", brand: null, description: "snacks",
      preparation: null, ingredientsText: "raisins, peanut pieces, salt" }));
  });

  it("does not double-count seq 1's verbatim raw_text against split fragments that follow it", () => {
    expect(catalogWarmFood({ id: 22, description: "Bad photo", brand: null, category: "snacks", prep_state: null,
      catalog_ingredients: [{ seq: 1, name: "Water", raw_text: "Water, sugar" }, { seq: 2, name: "sugar", raw_text: null }],
      catalog_portions: [] }).labelComplete).toBe(false);
  });
});
