import { describe, expect, it } from "vitest";
import { atwaterKcal, emptyPer100g, offToRevision, scanAllergens, splitIngredients } from "@/lib/catalog/off-map";
import type { OffProduct } from "@/lib/catalog/off";
import { NOW_ISO } from "./_helpers";

const NUTR = { "energy-kcal_100g": 400, proteins_100g: 8 };
const mapOk = (p: OffProduct) => {
  const draft = offToRevision(p, NOW_ISO);
  if ("reject" in draft) throw new Error(draft.reject);
  return draft;
};
const firstIng = (allergens_tags: string[]) => mapOk({ product_name: "Item", allergens_tags, nutriments: NUTR }).ingredients[0];

describe("offToRevision", () => {
  it("maps pouch metadata, portions, ingredient allergens, and rejects empty nutrition", () => {
    const draft = mapOk({
      product_name: "Apple & blueberry pouch", brands: "Ella's Kitchen, Ellas",
      serving_quantity: "90", serving_size: "1 pouch (90 g)",
      ingredients_text: "Apple juice concentrate, blueberry puree, water", allergens_tags: [],
      nutriments: {
        "energy-kcal_100g": 60, proteins_100g: 0.4, carbohydrates_100g: 13.5,
        fat_100g: 0.2, fiber_100g: 1.4, sugars_100g: 12.6, salt_100g: 0.03,
      },
    });
    expect(draft.ingredients[0]).toEqual({ seq: 1, name: "Apple juice concentrate", allergenTags: ["apple"] });
    expect(draft).toMatchObject({
      ingredientsText: "Apple juice concentrate, blueberry puree, water", description: "Apple & blueberry pouch",
      brand: "Ella's Kitchen", qualityClass: "crowd", portions: [{ description: "1 pouch (90 g)", gramWeight: 90 }],
    });
    expect(offToRevision({ product_name: "Mystery", nutriments: {} }, NOW_ISO)).toEqual({ reject: "no_nutrition" });
    expect(offToRevision({ product_name: "Mystery" }, NOW_ISO)).toEqual({ reject: "no_nutrition" });
  });

  it("handles kJ energy, salt-to-sodium, absent micros, and Atwater mismatch/incomplete flags", () => {
    const kj = mapOk({ product_name: "Bar", nutriments: { energy_100g: 2343, proteins_100g: 10 } });
    expect([kj.per100g.energy_kcal, kj.qualityFlags.includes("off_energy_from_kj")]).toEqual([559.977, true]);
    const salt = mapOk({ product_name: "Crisps", nutriments: { salt_100g: 1.25, proteins_100g: 6 } });
    expect([salt.per100g.sodium, salt.qualityFlags.includes("sodium_from_salt")]).toEqual([500, true]);
    const na = mapOk({ product_name: "Crisps", nutriments: { sodium_100g: 0.4, salt_100g: 1.25, proteins_100g: 6 } });
    expect(na.per100g).toMatchObject({ sodium: 400, iron: null, vitamin_d: null });
    expect(na.qualityFlags).not.toContain("sodium_from_salt");
    const bad = mapOk({
      product_name: "Bar",
      nutriments: { "energy-kcal_100g": 250, proteins_100g: 10, carbohydrates_100g: 40, fat_100g: 20, fiber_100g: 0 },
    });
    expect([bad.per100g.energy_kcal_calc, bad.qualityFlags.includes("energy_mismatch")]).toEqual([380, true]);
    const inc = mapOk({ product_name: "Bar", nutriments: { "energy-kcal_100g": 250, proteins_100g: 10 } });
    expect(inc.per100g.energy_kcal_calc).toBeNull();
    expect(inc.qualityFlags).toContain("atwater_incomplete");
    expect(inc.qualityFlags).not.toContain("energy_mismatch");
  });

  it("maps declared allergen, trace, ancient-wheat, tree-nut, barley/rye, category, and unconfirmed tags", () => {
    const cookie = mapOk({
      product_name: "Cookie", allergens_tags: ["en:gluten", "en:milk"], traces_tags: ["en:nuts"],
      ingredients_text: "Wheat flour, butter", nutriments: { "energy-kcal_100g": 480, proteins_100g: 6 },
    });
    expect(cookie.ingredients.slice(0, 2)).toEqual([
      { seq: 0, name: "Contains: gluten, dairy, nuts", allergenTags: ["gluten", "dairy", "nuts"] },
      { seq: 1, name: "Wheat flour", allergenTags: ["gluten"] },
    ]);
    expect(cookie.qualityFlags).toContain("allergens_from_tags");
    expect(cookie).toMatchObject({ sourceId: "", publishedAt: NOW_ISO });
    for (const tag of ["en:wheat", "en:spelt", "en:kamut", "en:triticale", "en:einkorn", "en:farro"]) {
      expect(firstIng([tag])).toEqual({ seq: 0, name: "Contains: wheat, gluten", allergenTags: ["wheat", "gluten"] });
    }
    for (const tag of [
      "en:almonds", "en:cashews", "en:walnuts", "en:pecans", "en:pistachios",
      "en:hazelnuts", "en:macadamia-nuts", "en:brazil-nuts", "en:pine-nuts",
    ]) expect(firstIng([tag])).toEqual({ seq: 0, name: "Contains: tree-nut", allergenTags: ["tree-nut"] });
    expect(firstIng(["en:barley", "en:rye"])).toEqual({ seq: 0, name: "Contains: gluten", allergenTags: ["gluten"] });
    for (const [categories_tags, exp] of [
      [["en:sweeteners", "en:honeys"], "simple_sugars"], [["en:snacks", "en:granola-bars"], null], [undefined, null],
    ] as const) expect(mapOk({ product_name: "Item", categories_tags: categories_tags as string[] | undefined, nutriments: NUTR }).category)
      .toBe(exp);
    for (const [allergens_tags, ingredients_text, flagged] of [
      [[], "Farine de blé, lait, beurre, pomme", true], [undefined, "Wheat flour, butter", false],
      [["en:gluten"], "Farine de blé", false],
    ] as const) {
      const flags = mapOk({ product_name: "Bar", allergens_tags: allergens_tags as string[] | undefined,
        traces_tags: [], ingredients_text, nutriments: NUTR }).qualityFlags;
      expect(flags.includes("allergens_text_unconfirmed")).toBe(flagged);
    }
  });
});

describe("scanAllergens, splitIngredients & atwaterKcal", () => {
  it("matches English allergen terms, splits top-level commas, and computes Atwater kcal", () => {
    for (const [text, exp] of [
      ["Wheat flour", ["gluten"]], ["Whey protein concentrate", ["dairy"]], ["Sodium caseinate", ["dairy"]],
      ["Apple juice concentrate", ["apple"]], ["Pineapple juice", []], ["Malic acid", []],
      ["Almond milk", []], ["Gluten-free oats", []], ["Sunflower seed butter", []],
    ] as const) expect(scanAllergens(text)).toEqual(exp);
    expect(splitIngredients("Oats, chocolate (cocoa mass, sugar), salt")).toEqual(["Oats", "chocolate (cocoa mass, sugar)", "salt"]);
    expect([splitIngredients(null), splitIngredients("  ,  ")]).toEqual([[], []]);
    expect(atwaterKcal({ ...emptyPer100g(), protein: 10, carbohydrate: 40, fat_total: 20, fiber_total: 5 }))
      .toEqual({ kcal: 360, complete: true });
    expect(atwaterKcal({ ...emptyPer100g(), protein: 10, carbohydrate: 40 })).toEqual({ kcal: null, complete: false });
  });
});
