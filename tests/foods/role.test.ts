import { describe, expect, it } from "vitest";
import { inferFoodRole, judgeFoodRole, roleFromCalories, roleFromName } from "@/lib/foods/role";
import { foodsFromSyncRows } from "@/lib/store";

const NONE = { protein: 0, carbs: 0, fat: 0 };
const FATTY = { protein: 12, carbs: 1, fat: 40 };

describe("food macro group and phone role projection", () => {
  it("infers proteins/dairy, classifies names, judges by calories, and handles cured/organ meats", () => {
    for (const [name, macros, expected] of [
      ["Soup, beef", { protein: 3.3, carbs: 4, fat: 2.1 }, "protein"],
      ["Game meat, deer, raw", { protein: 23, carbs: 0, fat: 2.4 }, "protein"],
      ["Beef jerky", { protein: 33.2, carbs: 11, fat: 25.6 }, "protein"],
      ["Eggs, large", { protein: 12.6, carbs: 0.8, fat: 10 }, "protein"],
      ["Chicken noodle soup", { protein: 3, carbs: 7, fat: 1 }, "protein"],
      ["Tuna, canned in oil", { protein: 29, carbs: 0, fat: 8 }, "protein"],
      ["Canned albacore, drained", NONE, "protein"],
      ["Milk, goat, fluid", { protein: 3.6, carbs: 4.5, fat: 4.1 }, "fat"],
    ] as const) expect(inferFoodRole(name, macros), name).toBe(expected);
    for (const [names, expected] of [
      [["Olive oil", "Fat, beef tallow", "Almond butter", "Pumpkin seeds", "Avocado", "Peanut butter", "Walnuts",
        "Avocado mayo", "Chicken fat", "Almonds", "Coconut cream", "Coconut, shredded", "Cashews",
        "Nut butter with maple syrup", "Bacon fat", "Bacon grease", "Cod liver oil"], "fat"],
      [["Banana, medium", "Melon (cantaloupe)", "Jasmine rice, cooked", "Honey", "Maple syrup",
        "Butternut squash, roasted", "Sweet potato, baked", "Egg noodles", "Oatmeal, cooked", "Butternut squash",
        "Hamburger bun", "Crab apple", "Crabapples, raw", "Hot dog bun"], "carb"],
      [["Crab, blue, cooked", "Imitation crab", "Oysters, raw", "Chicken with fish sauce", "Chicken and egg noodles",
        "Goat, cooked", "Buffalo wings", "Chicken with goat cheese", "Cottage cheese"], "protein"],
      [["Buttermilk, reduced fat", "Butter beans", "Fish sauce", "Oyster mushrooms", "Chicken of the woods",
        "Buffalo sauce", "Steak sauce", "Swedish fish", "Egg nog", "Goat cheese", "Goat's cheese, soft",
        "Cheese, goat, hard type", "Buffalo mozzarella", "Milk, goat, fluid", "Goat milk", "Buffalo milk",
        "Goat yogurt", "Kidney beans"], null],
    ] as [string[], string | null][]) for (const n of names) expect(roleFromName(n), n).toBe(expected);
    for (const n of ["Almond milk", "Almond milk, unsweetened", "Milk, cashew", "Coconut milk", "Coconut sugar",
      "Coconut water", "Beverages, almond milk", "Coconut aminos", "Oat milk"]) expect(roleFromName(n) === "fat", n).toBe(false);
    for (const [name, macros, expected] of [
      ["Goat cheese", { protein: 21.6, carbs: 0.1, fat: 29.8 }, { role: "fat", source: "calories" }],
      ["Buffalo mozzarella", { protein: 17, carbs: 0.5, fat: 24 }, { role: "fat", source: "calories" }],
      ["Coconut sugar", { protein: 1, carbs: 92, fat: 0.5 }, { role: "carb", source: "calories" }],
      ["Coconut water", { protein: 0.7, carbs: 3.7, fat: 0.2 }, { role: "carb", source: "calories" }],
      ["Almond milk, sweetened", { protein: 0.4, carbs: 6.6, fat: 1 }, { role: "carb", source: "calories" }],
      ["Coconut milk, canned", { protein: 2.3, carbs: 5.5, fat: 24 }, { role: "fat", source: "calories" }],
      ["Soup, vegetable", { protein: 1.5, carbs: 6, fat: 0.5 }, { role: "carb", source: "calories" }],
      ["Mystery stew", NONE, null],
    ] as const) expect(judgeFoodRole(name, macros), name).toEqual(expected);
    expect(roleFromCalories({ protein: 1, carbs: 4, fat: 3 })).toBe("fat");
    expect(inferFoodRole("Mystery stew", NONE, "fat")).toBe("fat");
    for (const n of ["Bacon", "Bacon, cooked", "Pork sausage", "Sausages, breakfast", "Pepperoni", "Salami", "Chorizo",
      "Hot dog", "Hot dogs, beef", "Frankfurter", "Bratwurst", "Kielbasa", "Liver, chicken", "Liver", "Beef kidney",
      "Pastrami", "Bologna", "Pancetta", "Prosciutto", "Liverwurst", "Andouille sausage", "Mortadella", "Turkey bacon"]) {
      expect(judgeFoodRole(n, FATTY), n).toEqual({ role: "protein", source: "name" });
    }
  });

  it("infers missing roles in foodsFromSyncRows and keeps stored user choices", () => {
    const row = (id: string, name: string, per_100g: Record<string, number>) => ({ id, name, per_100g, deleted_at: null });
    const ref = (id: string, user_food_id: string) => ({ id, user_food_id });
    const inferred = foodsFromSyncRows(
      [row("soup", "Soup, beef", { protein: 3.3, carbohydrate: 4, fat_total: 2.1 }), row("oil", "Ghee", { fat_total: 99 })],
      [{ food_ref_id: "r-soup", status: "eats", role: null }, { food_ref_id: "r-oil", status: "eats", role: null }],
      [ref("r-soup", "soup"), ref("r-oil", "oil")],
    );
    expect([inferred.soup.role, inferred.oil.role]).toEqual(["protein", "fat"]);
    const stored = foodsFromSyncRows([row("soup", "Soup, beef", { protein: 3.3, carbohydrate: 4, fat_total: 2.1 })],
      [{ food_ref_id: "r-soup", status: "eats", role: "carb" }], [ref("r-soup", "soup")]);
    expect(stored.soup.role).toBe("carb");
  });
});
