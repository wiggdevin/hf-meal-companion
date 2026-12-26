/** What the words on a Kroger label say: another food, an avoided food, or a plain fruit that needs no look at the back. */
import { describe, expect, it } from "vitest";
import { aisleOf } from "@/lib/foods/aisle";
import { productJudge } from "@/lib/server/kroger-basket";
import { needOf } from "@/lib/shopping/kroger/amounts";
import type { KrogerProduct } from "@/lib/shopping/kroger/pick";
import { avoidedAs, findFood } from "./_kroger";
import { ruleCtx } from "./_s3_routes";

const meat = "Meat & Seafood", dairy = "Dairy", fresh = "Produce", cans = "Canned & Packaged", dry = "Pasta, Sauces, Grain", bread = "Bakery", snack = "Snacks", spice = "Spices", frozen = "Frozen", sauce = "Condiment & Sauces";
const p = (name: string, category: string, regular = 2, size = "16 oz"): KrogerProduct =>
  ({ upc: `${name}/${category}`, name, brand: name.startsWith("Kroger®") ? "Kroger" : null, size, categories: [category], regular, sale: null, inStock: true });
const find = (food: string, shelf: KrogerProduct[], note: string | null = null) => findFood(food, needOf(null, note, aisleOf({ name: food })), aisleOf({ name: food }), shelf, () => "allowed");

describe("a plain label", () => {
  it.each([
    ["Black pepper", "Kroger® Ground Black Pepper", spice], ["Pepper", "Kroger® Ground Black Pepper", spice], ["Flour tortillas", "Mission Soft Taco Flour Tortillas", bread], ["Pickles", "Vlasic Kosher Dill Pickle Spears", cans],
    ["Snap peas", "Sugar Snap Peas", fresh], ["Croissant", "Butter Croissants", bread], ["Cheerios", "Cheerios Cereal", "Breakfast"], ["Corn flakes", "Kellogg's Corn Flakes Cereal", "Breakfast"], ["Penne", "Barilla Penne Rigate Pasta", dry],
    ["Marinara", "Rao's Marinara Sauce", dry], ["Sriracha", "Huy Fong Sriracha Sauce", sauce], ["Sourdough", "Sourdough Bread", bread], ["Monterey jack", "Kroger® Monterey Jack Cheese", dairy], ["Ice cream", "Kroger® Vanilla Ice Cream", frozen],
    ["Romaine lettuce", "Romaine Hearts", fresh], ["Drumsticks", "Fresh Chicken Drumsticks", meat], ["Cornstarch", "Argo Corn Starch", "Baking Goods"], ["BBQ sauce", "Sweet Baby Ray's Barbecue Sauce", sauce], ["Mayo", "Kroger® Real Mayonnaise", sauce],
    ["Beef broth", "Swanson Beef Broth", cans], ["Chicken noodle soup", "Campbell's Chicken Noodle Soup", cans], ["Turkey gravy", "Heinz Turkey Gravy", cans], ["Green chilies", "Old El Paso Chopped Green Chiles", cans],
    ["Peaches, canned in juice", "Del Monte Yellow Cling Peach Slices in 100% Juice", cans], ["Pineapple, canned in juice", "Dole Pineapple Chunks in 100% Pineapple Juice", cans], ["Frozen yogurt", "Kroger® Vanilla Frozen Yogurt", frozen], ["Dates, dried", "Medjool Dates", fresh],
    ["Tuna in water", "StarKist Chunk Light Tuna in Water", cans], ["Tuna in olive oil", "Genova Tuna in Olive Oil", cans], ["Sardines in water", "Sardines in Water", cans], ["Peaches in juice", "Yellow Cling Peach Slices in 100% Juice", cans],
    ["Frozen shrimp", "Raw Large Shrimp", meat], ["Frozen tilapia", "Tilapia Fillets", meat], ["Canned ham", "Dak Premium Ham", meat], ["White beans", "Great Northern Beans", cans], ["Dark chocolate", "Dark Chocolate Bar", snack], ["Jam", "Strawberry Jam", "Spreads"],
    ["Pizza", "Pepperoni Pizza", frozen], ["Pork shoulder", "Pork Shoulder Butt Roast", meat], ["Graham crackers", "Honey Graham Crackers", snack], ["Taco seasoning", "Taco Seasoning Mix", spice], ["Naan", "Original Naan Flatbread", bread],
    ["Cheese, cheddar", "Kroger® Sharp Cheddar Cheese", dairy], ["Kiwis", "Fresh Green Kiwi", fresh], ["Lemon grass", "Fresh Lemongrass", fresh], ["Onions (for the salad)", "Yellow Onions", fresh], ["Eggs (about 12)", "Large Eggs", dairy], ["Whole chicken", "Whole Chicken", meat],
    ["Gluten free bread", "Schar Gluten Free White Bread", bread], ["Bread, gluten-free", "Gluten-Free Multigrain Bread", bread], ["GF pasta", "Barilla Gluten Free Pasta", dry], ["Kosher salt", "Morton Coarse Kosher Salt", spice], ["Milk (2%)", "Kroger® 2% Reduced Fat Milk", dairy], ["Chicken breast, bone in", "Bone-In Chicken Breast", meat],
    ["Salmon", "Atlantic Salmon Fillet (Previously Frozen)", meat], ["Ribs", "Pork Spare Ribs", meat], ["Swiss chard", "Green Swiss Chard", fresh],
  ])("%s is %s", (food, label, category) => expect(find(food, [p(label, category)])?.product.name).toBe(label));
});

describe("a cheaper product beside the right one", () => {
  it.each([
    ["Peaches, canned in juice", ["Yellow Cling Peach Slices in 100% Juice", cans], ["Fresh Yellow Peach", fresh]], ["Pineapple, canned in juice", ["Pineapple Tidbits in 100% Pineapple Juice", cans], ["Fresh Pineapple", fresh]],
    ["Frozen yogurt", ["Vanilla Frozen Yogurt", frozen], ["Plain Lowfat Yogurt", dairy]], ["Beef", ["Beef Chuck Roast", meat], ["Beef Bones", meat]], ["Sirloin", ["Beef Top Sirloin Steak", meat], ["Ground Sirloin", meat]],
    ["Pepper", ["Black Pepper", spice], ["Green Bell Pepper", fresh]], ["Peppers", ["Green Bell Pepper", fresh], ["Black Pepper", spice]], ["Corn", ["Sweet Corn", fresh], ["Baby Corn", fresh]], ["Garlic", ["Fresh Garlic Bulb", fresh], ["Black Garlic", fresh]], ["Turnips", ["Fresh Turnips", fresh], ["Turnip Greens", fresh]],
    ["Milk (oat)", ["Oat Milk", dairy], ["Whole Milk", dairy]], ["Rice (brown)", ["Brown Rice", dry], ["White Rice", dry]], ["Yogurt (Greek)", ["Plain Greek Yogurt", dairy], ["Plain Yogurt", dairy]], ["Cheese (parmesan)", ["Grated Parmesan Cheese", dairy], ["Cheddar Cheese", dairy]], ["Flour (almond)", ["Almond Flour", "Baking Goods"], ["All Purpose Flour", "Baking Goods"]], ["Chicken (thighs)", ["Chicken Thighs", meat], ["Chicken Breasts", meat]], ["Gluten free flour", ["Gluten Free All Purpose Flour", "Baking Goods"], ["All Purpose Flour", "Baking Goods"]],
    ["Chicken, whole", ["Whole Young Chicken", meat], ["Boneless Skinless Chicken Breast", meat]], ["Peaches in syrup", ["Peach Slices in Heavy Syrup", cans], ["Fresh Peaches", fresh]], ["Maple syrup", ["Pure Maple Syrup", sauce], ["Sugar Free Maple Syrup", sauce]],
    ["Wine", ["Red Wine", "Wine"], ["Cooking Wine", sauce]], ["Wild rice", ["Wild Rice", dry], ["Long Grain & Wild Rice", dry]], ["Chocolate chips", ["Semi-Sweet Chocolate Chips", "Baking Goods"], ["White Chocolate Chips", "Baking Goods"]],
    ["Mayonnaise", ["Real Mayonnaise", sauce], ["Light Mayonnaise", sauce]], ["Sour cream", ["Kroger® Original Sour Cream", dairy], ["Kroger® Fat Free Sour Cream", dairy]], ["Cream cheese", ["Original Cream Cheese", dairy], ["Reduced Fat Cream Cheese", dairy]],
    ["Peanut butter", ["Creamy Peanut Butter", "Spreads"], ["Reduced Fat Creamy Peanut Butter", "Spreads"]], ["Coconut milk", ["Unsweetened Coconut Milk", cans], ["Lite Coconut Milk", cans]], ["Apples", ["Gala Apples", fresh], ["Apples (with Caramel Dip)", fresh]],
    ["Soy sauce, low sodium", ["Less Sodium Soy Sauce", sauce], ["Kikkoman Soy Sauce", sauce]], ["Chicken broth, low sodium", ["Low Sodium Chicken Broth", cans], ["Chicken Broth", cans]], ["Chili", ["Homestyle Chili", cans], ["Hatch Green Chiles", cans]],
    ["Peas", ["Frozen Sweet Peas", frozen], ["Sugar Snap Peas", fresh]], ["Capers", ["Nonpareil Capers", cans], ["Caper Sauce", sauce]], ["Tahini", ["Organic Tahini", sauce], ["Tahini Sauce", sauce]],
  ] as [string, [string, string], [string, string]][])("%s", (food, right, wrong) => {
    expect(find(food, [p(...right, 9), p(...wrong, 1)])?.product.name).toBe(right[0]);
  });
  it("is not taken alone when it is another food", () => {
    for (const [food, label, category] of [["Peaches, canned in juice", "Fresh Yellow Peach", fresh], ["Frozen yogurt", "Plain Lowfat Yogurt", dairy], ["Beef", "Beef Bones", meat], ["Sirloin", "Ground Sirloin", meat], ["Corn", "Baby Corn", fresh], ["Garlic", "Black Garlic", fresh],
      ["Wine", "Cooking Wine", sauce], ["Chocolate chips", "White Chocolate Chips", "Baking Goods"], ["Cheerios", "Cheerios Cereal Bars", snack], ["Penne", "Penne Pasta Salad", "Deli"], ["Ice", "Vanilla Ice Cream", frozen], ["Pepper", "Green Bell Pepper", fresh], ["Bell pepper", "Ground Black Pepper", spice], ["Beets", "Beet Greens", fresh], ["Gluten free bread", "White Bread", bread], ["Bread (gluten free)", "Wheat Bread", bread], ["Pasta without gluten", "Penne Pasta", dry], ["Lactose free milk", "2% Milk", dairy], ["Kosher chicken", "Chicken Breast", meat], ["Chicken breast, bone in", "Boneless Chicken Breast", meat], ["Milk, dry", "Whole Milk", dairy], ["Butter (plant based)", "Salted Butter", dairy], ["Peaches in syrup", "Fresh Peaches", fresh], ["Mustard", "Mustard Greens", fresh]])
      expect(find(food, [p(label, category)]), `${food} / ${label}`).toBeNull();
  });
  it("is taken when the list asks for the thinner one", () => {
    expect(find("Light mayonnaise", [p("Real Mayonnaise", sauce, 1), p("Light Mayonnaise", sauce, 3)])?.product.name).toBe("Light Mayonnaise");
    expect(find("Light brown sugar", [p("Light Brown Sugar", "Baking Goods")])?.product.name).toBe("Light Brown Sugar");
  });
});

describe("beans, dry and in a can", () => {
  const note = "About 2 lb cooked · 5 meals";
  it("counts what the food weighs after cooking", () => {
    for (const food of ["Lentils", "Chickpeas", "Black beans"]) expect(find(food, [p(`Kroger® Dry ${food}`, dry)], note), food).toMatchObject({ quantity: 1, guess: false });
    expect(find("Black beans", [p("Kroger® Black Beans", cans)], note)).toMatchObject({ quantity: 2, guess: false });
    expect(find("Black beans", [p("Kroger® Black Beans", "Natural & Organic")], note)).toMatchObject({ quantity: 2, guess: true });
    for (const [food, label] of [["Black beans", "Dry Black Beans"], ["Lentils", "Dry Lentils"], ["Split peas", "Dry Green Split Peas"], ["Soybeans", "Dry Soybeans"]]) expect(find(food, [p(label, cans)], note), label).toMatchObject({ quantity: 1, guess: false });
    expect(find("Green lentils", [p("Green Lentils", dry)], note)).toMatchObject({ quantity: 1, guess: false }); expect(find("Lentils", [p("Goya Lentils", cans)], note)?.guess).toBe(true);
    expect(find("Green beans", [p("Fresh Green Beans", fresh)], note)).toMatchObject({ quantity: 2, guess: false });
  });
  it("counts every bottle of a case", () => expect(findFood("Water", { kind: "ml", n: 12_000 }, "drinks", [p("Purified Drinking Water", "Beverages", 4, "24 bottles / 16.9 fl oz")], () => "allowed")).toMatchObject({ quantity: 1, guess: false }));
});

describe("an avoided food", () => {
  const avoids = (name: string, label: string) => avoidedAs([name], label) === "named";
  it.each([
    ["Cheddar cheese", "Finely Shredded Sharp Cheddar"], ["Mozzarella cheese", "String Mozzarella"], ["Mozzarella", "Shredded Mozzarella Cheese"], ["Parmesan cheese", "Grated Parmesan"], ["Feta cheese", "Crumbled Feta"], ["Mayonnaise", "Kroger Real Mayo"], ["Mayo", "Real Mayonnaise"],
    ["Shrimp", "Fried Rice (with Shrimp)"], ["Tree nuts", "Kroger Almond Granola"], ["Mixed nuts", "Chopped Walnuts"], ["Peanuts", "Trail Mix (Contains Peanuts)"], ["Almonds", "Deluxe Mixed Nuts"], ["Almonds", "Trail Mix"], ["Cheese", "Sharp Cheddar Slices"], ["Cheese", "Fresh Mozzarella"], ["Cheese", "Brie Round"],
    ["Soy", "Soybean Oil"], ["Soy", "Organic Soy Beans"], ["Soy", "Firm Tofu"], ["Soybeans", "Shelled Soybeans"], ["Fish", "Flounder Fillets"], ["Fish", "Mahi Mahi"], ["Fish", "Chilean Sea Bass"], ["Fish", "Alaskan Pollock"], ["Fish", "Nova Lox"], ["Fish", "Imitation Crab"], ["White fish", "Tilapia Fillets"],
    ["Green chilies", "Chopped Green Chiles"], ["Dairy", "Kroger 2% Milk"], ["Dairy", "Salted Butter"], ["Swiss cheese", "Sliced Swiss"], ["Mushrooms", "Portabella Caps"], ["Milk", "Almond Milk Chocolate"],
    ["Peanut butter", "Kroger Creamy Peanut Butter"], ["Peanut butter", "Peanut Butter Cookies"], ["Almond milk", "Silk Vanilla Almond Milk"], ["Butter beans", "Large Butter Beans"], ["Cheese", "Rice & Cheese"], ["Cheese", "Bean, Rice & Cheese Burrito"], ["Yogurt", "Noosa Coconut Yoghurt"],
    ["Cream", "Coconut Cream Pie"], ["Butter", "Almond Butter Croissants"], ["Cheese", "Kroger Sliced Swiss"], ["Dairy", "Kroger Sliced Swiss"], ["Cheese", "Cheesy Hash Browns"], ["Butter", "Rice, Butter & Herbs"], ["Chilies", "Hatch Green Chile"],
  ])("%s is on the label: %s", (name, label) => expect(avoids(name, label)).toBe(true));
  it("is not a food that the label says it is free of, and the food rules still look at that", () => {
    expect([avoids("Gluten", "Gluten-Free Bread"), avoids("Gluten", "Vital Wheat Gluten"), avoids("Dairy", "Dairy Free Sorbet"), avoids("Dairy", "Dairy Free Cheese")]).toEqual([false, true, false, true]);
    expect(productJudge(ruleCtx({ avoid_allergens: ["wheat"] }))("Gluten free bread")(p("Gluten Free Bread", bread), false)).not.toBe("allowed");
  });
  it.each([["Swiss cheese", "Rainbow Swiss Chard"], ["Milk", "Unsweetened Almond Milk"], ["Dairy", "Creamy Peanut Butter"], ["Butter", "Large Butter Beans"], ["Butter", "Creamy Almond Butter"], ["Cheese", "Swiss Chard"], ["White fish", "Atlantic Salmon"], ["Cheddar cheese", "Mozzarella Cheese"], ["Crab", "Wild Caught Cod"], ["Peanut butter", "Salted Butter"], ["Bell peppers", "Ground Black Pepper"]])(
    "%s is not on the label: %s", (name, label) => expect(avoids(name, label)).toBe(false));
});

describe("a plain food for a person with an allergy", () => {
  const verdict = (food: string, label: string, category = fresh, allergen = "milk", brand: string | null = null) => {
    const judge = productJudge(ruleCtx({ avoid_allergens: [allergen] }))(food);
    return findFood(food, null, aisleOf({ name: food }), [{ ...p(label, category), brand }], judge)?.verdict ?? "none";
  };
  it.each([["Apples", "Gala Apples"], ["Bananas", "Fresh Banana - Each"], ["Kale", "Kale Bunch"], ["Bell pepper, red", "Red Bell Pepper"], ["Sweet potatoes", "Organic Sweet Potatoes - 3 lb Bag"], ["Green beans", "Fresh Green Beans"], ["Potato, baked, with skin", "Russet Potatoes"], ["Grapes, red", "Red Seedless Grapes"]])(
    "%s: %s is cleared", (food, label) => expect(verdict(food, label)).toBe("allowed"));
  it("is cleared under the brand of a farm", () => expect([verdict("Strawberries", "Driscoll's Strawberries", fresh, "milk", "Driscoll's"), verdict("Strawberries", "Driscoll's Strawberries")]).toEqual(["allowed", "unverified"]));
  it.each([
    ["Carrots, with ranch dip", "Carrots with Ranch Dip", fresh, "milk"], ["Almonds", "Roasted Almonds", fresh, "peanut"], ["Walnuts", "Simple Truth Organic Walnuts", "Natural & Organic", "peanut"], ["Stuffed mushrooms", "Stuffed Mushrooms", fresh, "milk"], ["Creamed spinach", "Creamed Spinach", fresh, "milk"],
    ["Buttered corn", "Buttered Corn", fresh, "milk"], ["Chocolate covered strawberries", "Chocolate Covered Strawberries", fresh, "milk"], ["Celery with peanut butter", "Celery with Peanut Butter", fresh, "milk"], ["Tofu", "Firm Tofu", fresh, "wheat"], ["Oats", "Rolled Oats", "Natural & Organic", "milk"],
    ["Eggs", "Large Eggs", "Natural & Organic", "milk"], ["Ground beef", "Ground Beef", "Natural & Organic", "milk"], ["Apples", "Sliced Apples (Fresh)", fresh, "milk"], ["Apples", "Gala Apples", snack, "milk"], ["Broccoli", "Broccoli Florets with Extra", fresh, "milk"],
  ])("%s: %s waits for a look at the label", (food, label, category, allergen) => expect(verdict(food, label, category, allergen)).not.toBe("allowed"));
  it("does not trust a brand that names a dip", () => expect(verdict("Apples", "Crunch Pak Dipperz Apples", fresh, "milk", "Crunch Pak Dipperz")).not.toBe("allowed"));
  it("never takes a dip that hides in brackets", () => expect(verdict("Apples", "Apples (with Caramel Dip)")).toBe("none"));
});
