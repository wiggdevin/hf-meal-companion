/** The average cost of a list: which published price stands for a food, how much is bought, and what the sources say. The dollars in the sums are made up: each price is $1. */
import { describe, expect, it } from "vitest";
import { averageAnswer } from "@/lib/shopping/average/answer";
import { worthShowing } from "@/lib/shopping/average/client";
import { averageFor, estimateList, type AveragePrices } from "@/lib/shopping/average/estimate";
import { AVERAGE_FOODS, shareKey } from "@/lib/shopping/average/foods";
import PRICES from "@/lib/shopping/average/prices.json";
import { STATES } from "@/lib/shopping/average/states";
import { weightsOf } from "@/lib/shopping/kroger/measures";
import { blsLatest, ersPrices, stateLevels, usable, wantedPrices } from "@/scripts/average-prices/sources";
import { parseCsv } from "@/scripts/priors/csv";

const every = Object.fromEntries(AVERAGE_FOODS.map((f) => [f.key, 1]));
const prices: AveragePrices = { month: "2026-11", produceYear: 2023, levelYear: 2025, readOn: "2026-12-25", usd: every, eaten: PRICES.eaten, states: { CO: 110 } };
const of = (name: string) => averageFor(name, every)?.labels[0] ?? null;
const line = (name: string, note: string | null = null, grams: number | null = null) => ({ name, note, grams });
const LB = 453.592, cost = (name: string, note: string | null = null, grams: number | null = null) => estimateList([line(name, note, grams)], prices, null).total;

describe("the published food behind a name", () => {
  it.each([["Chicken breast, roasted", "Boneless Skinless Chicken Breast"], ["Milk", "Milk"], ["Whole milk", "Whole Milk"], ["2% milk", "Milk"], ["Egg, whole, large", "Large Eggs"], ["White rice, cooked", "Long Grain White Rice"], ["Rice", "Long Grain White Rice"], ["Steak", "Beef Steak"],
    ["Ground beef 90/10, cooked", "90% Lean Ground Beef"], ["Lean ground beef", "90% Lean Ground Beef"], ["Beef, ground, lean", "90% Lean Ground Beef"], ["Ground beef 85/15, cooked", "85% Lean Ground Beef"], ["Ground beef", "Ground Beef"], ["Stew meat", "Beef Stew Meat"], ["Chicken, whole", "Whole Chicken"],
    ["Cheese", "Cheddar Cheese"], ["Cheese, cheddar", "Cheddar Cheese"], ["Sharp cheddar", "Cheddar Cheese"], ["Unsalted butter", "Butter Sticks"], ["Bread", "White Bread"], ["Penne", "Spaghetti Pasta"], ["Milk (2%)", "Milk"],
    ["Bell pepper, red", "Red Bell Peppers"], ["Bell pepper", "Bell Peppers"], ["Potato, baked, with skin", "Potatoes"], ["Apple, with skin", "Apples"], ["Granny Smith apples", "Apples"], ["Navel oranges", "Oranges"], ["Red grapes", "Grapes"], ["Kiwis", "Kiwi"], ["Lettuce", "Iceberg Lettuce"], ["Romaine", "Romaine Lettuce"],
    ["Red onion", "Onions"], ["Yellow onion", "Onions"], ["Baby spinach", "Spinach"], ["Broccoli, cooked", "Broccoli"], ["Cherry tomatoes", "Cherry Tomatoes"], ["Honeydew", "Honeydew"], ["Grapes", "Grapes"], ["Orange", "Oranges"], ["Corn on the cob", "Corn on the Cob"], ["Red cabbage, cooked", "Red Cabbage"],
    ["Black beans, cooked", "Dry Black Beans"], ["Lentils, cooked", "Dry Lentils"], ["Lentils, raw", "Dry Lentils"], ["Apricots, raw", "Apricots"], ["Black eyed peas, dry, raw", "Dry Black Eyed Peas"], ["Black beans, raw", "Dry Black Beans"], ["Beans, black, canned", "Canned Black Beans"], ["Corn, canned", "Canned Corn"], ["Peaches in syrup", "Canned Peaches in Syrup"], ["Frozen broccoli", "Frozen Broccoli"], ["Penne pasta", "Spaghetti Pasta"], ["Pasta, penne", "Spaghetti Pasta"], ["Macaroni pasta", "Spaghetti Pasta"], ["Spaghetti noodles", "Spaghetti Pasta"], ["Romaine hearts", "Romaine Hearts"], ["Green peppers", "Bell Peppers"], ["Red peppers", "Red Bell Peppers"], ["Seedless grapes", "Grapes"], ["Sliced bread", "White Bread"], ["Corn", "Corn on the Cob"], ["Pork chops", "Boneless Pork Chops"], ["Fresh spinach", "Spinach"], ["Fresh eggs", "Large Eggs"], ["Cheddar, block", "Cheddar Cheese"], ["Brown eggs", "Large Eggs"], ["Shredded cheese", "Cheddar Cheese"], ["Cheese (shredded)", "Cheddar Cheese"], ["Sliced cheese", "Cheddar Cheese"],
    ["Bread (any kind)", "White Bread"], ["Onions (for the salad)", "Onions"], ["Ground coffee", "Ground Coffee"], ["Coffee", "Coffee"], ["Cranberries, dried", "Dried Cranberries"], ["Peas, cooked", "Frozen Peas"], ["Raisins", "Raisins"], ["Orange juice", "Orange Juice"]])(
    "%s is %s", (name, label) => expect(of(name)).toBe(label));
  it.each(["Greek yogurt", "Yogurt (Greek)", "Brown rice", "Rice (brown)", "Ribeye steak", "Beef (ribeye)", "Whole wheat bread", "Gluten free bread", "Bread, gluten free", "Gluten free pasta", "Gluten-free flour", "Almond milk", "Milk (oat)", "Milk (soy)", "Milk, dry", "Peanut butter", "Butter (plant based)", "Almond flour",
    "Flour (almond)", "Brown sugar", "Frozen yogurt", "Frozen okra", "Turnips, cooked", "Cranberries, raw", "Orange chicken", "Carrot cake", "Tomato sauce", "Tomato paste", "Green onions", "Cranberry juice", "Potato salad", "Egg whites", "Salmon", "Cream cheese", "Cheese (parmesan)", "Chocolate milk", "Chicken (thighs)",
    "Chicken breast, bone in", "Lemon grass", "Squash", "Paper towels", "Rice, wild", "Rice (wild)", "Fresh cranberries", "Cranberries (fresh)", "Cranberries", "Chicken (ground)", "Pork (ground)", "Beans, baked", "Peas (split)", "Flour (cassava)", "Bread (gluten free for Anna)", "Bread (GF x2)", "Milk (oat x2)", "Milk (non-dairy)", "Ice cream (non-dairy)", "Bacon (vegetarian)",
    "Organic milk", "Milk (organic)", "Pasture raised eggs", "Cage-free eggs", "Organic strawberries", "Grass fed ground beef", "Heirloom tomatoes", "Fresh pasta", "Fresh bread", "Milk (goat)", "Rice (arborio)", "Steak (flank)", "Bread (no seeds)", "Bread (Dave's)", "Ground beef (no onions)", "Constructor",
    "Beef", "Beef, cooked", "Chicken", "Chicken (cooked)", "Pork", "Chips", "Milk, raw", "Raw milk", "Raw sugar", "Sugar (raw)", "Prime sirloin steak", "Sirloin steak, prime", "00 flour", "Flour, 00", "Fresh peas", "Peas, raw", "Fresh dates", "Dates, raw", "Fresh black eyed peas", "Fresh olives", "Boneless chicken legs", "Boneless chicken drumsticks"])("%s has no published price, and gets no other food's", (name) => expect(of(name)).toBeNull());
});

describe("the table", () => {
  const usd = PRICES.usd as Record<string, number>, eaten = PRICES.eaten as Record<string, number>;
  it("has a price for every food and a level for every state", () => {
    expect(AVERAGE_FOODS.filter((f) => !(usd[f.key] > 0)).map((f) => f.key)).toEqual([]);
    expect(Object.keys(usd).filter((k) => !AVERAGE_FOODS.some((f) => f.key === k))).toEqual([]);
    expect(STATES.filter(([, code]) => !(PRICES.states[code as keyof typeof PRICES.states] > 80 && PRICES.states[code as keyof typeof PRICES.states] < 125)).map(([, c]) => c)).toEqual([]);
    expect(Object.keys(eaten).filter((k) => !AVERAGE_FOODS.some((f) => shareKey(f) === k) || !(eaten[k] > 0.3 && eaten[k] < 2.6))).toEqual([]);
  });
  /** The names and units as the Bureau of Labor Statistics writes them. */
  it.each([["APU0000701111", "Flour, white, all purpose", "lb", "All Purpose Flour"], ["APU0000701312", "Rice, white, long grain, uncooked", "lb", "Long Grain White Rice"], ["APU0000701322", "Spaghetti and macaroni", "lb", "Spaghetti Pasta"], ["APU0000702111", "Bread, white, pan", "lb", "White Bread"], ["APU0000702421", "Cookies, chocolate chip", "lb", "Chocolate Chip Cookies"],
    ["APU0000703111", "Ground chuck, 100% beef", "lb", "Ground Chuck"], ["APU0000703112", "Ground beef, 100% beef", "lb", "Ground Beef"], ["APU0000703113", "Ground beef, lean and extra lean", "lb", "90% Lean Ground Beef"], ["APU0000FC1101", "All uncooked ground beef", "lb", "85% Lean Ground Beef"], ["APU0000703213", "Chuck roast, USDA Choice, boneless", "lb", "Beef Chuck Roast"],
    ["APU0000703311", "Round roast, USDA Choice, boneless", "lb", "Beef Round Roast"], ["APU0000703432", "Beef for stew, boneless", "lb", "Beef Stew Meat"], ["APU0000703511", "Steak, round, USDA Choice, boneless", "lb", "Beef Round Steak"], ["APU0000703613", "Steak, sirloin, USDA Choice, boneless", "lb", "Beef Sirloin Steak"], ["APU0000FC3101", "All uncooked beef steaks", "lb", "Beef Steak"],
    ["APU0000704111", "Bacon, sliced", "lb", "Sliced Bacon"], ["APU0000704212", "Chops, boneless", "lb", "Boneless Pork Chops"], ["APU0000704312", "Ham, boneless, excluding canned", "lb", "Boneless Ham"], ["APU0000706111", "Chicken, fresh, whole", "lb", "Whole Chicken"], ["APU0000FF1101", "Chicken breast, boneless", "lb", "Boneless Skinless Chicken Breast"], ["APU0000706212", "Chicken legs, bone-in", "lb", "Chicken Legs"],
    ["APU0000708111", "Eggs, grade A, large", "doz", "Large Eggs"], ["APU0000709112", "Milk, fresh, whole, fortified", "gal", "Whole Milk"], ["APU0000FJ1101", "Milk, fresh, low-fat, reduced fat, skim", "gal", "Milk"], ["APU0000FJ4101", "Yogurt", "8 oz", "Yogurt"], ["APU0000FS1101", "Butter, stick", "lb", "Butter Sticks"], ["APU0000710211", "American processed cheese", "lb", "American Cheese"],
    ["APU0000710212", "Cheddar cheese, natural", "lb", "Cheddar Cheese"], ["APU0000710411", "Ice cream, prepackaged, bulk, regular", "1/2 gal", "Ice Cream"], ["APU0000711211", "Bananas", "lb", "Bananas"], ["APU0000711412", "Lemons", "lb", "Lemons"], ["APU0000711415", "Strawberries, dry pint", "12 oz", "Strawberries"], ["APU0000712112", "Potatoes, white", "lb", "Potatoes"],
    ["APU0000FL2101", "Lettuce, romaine", "lb", "Romaine Lettuce"], ["APU0000712311", "Tomatoes, field grown", "lb", "Tomatoes"], ["APU0000714233", "Beans, dried, any type, all sizes", "lb", "Dry Black Beans"], ["APU0000715211", "Sugar, white, all sizes", "lb", "Granulated White Sugar"], ["APU0000717311", "Coffee, 100%, ground roast, all sizes", "lb", "Ground Coffee"],
    ["APU0000718311", "Potato chips", "16 oz", "Potato Chips"]])("%s is %s, per %s", (key, _title, unit, label) => {
    const units: Record<string, [string, number]> = { lb: ["g", 453.592], doz: ["ct", 12], gal: ["ml", 3785.41], "1/2 gal": ["ml", 1892.705], "8 oz": ["g", 226.796], "12 oz": ["g", 340.194], "16 oz": ["g", 453.592] }, food = AVERAGE_FOODS.find((f) => f.labels[0] === label);
    expect([food?.key, food?.labels[0], food?.kind, food?.per]).toEqual([key, label, units[unit][0], expect.closeTo(units[unit][1], 2)]);
  });
  it("names each series of the bureau once in the list above", () => expect(new Set(AVERAGE_FOODS.map((f) => f.key).filter((k) => !k.startsWith("ers:"))).size).toBe(39));
  /** Ounces in the smallest pack a shop commonly sells. What is not named here is sold by weight. */
  it("knows the packs", () => {
    const OUNCES: Record<number, string[]> = { 6: ["Blackberries", "Blueberries", "Raspberries", "Black Olives", "Dried Apricots", "Dried Cranberries"], 8: ["Boneless Ham", "Yogurt", "Cheddar Cheese", "Potato Chips", "Mushrooms", "Spinach", "Dates", "Prunes", "Radishes"], 10: ["Cherry Tomatoes"],
      12: ["Sliced Bacon", "American Cheese", "Coffee", "Ground Coffee", "Chocolate Chip Cookies", "Raisins", "Frozen Raspberries", "Frozen Broccoli", "Frozen Cauliflower", "Frozen Corn", "Frozen Green Beans", "Frozen Peas", "Frozen Spinach"],
      15: ["Canned Tomatoes", "Canned Corn", "Canned Green Beans", "Canned Pumpkin", "Canned Black Beans", "Canned Kidney Beans", "Canned Pinto Beans", "Canned Navy Beans", "Canned White Beans", "Canned Peaches in Juice", "Canned Peaches in Syrup", "Canned Pineapple in Juice", "Canned Pineapple in Syrup", "Canned Fruit Cocktail in Juice"],
      16: ["Butter Sticks", "Long Grain White Rice", "Spaghetti Pasta", "Dry Black Beans", "Strawberries", "Baby Carrots", "Celery", "Dry Lentils", "Dry Black Eyed Peas", "Frozen Mixed Berries", "Frozen Blueberries", "Frozen Strawberries"], 20: ["White Bread"], 24: ["Unsweetened Applesauce"], 28: ["Frozen French Fries"], 32: ["All Purpose Flour"], 64: ["Granulated White Sugar"] };
    const packed = AVERAGE_FOODS.filter((f) => f.pack !== null && f.kind === "g").map((f) => [f.labels[0], Math.round((f.pack ?? 0) / 28.3495)]).sort();
    expect(packed).toEqual(Object.entries(OUNCES).flatMap(([oz, names]) => names.map((name) => [name, Number(oz)])).sort());
    // Half a gallon of milk and of ice cream, a carton of juice, a dozen eggs.
    expect(AVERAGE_FOODS.filter((f) => f.kind !== "g").map((f) => [f.labels[0], Math.round(f.pack ?? 0)])).toEqual([["Large Eggs", 12], ["Milk", 1893], ["Whole Milk", 1893], ["Ice Cream", 1893], ["Orange Juice", 1538], ["Apple Juice", 1538], ["Grape Juice", 1538]]);
  });
  it("knows a common bag or bunch, and one piece where the food table does not help", () => {
    const pounds = (of: "bag" | "each") => Object.fromEntries(AVERAGE_FOODS.filter((f) => f[of] !== undefined).map((f) => [f.labels[0], Math.round(((f[of] ?? 0) / LB) * 10) / 10]));
    expect(pounds("bag")).toEqual({ Potatoes: 5, Oranges: 4, Apples: 3, Onions: 3, Clementines: 3, Bananas: 2.5, Grapes: 2, Carrots: 1, Kale: 0.5 });
    expect(pounds("each")).toEqual({ "Whole Chicken": 4.5, "Beef Steak": 0.6, "Beef Round Steak": 0.6, "Beef Sirloin Steak": 0.6, "Romaine Hearts": 0.4, "Corn on the Cob": 0.4, "Red Bell Peppers": 0.3, "Roma Tomatoes": 0.2 });
  });
  it("sells the USDA foods by the pound, and juice by the pint", () => {
    for (const f of AVERAGE_FOODS.filter((x) => x.key.startsWith("ers:"))) expect([f.kind, Math.round(f.per)], f.key).toEqual(f.key.startsWith("ers:Juice:") ? ["ml", 473] : ["g", 454]);
    expect([eaten["ers:Fresh:Bananas"], eaten["ers:Canned:Black beans"], eaten["ers:Dried:Lentils"], eaten["ers:Dried:Dates"]]).toEqual([0.64, 0.65, 2.4692, undefined]);
  });
});

describe("how much is bought", () => {
  it.each([
    ["Eggs", "About 14 · 7 meals", 2], ["Eggs", "About 12", 1], ["Egg, whole", "About 9.3 lb · 7 meals", 7], ["Milk", "About 2 L", 1], ["Whole milk", "About 14.9 lb · 7 meals", 2], ["Orange juice", "About 12.4 lb", 13], ["Orange juice", "About 1 L", 52 / 16],
    ["Blueberries", "About 14 cups · 7 meals", 13 * 6 / 16], ["Broccoli", "About 14 cups cooked · 7 meals", 4 * 608 / 0.78 / LB], ["White rice", "About 14 cups cooked · 7 meals", 2], ["White rice", "About 2.4 lb cooked", 1], ["Pasta", "About 5 lb cooked", 2], ["White bread", "About 56 · 7 meals", 3 * 20 / 16],
    ["Chicken breast", "About 3 lb cooked · 5 meals", 4], ["Chicken drumstick", "About 2 lb cooked", 4], ["Bacon", "About 8 oz cooked", 1.5], ["Coffee, black", "About 3.1 lb", 0.75], ["Coffee, black", "About 14 cups", 0.75], ["Black beans", "About 2 lb cooked · 5 meals", 1], ["Black beans", "About 5 lb cooked", 2], ["Black beans", "About 3 cans · 3 meals", 3 * 15 / 16],
    ["Beans, black, canned", "About 1 lb cooked", 2 * 15 / 16], ["Bananas", "About 5 · 5 meals", 5 * 118 / 0.64 / LB], ["Avocado", "About 3", 3 * 201 / 0.7408 / LB], ["Watermelon", "About 6 oz", 4518 / 0.52 / LB], ["Mushrooms", "About 2 oz", 0.5], ["Butter", "About 6 tbsp", 1], ["Butter", "About 120 tsp", 2],
    // Whole heads, stalks and pieces that the table has under another name.
    ["Romaine lettuce", "About 2", 2 * 626 / PRICES.eaten["ers:Fresh:Lettuce, romaine, heads"] / LB], ["Red cabbage", "About 1", 908 / PRICES.eaten["ers:Fresh:Cabbage, red"] / LB], ["Celery", "About 7", 1], ["Grapefruit", "About 7", 7 * 246 / PRICES.eaten["ers:Fresh:Grapefruit"] / LB], ["Asparagus", "About 14", 14 * 15 / PRICES.eaten["ers:Fresh:Asparagus"] / LB],
    ["Milk, 1%", "About 4 L", 3 * 0.5], ["Milk (2%)", "About 4 L", 3 * 0.5], ["Whole chicken", "About 2 lb cooked", 4], ["Ham, sliced", "About 1 lb cooked", 1], ["Lemon", "About 3", 3 * 58 / 0.53 / LB], ["Ground coffee", "About 2 lb", 2.25],
    // Counted in pieces that are weighed cooked, and the same weight said as cooked.
    ["Chicken drumstick, roasted", "About 14", 14 * 96 * 2 / LB], ["Bacon, cooked", "About 28", 2.25], ["Bacon, cooked", "About 12 oz cooked", 2.25],
    // Radishes come by the bunch. Chops and steaks lose a quarter in the pan.
    ["Radishes", "About 10 · 5 meals", 0.5], ["Pork chop", "About 2 lb cooked", 2 * 4 / 3], ["Sirloin steak", "About 2 lb cooked", 2 * 4 / 3], ["Chuck roast", "About 2 lb cooked", 2 * 4 / 3],
    ["Red onions", "About 5 cups cooked", Math.ceil(weightsOf("Onions", true).ml! * 5 * 236.588 / 110) * 110 / 0.9 / LB],
    // Beans that the note does not call cooked are dry.
    ["Black beans", "About 1 lb", 1],
    // What stands in the name is what goes in the bag, with its peel.
    ["10 lb potatoes", null, 10], ["2 lbs ground beef", null, 2], ["Ground beef 2lb", null, 2], ["3 lb bananas", null, 3], ["2 dozen eggs", null, 2], ["Loaf of bread", null, 1.25], ["3 cans black beans", null, 3 * 15 / 16], ["15 oz can black beans", null, 15 / 16], ["2 lbs ground beef", "About 3 lb", 3],
    // The person knows the pack: it is not rounded up. Less than the smallest one is not sold.
    ["2 lb coffee", null, 2], ["1 lb bacon", null, 1], ["5 lb sugar", null, 5], ["10 oz spinach", null, 10 / 16], ["2 oz mushrooms", null, 0.5], ["18 ct eggs", null, 1.5], ["Eggs 18", null, 1.5], ["4 eggs", null, 1], ["Eggs x2", null, 2], ["Gallon of milk", null, 1], ["Milk (gallon)", null, 1], ["1 quart milk", null, 0.5], ["2-3 lbs chicken breast", null, 3],
    ["2 sticks butter", null, 1], ["4 sticks of butter", null, 1], ["6 sticks of butter", null, 1.5],
    // A counted piece is bought with its peel or its bones, like one that the meals need.
    ["6 bananas", null, 6 * 118 / 0.64 / LB], ["1 lemon", null, 58 / 0.53 / LB], ["one onion", null, 110 / 0.9 / LB], ["6 gala apples", null, 6 * 182 / 0.9 / LB], ["4 roma tomatoes", null, 4 * 70 / LB], ["3 red bell peppers", null, 3 * 145 / LB], ["4 ears of corn", null, 4 * 190 / LB], ["8 chicken drumsticks", null, 8 * 96 * 2 / LB], ["2 steaks", null, 1.25],
    ["1 watermelon", null, 4518 / 0.52 / LB], ["a watermelon", null, 4518 / 0.52 / LB], ["Watermelon", null, 4518 / 0.52 / LB], ["2 whole chickens", null, 9], ["Whole chicken", null, 4.5], ["1 head of cabbage", null, 908 / PRICES.eaten["ers:Fresh:Cabbage, green"] / LB], ["Head of lettuce", null, 539 / PRICES.eaten["ers:Fresh:Lettuce, iceberg"] / LB], ["3 romaine hearts", null, 18 / 16],
    ["Bag of potatoes", null, 5], ["2 bags of apples", null, 6], ["1 bunch of bananas", null, 2.5], ["Bunch of kale", null, 0.5], ["Kale", "About 2 bunches", 1], ["Bag of spinach", null, 0.5], ["20 olives", null, 6 / 16], ["6 yogurts", null, 6],
    // The person's own note counts too.
    ["Potatoes", "5 lb", 5], ["Milk", "2 gallons", 2], ["Eggs", "3 dozen", 3],
  ])("%s, %s", (name, note, units) => expect(cost(name, note)).toBeCloseTo(units, 2));
  it("weighs the grams of a plan the same way", () => { expect(cost("Chicken breast", null, 2 * LB)).toBeCloseTo(2, 5); expect(cost("Green beans", null, LB)).toBeCloseTo(1 / 0.8466, 5); });
  it("weighs a food under a longer name like the food itself", () => {
    const four = (name: string) => cost(name, null, 4000); expect([four("2% milk"), four("Milk, 1%"), four("Milk (2%)"), four("Reduced fat milk")]).toEqual(Array(4).fill(1.5)); expect(four("Large eggs")).toBe(four("Eggs"));
  });
  it("gives cans no price of the fresh food", () => {
    expect(["Chicken breast", "Pears", "Carrots", "Asparagus"].map((name) => estimateList([line(name, "About 2 cans")], prices, null).unpriced)).toEqual([["Chicken breast"], ["Pears"], ["Carrots"], ["Asparagus"]]);
    expect([cost("Tomatoes", "About 2 cans"), cost("Olives", "About 2 cans")]).toEqual([30 / 16, expect.closeTo(12 / 16, 5)]);
  });
  it("gives chicken no price when the list does not say which cut", () => expect(estimateList([line("2 lb chicken"), line("Chicken, any kind"), line("Grilled chicken"), line("3 bags of chips")], prices, null)).toMatchObject({ total: 0, priced: [] }));
  it("counts one of what nobody can weigh, as the card says", () => {
    expect([cost("3 bunches of grapefruit"), cost("1 bunch of grapefruit")]).toEqual([cost("Grapefruit"), cost("Grapefruit")]);
    expect(estimateList([line("3 bunches of grapefruit")], prices, null).single).toEqual(["3 bunches of grapefruit"]);
  });
  it("takes one pack, or one pound, when the list does not say, and tells for which", () => {
    expect([cost("Eggs"), cost("Ground beef"), cost("Butter"), cost("Spinach", "About 2 handfuls")]).toEqual([1, 1, 1, 0.5]);
    expect(estimateList([line("Eggs"), line("Milk", "About 1 L"), line("Kale"), line("Salmon"), line("Watermelon"), line("Bunch of grapefruit"), line("2 cans black beans"), line("1 watermelon"), line("Bag of potatoes")], prices, null).single).toEqual(["Eggs", "Kale", "Watermelon", "Bunch of grapefruit"]);
  });
  it("prices no line that only the person can read, and none whose own note asks for another food", () => {
    const none = [line("Bread", "gluten free"), line("Milk", "oat"), line("Milk", "nut allergy"), line("Milk or cream"), line("Bread, no nuts"), line("Kale", "the curly one"), { ...line("Eggs, branzino"), offered: true }];
    expect(estimateList(none, prices, null)).toMatchObject({ total: 0, priced: [], unpriced: none.map((l) => l.name) });
  });
});

describe("the answer", () => {
  it("names what is not in the total, and uses the state's level", () => {
    const lines = [line("Eggs"), line("Salmon"), line("Ground beef", null, LB * 9)];
    expect(averageAnswer(lines, "CO", prices)).toEqual({ total: 11, priced: 2, foods: 3, unpriced: ["Salmon"], single: ["Eggs"], state: "Colorado", month: "2026-11", produceYear: null, levelYear: 2025, readOn: "2026-12-25" });
    expect(averageAnswer([line("Kale")], null, prices)).toMatchObject({ total: 1, state: null, month: null, produceYear: 2023, levelYear: null });
    expect(averageAnswer([line("Kale"), line("Eggs")], null, prices)).toMatchObject({ month: "2026-11", produceYear: 2023 });
    expect(averageAnswer(lines, "PR", prices)).toMatchObject({ total: 10, state: null, levelYear: null });
  });
  it("does not count what is no food", () => expect(averageAnswer([line("Eggs"), line("Paper towels"), line("Dish soap"), line("Ziploc bags"), line("Coffee filters"), line("Kleenex"), line("Razors"), line("Body wash"), line("Sunscreen"), line("Laundry pods"), line("Tylenol"), line("Kitty litter"), line("Sponge cake")], null, prices)).toMatchObject({ priced: 1, foods: 2, unpriced: ["Sponge cake"] }));
  it("is not shown for a small part of a list", () => {
    const answer = averageAnswer([line("Eggs"), line("Salmon")], null, prices);
    expect([worthShowing(answer), worthShowing({ ...answer, foods: 3 }), worthShowing(averageAnswer([], null, prices))]).toEqual([true, false, false]);
  });
  it("is a sum a person would believe, for a normal week with today's prices", () => {
    const week = [line("Chicken breast", "About 3 lb cooked · 6 meals"), line("Egg, whole", "About 14 · 7 meals"), line("White rice", "About 10 cups cooked · 7 meals"), line("Broccoli", "About 7 cups cooked · 5 meals"), line("Blueberries", "About 4 cups · 4 meals"), line("Bananas", "About 7 · 7 meals"), line("Milk", "About 7 cups · 7 meals"), line("Black beans", "About 6 cups cooked · 6 meals")];
    const { total, priced, single } = averageAnswer(week, null); expect([priced, single]).toEqual([8, []]); expect(total).toBeGreaterThan(35); expect(total).toBeLessThan(75);
    // The same food in pounds costs about the same as in cups.
    expect(averageAnswer([line("Broccoli", "About 2.4 lb cooked")], null).total).toBe(averageAnswer([line("Broccoli", "About 7 cups cooked")], null).total);
  });
});

describe("the sources", () => {
  const series = (id: string, ...rows: [string, string, string][]) => ({ seriesID: id, data: rows.map(([year, period, value]) => ({ year, period, value })) });
  it("takes the newest month with a price from BLS, and none that is old", () => {
    const rows = blsLatest({ status: "REQUEST_SUCCEEDED", Results: { series: [series("A", ["2026", "M11", "-"], ["2026", "M10", "2.5"], ["2026", "M09", "2.4"]), series("B", ["2026", "M11", "4"], ["2025", "M13", "9"]), series("C", ["2026", "M05", "7"]), series("D")] } });
    expect(rows.map((r) => [r.id, r.month, r.usd])).toEqual([["A", "2026-10", 2.5], ["B", "2026-11", 4], ["C", "2026-05", 7]]);
    expect(usable(rows)).toEqual({ month: "2026-11", usd: { A: 2.5, B: 4 } });
    for (const status of ["REQUEST_NOT_PROCESSED", "REQUEST_FAILED", undefined]) expect(() => blsLatest({ status, message: ["daily threshold"], Results: { series: [series("A", ["2026", "M11", "4"])] } })).toThrow("daily threshold");
    // "M13" is the average of the year, and no month.
    expect(blsLatest({ status: "REQUEST_SUCCEEDED", Results: { series: [series("A", ["2026", "M13", "9"], ["2026", "M12", "4"])] } })).toEqual([{ id: "A", month: "2026-12", usd: 4 }]);
    expect(() => usable([])).toThrow();
  });
  it("stops when one wanted food has no price, and keeps no other", () => {
    expect(wantedPrices({ A: 2, B: 3, C: 4 }, ["A", "B", "A"])).toEqual({ A: 2, B: 3 });
    for (const lost of [{ A: 2 }, { A: 2, B: 0 }, { A: 2, B: Number.NaN }] as Record<string, number>[]) expect(() => wantedPrices(lost, ["A", "B"])).toThrow("No price now for: B. Nothing was written");
  });
  it("reads what USDA prices by the pound and juice by the pint, and stops at a broken row", () => {
    const csv = (first: string, ...rows: string[]) => parseCsv(`\ufeff${first},Form,AverageRetailPrice,AverageRetailPriceUnitOfMeasure,PreparationYieldFactor\r\n${rows.join("\r\n")}\r\n`);
    expect(ersPrices([csv("Vegetable", "Onions,Fresh,1.062,per pound,0.9", '"Corn",Canned,1.2,per pound,0.65'), csv("Fruit", '"Oranges, ready to drink",Juice,1.15,per pint (16 fluid ounces ready to drink),1', '"Oranges, frozen concentrate",Juice,3.4,per pint (64 fluid ounces when reconstituted),1')]))
      .toEqual({ usd: { "ers:Fresh:Onions": 1.062, "ers:Canned:Corn": 1.2, "ers:Juice:Oranges, ready to drink": 1.15 }, eaten: { "ers:Fresh:Onions": 0.9, "ers:Canned:Corn": 0.65, "ers:Juice:Oranges, ready to drink": 1 } });
    expect(() => ersPrices([csv("Vegetable", "Onions,Fresh,,per pound,0.9")])).toThrow("USDA Onions"); expect(() => ersPrices([csv("Vegetable", "Onions,Fresh,1.1,per pound,")])).toThrow("yield of USDA Onions"); expect(() => ersPrices([[{ Name: "Onions" }]])).toThrow("no name");
  });
  /** The numbers of the census bureau. A wrong one would give a state its neighbour's prices. */
  it("knows each state by its number, its letters and its name", () => {
    expect(STATES.map((s) => s.join(" ")).join(", ")).toBe("01 AL Alabama, 02 AK Alaska, 04 AZ Arizona, 05 AR Arkansas, 06 CA California, 08 CO Colorado, 09 CT Connecticut, 10 DE Delaware, 11 DC Washington, D.C., 12 FL Florida, 13 GA Georgia, 15 HI Hawaii, 16 ID Idaho, 17 IL Illinois, 18 IN Indiana, 19 IA Iowa, 20 KS Kansas, "
      + "21 KY Kentucky, 22 LA Louisiana, 23 ME Maine, 24 MD Maryland, 25 MA Massachusetts, 26 MI Michigan, 27 MN Minnesota, 28 MS Mississippi, 29 MO Missouri, 30 MT Montana, 31 NE Nebraska, 32 NV Nevada, 33 NH New Hampshire, 34 NJ New Jersey, 35 NM New Mexico, 36 NY New York, 37 NC North Carolina, 38 ND North Dakota, "
      + "39 OH Ohio, 40 OK Oklahoma, 41 OR Oregon, 42 PA Pennsylvania, 44 RI Rhode Island, 45 SC South Carolina, 46 SD South Dakota, 47 TN Tennessee, 48 TX Texas, 49 UT Utah, 50 VT Vermont, 51 VA Virginia, 53 WA Washington, 54 WV West Virginia, 55 WI Wisconsin, 56 WY Wyoming");
  });
  it("reads the goods line of every state in the newest year, or fails", () => {
    const rows = STATES.flatMap(([fips, , name]) => ["RPPs: All items", "RPPs: Goods"].map((Description) => ({ GeoFIPS: ` "${fips}000"`, GeoName: name, Description, "2024": "90", "2025": Description.endsWith("Goods") ? "101.5" : "1" })));
    expect(stateLevels(rows)).toMatchObject({ year: 2025, states: { CO: 101.5, DC: 101.5 } }); expect(() => stateLevels(rows.slice(2))).toThrow("Alabama");
  });
});
