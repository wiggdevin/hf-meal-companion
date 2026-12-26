import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { setRateLimitStore } from "@/lib/server/ratelimit";
import { onPage } from "@/lib/shopping/page-label";
import type { ShoppingRuleContext } from "@/lib/shopping/rule-marks";

/** What a person with an allergy sees of a product that its name does not clear: nothing, or the product with the foods to look for on its label. The pages are made up, and written as shops write them. */
vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ rules: vi.fn() }));
vi.mock("@/lib/server/shopping-rule-marks", () => ({ loadShoppingRuleContext: mocks.rules }));
const { findProducts } = await import("@/lib/server/product-search");

const NO_RULES: ShoppingRuleContext = { profile: EMPTY_PROFILE, avoid: { refIds: new Set(), names: new Set(), foodDbIds: new Set() }, evidence: { status: "ready", preferenceFlags: [], facts: new Map() } };
const allergic = (...avoid_allergens: string[]) => ({ ...NO_RULES, profile: { ...EMPTY_PROFILE, avoid_allergens } }) as ShoppingRuleContext;
const eats = (...preferenceFlags: string[]) => ({ ...NO_RULES, evidence: { status: "ready", preferenceFlags, facts: new Map() } }) as unknown as ShoppingRuleContext;
const client = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { country_code: "US" }, error: null }) }) }) }) } as never;
type Page = { title: string; text?: string; options?: Record<string, string>; price?: number };
const search = async (pages: readonly Page[], sort?: "price", user = "u1") => {
  const products = pages.map(({ title, text = "", options = {}, price = 900 }) => ({ id: title, title, description: { html: text }, variants: [{ id: title, title: Object.values(options).join(" / ") || undefined, options: Object.entries(options).map(([name, label]) => ({ name, label })), price: { amount: price, currency: "USD" }, availability: { available: true }, url: "https://www.shop.example/products/p", seller: { name: "Corner Shop", domain: "corner.example" } }] }));
  return findProducts(client, user, { query: "snack", ...(sort ? { sort } : {}) }, async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { structuredContent: { products } } })));
};
/** "shown": the name says enough. "out": not shown. Otherwise the foods to look for. */
const verdict = async (who: ShoppingRuleContext, title: string, text = "", options: Record<string, string> = {}) => {
  mocks.rules.mockResolvedValue(who); const { products: [one], leftOut } = await search([{ title, text, options }]);
  expect(leftOut).toBe(one ? 0 : 1); return one ? one.check?.join() ?? "shown" : "out";
};
const all = async (want: string, rows: readonly (readonly [who: string, title: string, text?: string, options?: Record<string, string>])[]) => { for (const [who, title, text, options] of rows) expect(await verdict(allergic(who), title, text, options), `${who} | ${title} | ${text ?? ""} | ${JSON.stringify(options ?? {})}`).toBe(want); };

beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => undefined); setRateLimitStore({ hit: async () => ({ allowed: true, remaining: 1, resetAt: Date.now() + 1000 }) }); });
afterEach(() => { vi.restoreAllMocks(); setRateLimitStore(null); });

const DETAILS = "<p>Small batches, big crunch.</p><ul><li>Gluten Free</li><li>Dairy Free</li><li>Non-GMO</li></ul><p><strong>Ingredients:</strong> almonds, maple syrup, coconut sugar, sea salt.</p>";

describe("a product that its name does not clear", () => {
  it("is marked with the food to look for when only its page says that it is free of it", async () => {
    await all("gluten", [["gluten", "Maple Crunch Clusters", DETAILS], ["gluten", "Seeded Loaf", "<p>Our loaf is gluten-free and made by hand.</p>"], ["gluten", "Lemon Cookies", "<p>Bright and zesty. 100% gluten free, so everyone can enjoy them.</p>"], ["gluten", "Pancake Mix", "<p>Free from gluten, dairy and refined sugar.</p>"], ["gluten", "Pretzel Twists", "<p>FREE FROM: wheat, gluten, dairy &amp; egg</p>"], ["gluten", "Bagels", "<p>Made without gluten, soy or gums.</p>"]]);
    await all("milk", [["dairy", "Chocolate Truffles", "<ul><li>Vegan</li><li>Organic</li></ul>"], ["dairy", "Pancake Mix", "<p>This mix is plant-based. Contains no dairy or eggs.</p>"], ["dairy", "Fudge Brownies", "<p>Free of the top 9 allergens.</p>"], ["dairy", "Cookie Dough Bites", "<p>Nut free, egg free &amp; dairy free.</p>"]]);
    await all("peanuts", [["peanut", "Granola Bars", "<p>Peanut- and tree nut-free.</p>"], ["peanut", "Trail Mix", "<p>No peanuts, no tree nuts, no gluten.</p>"]]);
  });
  it("is marked when its shop says nothing, unless such a food mostly has it", async () => {
    await all("gluten", [["gluten", "Teriyaki Beef Jerky Sampler".replace("Teriyaki ", "")], ["gluten", "Seaweed Chips", "<p>Light and crisp.</p>"]]);
    await all("milk", [["dairy", "Protein Blend 1 kg"], ["dairy", "Dark Chocolate Bar 80%"]]);
    await all("out", [["gluten", "Sourdough Loaf"], ["gluten", "Oat Cookies"], ["dairy", "Chocolate Cake"], ["egg", "Belgian Waffles"], ["peanut", "Trail Mix"], ["gluten", "Chicken Breast 2 lb", "<p>Hand breaded cutlets, just fry and serve.</p>"], ["gluten", "Sweet Potato 9 inch", "<p>Our best selling pie, baked fresh.</p>"]]);
    // What it goes with is not what it is, and a list of ingredients says more than the kind.
    await all("gluten", [["gluten", "Fig Jam", "<p>Great on toast, crackers and sandwiches.</p>"], ["gluten", "Snack Cake", "<p>Ingredients: almond flour, eggs, honey, vanilla.</p>"]]);
  });
  it("stays out when its name, its ingredients or \"contains\" names the food, whatever the shop promises", async () => {
    await all("out", [["dairy", "Whey Protein Isolate", "<p>Dairy free!</p>"], ["dairy", "Goat Cheese Bites", "<p>Lactose free.</p>"], ["tree_nut", "Almond Butter", "<p>Nut free facility.</p>"],
      ["gluten", "Seeded Loaf", "<p>Gluten free.</p><p>Ingredients: water, wheat starch, psyllium.</p>"], ["gluten", "Crunch Bar", "<ul><li>Ingredients:</li><li>Rice, honey</li><li>Enriched flour (wheat, niacin), salt</li></ul>"], ["dairy", "Creamer", "<p>Non-dairy creamer. Ingredients: corn syrup, palm oil, sodium caseinate.</p>"], ["dairy", "Granola", "<p>Vegan friendly.</p><p>CONTAINS: MILK, SOY.</p>"], ["soy", "Protein Bar", "<p>Allergen information: almonds, soy.</p>"], ["egg", "Snack Bites", "<p>Made with real eggs and honey.</p>"], ["gluten", "Oat Bar", "brown rice syrup, oats, barley malt, sunflower oil, flax seed, sea salt, vanilla"]]);
    // Not when the word is another food, or what it is compared with.
    await all("milk", [["dairy", "Crunch Bar", "<p>Vegan. Ingredients: cocoa butter, coconut milk powder, almond butter, cream of tartar.</p>"], ["dairy", "Oat Spread", "<p>Dairy free. Made with oats instead of milk.</p>"]]); await all("egg", [["egg", "Baking Mix", "<p>Vegan. Ingredients: egg replacer (potato starch), rice flour.</p>"]]);
  });
  it("stays out when the shop warns, food by food", async () => {
    const seeds = "<p>Vegan and gluten free.</p><p>May contain traces of peanuts and sesame.</p>";
    await all("out", [["peanut", "Energy Bites", seeds], ["sesame", "Energy Bites", seeds]]); await all("milk", [["dairy", "Energy Bites", seeds]]);
    await all("out", [["dairy", "Dark Chocolate Bar", "<p>Vegan recipe. Made on shared equipment with milk chocolate.</p>"], ["gluten", "Oat Bar", "<p>Gluten free oats. Produced in a facility that also processes wheat.</p>"], ["tree_nut", "Granola", "<p>Packed on the same line as our trail mix.</p>"], ["gluten", "Pizza Base", "<p>Gluten free. Baked alongside our regular pizzas.</p>"], ["gluten", "Corn Chips", "<p>Gluten free. Fried in shared oil.</p>"], ["gluten", "Corn Chips", "<p>Gluten free. Our kitchen works with flour.</p>"], ["gluten", "Rice Cakes", "<p>Gluten free recipe, not suitable for coeliacs.</p>"], ["egg", "Cookie Dough", "<p>Egg free. We cannot guarantee that it is free of allergens.</p>"], ["soy", "Protein Bar", "<p>Soy free. Produced in a facility with other allergens.</p>"]]);
    // A place of its own is no warning.
    await all("gluten", [["gluten", "Seeded Loaf", "<p>Gluten free. Baked in a dedicated gluten free facility to prevent any cross contamination.</p>"], ["gluten", "Seeded Loaf", "<p>Certified gluten free. Please read the label for the latest allergen information.</p>"]]);
  });
  it("stays out when the shop takes its promise back", async () => {
    await all("out", [["gluten", "Bagels", "<p>Are your bagels gluten free?</p><p>No, they are not.</p>"], ["gluten", "White Bread", "<table><tr><td>Vegan</td><td>Yes</td></tr><tr><td>Gluten free</td><td>No</td></tr></table>"], ["gluten", "Red Lentils", "✅ Vegan<br>❌ Gluten free"], ["gluten", "Pizza", "<p>Suitable for coeliacs: No</p>"], ["gluten", "White Bread", "<p>Also try our gluten free bread.</p>"], ["gluten", "White Bread", "<p>Looking for gluten free? See our other loaves.</p>"], ["dairy", "Fudge Brownies", "<p>Vegan option available.</p>"], ["dairy", "Fudge Brownies", "<p>Can be made dairy free on request.</p>"], ["gluten", "Snack Mix", "<p>These are not gluten free.</p>"],
      ["gluten", "Gluten Free Pizza", "", { Crust: "Regular" }], ["gluten", "Pizza", "<p>Gluten free.</p>", { Crust: "Traditional" }], ["dairy", "Vegan Burger", "", { "Extra Cheese": "1" }], ["fish", "Vegan Poke Bowl", "", { Protein: "Salmon" }]]);
    await all("gluten", [["gluten", "Snack Mix", "<p>Gluten free.</p>", { Size: "Regular" }], ["gluten", "Snack Mix", "<p>Not only gluten free, but tasty.</p>"]]);
  });
  it("is judged for each food of a person: one that is in it is enough to leave it out", async () => {
    expect(await verdict(allergic("gluten", "dairy", "egg"), "Maple Crunch Clusters", DETAILS)).toBe("gluten,milk,egg"); expect(await verdict(allergic("gluten", "tree_nut"), "Maple Crunch Clusters", DETAILS)).toBe("out");
    expect(await verdict(allergic("gluten", "dairy"), "Gluten Free Crackers", "<p>Dairy free.</p>")).toBe("milk"); expect(await verdict(NO_RULES, "Sourdough Loaf")).toBe("shown");
  });
  it("is never shown to somebody who eats no animals when it is one", async () => {
    for (const title of ["Beef Jerky", "Salmon Bites", "Pork Rinds"]) expect(await verdict(eats("vegan"), title, "<p>Vegan friendly shop.</p>"), title).toBe("out");
    expect(await verdict(eats("vegan"), "Cheddar Style Block", "<p>100% vegan. Ingredients: coconut oil, potato starch, salt.</p>")).toBe("milk,egg"); expect(await verdict(eats("vegan"), "Cheddar Block", "<p>Aged for a year.</p>")).toBe("out");
    expect(await verdict(eats("vegan"), "Snack Block", "<p>Vegan. Ingredients: coconut oil, gelatin, salt.</p>")).toBe("out");
  });
  it("stays out when \"vegan\" is said of something else on its page", async () => {
    for (const [title, text] of [["Harvest Bowl", "<p>Grilled chicken with rice, no added sugar. Vegetarian bowls ship separately.</p>"], ["Harvest Bowl", "<p>Our favorite beef bowl. Vegan friendly packaging.</p>"], ["Harvest Bowl", "<p>Tender beef over rice. You may also like: Vegan Chili.</p>"], ["Fruit Gummies", "<p>Made with gelatin. Our sour belts are vegan.</p>"], ["Snack Sampler", "<p>Three beef sticks and two vegan bars.</p>"], ["Collagen Peptides", "<p>Mix it into a vegan smoothie.</p>"], ["Harvest Bowl", "<p>It is packed with chicken, rice and greens. The garden bowl is vegan.</p>"], ["Harvest Bowl", "<p>No antibiotics, just juicy grilled chicken. Vegan friendly.</p>"], ["Harvest Bowl", "<p>Chicken, rice, beans. Vegetarian.</p>"]])
      for (const diet of ["vegan", "vegetarian"]) expect(await verdict(eats(diet), title, text), `${diet} | ${title} | ${text}`).toBe("out");
    // Its own claim counts, and the page still names an animal: then the label has the last word.
    const copy = "<p>Vegan. Tastes like chicken.</p>"; expect(await verdict(eats("vegetarian"), "Harvest Bowl", copy)).toBe("meat,fish"); expect(await verdict(eats("vegan"), "Harvest Bowl", copy)).toBe("meat,fish,milk,egg");
    for (const [title, text] of [["Harvest Bowl", "<p>Vegan. Rice, beans and salsa.</p>"], ["Vegan Bolognese"]]) expect(await verdict(eats("vegetarian"), title, text), title).toBe("shown");
    // What people eat with it is not in it.
    for (const text of ["<p>Vegan. Perfect for chicken, fish and vegetables.</p>", "<p>Vegan. Makes a great marinade for steak.</p>", "<p>Vegan. Pour over salmon or rice.</p>"]) expect(await verdict(eats("vegetarian"), "Smoky BBQ Sauce", text), text).not.toBe("out");
  });
  it("stays out when its name says the food and the promise is about something else", async () => {
    await all("out", [["dairy", "Cheddar Crackers", "<p>Crunchy baked crackers. You may also like: Vegan Chocolate Cookies.</p>"], ["dairy", "Cheddar Crackers", "<p>Our vegan snacks are sold in a separate box.</p>"], ["dairy", "Mozzarella Sticks", "<p>Dip them in marinara or vegan ranch.</p>"], ["dairy", "Four Cheese Pizza", "<p>See all our pizzas: classic, gluten free, vegan.</p>"], ["dairy", "Cream Cheese Frosting", "<p>Spread it on vegan carrot cake.</p>"], ["dairy", "Cheese Gift Box", "<p>Brie and gouda. The crackers are vegan.</p>"], ["dairy", "Cheddar Popcorn", "<p>Popped in dairy free oil, dusted with cheddar.</p>"], ["gluten", "Flour Tortillas", "<p>Gluten free corn tortillas are in the next aisle.</p>"], ["gluten", "Lemon Cookies", "<p>Made with gluten free oats.</p>"]]);
    // Of the same kind, and still another product, or something that costs extra.
    await all("out", [["dairy", "Cheddar Crackers", "<p>Our sea salt crackers are vegan.</p>"], ["dairy", "Four Cheese Pizza", "<p>Our Garden pizza is dairy free.</p>"], ["dairy", "Four Cheese Pizza", "<p>Add vegan cheese for $2.</p>"], ["dairy", "Butter Croissants", "<p>Vegan croissants ship on Fridays.</p>"], ["gluten", "Sourdough Loaf", "<p>Our seeded loaf is gluten free.</p>"], ["gluten", "All Purpose Flour", "<p>Our baking flour blend is gluten free.</p>"]]);
    await all("milk", [["dairy", "Cheddar Style Block", "<p>A vegan cheese that melts.</p>"], ["dairy", "Smoked Gouda", "<p>Dairy free, soy free and vegan.</p>"], ["dairy", "Smoked Gouda", "<p>Maker's Smoked Gouda is also dairy free.</p>"], ["dairy", "Smoked Gouda", "<p>This gouda is vegan. Made from plant-based ingredients.</p>"]]);
  });
  it("stays out when an option promises it of a part only", async () => {
    await all("out", [["dairy", "Four Cheese Pizza", "", { Crust: "Vegan" }], ["dairy", "Cheese Gift Box", "", { Crackers: "Vegan" }], ["dairy", "Cheesecake Slice", "", { Topping: "Vegan Chocolate" }], ["gluten", "Flour Tortillas", "", { Filling: "Gluten Free Beans" }]]);
    for (const diet of ["vegan", "vegetarian"]) expect(await verdict(eats(diet), "Harvest Bowl", "<p>Grilled chicken with rice.</p>", { Dressing: "Vegan Ranch" }), diet).toBe("out");
  });
  it("stays out when its list of ingredients names a dish or a cheese with the food in it", async () => {
    await all("out", [["dairy", "Basil Spread", "<p>Dairy free. Ingredients: basil, olive oil, pecorino, garlic.</p>"], ["gluten", "Noodle Kit", "<p>Gluten free. Ingredients: udon, sesame oil, scallions.</p>"], ["gluten", "Grain Bowl", "<p>Gluten free. Ingredients: kale, croutons, lemon.</p>"], ["fish", "Broth Cup", "<p>Fish free. Ingredients: dashi, seaweed, salt.</p>"], ["egg", "Garlic Dip", "<p>Egg free. Contains aioli, garlic and herbs.</p>"]]);
    expect(await verdict(eats("vegetarian"), "Burrito Bowl", "<p>Vegan friendly. Ingredients: rice, carnitas, beans, salsa.</p>")).toBe("out");
    // One with its own list behind it says itself what is in it.
    await all("milk", [["dairy", "Potato Puffs", "<p>Dairy free. Ingredients: potato, ranch seasoning (onion, garlic, dill), oil.</p>"]]); await all("gluten", [["gluten", "Rice Bowl Kit", "<p>Gluten free. Ingredients: rice, tamari, soy sauce, ginger.</p>"]]);
  });
  it("is judged by every rule of a person, also when one of them is an allergy", async () => {
    const who = { ...allergic("gluten"), evidence: eats("no_shellfish").evidence } as ShoppingRuleContext;
    for (const [title, text] of [["Garlic Shrimp"], ["Lobster Bisque"], ["Gluten Free Shrimp Fried Rice"], ["Rice Bowl", "<p>Rice with shrimp.</p>"]]) expect(await verdict(who, title, text), title).toBe("out");
    expect(await verdict(who, "Seaweed Chips")).toBe("gluten");
  });
  it("stands behind the ones that their name clears, and the ones that nobody calls free of it come last", async () => {
    mocks.rules.mockResolvedValue(allergic("gluten"));
    const pages: Page[] = [{ title: "Seaweed Chips", price: 100 }, { title: "Maple Crunch Clusters", text: DETAILS, price: 300 }, { title: "Lentil Puffs", text: "<p>Gluten free.</p>", price: 200 }, { title: "Gluten Free Crackers", price: 900 }, { title: "Rye Crisps", price: 50 }], found = async (sort?: "price") => (await search(pages, sort)).products.map((one) => [one.title, one.check]);
    expect(await found()).toEqual([["Gluten Free Crackers", undefined], ["Maple Crunch Clusters", ["gluten"]], ["Lentil Puffs", ["gluten"]], ["Seaweed Chips", ["gluten"]]]);
    expect((await found("price")).map(([title]) => title)).toEqual(["Gluten Free Crackers", "Lentil Puffs", "Maple Crunch Clusters", "Seaweed Chips"]); expect((await search(pages)).leftOut).toBe(1);
  });
  it("follows the rules of the person who asks", async () => {
    mocks.rules.mockImplementation(async (_client: unknown, user: string) => user === "one" ? allergic("gluten") : NO_RULES); const page = [{ title: "Seaweed Chips" }];
    expect((await search(page, undefined, "one")).products[0].check).toEqual(["gluten"]); expect((await search(page, undefined, "two")).products[0]).not.toHaveProperty("check");
  });
});

describe("marshmallows and gummies", () => {
  it("get the mark for gelatin, unless the shop calls them vegan or a list says what sets them", async () => {
    const vegetarian = eats("vegetarian");
    for (const title of ["Mini Marshmallows", "Vanilla Bean Marshmallows", "Gummy Bears", "Multivitamin Gummies", "Crispy Rice Bars Marshmallow"]) expect(await verdict(vegetarian, title, "<p>Soft and chewy. Cherry, lemon, orange, lime, grape, apple.</p>"), title).toBe("gelatin");
    expect(await verdict(eats("vegan"), "Gummy Bears")).toBe("gelatin,milk,egg");
    expect(await verdict(vegetarian, "Gummy Bears", "<p>Our gummies are vegan.</p>")).toBe("shown");
    expect(await verdict(vegetarian, "Gummy Bears", "<p>Ingredients: sugar, glucose syrup, pectin, citric acid.</p>")).toBe("shown");
    expect(await verdict(vegetarian, "Gummy Bears", "<p>Ingredients: sugar, glucose syrup, gelatin, citric acid.</p>")).toBe("out");
    expect(await verdict(vegetarian, "Dried Mango")).toBe("shown"); expect(await verdict(NO_RULES, "Gummy Bears")).toBe("shown");
  });
});

describe("a long page", () => {
  it("is read to its last warning, however much of it is only its looks", async () => {
    const looks = '<div class="block" style="color: #303233; font-size: 14px; line-height: normal;"><span style="margin: 0px;"></span></div><!-- a section of the theme -->'.repeat(420);
    for (const [who, title, last] of [["gluten", "Gluten Free Homemade Chili", "Made in a kitchen that handles wheat and dairy."], ["dairy", "Dairy Free Chili", "May contain milk."]]) {
      expect(await verdict(allergic(who), title, `<p>Beans and peppers.</p>${looks}<p>${last}</p>`), title).toBe("out"); expect(await verdict(allergic(who), title, `<p>Beans and peppers.</p>${looks}`), title).toBe("shown");
    }
  });
  it("is read in a moment", () => {
    for (const part of ["gluten free, ", "vegan ", "a-b-", "contains ", "made with milk and ", "not ", "no ", "ingredients: ", "free from milk, eggs, ", "may contain ", "a ", "Gluten-", "free of the "]) { const start = performance.now(); onPage("Snack Bar", ["Vanilla"], [part.repeat(Math.ceil(8_000 / part.length))]); expect(performance.now() - start, part).toBeLessThan(1_500); }
  });
});
