import { describe, expect, it } from "vitest";
import { convertAmount, fdcBrandedToRevision } from "@/lib/catalog/fdc-map";
import type { FdcBrandedFood } from "@/lib/catalog/fdc";
import { NOW_ISO } from "./_helpers";

const BAR: FdcBrandedFood = {
  fdcId: 123456, description: "DARK CHOCOLATE NUTS & SEA SALT", brandName: "KIND", brandOwner: "KIND LLC",
  gtinUpc: "0602652171000", publishedDate: "2026-04-01", ingredients: "ALMONDS, WHEY PROTEIN, CHICORY ROOT FIBER",
  servingSize: 40, servingSizeUnit: "g", householdServingFullText: "1 bar",
  foodNutrients: [
    [1008, "KCAL", 500], [1003, "G", 15], [1005, "G", 40], [1004, "G", 30], [1079, "G", 17.5],
    [1093, "MG", 350], [1089, "MG", 4], [1114, "UG", 2.5], [9999, "G", 1],
  ].map(([nutrientId, unitName, value]) => ({ nutrientId, unitName, value }) as NonNullable<FdcBrandedFood["foodNutrients"]>[number]),
};
const mapOk = (food: FdcBrandedFood) => {
  const draft = fdcBrandedToRevision(food, NOW_ISO);
  if ("reject" in draft) throw new Error(draft.reject);
  return draft;
};

describe("fdcBrandedToRevision & convertAmount", () => {
  it("maps nutrients, label class, portion, allergens, category, and handles fallbacks/rejections", () => {
    const draft = mapOk(BAR);
    expect(draft).toMatchObject({
      qualityClass: "label", description: "DARK CHOCOLATE NUTS & SEA SALT", brand: "KIND", category: null,
      portions: [{ description: "1 bar", gramWeight: 40 }], publishedAt: "2026-04-01",
      ingredientsText: "ALMONDS, WHEY PROTEIN, CHICORY ROOT FIBER",
    });
    expect(draft.per100g).toMatchObject({
      energy_kcal: 500, protein: 15, sodium: 350, iron: 4, vitamin_d: 2.5, energy_kcal_calc: 420, zinc: null,
    });
    expect(draft.ingredients[1]).toEqual({ seq: 2, name: "WHEY PROTEIN", allergenTags: ["dairy"] });
    expect(fdcBrandedToRevision({ fdcId: 1, description: "X", foodNutrients: [] }, NOW_ISO)).toEqual({ reject: "no_nutrition" });
    const ml = mapOk({ ...BAR, servingSizeUnit: "ml", publishedDate: undefined, brandedFoodCategory: "Honey" });
    expect([ml.portions, ml.publishedAt, ml.category]).toEqual([[], NOW_ISO, "simple_sugars"]);
  });

  it.each([
    [1, "G", "sodium", 1000], [1000, "UG", "sodium", 1], [2, "MG", "vitamin_d", 2000],
    [5, "G", "protein", 5], [5, "IU", "vitamin_d", null],
  ])("converts %s %s for %s", (v, u, c, exp) => expect(convertAmount(v, u, c as never)).toBe(exp));
});
