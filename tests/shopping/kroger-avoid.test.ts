/** A person who only avoids foods, and has no allergy: what goes in the cart by itself, what they look at first, and what is left out. */
import { describe, expect, it } from "vitest";
import { baseFoodName } from "@/lib/foods/base-name";
import { productJudge } from "@/lib/server/kroger-basket";
import { rowOf } from "@/lib/shopping/kroger/holds";
import { avoidedAs } from "./_kroger";
import { ruleCtx } from "./_s3_routes";

const produce = "Produce", dairy = "Dairy", bakery = "Bakery", cans = "Canned & Packaged", dry = "Pasta, Sauces, Grain", meat = "Meat & Seafood", snacks = "Snacks", baking = "Baking Goods";
/** The context as the server builds it: the names as they were said, and their short forms. */
const avoiding = (...said: string[]) => { const read = ruleCtx({ conditions: [] }, { avoidNames: said.map(baseFoodName) }); return { ...read, avoid: { ...read.avoid!, said } }; };
const verdict = (avoid: string | string[], name: string, category: string, loose = false) =>
  productJudge(avoiding(...[avoid].flat()))(name)({ upc: "1", name, brand: /^Kroger/.test(name) ? "Kroger" : null, size: "1 lb", categories: [category], regular: 1, sale: null, inStock: true }, loose);

describe("a pack that can hold an avoided food", () => {
  it.each([
    ["Tomatoes", "Kroger Traditional Pasta Sauce", dry], ["Tomatoes", "Kroger Cheese Pizza", "Frozen"], ["Dairy", "Kroger Ranch Dressing", "Condiment & Sauces"], ["Dairy", "Kroger White Bread", bakery], ["Milk", "Kroger Sharp Cheddar Cheese", dairy], ["Milk", "Kroger Salted Butter Sticks", dairy], ["Eggs", "Kroger Spaghetti Pasta", dry],
    ["Peanuts", "Kroger Original Crackers", snacks], ["Onions", "Kroger Chicken Broth", cans], ["Garlic", "Kroger Original Hummus", "Deli"], ["Sesame seeds", "Kroger Hamburger Buns", bakery], ["Honey", "Kroger Sliced Ham", meat], ["Soy", "Kroger Black Beans", cans], ["Sugar", "Kroger Plain Bagels", bakery],
    ["Gluten", "Kroger All Purpose Flour", baking], ["Gluten", "Kroger Couscous", dry], ["Wheat", "Kroger Rolled Oats", "Breakfast"], ["Lactose", "Kroger 2% Reduced Fat Milk", dairy], ["Caffeine", "Kroger Ground Coffee", "Beverages"], ["Grapes", "Kroger 100% Cranberry Juice", "Beverages"], ["Fish", "Kroger Worcester Sauce", "Condiment & Sauces"], ["White rice", "Kroger Jasmine Rice", dry],
    ["Almonds", "Kroger Peanut Butter Granola", "Breakfast"], ["Mushrooms", "Kroger Mystery Loaf", bakery], ["Mushrooms", "Kroger Strawberry Yogurt", dairy], ["Mushrooms", "Kroger Mozzarella Sticks", "Frozen"], ["Mushrooms", "Oven Roasted Turkey Breast", meat], ["Mushrooms", "Kroger Chili Powder", baking], ["Mushrooms", "Gala Apples (with Dip)", produce],
  ])("%s: %s waits for the person", (avoid, name, category) => expect(verdict(avoid, name, category)).toBe("unverified"));
  it.each([
    ["Mushrooms", "Kroger White Bread", bakery], ["Mushrooms", "Kroger Spaghetti Pasta", dry], ["Mushrooms", "Kroger Sharp Cheddar Cheese", dairy], ["Mushrooms", "Kroger Black Beans", cans], ["Mushrooms", "Boneless Skinless Chicken Breasts", meat], ["Mushrooms", "Kroger Creamy Peanut Butter", "Condiment & Sauces"], ["Mushrooms", "Kroger Hardwood Smoked Bacon", meat],
    ["Dairy", "Gala Apples", produce], ["Dairy", "Atlantic Salmon Fillet", meat], ["Dairy", "Kroger Large White Eggs", dairy], ["Dairy", "Kroger Long Grain White Rice", dry], ["Dairy", "Kroger Extra Virgin Olive Oil", baking], ["Gluten", "Kroger Gluten Free White Bread", bakery], ["Lactose", "Kroger Lactose Free Whole Milk", dairy], ["White rice", "Kroger Brown Rice", dry], ["Seed oils", "Kroger Extra Virgin Olive Oil", baking], ["Nightshades", "Yellow Onions", produce], ["Leafy greens", "Fresh Green Beans", produce], ["Red meat", "Atlantic Salmon Fillet", meat], ["Fish, cod, Atlantic, cooked, dry heat", "Atlantic Salmon Fillet", meat], ["Milk, reduced fat, fluid, 2% milkfat", "Yellow Onions", produce],
  ])("%s: %s goes in the cart", (avoid, name, category) => expect(verdict(avoid, name, category)).toBe("allowed"));
  /** The person avoids it, it can be in there, and no label of these says so. */
  it.each([
    ["Wheat, Milk, Eggs", "Coconut Shrimp", "Frozen"], ["Wheat, Milk", "Golden Onion Rings", "Frozen"], ["Gluten, Soy", "Chicken Strips", "Frozen"], ["Wheat, Milk", "Popcorn Shrimp", "Frozen"], ["Wheat", "Clam Strips", "Frozen"], ["Wheat, Milk", "Fish Fillets", "Frozen"], ["Wheat", "Cod Fillets", "Frozen"],
    ["Milk, Cow's milk, Milk products, Whey, Honey", "Smoked Ham", meat], ["Corn syrup, High fructose corn syrup, Sunflower oil, Vinegar, Potatoes", "White Bread", bakery], ["Corn syrup, Sesame", "Hamburger Buns", bakery], ["Palm oil, Vegetable oil, Hydrogenated oil, Sugar", "Creamy Peanut Butter", "Condiment & Sauces"], ["Palm oil, Lard", "Flour Tortillas", bakery],
    ["Food dye, Food coloring, Corn, Potatoes", "Shredded Mild Cheddar Cheese", dairy], ["Jalapenos, Hot peppers", "Pepper Jack Cheese Slices", dairy], ["Gelatin, Corn", "Plain Low Fat Yogurt", dairy], ["Gelatin", "Original Sour Cream", dairy], ["Milk, Soy", "Chunk Light Tuna in Water", cans], ["Wheat, Fish", "Crab Meat", meat], ["Soy", "Turkey Breast", meat],
    ["Barley", "Tempeh", produce], ["Corn", "Baking Powder", baking], ["Corn", "Powdered Sugar", baking], ["Corn", "Iodized Salt", baking], ["Garlic, Onions, Corn, Gelatin", "Dry Roasted Peanuts", snacks], ["Garlic, Sugar", "Lemon Pepper", baking], ["Garlic", "Yellow Rice", dry], ["Garlic, Onions, Mushrooms", "Italian Style Diced Tomatoes", cans], ["Sugar", "Dried Cranberries", snacks],
    ["Vinegar", "Black Olives", "Condiment & Sauces"], ["Vinegar", "Sliced Jalapeno Peppers", "Condiment & Sauces"], ["Vinegar", "Roasted Red Peppers", "Condiment & Sauces"], ["Milk, Sunflower oil", "Original Popcorn", snacks], ["Coconut, Almonds", "Original Oatmilk", dairy], ["Sugar", "Sweet Tea", "Beverages"], ["Soy, Canola oil", "Ready Rice Jasmine", dry], ["Soy", "Vegetable Oil", baking],
  ])("%s: %s waits for the person too", (names, label, category) => { for (const name of names.split(", ")) expect(verdict(name, `Kroger ${label}`, category), name).toBe("unverified"); });
  /** A mix, a crust, a sauce or another name that a rule about single words let through. */
  it.each([
    ["Corn, Rice", "Gluten Free Penne Pasta", dry], ["Corn, Rice", "Gluten Free Flour", baking], ["Onions, Garlic, Wheat", "Long Grain & Wild Rice", dry], ["Spinach, Tomatoes", "Tri-Color Rotini", dry], ["Milk, Beef", "Banquet Spaghetti", "Frozen"], ["Milk, Beef", "Baked Ziti", dry], ["Eggs, Soy", "Fried Rice", "Frozen"],
    ["Wheat, Milk", "Boneless Chicken Wings", meat], ["Wheat", "Whole Grain Tilapia", "Frozen"], ["Wheat, Milk", "Crunchy Cod Fillets", "Frozen"], ["Soy, Sugar", "Thin Sliced Chicken Breast", meat], ["Sugar", "Original Beef", meat], ["Soy", "Beef Steak Strips", meat], ["Sugar", "Dried Beef", meat], ["Sugar, Corn, Soy", "Premium Chicken Breast", meat],
    ["Sugar, Barley", "All-Bran", "Breakfast"], ["Sugar, Wheat", "Oat Cereal", "Breakfast"], ["Wheat", "Sesame Sticks", snacks], ["Sugar, Milk", "Mini Eggs", "Candy"], ["Sugar", "Peach Yogurt", dairy], ["Apples, Grapes", "100% Cranberry Juice", "Beverages"], ["Soy, Garlic", "Frozen Crushed Garlic", "Frozen"], ["Milk, Pepper", "Scrambled Eggs", "Frozen"], ["Butter", "Sautéed Mushrooms", "Frozen"], ["Milk", "Creamy Spinach", "Frozen"],
    ["Fish", "Lobster Meat", meat], ["Grapefruit", "Citrus Soda", "Beverages"], ["Squash", "100% Pure Pumpkin", cans], ["Molasses", "Dark Brown Sugar", baking], ["Corn, Grapes", "Distilled White Vinegar", "Condiment & Sauces"], ["Salt", "Pure Irish Butter", dairy], ["Egg whites", "Fettuccine", dry], ["Rosemary", "Ground Turkey", meat], ["Salt", "Whole Turkey", meat], ["Sulfites", "Raw Shrimp", meat],
    ["Bell peppers, Hot peppers", "Paprika", baking], ["Refined sugar, White sugar, Cane sugar", "Granulated Sugar", baking], ["White flour, Refined flour, Bleached flour", "All Purpose Flour", baking], ["Sodium, Table salt", "Coarse Sea Salt", baking], ["Sodium", "Baking Soda", baking], ["Spices", "Ground Cumin", baking], ["Sweeteners, Sugar", "Pure Honey", baking],
    ["Melon", "Fresh Cantaloupe", produce], ["Lettuce", "Romaine Hearts", produce], ["Oranges", "Mandarins", produce], ["Onions, Alliums, FODMAPs", "Shallots", produce], ["Cabbage", "Baby Bok Choy", produce], ["Sweet potatoes", "Yams", produce], ["Red meat", "Goat Stew Meat", meat],
  ])("%s: %s is not cleared", (names, label, category) => { for (const name of names.split(", ")) expect(verdict(name, `Kroger ${label}`, category), name).not.toBe("allowed"); });
  it("reads a brand that names a food", () => {
    const of = (brand: string, name: string, category: string) => productJudge(avoiding("Mushrooms", "Milk"))(name)({ upc: "1", name, brand, size: "1 lb", categories: [category], regular: 1, sale: null, inStock: true }, false);
    expect([of("Pasta Roni", "Pasta Roni® Angel Hair", dry), of("Barilla", "Barilla® Angel Hair Pasta", dry)]).toEqual(["unverified", "allowed"]);
  });
  /** One thing, so what it is called is what it is, for a person who avoids any other food. */
  it.each([
    ["Gala Apples", produce], ["Brussels Sprouts", produce], ["English Cucumber", produce], ["Spaghetti Squash", produce], ["Frozen Broccoli Florets", "Frozen"], ["Boneless Skinless Chicken Breasts", meat], ["80/20 Ground Beef", meat], ["New York Strip Steak", meat], ["Cod Fillets", meat], ["Raw Large Shrimp Peeled & Deveined", "Frozen"], ["Large Eggs", dairy],
    ["Dry Black Beans", dry], ["Extra Virgin Olive Oil", baking], ["Granulated Sugar", baking], ["Coarse Sea Salt", baking], ["Baking Soda", baking], ["Garlic Powder", baking], ["Ground Black Pepper", baking], ["Dried Oregano Leaves", baking], ["Smoked Paprika", baking],
  ])("%s goes in the cart", (label, category) => { for (const name of ["Milk", "Soy", "MSG", "High fructose corn syrup", "Sesame seeds", "Peanuts"]) expect(verdict(name, `Kroger ${label}`, category), name).toBe("allowed"); });
  it("goes in the cart when it is made without the avoided food", () => {
    for (const [name, label, category] of [["Milk", "Almondmilk", dairy], ["Cow's milk", "Original Oatmilk", dairy], ["Dairy", "Unsweetened Coconut Milk", dairy], ["Gluten", "Gluten Free White Bread", bakery], ["Lactose", "Lactose Free Whole Milk", dairy], ["Soy", "Long Grain Brown Rice", dry]]) expect(verdict(name, `Kroger ${label}`, category), label).toBe("allowed");
    expect([verdict("Wheat", "Kroger Gluten Free White Bread", bakery), verdict(["Milk", "Soy"], "Kroger Almondmilk", dairy), verdict(["Mushrooms", "Garlic"], "Kroger White Bread", bakery), verdict("Fish, cod, Atlantic, cooked, dry heat", "Kroger White Bread", bakery)]).toEqual(["unverified", "unverified", "unverified", "allowed"]);
  });
  it("is only looked at for a person who avoids something", () => {
    const pizza = { upc: "1", name: "Kroger Cheese Pizza", brand: "Kroger", size: null, categories: ["Frozen"], regular: 1, sale: null, inStock: true };
    expect(productJudge(ruleCtx({ conditions: [] }))("Pizza")(pizza, false)).toBe("allowed");
  });
  it("is for the person when the app does not know the avoided name, and a plain food is not", () => {
    expect([verdict("MSG", "Kroger White Bread", bakery), verdict("MSG", "Kroger Sliced Ham", meat), verdict("MSG", "Gala Apples", produce), verdict("Brussels sprouts", "Kroger White Bread", bakery)]).toEqual(["unverified", "unverified", "allowed", "allowed"]);
  });
  it("is for the person when the label can mean the avoided food, also from the produce shelf", () => expect(verdict("Pork", "Turkey Bacon", produce, true)).toBe("unverified"));
  /** A name for many foods, or for one sort of a food, and a label that does not say which it is. */
  it.each([
    ["Fruit, Raw fruit, Tropical fruits", "Bananas"], ["Fruits, Citrus fruits", "Lemons"], ["Vegetables, Raw veggies, Green vegetables, Cruciferous veggies", "Broccoli Crowns"], ["Dark leafy greens, Greens, Leafy green vegetables", "Kale Bunch"], ["Allium vegetables, Allium family", "Yellow Onions"],
    ["Hass avocado", "Avocados"], ["Red potatoes", "Potatoes"], ["Baby spinach", "Spinach"], ["Sweet corn", "Corn on the Cob"], ["Vegetables", "Cherry Tomatoes"],
  ])("%s: %s is not cleared", (names, label) => { for (const name of names.split(", ")) for (const loose of [true, false]) expect(verdict(name, `Kroger ${label}`, produce, loose), name).not.toBe("allowed"); });
  it.each(["Boneless Chicken Breasts", "80/20 Ground Beef", "Atlantic Salmon Fillet"])("animal products: %s is left out", (label) => expect(verdict("Animal products", `Kroger ${label}`, meat)).toBe("blocked"));
  it.each([
    ["Citrus fruits", "Bananas", produce], ["Fruit", "Broccoli Crowns", produce], ["Vegetables", "Bananas", produce], ["Red onions", "Yellow Onions", produce], ["Sweet potatoes", "Russet Potatoes", produce], ["Sweet potatoes", "Potatoes", produce], ["Peanut butter", "Salted Butter Sticks", dairy], ["Peanut butter", "Bananas", produce],
    ["Green beans", "Dry Pinto Beans", dry], ["Coconut oil", "Extra Virgin Olive Oil", baking], ["Fried chicken", "Boneless Skinless Chicken Breasts", meat], ["Dried fruit", "Bananas", produce], ["Brown rice", "Long Grain White Rice", dry], ["Kidney beans", "Dry Black Beans", dry], ["Snow peas", "Green Peas", "Frozen"], ["Mashed potatoes", "Russet Potatoes", produce], ["Kung pao chicken", "Boneless Skinless Chicken Breasts", meat],
  ])("%s: %s is another food and goes in the cart", (avoid, label, category) => expect(verdict(avoid, `Kroger ${label}`, category)).toBe("allowed"));
  it("knows no dish, no mix, and no label with a word that it does not expect there", () => {
    const row = (name: string, category = dry, brand: string | null = null) => rowOf({ name, brand, categories: [category] });
    expect(["Trail Mix", "Chicken Noodle Soup", "Rice Pilaf", "Fish Sticks", "Sliced Turkey (Honey)", "Dairy Free Cheese", "Broccoli in Cheese Sauce", "Banana Bread", "Garlic Butter", "Beef Stew", "Rice Glazed", ""].map((n) => row(n))).toEqual(Array(12).fill(null));
    expect([row("Large Eggs", dairy), row("Carrots", cans)?.one, row("Swiss Cheese", dairy)?.one, row("Swiss Cheese", "Deli"), row("Honey Maid", snacks, "Honey Maid")]).toEqual([{ one: true, names: "" }, false, false, null, null]);
  });
  it("counts every shelf that the product lies on", () => {
    const row = (...categories: string[]) => rowOf({ name: "Cod Fillets", brand: null, categories })?.one ?? null;
    expect([row(meat), row(meat, "Natural & Organic"), row(meat, "Frozen"), row("Frozen"), row("Natural & Organic"), row()]).toEqual([true, true, false, false, null, null]);
  });
});

describe("the name on the Avoid list", () => {
  it.each([
    ["Cow's milk", "Whole Milk"], ["Dairy milk", "Whole Milk"], ["Shell fish", "Raw Shrimp"], ["Groundnuts", "Dry Roasted Peanuts"], ["Pork meat", "Pork Chops"], ["Pig", "Hardwood Smoked Bacon"], ["Chicken eggs", "Large White Eggs"], ["Whole eggs", "Large White Eggs"], ["Scrambled eggs", "Large White Eggs"], ["Cooked carrots", "Baby Carrots"], ["Egg yolks", "Large Eggs"],
    ["Red meat", "80/20 Ground Beef"], ["Red meat", "Lamb Chops"], ["Red meat", "Pork Tenderloin"], ["Processed meat", "Pork Sausage Links"], ["Deli meat", "Hard Salami"], ["Cold cuts", "Honey Ham"], ["Organ meats", "Chicken Liver"], ["Nightshades", "Roma Tomatoes"], ["Nightshades", "Russet Potatoes"], ["Nightshades", "Red Bell Pepper"],
    ["Leafy greens", "Baby Spinach"], ["Cruciferous vegetables", "Broccoli Crowns"], ["Root vegetables", "Fresh Beets"], ["Stone fruit", "Yellow Peaches"], ["Spicy food", "Fresh Jalapeno Peppers"], ["Hot peppers", "Serrano Peppers"], ["Fried food", "French Fries"], ["Alcohol", "Light Beer"], ["Seed oils", "Canola Oil"], ["Seed oils", "Sesame Oil"],
    ["Aubergine", "Fresh Eggplant"], ["Courgette", "Fresh Zucchini"], ["Coriander", "Fresh Cilantro"], ["Capsicum", "Green Bell Pepper"], ["Beetroot", "Fresh Beets"], ["Sweetcorn", "Whole Kernel Corn"], ["Rocket", "Baby Arugula"], ["Corn", "Butter Popcorn"], ["Grapes", "Raisins"], ["White potatoes", "Russet Potatoes"],
    ["Goat meat", "Goat Stew Meat"], ["Fried food", "Chicken Tenders"], ["Fried food", "Classic Potato Chips"], ["Seed oils", "Sunflower Oil"], ["Salad greens", "Romaine Hearts"], ["Spicy food", "Pepper Jack Cheese"],
  ])("%s: %s is left out", (name, label) => expect(avoidedAs([name], label)).toBe("named"));
  it.each([["Red meat", "Goat Cheese"], ["Red meat", "Chicken Breast"], ["Organ meats", "Romaine Hearts"], ["Organ meats", "Dark Red Kidney Beans"], ["Spicy food", "Hot Dog Buns"], ["Processed meat", "Smoked Paprika"], ["Stone fruit", "Cherry Tomatoes"], ["Seed oils", "Soybeans"], ["Beans", "Dry Lentils"], ["Granny Smith apples", "Red Delicious Apple"],
    ["Fried food", "Pork Tenderloin"], ["Fried food", "Chicken Tenderloins"], ["Fried food", "Semi-Sweet Chocolate Chips"], ["Salad greens", "Collard Greens"], ["Seed oils", "Sunflower Seeds"], ["Red meat", "Hamburger Buns"], ["Processed meat", "Hot Dog Buns"]])(
    "%s: %s is another food", (name, label) => expect(avoidedAs([name], label)).toBeNull());
  it.each([["Red meat", "Turkey Bacon"], ["Nightshades", "Ground Black Pepper"], ["Nightshades", "Sweet Potatoes"], ["Alcohol", "Red Wine Vinegar"], ["Egg yolks", "Liquid Egg Whites"],
    ["Goat meat", "Goat Cheese Log"], ["White potatoes", "Sweet Potatoes"], ["Fried food", "Stir Fry Vegetables"]])("%s: only the person can tell with %s", (name, label) => expect(avoidedAs([name], label)).toBe("maybe"));
});
