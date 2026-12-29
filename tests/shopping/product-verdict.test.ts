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
/** What they looked for. A plain food such as "Apples" counts only when they looked for that: else it can be a taste. */
let looked = "snack";
type Page = { title: string; text?: string; options?: Record<string, string>; price?: number };
const search = async (pages: readonly Page[], sort?: "price", user = "u1") => {
  const products = pages.map(({ title, text = "", options = {}, price = 900 }) => ({ id: title, title, description: { html: text }, variants: [{ id: title, title: Object.values(options).join(" / ") || undefined, options: Object.entries(options).map(([name, label]) => ({ name, label })), price: { amount: price, currency: "USD" }, availability: { available: true }, url: "https://www.shop.example/products/p", seller: { name: "Corner Shop", domain: "corner.example" } }] }));
  return findProducts(client, user, { query: looked, ...(sort ? { sort } : {}) }, async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { structuredContent: { products } } })));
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
    expect(await verdict(who, "Seaweed Chips")).toBe("gluten,shellfish"); expect(await verdict(who, "Brown Rice 5 lb")).toBe("shown");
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

/** A shop that does not say "mustard" says nothing about mustard. */
describe("a rule that the words of a shop do not check", () => {
  const profile = (over: object) => ({ ...NO_RULES, profile: { ...EMPTY_PROFILE, ...over } }) as ShoppingRuleContext;
  const ofProfile = (profileId: string, ...facets: string[]) => profile({ profileRules: { asOf: new Date(), items: facets.map((facet) => ({ id: `${profileId}::${facet}`, profileId, facet, strength: "never", hardBasis: "user_rule", evidenceStrength: null, confirmation: "confirmed", expiresAt: null })) } });
  const rows = async (want: string, list: readonly (readonly [who: ShoppingRuleContext, title: string, text?: string, options?: Record<string, string>])[]) => { for (const [who, title, text, options] of list) expect(await verdict(who, title, text, options), `${JSON.stringify(who.profile)} ${JSON.stringify(who.evidence)} | ${title} | ${text ?? ""} | ${JSON.stringify(options ?? {})}`).toBe(want); };
  const plain: typeof rows = async (want, list) => { for (const one of list) { looked = one[1]; try { await rows(want, [one]); } finally { looked = "snack"; } } };
  const ownRule = (text: string) => profile({ custom_rules: [{ id: "11111111-1111-4111-8111-111111111111", kind: "ingredient", text }, { id: "22222222-2222-4222-8222-222222222222", kind: "guidance", text: "eat slowly" }] });
  it("gives the mark with its own name, and leaves the product out when the shop names it", async () => {
    const list: [ShoppingRuleContext, string, string][] = [[allergic("mustard"), "mustard", "Honey Mustard Dressing"], [allergic("kiwi"), "kiwi", "Dried Kiwi Slices"], [ownRule("palm oil"), "palm oil", "Palm Oil Spread"], [profile({ banned_categories: ["onion_garlic"] }), "onion and garlic", "Red Onions"], [ofProfile("statin_grapefruit", "grapefruit_family"), "grapefruit", "Grapefruit Soda"], [eats("halal"), "a halal mark", "Pork Rinds"], [eats("kosher"), "a kosher mark", "Shrimp Chips"], [eats("no_pork"), "pork", "Smoked Ham"], [eats("no_beef"), "beef", "Beef Jerky"], [eats("pescatarian"), "meat", "Chicken Jerky"], [eats("low_fodmap"), "onion,garlic,beans,high FODMAP fruit", "Black Beans 1 lb"], [eats("no_shellfish"), "shellfish", "Shrimp Chips"], [ofProfile("allergy_crustacean", "crustacean_shellfish"), "shellfish", "Shrimp Chips"], [ofProfile("allergy_wheat", "contains_wheat"), "gluten", "Wheat Crackers"], [ofProfile("allergy_egg", "contains_egg"), "egg", "Egg Noodles"], [ofProfile("allergy_sesame", "contains_sesame"), "sesame", "Sesame Sticks"], [ofProfile("no_alcohol", "alcohol"), "alcohol", "Beer Bread Mix"]];
    for (const [who, look, against] of list) { expect(await verdict(who, "Smoky BBQ Sauce"), look).toBe(look); expect(await verdict(who, against), against).toBe("out"); expect(await verdict(who, "Adjustable Dumbbell"), look).toBe("shown"); }
    await rows("out", [[allergic("mustard"), "BBQ Sauce", "<p>Ingredients: tomato, vinegar, mustard seed.</p>"], [eats("halal"), "Snack Mix", "<p>Ingredients: rice, pork gelatin.</p>"]]);
    await rows("gluten,mustard", [[allergic("mustard", "gluten"), "Smoky BBQ Sauce"]]); await rows("shown", [[NO_RULES, "Smoky BBQ Sauce"]]);
  });
  it("clears a plain food only for a rule that its name answers", async () => {
    const RAW = "<p>Raw.</p>", diets = ["halal", "kosher", "no_pork", "no_beef", "pescatarian", "low_fodmap"].map((one) => eats(one)), answered = [...diets, allergic("mustard"), allergic("celery"), ofProfile("statin_grapefruit", "grapefruit_family"), ofProfile("no_alcohol", "alcohol"), ofProfile("lactation", "high_mercury_fish"), ofProfile("immunocompromised", "raw_or_undercooked_animal", "unpasteurized", "high_listeria_risk"), ofProfile("x", "blood_product"), ofProfile("allergy_mollusc", "mollusc"), ofProfile("jain", "honey")];
    for (const who of answered) await plain("shown", [[who, "Brown Rice 5 lb"], [who, "Blueberries 1 lb"]]);
    // Low FODMAP leaves a high FODMAP fruit out; the other rules here say nothing about an apple.
    for (const who of answered.filter((one) => one !== diets.at(-1))) await plain("shown", [[who, "Apples 3 lb"]]);
    mocks.rules.mockResolvedValue(diets.at(-1)); expect((await search([{ title: "Apples 3 lb" }])).products).toEqual([]);
    // A word for a group of foods says nothing about "Lemons", and nobody here knows the food behind "<name>".
    for (const [word, title] of [["citrus", "Lemons 2 lb"], ["nightshades", "Tomatoes 2 lb"], ["legumes", "Red Lentils 1 lb"], ["alliums", "Garlic 1 lb"], ["caffeine", "Green Tea 100 g"], ["grains", "Brown Rice 5 lb"], ["sulfites", "Red Wine Vinegar 500 ml"], ["added sugar", "Honey 500 g"], ["corn", "Erythritol 1 lb"]]) await plain(word, [[allergic(word), title], [ownRule(word), title]]);
    await plain("poultry", [[ownRule("poultry"), "Chicken Breast 2 lb", RAW]]);
    for (const title of ["Garlic 1 lb", "Smoky BBQ Sauce"]) { await plain("the food of your allergy", [[ofProfile("allergy_other_named", "contains_allergen:<name>"), title]]); await plain("the food that you avoid", [[ofProfile("eosinophilic_esophagitis", "contains_ingredient:<name>"), title]]); }
    await plain("a halal mark", [[eats("halal"), "Chicken Breast 2 lb", RAW], [eats("halal"), "Red Wine Vinegar 500 ml"], [ofProfile("halal", "pork", "alcohol", "blood_product"), "Beef Sausage"]]); await plain("a kosher mark", [[eats("kosher"), "Chicken Breast 2 lb", RAW], [eats("kosher"), "Salmon Fillets 1 lb", RAW]]);
    await plain("raw or undercooked animal foods", ["Ground Beef 2 lb", "Salmon Fillets 1 lb", "Eggs 12 ct"].map((title) => [ofProfile("pregnancy", "raw_or_undercooked_animal"), title, RAW] as const)); await plain("alcohol", [[ofProfile("pregnancy", "alcohol"), "Red Wine Vinegar 500 ml"]]);
    await plain("shown", [[eats("no_beef"), "Chicken Breast 2 lb", RAW], [eats("no_pork"), "Ground Beef 2 lb", RAW], [eats("pescatarian"), "Eggs 12 ct"], [eats("halal"), "Eggs 12 ct"]]);
    for (const title of ["Sirloin Steak 2 lb", "Beef Brisket 5 lb", "Ground Beef 2 lb"]) await rows("out", [[eats("no_beef"), title, RAW], [eats("pescatarian"), title, RAW], [ofProfile("pollotarian", "red_meat"), title, RAW]]);
    for (const title of ["Pork Chops 2 lb", "Ground Pork 1 lb"]) await rows("out", [[eats("no_pork"), title, RAW], [eats("halal"), title, RAW]]);
    await plain("grain,legume", [[ofProfile("paleo", "contains_grain", "contains_ingredient:legume (beans, lentils)"), "Brown Rice 5 lb"]]);
  });
  it("asks of a pill what is in its kind, and of what it is made", async () => {
    for (const title of ["Omega-3 1000mg Softgels", "Glucosamine Tablets", "Collagen Peptides", "Acme Labs Omega-3 1000 mg Softgels", "Glucosamine Chondroitin MSM Tablets"]) for (const who of ["vegan", "vegetarian"]) await rows("out", [[eats(who), title]]);
    await rows("out", [[eats("no_shellfish"), "Glucosamine Tablets"]]); await rows("shown", [[eats("vegan"), "Vegan Omega-3 Softgels"], [eats("vegan"), "Algae Oil DHA Vegetable Capsules"], [eats("vegan"), "Vitamin D3 5000 IU Softgels Vegan"]]); await rows("fish,gelatin", [[eats("vegan"), "Vitamin D3 5000 IU Softgels"], [eats("vegetarian"), "Non-Vegan Vitamin D3 Capsules"]]);
    for (const [who, look] of [["vegan", "gelatin"], ["vegetarian", "gelatin"], ["halal", "a halal mark"], ["no_pork", "pork"], ["pescatarian", "meat"]]) {
      await rows("shown", [[eats(who), "Magnesium Glycinate 120 Vegetable Capsules"], [eats(who), "Magnesium Glycinate 120 Capsules Hypromellose"], [eats(who), "Creatine Monohydrate Powder 500 g"]]);
      // A page speaks of other products too.
      for (const text of ["", "<p>Not in vegetable capsules.</p>", "<p>Also available in vegetable capsules.</p>"]) await rows(look, [[eats(who), "Magnesium Glycinate 120 Capsules", text]]);
    }
    await rows("a halal mark", [[eats("halal"), "Vitamin B12 Liquid Drops"]]);
  });
  it("asks the profile of a vegetarian or a vegan the same as that choice", async () => {
    const titles = ["Tomato Soup", "Eggs 12 ct", "Honey 500 g", "Gummy Bears", "Magnesium 120 Capsules", "Beef Jerky", "Smoked Salmon", "Creamy Pasta Sauce", "Omega-3 1000mg Softgels", "Cheddar Style Block"], vegetarian = ["meat", "fish_seafood", "gelatin"], vegan = ["animal_product", "gelatin", "honey", "insect_derived"];
    for (const title of titles) for (const [way, one] of [["vegetarian", ofProfile("vegetarian_lacto_ovo", ...vegetarian)], ["vegetarian", ofProfile("hindu_vegetarian", ...vegetarian, "beef")], ["vegan", ofProfile("vegan", ...vegan)]] as const) for (const text of ["", "<p>Our recipe is vegan.</p>"]) expect(await verdict(one, title, text), `${way} ${title} ${text}`).toBe(await verdict(eats(way), title, text));
    await rows("egg", [[ofProfile("lacto_vegetarian", ...vegetarian, "contains_egg"), "Tomato Soup"]]); await rows("out", [[ofProfile("lacto_vegetarian", ...vegetarian, "contains_egg"), "Eggs 12 ct"]]);
  });
  it("takes the word of the shop for halal and kosher only when it says so of all of it", async () => {
    const [halal, kosher] = [eats("halal"), eats("kosher")];
    await rows("shown", [[halal, "Halal Beef Sausage"], [halal, "Halal Beef Sausage, 2 lb"], [halal, "Halal Beef Sausage", "<p>No pork, no alcohol, 100% halal.</p>"], [kosher, "Kosher Beef Franks"], [eats("no_pork"), "Halal Beef Sausage"], [ofProfile("kosher", "pork", "shellfish", "mixes_meat_and_dairy"), "Kosher Beef Franks"]]);
    await rows("a halal mark", [...["Beef Sausage", "Halal Style Beef Sausage", "Halal & Regular Beef Sausage", "Non-Halal Beef Sausage", "Halal White Sauce", "Halal Street Food Spice Mix", "Halal Cart Chicken"].map((title) => [halal, title] as const), ...["Not halal certified.", "Halal option on request.", "We cannot guarantee that this is halal.", "Halal certification pending.", "Halal: no"].map((text) => [halal, text.includes("option") ? "Beef Sausage" : "Halal Beef Sausage", `<p>${text}</p>`] as const),
      [halal, "Halal Beef Sausage", "", { Certified: "No" }],
      ...["Beef Pizza with Halal Pepperoni", "Beef Sausage in Halal Casing", "Marshmallow Treats with Halal Gelatin", "Halal Over Rice Seasoning"].map((title) => [halal, title] as const), ...["Halal? Unfortunately not.", "Unsuitable for a halal diet.", "Halal: N/A", "Halal certificate no longer valid.", "We do not hold a halal certificate.", "Halal only where stated on the pack."].map((text) => [halal, "Halal Beef Sausage", `<p>${text}</p>`] as const),
      // An option is about a flavour, a dip or one of two meats as often as about all of it.
      ...["Type", "Dip", "Meat", "Extra"].map((name) => [halal, "Beef Sausage", "", { [name]: "Halal" }] as const)]);
    await rows("a kosher mark", ["Kosher Dill Pickles", "Kosher Spears", "Acme Kosher Garlic Pickles", "New York Kosher Deli Mustard", "Beef Jerky Kosher Himalayan Salt", "Kosher Sea Salt Crackers", "Kosher Baby Wholes", "Kosher Hamburger Chips", "Zesty Garlic Kosher", "Kosher Salted Pretzels", "Kosher Rub Beef Jerky", "Beef Sausage with Kosher Mustard"].map((title) => [kosher, title] as const));
    await rows("pork", [[eats("no_pork"), "Beef Pizza", "", { Topping: "Halal" }]]);
  });
  it("does not clear a product for an allergy that stands among the conditions only", async () => {
    const ill = (...conditions: string[]) => profile({ conditions });
    await rows("gluten", [[ill("celiac disease"), "Flour Tortillas"], [ill("Coeliac"), "Smoky BBQ Sauce"]]); await rows("peanuts", [[ill("Peanut allergy"), "Peanut Butter"]]); await rows("the food of your allergy", [[ill("food allergies"), "Smoky BBQ Sauce"]]);
    await rows("shown", [[ill("no known allergies"), "Smoky BBQ Sauce"], [ill("type 2 diabetes"), "Smoky BBQ Sauce"], [profile({ conditions: ["celiac disease"], avoid_allergens: ["gluten"] }), "Gluten Free Crackers"], [ownRule("gluten"), "Gluten Free Crackers"]]); await rows("milk", [[ownRule("Milk"), "Smoky BBQ Sauce"]]);
    await rows("the kind of tuna", [[ill("pregnancy"), "Tuna Salad Kit"]]); await rows("shown", [[ill("pregnancy"), "Skipjack Tuna Pouch"]]);
  });
  it("does not clear the food itself", async () => {
    // "Celery 1 lb" is a plain food, and it is celery.
    for (const [word, title] of [["celery", "Celery 1 lb"], ["mustard", "Mustard 500 g"], ["grapefruit", "Grapefruit 4 ct"]]) { await plain(word, [[profile({ conditions: [`${word} allergy`] }), title]]); for (const who of [allergic(word), ownRule(word)]) { mocks.rules.mockResolvedValue(who); expect((await search([{ title }])).products, title).toEqual([]); } await plain("shown", [[profile({ conditions: [`${word} allergy`] }), "Brown Rice 5 lb"]]); }
    await plain("kiwi", [[allergic("kiwi"), "Kiwifruit 1 lb"]]);
    await plain("onion,garlic,beans,high FODMAP fruit", [[eats("low_fodmap"), "Yellow Peas 1 lb"]]);
  });
  it("marks a food of one of the nine groups where that group can be, and no plain food", async () => {
    for (const word of ["walnut", "salmon", "crab", "tofu", "barley", "tahini"]) { await plain("shown", [[allergic(word), "Brown Rice 5 lb"], [allergic(word), "Apples 3 lb"], [allergic(word), "Adjustable Dumbbell"]]); await rows(word, [[allergic(word), "Protein Bar"]]); }
    await rows("shown", [[allergic("walnut"), "Nut Free Granola"], [ownRule("lactose"), "Lactose Free Milk"]]); await rows("lactose", [[ownRule("lactose"), "Cheddar Cheese"]]); await rows("out", [[allergic("walnut"), "Walnut Bread"]]);
  });
  it("reads a condition for the food that it names, once", async () => {
    const ill = (...conditions: string[]) => profile({ conditions });
    await rows("nuts,seed", [[ill("nut and seed allergy, not eggs"), "Protein Bar"]]); await rows("nuts", [[{ ...ill("walnut allergy"), profile: { ...ill("walnut allergy").profile, avoid_allergens: ["tree-nut"] } } as ShoppingRuleContext, "Protein Bar"]]);
    await rows("gluten", [["coeliac (not confirmed)"], ["no known allergies", "coeliac"], ["no known allergies, coeliac"], ["non-celiac gluten sensitivity"]].map((list) => [ill(...list), "Protein Bar"] as const));
    // No list here knows lupin or annatto. A food too few is worse than a mark too many.
    for (const [text, look] of [["lupin allergy", "lupin"], ["severe allergy to annatto", "annatto"], ["Allergic to kiwi, annatto and MSG", "kiwi,annatto,msg"], ["type 2 diabetes and sulfite allergy", "sulfite"], ["oral allergy syndrome", "the food of your allergy"]]) await rows(look, [[ill(text), "Protein Bar"]]);
    await rows("shown", ["Allergies: none", "None (no allergies)", "outgrown egg allergy", "penicillin allergy", "Seasonal allergies", "allergic to cats", "hay fever and allergic rhinitis", "statin intolerance", "chemical sensitivity", "impaired glucose tolerance", "cold intolerance"].map((one) => [ill(one), "Protein Bar"] as const));
  });
  it("asks for gelatin when a pill says no form, and when only its capsule is vegan", async () => {
    for (const title of ["Magnesium 400 mg 180 Count", "Melatonin 5 mg 120 ct", "Vitamin C 1000 mg", "Biotin 10000 mcg"]) await rows("gelatin", [[eats("vegetarian"), title]]);
    for (const title of ["Magnesium Non-Vegetarian Capsules", "Vitamin C 1000 mg Non Vegetarian Capsules"]) expect(await verdict(eats("vegetarian"), title), title).toMatch(/gelatin|^out$/);
    for (const [title, text] of [["Bovine Collagen Vegan Capsules"], ["Marine Collagen Vegan Capsules"], ["Beef Liver Vegan Capsules"], ["Cod Liver Oil Vegan Capsules"], ["Krill Oil Vegan Softgels"], ["Magnesium 120 Vegetable Capsules", "<p>Ingredients: magnesium oxide, gelatin.</p>"]]) { await rows("out", [[eats("vegan"), title, text]]); expect(await verdict(eats("no_pork"), title, text), title).toBe("pork"); }
    // Of a plant, so nothing of a fish is in it. Its capsule can still be of gelatin.
    for (const title of ["Flaxseed Omega-3 Softgels", "Omega-3 from Algae Capsules", "Corn Glucosamine Capsules"]) await rows("gelatin", [[eats("vegetarian"), title]]);
    await rows("shown", [[eats("vegetarian"), "Flaxseed Omega-3 Softgels", "<p>Vegan.</p>"], [eats("vegetarian"), "Algal DHA 200 mg Vegetable Capsules"]]);
    for (const text of ["", "<p>Vegan: No</p>", "<p>Never vegan.</p>"]) expect(await verdict(eats("vegetarian"), "Omega-3 Softgels Never Vegan", text), text).toMatch(/^(?:out|fish,shellfish,gelatin)$/);
  });
  it("asks nothing of a thing that nobody eats, and still asks of food with the word for one in its name", async () => {
    const seeking = async (query: string, run: () => Promise<void>) => { looked = query; try { await run(); } finally { looked = "snack"; } };
    await seeking("air fryer", async () => {
      for (const [title, text] of [["Adjustable Dumbbell"], ["Instant Vortex Plus 6 Quart", "<p>The basket is dishwasher safe.</p>"], ["Vegan Leather Belt"]]) await rows("shown", [[eats("halal"), title, text], [allergic("mustard"), title, text]]);
      // A food with no word that is known here comes back too.
      for (const title of ["Air Fryer Samosas", "Kielbasa 14 oz", "Spam 12 oz", "Pierogi 12 ct", "Wood Smoked Kielbasa"]) await rows("a halal mark", [[eats("halal"), title], [eats("halal"), title, "<p>Works in the air fryer. Tray is dishwasher safe.</p>"]]);
    });
    // These words name a thing and a food. What it is made of, or how to care for it, tells them apart.
    for (const [title, text] of [["Jimmy Dean Breakfast Skillet 16 oz"], ["Old Bay Shaker 6 oz"], ["Smirnoff Flask 200 ml"], ["Smirnoff Glass Flask 200 ml"], ["Campbell's Slow Cooker 13 oz"], ["Knorr Instant Pot 4 oz"], ["Cast Iron Fajita Skillet 20 oz"], ["Breakfast Skillet 16 oz", "<p>Tray is microwave and dishwasher safe.</p>"], ["Gatorade Sports Bottle 20 oz"], ["Kids Lunch Box", "<p>Comes in a plastic tray.</p>"], ["Unagi Bento Box", "<p>Comes in a plastic tray.</p>"]]) { await rows("a halal mark", [[eats("halal"), title, text]]); await rows("mustard", [[allergic("mustard"), title, text]]); }
    for (const [title, text] of [["Acme Skillet 12 in", "<p>Limited lifetime warranty.</p>"], ["Acme Cast Iron Skillet 12 in"], ["Acme Shaker 28 oz", "<p>Dishwasher safe.</p>"], ["Acme Insulated Flask 500 ml"], ["Acme Slow Cooker 6 Quart"]]) await rows("shown", [[eats("halal"), title, text], [allergic("mustard"), title, text]]);
  });
  it("takes a bird for a bird only when every word of its name is known", async () => {
    const mammals = [ownRule("red meat"), ofProfile("alpha_gal", "mammalian_derived")];
    for (const who of mammals) for (const title of ["Chicken Breast 2 lb", "Perdue Boneless Skinless Chicken Thighs 3 lb"]) await rows("shown", [[who, title]]);
    for (const title of ["Chicken Breast Cordon Bleu", "Turkey Breast Pastrami", "Buttermilk Chicken Tenderloins", "Chicken Breast in Lard", "Chicken Breast Gravy"]) { await rows("red meat", [[mammals[0], title]]); await rows("anything of mammals", [[mammals[1], title]]); }
    for (const page of ["Ingredients: chicken breast, beef broth, salt.", "Ingredients: chicken, buttermilk, salt.", "Wrapped in smoked bacon.", "Marinated in lard and spices."]) await rows("anything of mammals", [[mammals[1], "Chicken Breast 2 lb", `<p>${page}</p>`]]);
  });
  it("reads every food of a condition, and only what stands behind a \"no\" is not so", async () => {
    const ill = (...conditions: string[]) => profile({ conditions }), sauce = "Smoky BBQ Sauce";
    const list: Record<string, string[]> = {
      lupin: ["no allergies save for lupin", "no allergies bar lupin", "lupin allergy no snack bar", "asthma, beyond that a lupin allergy", "allergies, beyond lupin", "no asthma, allergies beyond lupin", "no conditions beyond an allergy to lupin", "allergies outside of the usual: lupin", "lupin allergy no bar restrictions", "lupin allergy no reaction outside of school", "no food allergies excluding lupin", "no allergies other than lupin", "Hypertension, lupin allergy", "medically confirmed lupin allergy", "allergy test positive for lupin", "allergy (lupin)", "Lupin allergy since childhood", "asthma, lupin allergy"], "peanuts,lupin": ["peanut allergy, beyond that lupin", "allergies: peanuts (beyond that lupin)", "lupin and peanut allergy", "allergies: peanuts, lupin"], "lupin,annatto": ["lupin/annatto allergy", "food allergies (lupin, annatto)"],
      peanuts: ["severe allergy to peanuts and no asthma", "no allergies bar peanuts", "No allergies. Bar peanuts.", "No food allergies. Unless peanuts count.", "peanut allergy bar none", "no allergies at all bar peanuts", "peanut allergy, no snack bar restrictions", "peanut allergy, no reaction outside of home", "peanut allergies beyond doubt", "peanut allergies outside of school", "peanut allergy, no other allergies beyond that", "no allergies that I know of bar peanuts", "no allergies as far as I know bar peanuts", "no health issues beyond a peanut allergy", "no issues bar a peanut allergy", "no conditions beyond an allergy to peanuts", "no conditions outside of a peanut allergy", "asthma, unless you count allergies (peanuts)", "no food allergy bar peanuts", "allergies: none bar peanuts", "no allergies barring peanuts", "outgrew all allergies bar peanuts", "no allergies unless peanuts count", "allergies: none unless you count peanuts", "no allergies beyond peanuts", "no known allergies outside of peanuts", "peanut allergy unless roasted", "peanut allergy no epipen", "peanut allergy and no asthma", "peanut allergy - not airborne", "peanut allergy since past year", "hypertension, peanut allergy", "weight loss, peanut allergy", "no allergies except peanuts", "no allergies other than peanuts", "no allergies with the exception of peanuts", "allergies: none except peanuts", "outgrew all allergies except peanuts", "allergy free apart from peanuts", "Allergies: none, other than peanuts", "anaphylaxis to peanuts in the past", "no asthma and a peanut allergy", "not vegan and has a peanut allergy", "non-allergic rhinitis and peanut allergy", "can not eat peanuts (allergy)", "allergy: no peanuts"], egg: ["outgrew milk allergy but still allergic to eggs", "outgrew milk allergy and now allergic to eggs"], "milk,lupin": ["type 2 diabetes with lupin and milk allergy"], "smoked paprika": ["smoked paprika allergy"], shellfish: ["No allergies except shellfish"], soy: ["No allergies apart from soy", "no known allergies aside from soy"], "peanuts,sesame": ["not only peanut but also sesame allergy"], milk: ["hypertension, outside of that food allergies (milk)", "outgrew egg allergy but still allergic to milk", "outgrew egg allergy, still allergic to milk", "non-IgE milk allergy", "no dairy due to milk allergy"], nuts: ["no medication for my nut allergy", "no nuts (allergy)", "nut allergy, not eggs", "not vegan but nut allergy", "former smoker with nut allergy"],
      sunflower: ["sunflower allergy"], seasonings: ["allergic to seasonings"], "bee pollen": ["bee pollen allergy"], "animal fat": ["animal fat allergy"], msg: ["MSG sensitivity"], "the food of your allergy": ["severe allergies", "anaphylaxis", "food allergies and diabetes"],
      shown: ["outgrew peanut allergy", "no allergies bar cats", "no allergies bar none", "No allergies. Bar owner.", "No allergies. Outside of spring.", "no allergies unless stressed", "no allergies beyond the usual", "no allergies outside of spring", "allergies: none unless pollen counts", "no allergy to snack bars", "no snack bar allergy", "no allergies, bar owner", "no allergies, bar exam stress", "no allergies bar the usual", "former peanut allergy", "allergies: none", "denies allergies", "allergy free", "seasonal allergies", "sun allergy", "insulin sensitivity", "sensitive stomach", "highly sensitive person", "asthma, allergies", "allergies", "mild allergies", "spring allergies", "allergic to Bactrim", "lisinopril allergy", "allergies: no nut allergies", "No known food allergies", "pollen allergy", "non-allergic rhinitis", "no food allergies except cats", "no allergies other than cats", "no allergies apart from pollen"],
    };
    for (const [want, conditions] of Object.entries(list)) for (const text of conditions) expect(await verdict(ill(text), sauce), text).toBe(want);
  });
  it("reads a rule with two foods as two rules, and a food that only sounds like one of the nine by its own name", async () => {
    await rows("nuts,garlic", [[ownRule("nuts & garlic"), "Smoky BBQ Sauce"]]); await rows("mango,milk", [[ownRule("mango and milk"), "Smoky BBQ Sauce"]]); await rows("almonds,kiwi", [[ownRule("almonds and kiwi"), "Smoky BBQ Sauce"]]);
    for (const [rule, against] of [["oyster mushrooms", "Oyster Mushrooms 1 lb"], ["butter lettuce", "Butter Lettuce"]]) await rows("out", [[ownRule(rule), against]]);
    await rows("nuts,garlic", [[ownRule("nuts & garlic"), "Garlic Bread"]]);
    await rows("oyster mushrooms", [[ownRule("oyster mushrooms"), "Vegetable Soup"]]); await rows("butter lettuce", [[ownRule("butter lettuce"), "Vegetable Soup"]]);
    await rows("shown", [[ownRule("oyster mushrooms"), "Brown Rice 5 lb"], [ownRule("cottage cheese"), "Brown Rice 5 lb"], [ownRule("mixed nuts"), "Brown Rice 5 lb"], [ownRule("scrambled eggs"), "Brown Rice 5 lb"]]);
    await rows("oyster mushrooms", [[ownRule("oyster mushrooms"), "Mushrooms 1 lb"]]); await rows("kiwi", [[ownRule("milk/kiwi"), "Dairy Free Kiwi Bar"]]);
    await rows("shown", [[ownRule("smoked salmon"), "Fish Free Sauce"], [ownRule("fish sauce"), "Fish Free Crackers"]]);
  });
  it("asks for gelatin when a name says how many of a pill and not its form", async () => {
    for (const title of ["Magnesium Glycinate 90 Servings", "Zinc 50 mg 100 Count Pouch"]) { await rows("gelatin", [[ownRule("gelatin"), title], [eats("vegetarian"), title]]); await rows("pork", [[ownRule("pork"), title]]); }
    await rows("shown", [[eats("vegetarian"), "Creatine Monohydrate Powder 60 Servings"], [eats("vegetarian"), "Zinc 50 mg 100 Tablets"]]);
  });
  it("asks of collagen what it is made of, also when a name takes \"vegan\" half back", async () => {
    for (const title of ["Beauty Collagen Drink", "Nearly Vegan Collagen Powder"]) expect(await verdict(eats("vegetarian"), title), title).toMatch(/gelatin|^out$/);
  });
  it("reads odd stored rules without a fall", async () => {
    await rows("kiwi", [[profile({ avoid_allergens: [null, "", "  ", "kiwi"], banned_categories: [null, ""], conditions: [null, ""], custom_rules: [null, {}] }), "Smoky BBQ Sauce"]]); await rows("constructor", [[ofProfile("odd", "constructor"), "Smoky BBQ Sauce"]]);
    const start = performance.now(); for (const text of ["no-no-", "not a ", "halal is ", "certified "]) await rows("shown", [[eats("halal"), "Halal Beef Sausage", `<p>${text.repeat(6_000)}</p>`]]); expect(performance.now() - start).toBeLessThan(3_000);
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
