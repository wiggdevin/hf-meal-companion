/** What a person writes on a list: amounts in the name, notes in brackets, "no onions". Each is read once, for the search, the match and the amount. What only the person can read is left to them. */
import { describe, expect, it } from "vitest";
import { FOOD_DB } from "@/lib/food-db";
import { needOf, packAmount } from "@/lib/shopping/kroger/amounts";
import { weightsOf } from "@/lib/shopping/kroger/measures";
import { readLine } from "@/lib/shopping/kroger/line";
import type { KrogerProduct } from "@/lib/shopping/kroger/pick";
import { plainFood, readTyped, shopAisle } from "@/lib/shopping/kroger/typed";
import { readWanted } from "@/lib/shopping/kroger/words";
import { avoidedAs, findFood } from "./_kroger";

const LB = 453.592;
type Pack = readonly [name: string, category: string, price: number, size?: string];
const product = ([name, category, regular, size = "16 oz"]: Pack, i: number): KrogerProduct => ({ upc: String(1_000_000_000_000 + i), name, brand: null, size, categories: [category], regular, sale: null, inStock: true });
/** The same steps as the basket on the server. */
function find(line: string, shelf: readonly Pack[], note: string | null = null, offered = false) {
  const read = readLine({ name: line, note }, offered);
  if (!read) return "yourself" as const;
  const { name, amount, sure, unread } = read, aisle = shopAisle(name), w = weightsOf(name, /\bcooked\b/.test(note ?? "")), need = needOf(null, note, aisle, { name, w }) ?? amount;
  const hit = findFood(name, need, aisle, shelf.map(product), () => "allowed", w);
  return hit && { ...hit, guess: hit.guess || unread, verdict: sure ? hit.verdict : "unverified" as const };
}
const got = (...args: Parameters<typeof find>) => { const hit = find(...args); return hit === "yourself" || !hit ? hit : [hit.product.name, hit.quantity, hit.guess ? "look" : "sure", hit.verdict]; };

describe("an amount in the name", () => {
  it.each([
    ["2 lbs ground beef", "Ground beef", "g", 2 * LB], ["10 lb potatoes", "Potatoes", "g", 10 * LB], ["potatoes 10lb", "Potatoes", "g", 10 * LB], ["3 pounds of ground beef", "Ground beef", "g", 3 * LB], ["1 1/2 lb turkey", "Turkey", "g", 1.5 * LB], ["1/2 lb. turkey", "Turkey", "g", LB / 2],
    ["Potatoes (5 lb bag)", "Potatoes", "g", 5 * LB], ["5 lb bag of potatoes", "Potatoes", "g", 5 * LB], ["2 kilos rice", "Rice", "g", 2000], ["16 oz spinach", "Spinach", "g", LB], ["Coke 2 L", "Coke", "ml", 2000], ["half gallon milk", "Milk", "ml", 1892.705], ["Milk, 1 gallon", "Milk", "ml", 3785.41], ["8 fl oz cream", "Cream", "ml", 236.588], ["500 grams rice", "Rice", "g", 500], ["about 2 kilograms rice", "Rice", "g", 2000],
    ["2 dozen eggs", "Eggs", "ct", 24], ["2 doz eggs", "Eggs", "ct", 24], ["ten eggs", "Eggs", "ct", 10], ["a dozen eggs", "Eggs", "ct", 12], ["18 ct eggs", "Eggs", "ct", 18], ["Eggs 18ct", "Eggs", "ct", 18], ["Eggs 18", "Eggs", "ct", 18], ["4 eggs", "Eggs", "ct", 4], ["bananas 6", "Bananas", "ct", 6], ["4-5 bananas", "Bananas", "ct", 5], ["1 pineapple", "Pineapple", "ct", 1], ["an avocado", "Avocado", "ct", 1], ["4 ears of corn", "Corn", "ct", 4], ["3 cloves garlic", "Garlic", "ct", 3], ["Eggs, 1 dozen", "Eggs", "ct", 12], ["6 bananas", "Bananas", "ct", 6], ["two avocados", "Avocados", "ct", 2], ["Bananas x6", "Bananas", "ct", 6], ["Chicken breast x3", "Chicken breast", "ct", 3], ["18 eggs", "Eggs", "ct", 18], ["Soda 12 pack", "Soda", "ct", 12],
    ["1½ lb salmon", "Salmon", "g", 1.5 * LB], ["2-3 lbs chicken", "Chicken", "g", 3 * LB], ["1 lb pasta x2", "Pasta", "g", 2 * LB], ["4 sticks of butter", "Butter", "g", LB], ["Gallon of milk", "Milk", "ml", 3785.41], ["Milk (gallon)", "Milk", "ml", 3785.41], ["Milk 1 gallon 2%", "Milk 2%", "ml", 3785.41], ["14.5 oz can tomatoes", "Tomatoes, canned", "g", 411.07],
    ["2 milks", "Milks", "pack", 2], ["2 whole milk", "Whole milk", "pack", 2], ["10 tortillas", "Tortillas", "pack", 10], ["hot dogs x2", "Hot dogs", "pack", 2], ["strawberries x2", "Strawberries", "pack", 2], ["butter x2", "Butter", "pack", 2], ["1 block cheddar", "Cheddar, block", "pack", 1], ["2 pkgs bacon", "Bacon", "pack", 2], ["4 (14 oz) cans diced tomatoes", "Diced tomatoes, canned", "pack", 4], ["Milk x2", "Milk", "pack", 2], ["2x milk", "Milk", "pack", 2], ["eggs x2", "Eggs", "pack", 2], ["2 breads", "Breads", "pack", 2], ["Ground beef (2)", "Ground beef", "pack", 2], ["ground beef x3", "Ground beef", "pack", 3],
    ["3 cans black beans", "Black beans, canned", "pack", 3], ["1 can of beans", "Beans, canned", "pack", 1], ["2 16 oz cans tomatoes", "Tomatoes, canned", "pack", 2], ["2 bunches kale", "Kale", "pack", 2], ["1 bunch thyme", "Thyme, fresh", "pack", 1], ["bunch of rosemary", "Rosemary, fresh", "pack", 1], ["2 16 oz hot dogs", "Hot dogs", "pack", 2], ["a loaf of bread", "Bread", "pack", 1], ["Head of lettuce", "Lettuce", "pack", 1], ["bag of apples", "Apples", "pack", 1],
  ] as const)("%s", (line, name, kind, n) => expect(readTyped(line)).toMatchObject({ name, amount: { kind, n: expect.closeTo(n, 1) }, unread: false }));
  it.each(["7 grain bread", "Seven grain bread", "2% milk", "2 percent milk", "80/20 ground beef", "Ground beef 90/10", "100% whole wheat bread", "7up", "5 spice powder", "12 inch tortillas", "3 bean salad", "3 cheese tortellinis", "Half and half", "Vodka / spirits, 80 proof", "V8", "Bananas", "Apples (bag)", "6", "2 lb", "", "Constructor"])(
    "%s names a food and no amount", (line) => expect(readTyped(line)).toMatchObject({ name: line, amount: null }));
  it.each([["1 cup sugar", "Sugar", false], ["1 tsp salt", "Salt", false], ["2 cups rolled barley flakes", "Rolled barley flakes", false], ["3 cups flour", "Flour", true]] as const)("%s is in one pack", (line, name, unread) => expect(readTyped(line)).toEqual({ name, amount: { kind: "pack", n: 1 }, unread }));
  it.each([["1 dz eggs", "Eggs", "ct", 12], ["2 8oz cream cheese", "Cream cheese", "pack", 2], ["2 16 oz pasta", "Pasta", "pack", 2], ["bag apples", "Apples", "pack", 1], ["case of soda", "Soda", "pack", 1], ["2 pineapples", "Pineapples", "ct", 2], ["2 zucchinis", "Zucchinis", "ct", 2], ["6 corn", "Corn", "ct", 6], ["3 peppers", "Peppers", "ct", 3], ["2 1/2 lb beef", "Beef", "g", 2.5 * LB], ["2 10lb potatoes", "Potatoes", "g", 20 * LB], ["3 5 lb chicken breast", "Chicken breast", "g", 15 * LB]] as const)(
    "%s is an amount too", (line, name, kind, n) => expect(readTyped(line)).toMatchObject({ name, amount: { kind, n: expect.closeTo(n, 1) }, unread: false }));
  it("says so when it leaves a number unread", () => expect(["Heinz 57", "Milk 2", "5 lb bag 3 potatoes", "Bananas", "7 grain bread", "2% milk", "80/20 ground beef"].map((l) => readTyped(l).unread)).toEqual([true, true, true, false, false, false, false]));
  it("is what goes in the cart", () => {
    const beef: Pack[] = [["80/20 Ground Beef", "Meat", 6, "1 lb"]], eggs: Pack[] = [["Large Eggs", "Dairy", 3, "12 ct"]], beans: Pack[] = [["Black Beans", "Canned", 1, "15 oz"], ["Dry Black Beans", "Pasta, Sauces, Grain", 0.5]];
    expect([got("2 lbs ground beef", beef), got("ground beef x3", beef), got("2 dozen eggs", eggs), got("eggs x2", eggs), got("6 large eggs", eggs), got("3 cans black beans", beans)]).toEqual([["80/20 Ground Beef", 2, "sure", "allowed"], ["80/20 Ground Beef", 3, "sure", "allowed"],
      ["Large Eggs", 2, "sure", "allowed"], ["Large Eggs", 2, "sure", "allowed"], ["Large Eggs", 1, "sure", "allowed"], ["Black Beans", 3, "sure", "allowed"]]);
    // A note that is only an amount counts like one in the name.
    expect([got("Ground beef", beef, "3 lb")?.[1], got("Eggs", eggs, "3 dozen")?.[1], got("Eggs", eggs, "About 14 · 7 meals")?.[1]]).toEqual([3, 3, 2]);
    expect([got("Black beans", beans, "2 cans"), got("Eggs", eggs, "on sale")]).toEqual([["Black Beans", 2, "sure", "allowed"], ["Large Eggs", 1, "sure", "allowed"]]);
    // The note of the app counts before what stands in the name.
    expect(got("2 lbs ground beef", beef, "About 4 lb")?.[1]).toBe(4);
  });
});

describe("a line that only the person can read", () => {
  /** Every food that could be meant and every one that must not be: none of them is taken. */
  const all: Pack[] = ["Noodles", "Egg Noodles", "Gluten Free Egg Noodles", "Granola", "Nut Granola", "Gluten Free Nut Granola", "Trail Mix", "Peanut Trail Mix", "Almond Cashew Trail Mix", "White Bread", "Egg Bread", "Gluten Free Bread", "Dairy Free Egg Bread", "Whole Milk", "Oat Milk", "Almond Milk", "Pepperoni Pizza",
    "Pork Sausage Links", "Dried Apricots", "Black Tea", "Lager Beer", "Wheat Crackers", "Egg Pasta", "Medium Salsa", "Onion Salsa", "Orange Juice", "Coke Zero"].map((name) => [name, "Any", 1]);
  it.each(["Noodles (egg allergy)", "Tortillas (corn allergy)", "Granola (for Ben, allergic to nuts)", "Trail mix (w/o peanuts)", "Milk (soy allergy)", "Bread (sesame allergy)", "Granola (avoid nuts)", "Granola (can't have nuts)", "Cereal (doesn't eat nuts)", "Milk (anything but almond)", "Bread (hold the sesame)", "Noodles (no gluten, egg)", "Noodles (gluten free, egg)",
    "Bread (no milk, eggs)", "Trail mix, no peanuts, almonds or cashews", "Crackers (no sesame, wheat)", "No tree nuts granola", "Granola, no tree nuts", "Granola without any nuts", "Egg and gluten free pasta", "Nut and gluten free granola", "Nut & peanut free granola", "Bread (egg and dairy free)", "Bread (egg/dairy free)", "Egg, gluten free pasta", "Pizza, no meat",
    "Meat free sausages", "Bread, not gluten", "Dried apricots (no sulfites)", "Caffeine free tea", "Alcohol free beer", "Bread (celiac)", "Bread (gluten intolerant)", "Milk (lactose intolerant)", "Peanut free trail mix", "Onion free salsa", "Salsa (no onions)", "Orange juice (no pulp)", "Milk (for my vegan friend)", "Bread (for my gluten problem)", "No gluten bread",
    "Oat or almond milk", "Coke zero", "Bread (whichever)", "Ground beef (halal)", "Bread (keto)"])("%s", (line) => { expect(find(line, all)).toSatisfy((hit) => hit === "yourself" || hit === null); });
  it.each(["Pasta, gluten", "Pasta (gluten!)", "Bread gluten?", "Nuts", "Fish", "2 boxes cereal", "Fresh fruit", "Vegetables"])("%s", (line) => expect(find(line, all)).toBe("yourself"));
  it("reads a zero like the word for it, and wheat gluten as a food", () => {
    expect([got("Bread (0 gluten)", all)?.[0], got("Vital wheat gluten", [["Vital Wheat Gluten", "Baking Goods", 5]])?.[0], got("Milk (A2)", [["Whole Milk", "Dairy", 1], ["A2 Whole Milk", "Dairy", 5]])?.[0]]).toEqual(["Gluten Free Bread", "Vital Wheat Gluten", "A2 Whole Milk"]);
  });
  it("counts the person's own note like brackets, and never the one the app wrote", () => {
    expect([got("Bread", all, "Ben is celiac"), got("Granola", all, "no nuts please"), got("Bread", all, "gluten free")?.[0], got("Milk", all, "oat")?.[0], got("Whole milk", all, "About 3 cups · 2 meals")?.[0]]).toEqual(["yourself", null, "Gluten Free Bread", "Oat Milk", "Whole Milk"]);
  });
  it("is not a person's wish when the app's own food table says it", () => {
    for (const food of FOOD_DB) expect(readLine({ name: food.name, note: "About 2 cups · 2 meals" }, true), food.name).toMatchObject({ sure: true, own: false });
    expect([got("Tuna, canned in water, without salt, drained solids", [["Chunk Light Tuna in Water", "Canned", 1]], null, true), got("Tortillas (8-inch)", [["Flour Tortillas", "Bakery", 3]], null, true)]).toEqual([["Chunk Light Tuna in Water", 1, "sure", "allowed"], ["Flour Tortillas", 1, "look", "unverified"]]);
    expect(readLine({ name: "Fish, branzino", note: null }, true)).toBeNull();
  });
  it("is one when the label says it in the same words", () => {
    expect([got("Granola, no nuts", [["Granola", "Cereal", 1], ["Nut Free Granola", "Cereal", 9]])?.[0], got("Watermelon (no seeds)", [["Seedless Watermelon", "Produce", 5, "1 each"]])?.[3], got("Corn, no salt added", [["Whole Kernel Corn", "Canned", 1], ["No Salt Added Whole Kernel Corn", "Canned", 2]])?.[0], got("Chicken breast, no skin", [["Skinless Chicken Breast", "Meat", 4]])?.[0]])
      .toEqual(["Nut Free Granola", "allowed", "No Salt Added Whole Kernel Corn", "Skinless Chicken Breast"]);
  });
  it.each([
    ["Low sodium chicken broth", "Chicken Broth", "Chicken Broth 33% Less Sodium"], ["Chicken broth, reduced sodium", "Chicken Broth", "Low Sodium Chicken Broth"], ["Applesauce, no sugar", "Applesauce", "Unsweetened Applesauce"], ["Unsweetened almond milk", "Almond Milk", "Unsweet Almondmilk"],
    ["Black beans, no salt added", "Black Beans", "No Salt Added Black Beans"], ["Peanuts, unsalted", "Salted Peanuts", "Unsalted Peanuts"], ["Salmon, wild", "Atlantic Salmon Fillet", "Wild Caught Atlantic Salmon Fillet"], ["Tofu, firm", "Silken Tofu", "Extra Firm Tofu"], ["Mayonnaise, light", "Real Mayonnaise", "Lite Mayonnaise"],
  ])("takes the label that says it for %s, and else the person looks", (line, plain, right) => {
    expect([got(line, [[plain, "Any", 1], [right, "Any", 6]]), got(line, [[plain, "Any", 1]])?.[3]]).toEqual([[right, 1, "sure", "allowed"], "unverified"]);
  });
  it("does not make cage free eggs or free range eggs another food", () => expect([got("Cage free eggs", [["Large Eggs", "Dairy", 2, "12 ct"], ["Large Cage Free Eggs", "Dairy", 4, "12 ct"]])?.[0], got("Free range eggs", [["Large Eggs Free Range", "Dairy", 4, "12 ct"]])?.[0]]).toEqual(["Large Cage Free Eggs", "Large Eggs Free Range"]));
  it("asks for a look at the label when no one there is organic", () => expect([got("organic milk", [["Whole Milk", "Dairy", 2], ["Organic Whole Milk", "Dairy", 6]]), got("organic milk", [["Whole Milk", "Dairy", 2]])]).toEqual([["Organic Whole Milk", 1, "sure", "allowed"], ["Whole Milk", 1, "sure", "unverified"]]));
  it("is nothing for a grocery shelf", () => { for (const line of ["Paper towels", "Dish soap", "Cat food", "AA batteries", "Razors", "Snack bags", "Ziploc bags", "2 boxes tissues"]) expect(readLine({ name: line, note: null }, false), line).toBeNull(); expect(readLine({ name: "Sponge cake", note: null }, false)).not.toBeNull(); });
});

describe("how many", () => {
  const each = (name: string, size: string, category = "Any"): Pack[] => [[name, category, 2, size]];
  it.each([
    ["10 tortillas", each("Flour Tortillas", "10 ct"), 1, "sure"], ["8 hot dog buns", each("Hot Dog Buns", "8 ct"), 1, "sure"], ["12 popsicles", each("Popsicles", "12 ct"), 1, "sure"], ["4 russet potatoes", each("Russet Potatoes", "5 lb"), 1, "look"], ["3 yellow onions", each("Yellow Onions", "3 lb"), 1, "look"], ["6 roma tomatoes", each("Roma Tomatoes", "1 lb"), 1, "look"], ["4 gala apples", each("Gala Apples", "3 lb"), 1, "look"],
    ["3 red bell peppers", each("Red Bell Pepper", "1 each"), 3, "sure"], ["bananas 6", each("Fresh Banana", "1 each"), 6, "sure"], ["2 whole milk", each("Whole Milk", "1 gal"), 2, "look"], ["3 ground beef", each("Ground Beef", "1 lb"), 3, "look"], ["4 (14 oz) cans diced tomatoes", each("Diced Tomatoes", "14.5 oz", "Canned"), 4, "sure"], ["Heinz 57", each("Heinz 57 Sauce", "10 oz"), 1, "look"],
    ["2 boxes granola bars", each("Granola Bars", "6 ct / 1.49 oz"), 2, "sure"], ["2 packs hot dogs", each("Beef Hot Dogs", "10 ct / 15 oz"), 2, "sure"], ["4 cans tuna", each("Chunk Light Tuna in Water", "4 ct / 5 oz"), 1, "sure"], ["4 sticks of butter", each("Salted Butter Sticks", "16 oz"), 1, "sure"], ["butter x2", each("Salted Butter", "16 oz"), 2, "sure"], ["canned corn x2", each("Whole Kernel Corn", "15 oz", "Canned"), 2, "sure"],
    ["hamburger buns x2", each("Hamburger Buns", "8 ct"), 2, "sure"], ["3 frozen pizzas", each("Frozen Cheese Pizza", "9.8 oz", "Frozen"), 3, "look"], ["5 eggs", each("Large White Eggs", "12 ct"), 1, "sure"], ["18 ct eggs", [["Large Eggs", "Dairy", 2, "12 ct"], ["Large Eggs", "Dairy", 3, "18 ct"]], 1, "sure"], ["bunch of bananas", each("Fresh Banana", "1 each"), 1, "look"], ["24 pack water", each("Purified Drinking Water Bottles", "24 pk / 16.9 fl oz"), 1, "sure"],
  ] as [string, Pack[], number, string][])("%s", (line, shelf, quantity, sure) => expect(got(line, shelf)?.slice(1, 3)).toEqual([quantity, sure]));
  it("is one case of many bottles, and not one bottle", () => {
    const bottle: Pack = ["Cola Soda", "Beverages", 2, "2 L"], cans: Pack = ["Cola Soda Cans", "Beverages", 7, "12 pk / 12 fl oz"];
    expect([got("case of soda", [bottle, cans]), got("case of soda", [bottle])]).toEqual([["Cola Soda Cans", 1, "sure", "allowed"], ["Cola Soda", 1, "look", "allowed"]]);
  });
  it("is for the person to look at when a pack holds much more than the meals need", () => {
    const ham: Pack[] = [["Spiral Sliced Ham", "Meat & Seafood", 20, "8 lb"]]; expect([got("Ham", ham, "About 14 oz")?.[2], got("Ham", ham, "About 5 lb")?.[2]]).toEqual(["look", "sure"]);
  });
  it("is a bag of coffee and not one bottle of it", () => expect(got("Coffee", [["Black Unsweetened Coffee", "Beverages", 2, "11 fl oz"], ["Classic Roast Ground Coffee", "Beverages", 9, "12 oz"]])?.[0]).toBe("Classic Roast Ground Coffee"));
  it("takes the pack that holds enough, not the cheapest one", () => {
    expect([got("gallon of milk", [["2% Milk", "Dairy", 2.79, "1 gal"], ["2% Milk", "Dairy", 1.79, "1/2 gal"]]), find("20 lb bag rice", [["White Rice", "Pasta", 1.19, "16 oz"], ["White Rice", "Pasta", 15.99, "20 lb"]]), got("bag of apples", [["Gala Apple", "Produce", 0.9, "1 each"], ["Gala Apples Bag", "Produce", 4.49, "3 lb"]])])
      .toEqual([["2% Milk", 1, "sure", "allowed"], expect.objectContaining({ quantity: 1, product: expect.objectContaining({ size: "20 lb" }) }), ["Gala Apples Bag", 1, "sure", "allowed"]]);
    expect(got("Banana", [["Fresh Banana", "Produce", 0.29, "1 each"], ["Fresh Bananas", "Produce", 1.2, "2 lb"]], "About 14 · 7 meals")).toEqual(["Fresh Bananas", 2, "look", "allowed"]);
  });
  it("does not buy a pound of coffee for every cup of it", () => {
    expect([got("Coffee, black", each("Classic Roast Ground Coffee", "12 oz"), "About 7 cups · 7 meals"), got("Green tea", each("Green Tea Bags", "1.37 oz"), "About 7 cups"), got("Coffee, black", each("Cold Brew Black Coffee", "48 fl oz"), "About 7 cups")?.[1]]).toEqual([["Classic Roast Ground Coffee", 1, "look", "allowed"], ["Green Tea Bags", 1, "look", "allowed"], 2]);
  });
});

describe("the shelf and the name", () => {
  it.each([["Peaches", "Fresh Yellow Peaches", "Sliced Peaches in 100% Juice"], ["fresh green beans", "Fresh Green Beans", "Cut Green Beans"], ["1 pineapple", "Fresh Whole Pineapple", "Pineapple Chunks"], ["fresh spinach", "Baby Spinach", "Cut Leaf Spinach"], ["sliced mushrooms", "Sliced White Mushrooms", "Mushrooms Pieces and Stems"], ["carrots 6", "Carrots", "Sliced Carrots"]])(
    "%s are the fresh ones", (line, fresh, can) => expect(got(line, [[fresh, "Produce", 3], [can, "Canned", 1]])?.[0]).toBe(fresh));
  it.each(["Pineapples", "Peppers", "Red peppers", "Lettuces", "Melons", "Corn", "Sweet corn", "Chard", "Shallots", "Tangerines", "Ginger", "Squash"])("%s lie with the fruit and the vegetables", (name) => expect(shopAisle(name)).toBe("produce"));
  it.each(["Pepper", "Black pepper", "Frozen peppers", "Corn chips", "Corn, canned", "Ginger ale", "Pepper sauce"])("%s does not", (name) => expect(shopAisle(name)).not.toBe("produce"));
  it.each([["red peppers, roasted", "Roasted Red Peppers"], ["red peppers (jarred)", "Jarred Red Peppers"], ["red pepper hummus", "Roasted Red Pepper Hummus"], ["frozen green peppers", "Frozen Green Peppers"], ["stuffed green peppers", "Stuffed Green Peppers"], ["oregano", "Dried Oregano Leaves"], ["thyme", "Thyme Leaves"], ["sage", "Dried Rubbed Sage"], ["rosemary", "Dried Rosemary"],
    ["rice cakes", "Brown Rice Cakes"], ["rice noodles", "Brown Rice Noodles"], ["cut watermelon", "Watermelon Chunks"], ["fresh mozzarella", "Mozzarella Ball in Water"], ["extra lean ground turkey", "Extra Lean Ground Turkey Breast 99/1"]])(
    "%s is the one that people mean", (line, label) => expect(got(line, [["Red Bell Pepper", "Produce", 1], ["Green Bell Pepper", "Produce", 1], ["Whole Seedless Watermelon", "Produce", 1], [label, "Any", 2]])?.[0]).toBe(label));
  it("asks for a look when the shop only has the whole one, and takes a fresh herb when that is asked for", () => {
    const herbs: Pack[] = [["Dried Thyme Leaves", "Baking Goods", 1], ["Fresh Thyme", "Produce", 3]];
    expect([got("cut watermelon", [["Whole Seedless Watermelon", "Produce", 5]])?.[3], got("fresh thyme", herbs)?.[0], got("sliced red peppers", [["Red Bell Pepper", "Produce", 1]])?.[0]]).toEqual(["unverified", "Fresh Thyme", "Red Bell Pepper"]);
  });
  it("does not take the shelf of the last word when another food stands before it", () => expect(["lemon pepper", "diced tomatoes", "frozen broccoli", "baby spinach", "roma tomatoes"].map(plainFood)).toEqual(["lemon pepper", "diced tomatoes", "frozen broccoli", expect.stringMatching(/spinach$/), "tomatoes"]));
  const named = (name: string, brand: string, category = "Any"): KrogerProduct => ({ ...product([name, category, 4], 1), brand });
  it.each([["Jif peanut butter", "Jif Creamy Peanut Butter", "Jif"], ["Peanut butter (Jif)", "Jif Creamy Peanut Butter", "Jif"], ["Heinz ketchup", "Tomato Ketchup", "Heinz"], ["Cheerios", "Cheerios Cereal", "Cheerios"], ["Land O Lakes butter", "Land O Lakes Salted Butter", "Land O Lakes"], ["Orange juice", "Simply Orange Juice", "Simply Orange"], ["Bread", "Dave's Killer Bread", "Dave's Killer Bread"]])(
    "%s is %s", (line, label, brand) => { const { name } = readLine({ name: line, note: null }, false)!; expect(findFood(name, null, "other", [named(label, brand)], () => "allowed")?.product.name).toBe(label); });
  it("is not another brand, and no food that only a brand is named after", () => {
    expect([findFood("jif peanut butter", null, "other", [named("Creamy Peanut Butter", "Kroger")], () => "allowed"), findFood("Eggs", null, "dairy_eggs", [named("Egg Beaters Original", "Egg Beaters")], () => "allowed")]).toEqual([null, null]);
  });
  it.each([["chicken breast boneless skinless", "Boneless Skinless Chicken Breasts"], ["butter unsalted", "Unsalted Butter"], ["greek yogurt plain", "Plain Greek Yogurt"], ["cheddar cheese shredded", "Shredded Cheddar Cheese"], ["ground beef lean", "93% Lean Ground Beef"], ["bell pepper red", "Red Bell Pepper"], ["apples gala", "Gala Apples"], ["rice brown", "Brown Rice"], ["2 percent milk", "2% Reduced Fat Milk"], ["cheddar block", "Cheddar Cheese Block"], ["block of cheddar", "Cheddar Cheese Block"], ["chips", "Classic Potato Chips"], ["Macaroni and cheese", "Macaroni & Cheese Dinner"], ["Sliced bread", "White Bread"]])(
    "%s is %s", (line, label) => expect(got(line, [[label, "Any", 2]])?.[0]).toBe(label));
  it.each([["turkey", "93% Lean Ground Turkey"], ["Goat, roasted", "Goat Cheese Log"], ["Cheese", "Mac & Cheese"], ["cheddar block", "Shredded Cheddar Cheese"], ["chicken breast boneless", "Bone-In Chicken Breast"], ["2% milk", "Whole Milk"]])("%s is not %s", (line, label) => expect(got(line, [[label, "Any", 2]])).toBeNull());
});

describe("a note in brackets", () => {
  const bread: Pack[] = [["White Bread", "Bakery", 1], ["Gluten Free White Bread", "Bakery", 6], ["Sourdough Bread", "Bakery", 4]], milk: Pack[] = [["Whole Milk", "Dairy", 1, "1 gal"], ["Oat Milk", "Dairy", 4, "64 fl oz"], ["Almond Milk", "Dairy", 5, "64 fl oz"], ["Goat Milk", "Dairy", 6, "32 fl oz"]];
  it.each([
    ["Bread (gluten free for Anna)", bread, "Gluten Free White Bread"], ["Bread (gluten free 2 loaves)", bread, "Gluten Free White Bread"], ["Bread (GF x2)", bread, "Gluten Free White Bread"], ["Bread (2 gluten free loaves)", bread, "Gluten Free White Bread"], ["Bread (for Anna who eats gluten-free)", bread, "Gluten Free White Bread"], ["Bread (sourdough)", bread, "Sourdough Bread"], ["Bread (for toast)", bread, "White Bread"], ["Bread (any kind)", bread, "White Bread"],
    ["Milk (oat x2)", milk, "Oat Milk"], ["Milk (oat for coffee)", milk, "Oat Milk"], ["Milk (oat or almond)", milk, "Oat Milk"], ["Milk for coffee", milk, "Whole Milk"], ["Bread please", bread, "White Bread"], ["Bread without gluten", bread, "Gluten Free White Bread"], ["Bread, gluten free", bread, "Gluten Free White Bread"], ["Milk (goat)", milk, "Goat Milk"], ["Milk (non-dairy)", milk, "Oat Milk"], ["Milk (about 2)", milk, "Whole Milk"],
    ["Ice cream (non-dairy)", [["Vanilla Ice Cream", "Frozen", 1], ["Dairy Free Vanilla Ice Cream", "Frozen", 6]], "Dairy Free Vanilla Ice Cream"], ["Bacon (vegetarian)", [["Smoked Bacon", "Meat", 1], ["Vegetarian Bacon", "Meat", 6]], "Vegetarian Bacon"],
    ["Turkey (ground)", [["Turkey Breast", "Meat", 1], ["Ground Turkey", "Meat", 6]], "Ground Turkey"], ["Vinegar (balsamic)", [["White Vinegar", "Condiments", 1], ["Balsamic Vinegar", "Condiments", 6]], "Balsamic Vinegar"], ["Beans (cannellini)", [["Black Beans", "Canned", 1], ["Cannellini Beans", "Canned", 6]], "Cannellini Beans"],
    ["Rice (arborio)", [["Long Grain White Rice", "Pasta", 1], ["Arborio Rice", "Pasta", 6]], "Arborio Rice"], ["Steak (flank)", [["Beef Round Steak", "Meat", 1], ["Beef Flank Steak", "Meat", 6]], "Beef Flank Steak"], ["Beans, baked", [["Black Beans", "Canned", 1], ["Baked Beans", "Canned", 6]], "Baked Beans"], ["Rice, wild", [["Long Grain White Rice", "Pasta", 1], ["Wild Rice", "Pasta", 6]], "Wild Rice"],
  ] as [string, Pack[], string][])("%s", (line, shelf, name) => expect(got(line, shelf)?.[0]).toBe(name));
  it("needs a word the app does not know on the label", () => {
    expect([got("Chapati (roti)", [["Chapati", "Bakery", 1], ["Roti Chapati", "Bakery", 6]])?.[0], got("Chapati (roti)", [["Chapati", "Bakery", 1]])]).toEqual(["Roti Chapati", null]);
  });
});

describe("one food under two names", () => {
  it.each([["Peppers, jalapeno", "Jalapeno Peppers"], ["Jalapenos", "Jalapeno Peppers"], ["Peppers, poblano", "Poblano Peppers"], ["Beans, garbanzo", "Garbanzo Beans"], ["Chickpeas", "Garbanzo Beans"], ["Squash, zucchini", "Zucchini"], ["Zucchini", "Zucchini Squash"], ["Scallions", "Green Onions"], ["Spring onions", "Green Onions"], ["Prawns", "Raw Shrimp"],
    ["Sweet peppers", "Bell Peppers"], ["Kiwi", "Kiwi Fruit"], ["Corn on the cob", "Sweet Corn"], ["Oatmeal", "Old Fashioned Oats"], ["Mayo", "Real Mayonnaise"], ["BBQ sauce", "Barbecue Sauce"], ["Soya sauce", "Soy Sauce"], ["Soybeans", "Soy Beans"], ["Portobello mushroom", "Portabella Mushrooms"], ["Pepper jack cheese", "Pepperjack Cheese"], ["Great northern beans", "White Beans"],
    ["Mozzarella, part skim", "Reduced Fat Mozzarella Cheese"], ["Eggnog", "Egg Nog"], ["Oatmilk", "Oat Milk"], ["Almond milk", "Almondmilk"], ["Chile peppers", "Red Chili Peppers"], ["Half and half", "Half & Half"], ["Swiss chard", "Rainbow Chard"], ["Cornstarch", "Corn Starch"], ["Lemongrass", "Lemon Grass"], ["Yogurt", "Plain Yoghurt"]])(
    "%s is %s", (line, label) => expect(got(line, [[label, "Any", 1]])?.[0]).toBe(label));
  it.each(["dairy", "lactose", "wheat", "soy", "egg", "nut", "grain", "sugar"])("keeps %s free, however the list says it", (kind) => {
    const shelf: Pack[] = [["Crackers", "Snacks", 1], [`${kind} Free Crackers`, "Snacks", 6]];
    expect([got(`Crackers (${kind} free)`, shelf)?.[0], got(`${kind}-free crackers`, shelf)?.[0]]).toEqual([shelf[1][0], shelf[1][0]]);
  });
  it.each([["Tomatoes", "Sun Dried Tomatoes"], ["Rice", "Wild Rice"], ["Sugar", "Brown Sugar"], ["Lettuce", "Butter Lettuce"], ["Mustard", "Mustard Greens"], ["Beets", "Beet Greens"], ["Radishes", "Radish Greens"], ["Potatoes", "Sweet Potatoes"], ["Steak", "Ground Steak"], ["Beans", "Green Beans"]])("%s is not %s", (line, label) => expect(got(line, [[label, "Any", 1]])).toBeNull());
  it("takes any word as a word", () => { for (const name of ["Constructor set", "toString", "valueOf cookies", "__proto__"]) { expect(() => readWanted(name), name).not.toThrow(); expect(() => find(name, [[name, "Any", 1]]), name).not.toThrow(); expect(weightsOf(name, false).piece, name).toBeNull(); } });
});

describe("heads, bunches and what is on the plate", () => {
  const one = (name: string, size: string): Pack[] => [[name, "Produce", 2, size]];
  it("never counts a stalk, a leaf or a clove as a whole one", () => {
    expect(packAmount("1 bunch")).toEqual({ kind: "pack", n: 1 });
    for (const [line, label, size, note] of [["Celery, raw", "Celery", "1 bunch", "About 7"], ["Celery, raw", "Celery", "1 bunch", "About 1 lb"], ["Celery, raw", "Celery", "1 each", "About 7"], ["Green onion", "Green Onions", "1 bunch", "About 8"], ["Green onion", "Green Onions", "1 each", "About 8"], ["Garlic", "Garlic", "1 each", "About 14"], ["Garlic", "Garlic", "3 ct", "About 14"],
      ["Red cabbage, cooked", "Red Cabbage", "1 each", "About 1 lb"], ["Romaine lettuce", "Romaine Lettuce", "1 each", "About 7 cups"], ["Radish", "Radishes", "1 bunch", "About 2 cups"], ["Parsley, fresh", "Parsley", "1 bunch", "About 1 cup"], ["White bread", "White Bread", "1 each", "About 7"], ["Asparagus, cooked", "Asparagus", "1 bunch", "About 14"]] as const)
      expect(got(line, one(label, size), note), line).toEqual([label, 1, "look", "allowed"]);
    // Two of them on the list are two heads, and two bunches are two bunches.
    expect([got("Romaine lettuce", one("Romaine Lettuce", "1 each"), "About 2"), got("2 bunches kale", one("Kale", "1 bunch")), got("White bread", [["White Bread", "Bakery", 2, "20 oz"]], "About 56")]).toEqual([["Romaine Lettuce", 2, "sure", "allowed"], ["Kale", 2, "sure", "allowed"], ["White Bread", 3, "look", "allowed"]]);
  });
  it("weighs one of middle size", () => {
    for (const [name, grams] of [["Iceberg lettuce", 539], ["Romaine lettuce", 626], ["Cabbage, raw", 908], ["Red cabbage, cooked", 908], ["Cantaloupe", 552], ["Cauliflower, raw", 588], ["Grapefruit", 246], ["Butter", 113], ["Banana", 118], ["Pineapple", 905], ["Onion, raw", 110], ["Grapes", null], ["Large eggs", 50]] as const) expect(weightsOf(name, false).piece, name).toBe(grams);
    expect(weightsOf("Celery, raw", false)).toMatchObject({ piece: 40, part: true }); expect(weightsOf("Asparagus, cooked", true)).toMatchObject({ piece: 15, part: true });
  });
  it("knows a food's weights under a longer name", () => {
    for (const name of ["Milk, 1%", "Milk (2%)", "Reduced fat milk", "Organic whole milk"]) expect(weightsOf(name, false), name).toMatchObject({ liquid: true, ml: expect.closeTo(1.03, 2) });
  });
  it("buys meat for what is left of it after cooking, also when it is counted in pieces", () => {
    const drumsticks: Pack[] = [["Chicken Drumsticks", "Meat", 5, "1 lb"]];
    expect(got("Chicken drumstick, roasted", drumsticks, "About 14")).toEqual(["Chicken Drumsticks", Math.ceil((14 * 96 * 4) / 3 / LB - 0.05), "look", "allowed"]);
    expect(got("Chicken drumstick, roasted", drumsticks, "About 3 lb cooked")?.[1]).toBe(4);
  });
  it("cooks a bowl of oatmeal from a little oats", () => {
    expect([got("Oatmeal, cooked", [["Old Fashioned Oats", "Breakfast", 3, "18 oz"]], "About 7 cups cooked"), got("Grits, cooked", [["Grits", "Breakfast", 3, "24 oz"]], "About 7 cups cooked"), got("White rice, cooked", [["Long Grain White Rice", "Pasta", 3, "2 lb"]], "About 14 cups cooked")])
      .toEqual([["Old Fashioned Oats", 1, "sure", "allowed"], ["Grits", 1, "sure", "allowed"], ["Long Grain White Rice", 1, "sure", "allowed"]]);
    expect(needOf(null, "About 7 cups cooked", "grains", { name: "Oatmeal, cooked", w: weightsOf("Oatmeal, cooked", true) })?.n).toBeCloseTo(7 * 234 * 0.17, 0);
  });
});

describe("an avoided food under its other names", () => {
  const named = (avoid: string, label: string) => avoidedAs([avoid], label) === "named";
  it.each([["Peppers", "Jalapeno Peppers"], ["Peppers", "Serrano Peppers"], ["Peppers", "Poblano Peppers"], ["Peppers", "Red Chili Peppers"], ["Peppers", "Pickled Jalapenos"], ["Peppers, jalapeno", "Jalapeno Peppers"], ["Beans", "Garbanzo Beans"], ["Squash", "Zucchini Squash"], ["Squash", "Zucchini"], ["Chilies", "Chili Powder"], ["Chilies", "Sweet Chili Sauce"], ["Chili peppers", "Chili Garlic Sauce"], ["Chili", "Hatch Green Chiles"],
    ["Dairy free cheese", "Dairy Free Cheese"], ["Lactose free milk", "Lactose Free Milk"], ["Egg free mayo", "Egg Free Mayo"], ["Sugar free syrup", "Sugar Free Syrup"], ["Grain free tortillas", "Grain Free Tortillas"], ["Gluten free bread", "Gluten Free Bread"], ["Half and half", "Half & Half"], ["Great northern beans", "Great Northern Beans"], ["White beans", "Great Northern Beans"], ["Corn on the cob", "Sweet Corn"],
    ["Eggs", "Large Eggs Free Range"], ["Eggs", "Large Egg Free Range"], ["Dairy", "Dairy Free Cookies (Contains Milk)"], ["Dairy", "Dairy Free Cheese"], ["Dairy", "Non-Dairy Creamer"], ["Milk", "Dairy Free (Contains Milk)"], ["Peanuts", "Peanut Free Granola"], ["Peanut free granola", "Peanut Free Granola"]])("%s: %s", (avoid, label) => expect(named(avoid, label)).toBe(true));
  it.each([["Dairy", "Dairy Free Cookies"], ["Eggs", "Egg Free Pasta"], ["Half and half", "Half Gallon Orange Juice"], ["Half and half", "Pecan Halves"], ["Dairy free cheese", "Cheddar Cheese"], ["Gluten free bread", "White Bread"], ["Peanut free granola", "Almond Granola"], ["White beans", "Black Beans"], ["Bell pepper", "Black Pepper"], ["Cheese", "Swiss Chard"], ["Squash", "Eggplant"]])("%s does not take away %s", (avoid, label) => expect(named(avoid, label)).toBe(false));
  // The Avoid list holds the names of the USDA table too.
  const COD = "Fish, cod, Atlantic, cooked, dry heat", SHRIMP = "Crustaceans, shrimp, mixed species, cooked, moist heat", TUNA = "Fish, tuna, light, canned in water, without salt, drained solids", PORK = "Pork, fresh, loin, tenderloin, separable lean only, cooked, roasted", BEEF = "Beef, ground, 80% lean";
  it.each([[COD, "Cod Fillets"], [SHRIMP, "Raw Shrimp"], [TUNA, "Chunk Light Tuna"], ["Beverages, almond milk, unsweetened, shelf stable", "Vanilla Almond Milk"], ["Snacks, potato chips, plain, salted", "Classic Potato Chips"], ["Spices, pepper, black", "Ground Black Pepper"], ["Seeds, sesame seeds, whole, dried", "Sesame Sticks"], ["Cheese, blue", "Crumbled Blue Cheese"], ["Cheese, blue", "Crumbled Gorgonzola"], ["Nuts, mixed nuts, with peanuts", "Chopped Walnuts"],
    ["Mixed nuts", "Mountain Trail Mix"], ["Nuts, almonds", "Mountain Trail Mix"], ["Brazil nuts", "Deluxe Mixed Nuts"], ["Pine nuts", "Deluxe Mixed Nuts"], ["Nuts", "Roasted Chestnuts"], ["Almonds", "Marzipan"], ["Nuts", "Marzipan"], [PORK, "Pepperoni Pizza"], [PORK, "Hardwood Smoked Bacon"], [PORK, "Sliced Black Forest Ham"], [PORK, "Genoa Salami"], [PORK, "St Louis Style Ribs"], [BEEF, "Ribeye Steak"], ["Meat", "Pepperoni Pizza"],
    ["Egg, whole, large", "Mayonnaise"], ["Potato, baked, with skin", "Golden Crinkle Cut French Fries"], ["Potatoes", "Shredded Hash Browns"], ["Soy sauce", "Gluten Free Tamari"], ["Fish", "Swai Fillets"], ["Fish", "Branzino"], ["Mint, fresh", "Peppermint Tea"], ["Melons, cantaloupe, raw", "Seedless Watermelon"], ["Pepper", "Ground Black Pepper"], ["Peppers", "Stuffed Peppers"]])("%s: %s", (avoid, label) => expect(named(avoid, label)).toBe(true));
  it.each([[COD, "100% Whole Wheat Bread"], [COD, "Atlantic Salmon"], [SHRIMP, "Kroger Mixed Vegetables"], [TUNA, "Salted Butter"], [TUNA, "Iodized Salt"], [TUNA, "Purified Drinking Water"], ["Beverages, coffee, brewed, prepared with tap water", "Purified Drinking Water"], ["Beverages, almond milk, unsweetened, shelf stable", "Whole Milk"], ["Snacks, potato chips, plain, salted", "Russet Potatoes"], ["Mollusks, mussel, blue, raw", "Blueberries"],
    ["Seeds, sunflower seed kernels, dried", "Red Seedless Grapes"], ["Spices, cinnamon, ground", "Ground Beef"], ["Nuts, coconut meat, raw", "Creamy Peanut Butter"], ["Cheese, blue", "Original Cream Cheese"], ["Cherries", "Cherry Tomatoes"], ["Grapes", "Grape Tomatoes"], ["Plum", "Plum Tomatoes"], ["Pear", "Pearl Onions"], ["Pear", "Pearled Barley"], ["Corn on the cob", "Acorn Squash"], ["Corn", "Corned Beef"], ["Nuts", "Sliced Water Chestnuts"],
    ["Honey", "Honeycrisp Apples"], ["Peppers, sweet, red, raw", "Ground Black Pepper"], ["Pork", "Beef Meatballs"], ["Mint", "Spinach"]])("%s does not take away %s", (avoid, label) => expect(named(avoid, label)).toBe(false));
  it("lets the person look when it can be made of something else", () => {
    for (const [avoid, label] of [["Olives, black", "Extra Virgin Olive Oil"], ["Pork", "Turkey Bacon"], ["Eggs", "Vegan Mayonnaise"], ["Beef", "Turkey Burgers"], ["Peppers", "Ground Black Pepper"]] as const) expect(avoidedAs([avoid], label), `${avoid} / ${label}`).toBe("maybe");
    expect([avoidedAs(["Bacon"], "Turkey Bacon"), avoidedAs(["Pork"], "Beef & Pork Hot Dogs"), avoidedAs(["Pork", "Turkey"], "Turkey Bacon"), avoidedAs(["Pork"], "Orange Juice")]).toEqual(["named", "named", "named", null]);
  });
});
