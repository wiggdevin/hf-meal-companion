import { expect, it } from "vitest";
import { policyCategoriesFor } from "@/lib/catalog/category-map";
import { evaluatePolicy } from "@/lib/policy/constraints";
import { policyCategoriesOf } from "@/lib/server/catalog";

// The pea wording only adds: rewording "dried pea, yellow protein" must not turn a lentil row into pea protein.
it.each(["Lentil soup with dried pea, yellow protein concentrate", "Lentils with dry pea (yellow protein)"])(
  "%s keeps the beans ban it had", (name) => {
    const row = { description: name, category: null };
    expect(policyCategoriesFor(row)).toContain("beans");
    expect(evaluatePolicy(
      { avoid_allergens: [], avoid_food_ref_ids: [], conditions: [], banned_categories: ["beans"] },
      { foodRefId: null, allergenTags: null, onEatsList: false, onAvoidList: false, foodName: name, category: policyCategoriesOf(null, row) },
    ).verdict).toBe("blocked");
  });
