import { describe, expect, it } from "vitest";
import { NEW_FACETS, type NewFacet } from "@/lib/foods/facet-vocabulary";
import { evaluatePolicy } from "@/lib/policy/constraints";
import { evaluateNewFacet as evalF } from "@/lib/policy/profiles/new-facets";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import { policyEv } from "../_helpers";
import { makeRule } from "./_helpers";

const W106: readonly NewFacet[] = ["tyramine_rich", "grapefruit_family", "star_fruit", "fava_bean",
  "aspartame", "phosphate_additive", "gelatin", "honey", "mollusc"];

describe("evaluateNewFacet and W106 keyword facets", () => {
  it("covers all NEW_FACETS, matches keyword/nutrient rules, and enforces MAOI tyramine hard rule", () => {
    for (const f of NEW_FACETS) expect(evalF(f, { text: "" }), f).toBe("unknown");
    for (const f of W106) for (const text of ["", "Water.", "Banana", "Plain white rice, cooked"]) {
      expect(evalF(f, { text }), `${f}:${text}`).not.toBe("absent");
    }
    for (const [f, text, exp] of [
      ["red_meat", "Angus beef patty", "present"], ["red_meat", "grilled chicken breast", "unknown"],
      ["poultry", "roast turkey breast", "present"], ["poultry", "beef stew", "unknown"],
      ["processed_meat", "hickory smoked bacon", "present"], ["processed_meat", "fresh pork loin", "unknown"],
      ["raw_or_undercooked_animal", "salmon sashimi platter", "present"],
      ["raw_or_undercooked_animal", "grilled salmon fillet", "unknown"],
      ["unpasteurized", "raw milk cheddar", "present"], ["unpasteurized", "pasteurized whole milk", "unknown"],
      ["high_mercury_fish", "swordfish steak", "present"], ["high_mercury_fish", "canned light tuna", "absent"],
      ["high_mercury_fish", "seared ahi tuna", "present"], ["high_mercury_fish", "canned bigeye tuna", "present"],
      ["high_mercury_fish", "albacore tuna with swordfish", "present"], ["high_mercury_fish", "tuna and yellowfin sole", "present"],
      ["high_mercury_fish", "canned light tuna and yellowfin sole", "absent"], ["high_mercury_fish", "yellowfin sole fillet", "unknown"],
      ["high_mercury_fish", "canned albacore tuna", "absent"], ["high_mercury_fish", "wild salmon fillet", "unknown"],
      ["ultra_processed", "contains high fructose corn syrup", "present"],
      ["ultra_processed", "plain steel-cut oats", "unknown"],
      ["tyramine_rich", "Pinot noir wine", "present"], ["tyramine_rich", "Non-alcoholic beer", "present"],
      ["tyramine_rich", "Greek yogurt, plain", "present"], ["tyramine_rich", "Chicken liver", "present"],
      ["tyramine_rich", "Pickled herring in wine sauce", "present"], ["tyramine_rich", "Aged cheddar", "present"],
      ["tyramine_rich", "Cottage cheese", "unknown"], ["tyramine_rich", "Fresh chicken breast", "unknown"],
      ["grapefruit_family", "Ruby red grapefruit juice", "present"],
      ["grapefruit_family", "Seville orange marmalade", "present"], ["grapefruit_family", "Navel orange", "unknown"],
      ["star_fruit", "Carambola slices", "present"], ["fava_bean", "Ful medames", "present"],
      ["fava_bean", "Falafel wrap", "present"], ["fava_bean", "Black beans", "unknown"],
      ["aspartame", "Diet cola (aspartame)", "present"],
      ["aspartame", "Phenylketonurics: contains phenylalanine", "present"],
      ["phosphate_additive", "Cola, phosphoric acid, caramel color", "present"],
      ["phosphate_additive", "Ham, water, sodium tripolyphosphate", "present"],
      ["phosphate_additive", "Plain rice", "unknown"], ["gelatin", "Gummy bears, gelatin", "present"],
      ["gelatin", "Fruit snacks, pectin", "unknown"], ["honey", "Honey nut cereal", "present"],
      ["honey", "Honeydew melon", "unknown"], ["mollusc", "Pasta with clams", "present"],
      ["mollusc", "Stir-fry, oyster sauce", "present"], ["mollusc", "Oyster mushrooms, sauteed", "unknown"],
      ["mollusc", "Clam chowder with oyster crackers", "present"],
      ["mollusc", "Tomato soup with oyster crackers", "unknown"],
    ] as const) expect(evalF(f, { text }), `${f}:${text}`).toBe(exp);

    expect(evalF("high_listeria_risk", { text: "deli meat sandwich" })).toBe("present");
    expect(evalF("high_listeria_risk", { text: "deli meat sandwich", statedFullyCooked: true })).toBe("absent");
    expect(evalF("high_listeria_risk", { text: "grilled chicken sandwich" })).toBe("unknown");
    for (const [f, nutrientsPerServing, exp] of [
      ["high_sodium", { sodium: 900 }, "present"], ["high_sodium", { sodium: 50 }, "absent"],
      ["high_sodium", { sodium: 300 }, "unknown"], ["high_sodium", undefined, "unknown"],
      ["added_sugar", { sugars_total: 20 }, "present"], ["added_sugar", { sugars_total: 1 }, "absent"],
      ["protein_dense", { protein: 30, energy_kcal: 150 }, "present"],
      ["protein_dense", { protein: 2, energy_kcal: 200 }, "absent"],
      ["protein_dense", { protein: 5 }, "unknown"], ["protein_dense", { protein: 10, energy_kcal: 0 }, "unknown"],
    ] as const) expect(evalF(f, { text: "", nutrientsPerServing }), f).toBe(exp);
    const pr = { asOf: new Date("2026-10-17T12:00:00Z"), items: [makeRule("tyramine_rich", "maoi")] };
    const judge = (foodName: string) => evaluatePolicy({ ...TEST_PROFILE, avoid_allergens: [] },
      policyEv({ allergenTags: [], category: [], onEatsList: true, foodName, profileRules: pr })).verdict;
    expect(judge("Red wine")).toBe("blocked");
    expect(judge("Banana")).toBe("unverified");
  });
});
