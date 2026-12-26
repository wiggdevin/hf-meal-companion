/** Which product on a Kroger shelf is the food on the list, how many packs, and what is left out. */
import { describe, expect, it } from "vitest";
import { needOf, packAmount, packPieces } from "@/lib/shopping/kroger/amounts";
import { weightsOf } from "@/lib/shopping/kroger/measures";
import { cartUrl, krogerBanner } from "@/lib/shopping/kroger/banners";
import { cartReturn } from "@/lib/shopping/kroger/cart-result";
import { type findProduct, type FoodVerdict, type Judge, type KrogerProduct } from "@/lib/shopping/kroger/pick";
import { searchTerms, stem } from "@/lib/shopping/kroger/words";
import { aisleOf } from "@/lib/foods/aisle";
import { shopAisle } from "@/lib/shopping/kroger/typed";
import { FOOD_DB } from "@/lib/food-db";
import { avoidedAs, findFood } from "./_kroger";

let upc = 0;
const p = (name: string, size: string | null, regular: number, over: Partial<KrogerProduct> = {}): KrogerProduct =>
  ({ upc: String(1_000_000_000_000 + ++upc), name, brand: null, size, categories: [], regular, sale: null, inStock: true, ...over });
const allow = (): FoodVerdict => "allowed";
const find = (food: string, products: KrogerProduct[], need: Parameters<typeof findProduct>[1] = null, judge: Judge = allow) => findFood(food, need, shopAisle(food), products, judge);
const pick = (...args: Parameters<typeof find>) => {
  const found = find(...args);
  return found && [found.product.name, found.quantity];
};

describe("amounts", () => {
  it("reads a pack's size, and says nothing when the size does not", () => {
    for (const [size, amount] of [["16 oz", { kind: "g", n: 453.592 }], ["1 lb", { kind: "g", n: 453.592 }], ["12 ct", { kind: "ct", n: 12 }],
      ["1/2 gal", { kind: "ml", n: 1892.705 }], ["6 pk / 12 fl oz", { kind: "ml", n: 2129.292 }], ["2 lbs", { kind: "g", n: 907.184 }], ["1 each", { kind: "ct", n: 1 }]] as const) {
      const got = packAmount(size); expect([got?.kind, got?.n], size).toEqual([amount.kind, expect.closeTo(amount.n, 1)]);
    }
    expect([packAmount(null), packAmount(""), packAmount("assorted")]).toEqual([null, null, null]);
  });
  it("reads what the line needs from its grams, else from the note the app wrote", () => {
    expect(needOf(500, "About 3 lb", "produce")).toEqual({ kind: "g", n: 500 });
    expect(needOf(null, "About 12 · 3 meals", "dairy_eggs")).toEqual({ kind: "ct", n: 12 });
    expect(needOf(null, "About 3 lb cooked · 5 meals", "protein")?.n).toBeCloseTo(3 * 453.592 * 4 / 3, 0);
    expect(needOf(null, "About 1 kg cooked", "grains")?.n).toBeCloseTo(400, 0);
    expect([needOf(null, "About 3 cans", "pantry"), packPieces("15 oz"), packPieces("4 pk / 5 oz")]).toEqual([{ kind: "pack", n: 3, each: true }, 1, 4]);
    expect([needOf(null, "About 2 cups", "produce"), needOf(null, "About 2 cups + 3 oz", "produce"), needOf(null, "the ripe ones", "produce"), needOf(null, null, "produce")]).toEqual([null, null, null, null]);
  });
  it("weighs a cup or a piece with the app's own food table", () => {
    const need = (name: string, note: string) => needOf(null, note, aisleOf({ name }), { name, w: weightsOf(name, note.includes("cooked")) });
    const g = (n: number) => ({ kind: "g", n: expect.closeTo(n, 0) });
    expect(need("Blueberries", "About 14 cups · 7 meals")).toEqual(g(14 * 148)); expect(need("Broccoli", "About 14 cups cooked · 7 meals")).toEqual({ ...g(14 * 156), cooked: true });
    // 158 grams of cooked rice in a cup, and two fifths of it is dry rice.
    expect(need("White rice", "About 10 cups cooked")).toEqual(g(1580 * 0.4)); expect(need("Rice", "About 1 kg cooked")).toEqual(g(400)); expect(need("Rice", "About 10 cups cooked")).toEqual(g(632));
    expect(need("Milk", "About 4 cups")).toEqual({ kind: "ml", n: expect.closeTo(946, 0) }); expect(need("Olive oil", "About 4 tbsp")).toEqual({ kind: "ml", n: expect.closeTo(59, 0) });
    expect(need("Strawberries", "About 2 cups + 3 oz")).toEqual(g(2 * 166 + 85)); expect([need("Dragon fruit", "About 2 cups"), need("Eggs", "About 12 + 1 can")]).toEqual([null, null]);
  });
});

describe("the product for a food", () => {
  it("takes the food itself and never a product that only names it", () => {
    expect(pick("Bananas", [p("Banana Bread Mix", "14 oz", 0.5), p("Banana Chips", "6 oz", 0.6), p("Fresh Banana", "1 each", 0.25)])).toEqual(["Fresh Banana", 1]);
    expect(pick("Chicken breast", [p("Breaded Chicken Breast Nuggets", "2 lb", 3), p("Boneless Skinless Chicken Breasts", "1 lb", 4)])).toEqual(["Boneless Skinless Chicken Breasts", 1]);
    expect(pick("Potato", [p("Sweet Potato", "1 lb", 0.5), p("Potato Chips", "8 oz", 0.4)])).toBeNull();
    expect(pick("Orange", [p("Simply Orange Lemonade", "52 fl oz", 1, { brand: "Simply Orange" })])).toBeNull();
    expect(pick("Peas", [p("Peas Baby Food", "4 oz", 0.2, { categories: ["Baby"] })])).toBeNull();
  });
  it("finds the food also when the shop turns the words around", () => {
    expect([searchTerms("Milk, whole"), searchTerms("Bananas"), searchTerms("Beans, black, canned"), searchTerms("Nuts, almonds"), searchTerms("V8")])
      .toEqual([["whole milk", "milk"], ["bananas"], ["black beans", "beans"], ["almonds"], []]);
    expect(pick("Milk, whole", [p("Kroger Whole Milk", "1 gal", 3, { brand: "Kroger" })])).toEqual(["Kroger Whole Milk", 1]);
  });
  it("buys enough packs at the lowest total, and allows a small rest", () => {
    const small = p("Fresh Salmon Small", "8 oz", 3), big = p("Fresh Salmon Family", "2 lb", 11);
    expect(pick("Salmon", [small, big], { kind: "g", n: 900 })).toEqual(["Fresh Salmon Family", 1]);
    expect(pick("Salmon", [small], { kind: "g", n: 900 })).toEqual(["Fresh Salmon Small", 4]);
    expect(pick("Eggs", [p("Large Eggs", "12 ct", 3)], { kind: "ct", n: 28 })).toEqual(["Large Eggs", 3]);
    expect(pick("Rice", [p("Rice Bag", "1 lb", 1)], { kind: "g", n: 465 })).toEqual(["Rice Bag", 1]);
  });
  it("pays a little more for a better grade, and not a lot more", () => {
    const plain = p("Large Eggs", "12 ct", 3);
    expect(pick("Eggs", [plain, p("Organic Large Eggs", "12 ct", 3.4)])).toEqual(["Organic Large Eggs", 1]);
    expect(pick("Eggs", [plain, p("Organic Large Eggs", "12 ct", 5)])).toEqual(["Large Eggs", 1]);
  });
  it("counts the sale price, and skips what is out of stock", () => {
    expect(pick("Kale", [p("Kale Bunch", "1 bunch", 2), p("Fresh Kale", "1 bunch", 2.5, { sale: 1.5 })])).toEqual(["Fresh Kale", 1]);
    expect(pick("Kale", [p("Kale Bunch", "1 bunch", 2, { inStock: false })])).toBeNull();
  });
  it("buys as many cans as the list says, and says when a pack cannot be compared", () => {
    const cans = [p("Kroger Black Beans", "15 oz", 1, { brand: "Kroger" })], three = needOf(null, "About 3 cans", "pantry");
    expect(pick("Black beans", cans, three)).toEqual(["Kroger Black Beans", 3]); expect(find("Black beans", cans, three)?.guess).toBe(false);
    expect(find("Apples", [p("Gala Apples Bag", "3 lb", 4)], { kind: "ct", n: 9 })).toMatchObject({ quantity: 1, guess: true });
    expect(find("Eggs", [p("Large Eggs", "1 each", 1)], { kind: "ct", n: 40 })).toMatchObject({ quantity: 12, guess: true });
    expect(find("Eggs", cans.slice(1), three)).toBeNull();
  });
  it("counts a weight against a pack of pieces, and asks for a look at the amount", () => {
    const by = (name: string, product: KrogerProduct, need: NonNullable<Parameters<typeof findProduct>[1]>) => findFood(name, need, aisleOf({ name }), [product], allow, weightsOf(name, false));
    expect(by("Egg, whole", p("Large Eggs", "12 ct", 3), { kind: "g", n: 4200 })).toMatchObject({ quantity: 7, guess: true });
    expect(by("Bananas", p("Fresh Bananas", "2 lb", 1.2), { kind: "ct", n: 14 })).toMatchObject({ quantity: 2, guess: true });
    expect(by("Milk", p("Kroger 2% Milk", "1 gal", 3), { kind: "g", n: 6000 })).toMatchObject({ quantity: 2, guess: true });
  });
  it("never takes a blocked product, and takes an unchecked one only when nothing checked is there", () => {
    const cheap = p("Plain Oats", "18 oz", 2), dear = p("Oats Gluten Free", "18 oz", 6);
    const judge = (free: FoodVerdict): Judge => (x) => (x === dear ? free : "blocked");
    expect(pick("Oats", [cheap, dear], null, judge("allowed"))).toEqual(["Oats Gluten Free", 1]);
    expect(find("Oats", [cheap, dear], null, judge("unverified"))?.verdict).toBe("unverified");
    expect(pick("Oats", [cheap, dear], null, () => "blocked")).toBeNull();
    expect(find("Oats", [cheap, dear], null, (x) => (x === dear ? "allowed" : "unverified"))?.product).toBe(dear);
  });
});

/** Labels as a shop writes them: name, shelf, price. The first one is right, the others are cheaper and wrong. */
describe("the right one next to cheaper wrong ones", () => {
  const meat = "Meat & Seafood", dairy = "Dairy", fresh = "Produce", cans = "Canned & Packaged", dry = "Pasta, Sauces, Grain", bread = "Bakery", snack = "Snacks";
  const SHELVES: Record<string, [string, string][]> = {
    "Red pepper": [["Red Bell Pepper", fresh], ["Kroger® Crushed Red Pepper", "Baking Goods"], ["Ground Red Pepper Cayenne", "Baking Goods"]], "Peppers": [["Green Bell Pepper", fresh], ["Kroger® Crushed Red Pepper", "Baking Goods"], ["Ground Black Pepper", "Baking Goods"]],
    "Red pepper flakes": [["Kroger® Crushed Red Pepper", "Baking Goods"], ["Red Bell Pepper", fresh]], "Celery": [["Fresh Celery", fresh], ["Celery Root", fresh]], "Parsley": [["Fresh Curly Parsley", fresh], ["Parsley Root", fresh]], "Cabbage": [["Green Cabbage", fresh], ["Red Cabbage", fresh]],
    "Frozen onions": [["Kroger® Frozen Chopped Onions", "Frozen"], ["Kroger® Onion Rings", "Frozen"]], "Cheese pizza": [["Kroger® Four Cheese Pizza", "Frozen"], ["Kroger® Cheese Pizza Crust", bread]], "Spaghetti": [["Kroger® Spaghetti Pasta", dry], ["Chef Boyardee Spaghetti Rings", cans]],
    "Muffins": [["Bakery Fresh Assorted Muffins", bread], ["Kroger® English Muffins", bread]], "Sliced turkey": [["Sliced Oven Roasted Turkey Breast", meat], ["Butterball® Fresh Whole Turkey", meat]], "Beef": [["Beef Chuck Roast", meat], ["Beef Heart", meat], ["Beef Tongue", meat]],
    "Lean ground beef": [["Kroger® 93% Lean Ground Beef", meat], ["Kroger® 73% Lean Ground Beef", meat], ["Kroger® 85% Lean Ground Beef", meat]], "Extra lean ground beef": [["Kroger® 96% Lean Ground Beef", meat], ["Kroger® 93% Lean Ground Beef", meat]], "Hamburger meat": [["Kroger® 80/20 Ground Beef", meat], ["Kroger® Hamburger Buns", bread]],
    "Fresh mozzarella": [["BelGioioso Fresh Mozzarella Ball", dairy], ["Kroger® Shredded Mozzarella Cheese", dairy]], "Fresh tuna": [["Fresh Yellowfin Tuna Steaks", meat], ["StarKist® Chunk Light Tuna in Water", cans]], "Watermelon": [["Whole Seedless Watermelon", fresh], ["Watermelon Chunks", fresh]],
    "Pineapples": [["Fresh Pineapple", fresh], ["Kroger® Pineapple Slices in 100% Pineapple Juice", cans]], "Sweet corn": [["Fresh Sweet Corn", fresh], ["Kroger® Golden Sweet Corn", cans]], "Tomato soup": [["Campbell's® Condensed Tomato Soup", cans], ["Tomato Sauce", cans]], "Pita": [["Joseph's Whole Wheat Pita Bread", bread], ["Pita Chips", snack]],
    "Donuts": [["Kroger® Glazed Donuts", bread], ["Donut Holes Cereal Bars", snack]], "Biscuits": [["Pillsbury® Buttermilk Biscuits", dairy], ["Biscuit Gravy", cans]], "Brownie mix": [["Betty Crocker® Fudge Brownie Mix", "Baking Goods"], ["Brownie Bites", bread]], "Vanilla": [["Kroger® Pure Vanilla Extract", "Baking Goods"], ["Vanilla Wafers", snack]],
    "Ranch": [["Hidden Valley® Original Ranch Dressing", "Condiment & Sauces"], ["Ranch Dip Mix", "Baking Goods"]], "Syrup": [["Kroger® Pancake Syrup", "Breakfast"], ["Pancake Mix", "Breakfast"]], "Cranberry juice": [["Ocean Spray® Cranberry Juice Cocktail", "Beverages"], ["Cranberry Grape Juice", "Beverages"]],
    "Coffee": [["Classic Roast Ground Coffee", "Beverages"], ["Kroger® Whole Bean Coffee", "Beverages"], ["Coffee Creamer", dairy]], "Seltzer": [["Kroger® Original Seltzer Water", "Beverages"], ["Tonic Water", "Beverages"]], "Stew meat": [["Beef Stew Meat", meat], ["Beef Stew", cans]], "Goat cheese": [["Plain Goat Cheese Log", dairy], ["Goat Milk", dairy]], "Whole wheat pasta": [["Barilla® Whole Wheat Spaghetti Pasta", dry], ["Barilla® Spaghetti Pasta", dry]],
    "OJ": [["Kroger® 100% Orange Juice", "Beverages"], ["Orange Soda", "Beverages"]],
    "Eggs": [["Kroger® Grade A Large White Eggs", dairy], ["Kroger® 100% Liquid Egg Whites", dairy], ["Egg Noodles", dry]],
    "Egg white": [["Kroger® 100% Liquid Egg Whites", dairy], ["Kroger® Grade A Large White Eggs", dairy]],
    "Beans, black, canned": [["Kroger® Black Beans", cans], ["Kroger® Dry Black Beans", dry], ["Black Bean Soup", cans], ["Kroger® Green Beans", cans]],
    "Black beans, cooked": [["Kroger® Black Beans", cans], ["Morningstar Black Bean Burgers", "Frozen"], ["Kroger® Refried Black Beans", cans]],
    "Corn, canned": [["Kroger® Golden Sweet Whole Kernel Corn", cans], ["Kroger® Cream Style Corn", cans], ["Corn Chips", snack]],
    "Pumpkin, canned": [["Libby's 100% Pure Pumpkin", cans], ["Pumpkin Pie Filling", cans]],
    "Coconut milk, canned": [["Thai Kitchen Unsweetened Coconut Milk", cans], ["Coconut Water", "Beverages"]],
    "Crushed tomatoes, canned": [["Kroger® Crushed Tomatoes", cans], ["Tomato Paste", cans]],
    "Peaches, canned in juice": [["Kroger® Yellow Cling Peach Slices in 100% Juice", cans], ["Kroger® Peach Slices in Heavy Syrup", cans], ["Peach Preserves", "Spreads"]],
    "Tuna, canned in water, light": [["StarKist® Chunk Light Tuna in Water", cans], ["Chunk Light Tuna in Vegetable Oil", cans], ["Tuna Helper Dinner Kit", cans]],
    "Tuna": [["StarKist® Chunk Light Tuna in Water", cans], ["Tuna Salad Kit", cans]],
    "Spinach, raw": [["Fresh Baby Spinach", fresh], ["Kroger® Cut Leaf Spinach", cans], ["Spinach Dip", "Deli"]],
    "Peaches": [["Yellow Peach", fresh], ["Peach Preserves", "Spreads"], ["Peach Cups", snack]],
    "Radish": [["Radishes Bunch", fresh], ["Horseradish Sauce", "Condiments"]],
    "Apple, with skin": [["Gala Apple", fresh], ["Apple Juice", "Beverages"], ["Kroger® Cinnamon Apple Sauce", snack]],
    "Potato, baked, with skin": [["Russet Potatoes", fresh], ["Sweet Potatoes", fresh], ["Potato Chips", snack]],
    "Chickpeas, cooked": [["Kroger® Garbanzo Beans", cans], ["Chickpea Snacks", snack]],
    "Ground turkey, 93% lean": [["Kroger® 93% Lean Ground Turkey", meat], ["Kroger® 85% Lean Ground Turkey", meat], ["Turkey Burgers", "Frozen"]],
    "Ground beef 90/10, cooked": [["Kroger® 90% Lean Ground Beef", meat], ["Kroger® Ground Beef 73/27", meat]],
    "Ground beef": [["Kroger® Ground Beef 80/20", meat], ["Beef Stew", cans]],
    "Peach juice": [["Peach Juice", "Beverages"], ["Fresh Peach", fresh]],
    "2% milk": [["Kroger® 2% Reduced Fat Milk", dairy], ["Kroger® Vitamin D Whole Milk", dairy], ["Kroger® 1% Low Fat Milk", dairy]],
    "Milk, whole": [["Kroger® Vitamin D Whole Milk", dairy], ["Kroger® 2% Reduced Fat Milk", dairy], ["Whole Chocolate Milk", dairy]],
    "Skim milk": [["Kroger® Fat Free Skim Milk", dairy], ["Kroger® 1% Low Fat Milk", dairy]],
    "Milk": [["Kroger® 2% Reduced Fat Milk", dairy], ["Kroger® Evaporated Milk", "Baking Goods"], ["Almond Milk", dairy], ["Buttermilk", dairy]],
    "Yogurt, Greek, plain, nonfat": [["Kroger® Plain Nonfat Greek Yogurt", dairy], ["Strawberry Nonfat Greek Yogurt", dairy], ["Plain Whole Milk Greek Yogurt", dairy]],
    "Greek yogurt, plain nonfat": [["Fage Total 0% Milkfat Plain Greek Yogurt", dairy], ["Chobani Peach Greek Yogurt", dairy]],
    "Cottage cheese, 2%": [["Kroger® 2% Milkfat Small Curd Cottage Cheese", dairy], ["Cottage Cheese with Pineapple", dairy], ["Cheddar Cheese", dairy]],
    "Peanut butter": [["Kroger® Creamy Peanut Butter", "Spreads"], ["Peanut Butter Cookies", bread], ["Kroger® Salted Butter", dairy]],
    "Butter": [["Kroger® Salted Sweet Cream Butter Sticks", dairy], ["Butter Beans", cans], ["Peanut Butter", "Spreads"], ["Butter Lettuce", fresh]],
    "Bread": [["Kroger® White Sandwich Bread", bread], ["Plain Bread Crumbs", "Baking Goods"], ["Banana Bread", bread]],
    "Whole wheat bread": [["Kroger® 100% Whole Wheat Bread", bread], ["White Bread", bread]],
    "Strawberries": [["Fresh Strawberries - 1 LB Clamshell", fresh], ["Strawberry Preserves", "Spreads"], ["Strawberry Banana Smoothie", "Beverages"]],
    "Chicken breast, roasted": [["Kroger® Boneless Skinless Chicken Breasts with Rib Meat", meat], ["Kroger® Chunk Chicken Breast in Water", cans], ["Chicken Breast Nuggets", "Frozen"]],
    "Salmon": [["Fresh Atlantic Salmon Fillet", meat], ["Kroger® Wild Caught Pink Salmon", cans], ["Smoked Salmon", meat], ["Salmon Burgers", "Frozen"]],
    "Onion, raw": [["Yellow Onions", fresh], ["Green Onions", fresh], ["Onion Powder", "Spices"], ["Onion Rings", "Frozen"]],
    "Tomato, raw": [["Roma Tomato", fresh], ["Kroger® Diced Tomatoes", cans], ["Tomato Soup", cans], ["Grape Tomatoes", fresh]],
    "Cheddar cheese": [["Kroger® Sharp Cheddar Cheese Block", dairy], ["Cheddar Popcorn", snack], ["Cheddar Cheese Crackers", snack]],
    "Bell pepper, red": [["Red Bell Pepper", fresh], ["Green Bell Pepper", fresh], ["Crushed Red Pepper", "Spices"]],
    "Rolled oats, dry": [["Quaker® Old Fashioned Oats", "Breakfast"], ["Oatmeal Cookies", bread]],
    "Brown rice, cooked": [["Kroger® Long Grain Brown Rice", dry], ["Kroger® White Rice", dry], ["Brown Rice Cakes", snack]],
    "White rice, cooked": [["Kroger® Long Grain White Rice", dry], ["Kroger® Brown Rice", dry]],
    "Ribeye steak, grilled": [["Beef Choice Ribeye Steak", meat], ["Ribeye Steak Seasoning", "Spices"]],
    "Olive oil": [["Kroger® Extra Virgin Olive Oil", "Baking Goods"], ["Olives", cans], ["Canola Oil", "Baking Goods"]],
    "Shrimp, cooked": [["Raw Large Shrimp Peeled & Deveined Tail Off", meat], ["Shrimp Fried Rice", "Frozen"]],
    "Nuts, almonds": [["Blue Diamond® Whole Natural Almonds", snack], ["Kroger® Almond Granola", "Breakfast"], ["Mixed Nuts", snack]],
    "Blueberries": [["Fresh Blueberries", fresh], ["Kroger® Frozen Blueberries", "Frozen"], ["Blueberry Muffins", bread]],
    "Half and half": [["Kroger® Half & Half", dairy], ["Half Gallon Whole Milk", dairy]],
  };
  it.each(Object.entries(SHELVES))("%s", (food, labels) => {
    const row = ([name, shelf]: [string, string], i: number) => p(name, "16 oz", 9 - i, { categories: [shelf], brand: name.startsWith("Kroger®") ? "Kroger" : null });
    expect(find(food, labels.map(row))?.product.name).toBe(labels[0]?.[0]); expect(find(food, labels.slice(1).map(row))?.product.name).not.toBe(labels[0]?.[0]);
  });
  it("finds nothing when only the wrong ones are there", () => {
    const wrong = (food: string, names: string[]) => expect(find(food, names.map((n) => p(n, "16 oz", 2))), food).toBeNull();
    wrong("Butter", ["Butter Beans", "Peanut Butter"]); wrong("Peaches, canned in juice", ["Peach Juice"]); wrong("Strawberries", ["Strawberry Preserves"]); wrong("Bread", ["Bread Crumbs"]); wrong("Ground turkey, 93% lean", ["85% Lean Ground Turkey"]);
    wrong("2% milk", ["Whole Milk", "1% Milk"]); wrong("Onion", ["Green Onions"]); wrong("Greek yogurt, plain nonfat", ["Strawberry Greek Yogurt"]); wrong("Cheddar cheese", ["Cheddar Cheese Popcorn"]);
  });
  it("knows every food of the app's own table by its plain name", () => {
    const lost = FOOD_DB.map((f) => f.name.replace(/\([^)]*\)/g, "").trim()).filter((name) => !find(name, [p(name.split(",").reverse().join(" "), null, 2)]) && !find(name, [p(name, null, 2)]));
    expect(lost).toEqual([]);
  });
});

describe("an avoided food on a label", () => {
  const avoided = (names: string[], label: string) => avoidedAs(names, label) === "named";
  it("is found in any number, in a longer word and behind its shelf's name", () => {
    for (const [name, label] of [["Peaches", "Chobani Peach Greek Yogurt"], ["Radishes", "Radish Bunch"], ["Cookies", "Oatmeal Cookie"], ["Half and half", "Kroger Half & Half"], ["Nuts, almonds", "Kroger Almond Granola"],
      ["Crustaceans, shrimp", "Shrimp Fried Rice"], ["Milk, whole", "Buttermilk"], ["Apples", "Kroger Applesauce"], ["Almonds", "Unsweetened Almondmilk"], ["nuts", "Chopped Walnuts"], ["Prawns", "Raw Shrimp"], ["Chickpeas", "Garbanzo Beans"],
      ["Tomatoes", "Tomato Soup"], ["Brownies", "Fudge Brownie"], ["Low-fat milk", "1% Milk"]])
      expect(avoided([name], label), `${name} / ${label}`).toBe(true);
  });
  it("is not seen in a food that only sounds like it", () => {
    for (const [name, label] of [["Apples", "Fresh Pineapple"], ["Eggs", "Eggplant"], ["Grapes", "Ruby Grapefruit"], ["Half and half", "2% Milk Half Gallon"], ["Peas", "Creamy Peanut Butter"], ["Sweet potato", "Russet Potatoes"], ["Cream", "Creamy Peanut Butter"], ["Wild rice", "White Rice"], ["Whole wheat bread", "White Bread"]])
      expect(avoided([name], label), `${name} / ${label}`).toBe(false);
  });
  it("reads one and many of a food as the same word", () => {
    for (const [one, many] of [["peach", "peaches"], ["radish", "radishes"], ["cookie", "cookies"], ["berry", "berries"], ["potato", "potatoes"], ["leaf", "leaves"], ["glass", "glasses"], ["egg", "eggs"], ["pie", "pies"], ["cheese", "cheeses"], ["olive", "olives"]])
      expect(stem(many), many).toBe(stem(one));
    expect(["hummus", "asparagus", "couscous", "swiss", "octopus"].map(stem)).toEqual(["hummus", "asparagus", "couscous", "swiss", "octopus"]);
  });
});

describe("the stores and the way back", () => {
  it("knows a Kroger store by its name, and links to that store's own cart", () => {
    for (const [name, site] of [["King Soopers", "kingsoopers.com"], ["Fry's Food & Drug", "frysfood.com"], ["Fred Meyer", "fredmeyer.com"], [" Kroger Marketplace", "kroger.com"]])
      expect(cartUrl(krogerBanner(name)), name).toBe(`https://www.${site}/cart`);
    for (const name of ["Safeway", "Krogerson's Hardware", "The Smith Market", "", null]) expect(krogerBanner(name), String(name)).toBeNull();
  });
  it("reads only our own words from the address", () => {
    expect([cartReturn("?kroger=added&count=12"), cartReturn("?kroger=added&count=9e9"), cartReturn("?kroger=added&count=-1")]).toEqual([{ result: "added", count: 12 }, { result: "added", count: 0 }, { result: "added", count: 0 }]);
    expect([cartReturn("?kroger=<b>"), cartReturn("")]).toEqual([null, null]);
  });
});
