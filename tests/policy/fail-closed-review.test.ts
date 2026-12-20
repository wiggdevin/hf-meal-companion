import { describe, expect, it } from "vitest";
import { constraintsPutSchema } from "@/lib/coach/types";
import { admitUniverse } from "@/lib/foods/world/admission";
import { evaluatePolicy, loadProfile, type PolicyEvidence } from "@/lib/policy/constraints";
import { policyCategoriesOf } from "@/lib/server/catalog";
import { policyEv, universeItem } from "./_helpers";

const bare = (foodName: string, extra: Partial<PolicyEvidence> = {}) => policyEv({
  foodRefId: "22222222-2222-4222-8222-222222222222", allergenTags: [], category: [], foodName, ...extra,
});
const ing = (text: string) =>
  loadProfile({ custom_rules: [{ id: "11111111-1111-4111-8111-111111111111", kind: "ingredient", text }] });
const lbl = (ingredientsText: string) => ({ packaged: true, ingredientsTextIsLabel: true, ingredientsText });

describe("fail-closed review regressions", () => {
  it("AI-1: same class/synonym is not proof of absence and excludes chickpeas", () => {
    for (const [a, n] of [["chickpea", "Garbanzo beans"], ["garbanzo beans", "Chickpeas"],
      ["green beans", "Beans, green"], ["white beans", "Beans, white"]]) {
      expect(evaluatePolicy(loadProfile({ avoid_allergens: [a] }), bare(n)).verdict, `${a}:${n}`).not.toBe("allowed");
    }
    expect(admitUniverse([universeItem("chickpeas-cooked")], {
      profile: loadProfile({ avoid_allergens: ["garbanzo beans"] }), preferenceFlags: [], avoidFamilies: new Set(),
    }).admitted).toEqual([]);
  });

  it("AI-8, AI-2, AI-9: fail closed on missing/ambiguous evidence while keeping controls working", () => {
    for (const [r, n] of [["chickpea", "Garbanzo beans"], ["nightshade", "Potatoes"], ["gluten", "Barley"],
      ["casein", "Milk"], ["milk", "Yogurt"], ["nuts", "Almonds"], ["shellfish", "Shrimp"], ["fish", "Salmon"],
      ["red meat", "Beef"]]) expect(evaluatePolicy(ing(r), bare(n)).verdict, `${r}:${n}`).not.toBe("allowed");
    for (const [r, t] of [["soy", "Water, sugar, lecithin."], ["gluten", "Water, salt, barley."],
      ["casein", "Water, sugar, milk."], ["mustard", "Water, salt, spices."], ["peanut", "Water, sugar, groundnuts."]]) {
      expect(evaluatePolicy(ing(r), bare("Prepared snack", lbl(t))).verdict, `${r}:${t}`).not.toBe("allowed");
    }
    expect(evaluatePolicy(ing("cilantro"), bare("Prepared bowl", { ingredientsText: "Water, sugar, salt." })).verdict)
      .not.toBe("allowed");
    for (const [a, t] of [["soy", "Water, sugar, lecithin."], ["wheat", "Water, salt, starch."],
      ["wheat", "Water, sugar, tempeh."], ["sesame", "Water, salt, oil."], ["egg", "Water, sugar, albumin."]]) {
      expect(evaluatePolicy(loadProfile({ avoid_allergens: [a] }), bare("Prepared snack", lbl(t))).verdict)
        .not.toBe("allowed");
    }
    expect(evaluatePolicy(loadProfile({ avoid_allergens: ["wheat"] }), bare("Country Loaf", {
      ...lbl("Enriched bleached flour, water, salt."),
      allergenEvidence: { wheat: { level: "not_listed", labelComplete: true } },
    })).verdict).not.toBe("allowed");
    expect(evaluatePolicy(loadProfile({ avoid_allergens: ["dairy", "tree-nut"] }), bare("Vegan pesto", {
      ...lbl("Olive oil, garlic, salt."), checkedAllergens: ["dairy", "tree-nut"],
    })).verdict).not.toBe("blocked");
    const parsed = constraintsPutSchema.parse({ baseRev: 0, bannedCategories: ["fruit"] });
    expect(evaluatePolicy(loadProfile({ banned_categories: parsed.bannedCategories }), bare("Bananas", { category: null }))
      .verdict).not.toBe("allowed");
    const cat = policyCategoriesOf(null, { description: "Gummy Bears", category: null });
    expect(evaluatePolicy(loadProfile({ banned_categories: ["simple_sugars"] }), bare("Gummy Bears", { category: cat }))
      .verdict).not.toBe("allowed");
    for (const [a, n] of [["shellfish", "Shrimp"], ["nuts", "Almonds"], ["dairy", "Milk"], ["gluten", "Barley"]]) {
      expect(evaluatePolicy(loadProfile({ avoid_allergens: [a] }), bare(n)).verdict).toBe("blocked");
    }
    for (const [n, e] of [["Gummy Bears", { category: null }], ["Chicken breast", { category: null }],
      ["Country Loaf", { category: null, ingredientsText: "Enriched bleached flour, water, salt." }],
      ["Unknown Eats", { category: null, allergenTags: null, onEatsList: true }]] as const) {
      expect(evaluatePolicy(loadProfile(null), bare(n, e)).verdict, n).toBe("allowed");
    }
  });
});
