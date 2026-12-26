import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import type { ShoppingRuleContext } from "@/lib/shopping/rule-marks";
import { setRateLimitStore } from "@/lib/server/ratelimit";
import { promisedBy } from "@/lib/shopping/name-claims";
import { ofItsKind, ofItsKindIn } from "@/lib/shopping/own-kind";
import { onPage } from "@/lib/shopping/page-label";
import { contentsOf, textOf } from "@/lib/shopping/product-words";
import { openIn } from "@/lib/shopping/unsaid-contents";

/** Pages of made-up shops, written as shops write them: what a person with an allergy sees of them, and what is kept from them. */
vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ rules: vi.fn() }));
vi.mock("@/lib/server/shopping-rule-marks", () => ({ loadShoppingRuleContext: mocks.rules }));
const { findProducts } = await import("@/lib/server/product-search"), { timeLimit } = await import("@/lib/server/time-limit");

const NO_RULES: ShoppingRuleContext = { profile: EMPTY_PROFILE, avoid: { refIds: new Set(), names: new Set(), foodDbIds: new Set() }, evidence: { status: "ready", preferenceFlags: [], facts: new Map() } };
const allergic = (...avoid_allergens: string[]) => ({ ...NO_RULES, profile: { ...EMPTY_PROFILE, avoid_allergens } }) as ShoppingRuleContext;
const avoids = (...names: string[]): ShoppingRuleContext => ({ ...NO_RULES, avoid: { refIds: new Set(), names: new Set(names), foodDbIds: new Set() } });
const client = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { country_code: "US" }, error: null }) }) }) }) } as never;
/** Without the mark: what gets it is in `product-verdict.test.ts`. */
const shown = async (who: ShoppingRuleContext, title: string, text = "", options: Record<string, string> = {}) => {
  mocks.rules.mockResolvedValue(who);
  const variant = { id: "v", title: Object.values(options).join(" / ") || undefined, options: Object.entries(options).map(([name, label]) => ({ name, label })), price: { amount: 900, currency: "USD" }, availability: { available: true }, url: "https://www.shop.example/products/p", seller: { name: "Corner Shop", domain: "corner.example" } };
  const body = { jsonrpc: "2.0", id: 1, result: { structuredContent: { products: [{ id: "p", title, description: { html: text }, variants: [variant] }] } } };
  return (await findProducts(client, "u1", { query: "dinner" }, async () => new Response(JSON.stringify(body)))).products.some((one) => !one.check);
};
const all = async (want: boolean, who: string, title: string, texts: readonly string[]) => { for (const text of texts) expect(await shown(allergic(who), title, text), `${who} | ${title} | ${text}`).toBe(want); };
const allOf = async (want: boolean, rows: readonly (readonly [string, string, Record<string, string>])[]) => { for (const [who, title, options] of rows) expect(await shown(allergic(who), title, "", options), `${who} | ${title} | ${JSON.stringify(options)}`).toBe(want); };

beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => undefined); setRateLimitStore({ hit: async () => ({ allowed: true, remaining: 1, resetAt: Date.now() + 1000 }) }); });
afterEach(() => { vi.restoreAllMocks(); setRateLimitStore(null); });

describe("the page of a product", () => {
  it("is read as a person sees it: a bullet, a line and a cell end what was said", () => {
    expect(textOf("<p>Soft &amp; chewy.</p><ul><li>No preservatives</li><li>Egg noodles</li></ul>")).toBe("Soft & chewy. • No preservatives • Egg noodles");
    expect(textOf("<table><tr><td>Gluten</td><td>Yes</td></tr></table>")).toBe("Gluten | Yes");
    expect(textOf("No soy\nNo nuts\n\nServed with toast\nand jam")).toBe("No soy • No nuts • Served with toast and jam");
    expect(textOf("Cr&egrave;me fra&icirc;che, &frac12; cup &#8211; mac &rsquo;n&rsquo; cheese")).toBe("Creme fraiche, 1/2 cup – mac and cheese");
    expect(textOf("Crème brûlée, jalapeño")).toBe("Creme brulee, jalapeno"); expect(contentsOf("<ul><li>Oats</li><li>Milk</li></ul>")).toEqual(["Oats", "Milk"]);
    expect(textOf("Carbs <2 g and fat >20 g")).toBe("Carbs 2 g and fat 20 g");
  });
  it("keeps a product back when a food stands in a list, behind a word that denies another one", async () => {
    await all(false, "gluten", "Gluten Free Chicken Soup", ["<ul><li>No preservatives</li><li>Egg noodles</li></ul>", "No added sugar\nEgg noodles\nChicken", "<p>Dairy free</p><p>Served with croutons</p>", "<b>What you get:</b><br>Soup<br>Sourdough roll"]);
    await all(false, "dairy", "Vegan Bowl", ["<li>Rice</li><li>Cr&egrave;me fra&icirc;che</li>", "Rice, beans &amp; mac &#39;n&#39; cheese."]);
    await all(true, "gluten", "Gluten Free Chicken Soup", ["<ul><li>No noodles</li><li>No croutons</li><li>Chicken, carrots, celery</li></ul>", "<p>Ready in 5 minutes.</p><p>Serves 2.</p>"]);
  });
  it("keeps back a food that comes behind a cooking word", async () => {
    await all(false, "gluten", "Gluten Free Cheesecake", ["On a base of graham crackers.", "Cream cheese filling, base of digestive biscuits."]);
    await all(false, "gluten", "Gluten Free Turkey Melt", ["Turkey and cheddar melt on ciabatta.", "The best turkey on sourdough.", "Served on a brioche bun with lettuce."]);
    await all(false, "gluten", "Gluten Free Soup", ["Finished with a topping of croutons.", "Perfect for lunch, with croutons.", "Delicious with the croutons we add."]);
    await all(false, "dairy", "Dairy Free Pasta", ["Blend of pecorino and asiago.", "Tomato, basil, sprinkle of pecorino.", "With the addition of gruyere."]);
    await all(false, "egg", "Vegan Ramen", ["Topping of ajitama."]); await all(false, "fish", "Vegan Ramen", ["Base of dashi."]);
    await all(false, "soy", "Soy Free Bowl", ["Chicken, drizzle of ponzu.", "Toss in tamari."]); await all(false, "tree_nut", "Nut Free Cake", ["Filling of frangipane.", "Swirl of nutella."]);
  });
  it("tells what a food is like from what is in it, and reads a brand with its sign", async () => {
    await all(false, "tree_nut", "Nut Free Brownies", ["With a thick swirl of Nutella™ through the middle.", "With a swirl of Nutella® and sea salt."]); expect(await shown(allergic("tree_nut"), "Nut Free Brownies", "", { Flavor: "Nutella™" })).toBe(false);
    await all(false, "gluten", "Gluten Free Butter Chicken", ["With basmati rice and a piece of traditional naan.", "Under a golden buttermilk biscuit topping.", "With a cheesy bread topping.", "With a square of corn bread.", "With sage stuffing and gravy."]);
    await all(false, "dairy", "Dairy Free Shortbread", ["Simple ingredients like real butter, sugar and a pinch of sea salt.", "Fresh salsa, as well as real cheddar and guacamole.", "Tastes like cheese because it has real cheese."]); await all(false, "fish", "Vegan Green Papaya Salad", ["With a splash of traditional fish sauce."]);
    await all(true, "peanut", "Nut Free Sunflower Butter", ["Tastes like peanut butter.", "Never made with peanuts."]); await all(true, "dairy", "Dairy Free Oat Milk", ["Steams and froths like whole milk."]); await all(true, "gluten", "Gluten Free Pretzels", ["All the crunch you remember from classic pretzels.", "Crunchy like regular pretzels."]);
  });
  it("finds a name as shops write it, with a brand, a taste and a kind", async () => {
    for (const [who, title] of [["gluten", "Bob's Red Mill Gluten Free Rolled Oats"], ["gluten", "Quaker Gluten Free Quick 1-Minute Oats"], ["gluten", "King Arthur Gluten Free Measure for Measure Flour"], ["gluten", "Simple Mills Almond Flour Crackers, Fine Ground Sea Salt, Gluten Free"], ["gluten", "Mary's Gone Crackers Organic Original Crackers Gluten Free"], ["gluten", "Banza Chickpea Pasta - Penne - Gluten Free"], ["gluten", "Tinkyada Brown Rice Pasta Gluten Free Fusilli"], ["gluten", "Udi's Gluten Free Classic Hamburger Buns"], ["gluten", "Gluten Free Crackers - Original"], ["gluten", "Original Gluten Free Crackers"],
      ["dairy", "Oatly Dairy Free Oat Milk Original"], ["dairy", "Earth Balance Vegan Buttery Sticks"], ["dairy", "Enjoy Life Dairy Free Semi-Sweet Chocolate Mini Chips"], ["dairy", "Garden of Life Raw Organic Protein Vanilla, Vegan, Dairy Free"], ["dairy", "Vegan Protein Powder, Chocolate Fudge"], ["dairy", "Dairy Free Vanilla Bean Ice Cream"], ["dairy", "Vegan Pistachio Gelato"], ["egg", "Hellmann's Vegan Mayo 24 oz"], ["tree_nut", "MadeGood Granola Bars Chocolate Chip Nut Free"]] as const) expect(await shown(allergic(who), title), title).toBe(true);
    for (const [who, title] of [["gluten", "Cookies Gluten Free Oats"], ["gluten", "Pasta, Penne, Gluten Free Fusilli"], ["gluten", "Crackers, Sea Salt, Gluten Free Dip"], ["gluten", "Organic Sourdough, Gluten Free Crackers"], ["gluten", "Chicken Pasta Gluten Free Penne Side"], ["dairy", "Donuts Classic, Vegan"], ["dairy", "Donuts, Original, Vegan"], ["dairy", "Donuts Classic/Vegan"], ["dairy", "Donuts Classic & Vegan"], ["dairy", "Organic Donuts Keto Vegan Bars"], ["dairy", "Cheesy Puffs Vegan Dip"], ["dairy", "Vegan Jam Buttery Croissants"]] as const) expect(await shown(allergic(who), title), title).toBe(false);
  });
  it("shows what only speaks of the food: how it tastes, what it replaces, what to eat with it", async () => {
    await all(true, "gluten", "Gluten Free Bread", ["Toasts like regular bread, soft inside.", "Finally, a sandwich bread that does not fall apart.", "Great for sandwiches, French toast and croutons.", "Made without wheat, dairy or eggs.", "Baked fresh in our dedicated gluten free bakery."]);
    await all(true, "gluten", "Gluten Free All Purpose Flour", ["Use it cup for cup in place of wheat flour in cakes, cookies and muffins.", "A blend of rice flour, potato starch and tapioca flour."]);
    await all(true, "gluten", "Gluten Free Pasta Sauce", ["Pour over your favorite pasta.", "Slow simmered tomatoes, garlic and basil."]);
    await all(true, "gluten", "Gluten Free Tacos", ["Corn tortillas filled with spiced beans.", "Rice noodles on the side."]); await all(true, "dairy", "Vegan Pizza", ["Topped with cashew mozzarella and basil."]);
    await all(true, "dairy", "Vegan Cheddar Slices", ["Melts like the real thing. Great on burgers and in grilled cheese.", "Ingredients: water, coconut oil, modified potato starch, sea salt."]);
    await all(true, "dairy", "Dairy Free Chocolate Chips", ["Bake them into cookies, muffins and pancakes.", "Made without milk, soy or nuts."]);
    await all(true, "egg", "Egg Free Mayo", ["Creamy, tangy and made without a single egg."]);
    await all(true, "tree_nut", "Nut Free Granola", ["Crunchy clusters of oats and pumpkin seeds. Lovely with yogurt."]);
  });
});

describe("what a shop warns of itself", () => {
  it("counts above the promise in the name", async () => {
    await all(false, "gluten", "Gluten Free Cookies", ["Baked in the same kitchen as our wheat breads.", "Our facility also handles wheat.", "Cross contact can occur.", "Celiacs can sometimes eat these.", "Most celiacs can eat these.", "If there is a celiac in your family, order with care.", "Our founder is celiac but the kitchen handles wheat.", "Mixed on a line that sees wheat too.", "Not certified gluten free.", "<b>Allergens:</b> wheat, milk", "<table><tr><td>Gluten free</td><td>No</td></tr></table>", "May contain: gluten"]);
    await all(false, "dairy", "Vegan Burger", ["Dairy free if you skip the cheddar.", "Can be made dairy free.", "Dairy free option available.", "Made on equipment that also processes milk.", "Not vegan.", "Vegan: No"]);
    await all(false, "peanut", "Peanut Free Bars", ["Made in a facility that also processes peanuts.", "Peanuts are used in our kitchen."]);
  });
  it("counts when a place is only partly free, when nobody can prevent it, and when a question gets no yes", async () => {
    await all(false, "gluten", "Gluten Free Muffins", ["Made in a facility that makes gluten free and regular baked goods.", "Our kitchen is where gluten free and regular doughs are rolled out every day.", "There is no way for us to prevent cross contamination.", "There isn't a way to stop cross contamination in a kitchen like ours.", "Nothing we do can rule out cross contact completely.", "There isn't a way to rule out cross contact.", "There is no way to keep wheat flour out of our kitchen.", "There is no way to keep allergens out of our kitchen.", "We have no way to keep the kitchen free from wheat.", "We are not able to avoid cross contamination in our kitchen.", "Our products are not free from cross contamination.", "We have a dedicated gluten free prep area in our shared kitchen.", "Baked in a separate area of our kitchen, next to our regular loaves.", "Made with gluten free ingredients in a normal kitchen."]);
    await all(false, "tree_nut", "Nut Free Carrot Cake", ["Have a nut allergy? Please choose a different cake.", "Is it safe for nut allergies? No.", "Is it safe for nut allergies? We would not risk it.", "Is this safe for someone with a nut allergy? We suggest a sealed product instead.", "Got a nut allergy? This loaf is best avoided.", "Have a nut allergy? These are unsuitable.", "Allergic to nuts? You are better off with our sorbet.", "Allergic to nuts? They are off limits.", "Got a nut allergy? This loaf is one to pass on.", "Have a nut allergy? We never promise anything.", "Have a nut allergy? We can make no promises.", "Allergic to nuts? You can do better with our sorbet.", "Allergic to nuts? This loaf is best avoided, and our sorbet is safe."]); await all(false, "dairy", "Dairy Free Cookies", ["Milk allergy? These are not for you."]);
    await all(true, "tree_nut", "Nut Free Granola Bars", ["Have a nut allergy? These bars are made for you.", "Nut allergy? No problem!", "Nut allergy? No nuts in here!", "Is it safe for nut allergies? Yes!", "Have a nut allergy? Dig in!", "Allergic to nuts? We never use them.", "Nut allergy in the family? Now all of you can eat these.", "Have a nut allergy? It's nut free, so go ahead.", "Made in a nut free and non-GMO certified facility."]); await all(true, "gluten", "Gluten Free Muffins", ["Made in a dedicated gluten free and non-GMO facility.", "Our facility is certified gluten free and non-GMO verified.", "Baked in our gluten free, vegan and non-GMO bakery.", "What allergens does it contain? Milk and soy.", "Never baked in a shared kitchen. Our dedicated gluten free kitchen is small."]);
  });
  it("takes a no only for the food that it is said of, with a food on Avoid", async () => {
    const all = async (show: boolean, rows: readonly (readonly [string, string, string])[]) => { for (const [name, title, text] of rows) expect(await shown(avoids(name), title, text), `${name}: ${title} | ${text}`).toBe(show); };
    await all(false, [["mushrooms", "Beef Bourguignon", "<table><tr><td>Gluten free</td><td>No</td></tr><tr><td>Mushrooms</td><td>Yes</td></tr></table>"], ["peanuts", "Trail Mix", "<table><tr><td>Added sugar</td><td>No</td></tr><tr><td>Peanuts</td><td>40%</td></tr></table>"], ["tuna", "Protein Lunch Box", "<ul><li>Vegetarian: no</li><li>Tuna salad</li><li>Grapes</li></ul>"], ["cilantro", "Chicken Burrito Bowl", "<p>Dairy free: No</p><p>Cilantro lime rice, chicken and beans.</p>"], ["pork", "Dumplings", "MSG? No! Pork and cabbage filling."], ["turkey", "Club Sandwich", "Kosher? No - turkey, bacon, lettuce and tomato."],
      ["mushrooms", "Beef Stroganoff", "Tender beef in cream sauce. No mushrooms on request."], ["mushrooms", "Veggie Pizza", "Peppers and olives. Can be made with no mushrooms."], ["olives", "Greek Salad", "Feta and cucumber. For no olives, add a note."], ["onions", "Smash Burger", "Beef and cheddar. Ask for no onions if you like."], ["onions", "Smash Burger", "Beef and cheddar. No onions? Just tell us in the notes."], ["onions", "Hot Dog", "Mustard and relish. Order with no onions for a milder taste."], ["mushrooms", "Beef Chili", "No mushrooms left behind."], ["turkey", "Deli Slices", "Pork? No - turkey."], ["ham", "Turkey Slices", "No ham or turkey comes close to it."]]);
    await all(true, [["mushrooms", "Pizza Sauce", "There are no mushrooms in it."], ["mushrooms", "Pizza Sauce", "Contains no mushrooms."], ["cilantro", "Guacamole", "Avocado, lime and salt. No cilantro, no fillers."], ["cilantro", "Mild Salsa", "Made without cilantro."], ["garlic", "Beef Chili", "No onions or garlic."], ["mushrooms", "Mild Salsa", "No cilantro or mushrooms."], ["cilantro", "Mild Salsa", "No mushrooms, no cilantro."], ["mushrooms", "Beef Chili", "<ul><li>No mushrooms</li><li>No fillers</li></ul>"], ["mushrooms", "Beef Chili", "This chili has no mushrooms."]]);
  });
  it("does not take a certificate that they do not have for a promise", async () => {
    await all(false, "tree_nut", "Nut Free Granola Bars", ["<table><tr><td>Organic</td><td>Yes</td></tr><tr><td>Nut free certified</td><td>No</td></tr></table>", "<h4>Is this nut free certified?</h4><p>No. We are a small kitchen.</p>", "<h4>Are these nut free?</h4><p>No. We are working on it.</p>", "<ul><li>Nut free?</li><li>No</li></ul>", "Certified nut free: No.", "Nut free certified: pending", "<h4>Nut free</h4><p>Not yet.</p>", "<h4>Nut free</h4><p>Only the vanilla one.</p>", "<h4>Nut free</h4><p>Available on request.</p>"]);
    await all(false, "peanut", "Peanut Free Chocolate Bar", ["Vegan: Yes. Peanut free certified: No. Fair trade: Yes."]); await all(false, "egg", "Egg Free Pasta", ["<ul><li>Kosher: Yes</li><li>Egg free verified: No</li></ul>"]); await all(false, "soy", "Soy Free Protein Powder", ["Soy free certified? Not at this time."]); await all(false, "gluten", "Gluten Free Bars", ["Organic: Yes. Gluten free certified: No. Fair trade: Yes.", "Gluten free certified: pending"]);
    await all(true, "gluten", "Gluten Free Oat Bars", ["<ul><li>Gluten free</li><li>No added sugar</li></ul>", "<ul><li>Gluten free</li><li>No. 1 oat bar</li></ul>", "Certified gluten free. No GMOs."]);
    // What the name promises, once more in a bullet.
    await all(true, "tree_nut", "Nut Free Granola Bars", ["<ul><li>Nut free</li><li>Whole grain oats</li><li>6 bars per box</li></ul>"]); await all(true, "peanut", "Peanut Free Chocolate Chip Cookies", ["<p>Soft baked cookies.</p><ul><li>Peanut free</li><li>Made with real butter</li></ul>"]); await all(true, "egg", "Egg Free Pasta", ["<ul><li>Egg free</li><li>Cooks in 8 minutes</li></ul>"]); await all(true, "dairy", "Milk Free Chocolate Bar", ["<ul><li>Milk free</li><li>Vegan</li></ul>"]);
  });
  it("counts what somebody has to leave out, and not what the product leaves out", async () => {
    await all(false, "dairy", "Dairy Free Tacos", ["Avoiding dairy? Order it without cheese.", "With or without cheese, it's your call.", "Great with or without the cheese.", "You can get it without cheese if you like.", "Skip the cheese if you avoid dairy.", "If you don't eat cheese, leave a note and we will hold it.", "Three carne asada tacos. Ditch the cheese and save 100 calories.", "No cheese on request."]); await all(false, "egg", "Egg Free Ramen", ["Don't eat eggs? Tell us and we will swap it for extra corn."]); await all(false, "gluten", "Gluten Free Steak Plate", ["Skip the bread if you can't have gluten.", "Can't do gluten? Pick corn tortillas when you order.", "You can get it without the bun.", "If you can't have gluten, pick our cauliflower crust."]);
    await all(true, "gluten", "Gluten Free Brownies", ["Can't eat gluten? These brownies are for you.", "If you don't eat gluten, you will love them.", "Perfect if you avoid gluten."]); await all(true, "dairy", "Vegan Butter", ["Skip the dairy, keep the flavor.", "All the creaminess, and you can have it without milk.", "Delicious with or without milk in your tea.", "If you can't have dairy, pick this one.", "Don't eat dairy? Now you can bake again."]);
  });
  it("does not count when it names only other foods, or says that it is safe", async () => {
    await all(true, "gluten", "Gluten Free Cookies", ["Contains milk and eggs.", "Made in a facility that also processes tree nuts and soy.", "Allergens: milk, soy.", "Safe for celiacs.", "Tested to below 20 ppm gluten.", "Our facility does not process wheat.", "Our celiac founder bakes every batch.", "<table><tr><td>Gluten free</td><td>Yes</td></tr></table>"]);
    await all(true, "dairy", "Dairy Free Cookies", ["Made in a facility that also processes peanuts.", "Contains wheat."]);
  });
});

describe("an option of a product", () => {
  it("is part of what they buy, whatever the name of the product promises", async () => {
    await allOf(false, [["dairy", "Vegan Burger", { "Add Cheese": "Yes" }], ["gluten", "Gluten Free Pizza", { Crust: "Regular" }], ["gluten", "Gluten Free Pizza", { Crust: "Sourdough" }], ["gluten", "Gluten Free Meatballs", { "Add Garlic Knots": "2" }], ["gluten", "Gluten Free Tomato Soup", { "Grilled Cheese": "1" }], ["gluten", "Gluten Free Tomato Soup", { "Slider Flavor": "Vanilla" }],
      ["dairy", "Vegan Chili Bowl", { "Add Frosting": "2" }], ["peanut", "Nut Free Granola", { "Mixed Nuts": "2" }], ["fish", "Vegan Pad Thai", { "Add Shrimp Paste & Fish Sauce": "1" }], ["gluten", "Gluten Free Brownies", { "Regular Brownie Quantity": "6" }], ["gluten", "Gluten Free Pizza", { Size: "Large (gluten free on request)" }], ["gluten", "Gluten Free Cookies", { Quantity: "6 + 6 Regular" }], ["dairy", "Cookies Duo", { "Flavor 1": "Vegan", "Flavor 2": "Vanilla" }], ["dairy", "Vegan Cookies", { Type: "Conventional" }],
      ["gluten", "Gluten Free Pancake Mix", { Bundle: "Mix + Waffles" }], ["gluten", "Creatine Monohydrate Powder", { "Free Cookie": "1" }], ["dairy", "Protein Shaker", { "Protein Bar": "1" }], ["dairy", "Vegan Burger", { "Remove Cheese": "No" }], ["gluten", "Gluten Free Burger", { Bun: "No Preference" }], ["dairy", "Vegan Pizza", { "Vegan Cheese": "Without" }], ["gluten", "Gluten Free Burger", { "Swap Bun for Lettuce Wrap": "No" }], ["dairy", "Dairy Free Pizza", { "Make It Plant-Based": "No" }], ["dairy", "Vegan Cupcakes", { Vegan: "0" }]]);
  });
  it("is nothing to hide for when it is a size, a wrap, or a food left out", async () => {
    await allOf(true, [["gluten", "Gluten Free Cookies", { Size: "Regular" }], ["gluten", "Gluten Free Cookies", { Size: "Regular Size" }], ["gluten", "Gluten Free Cookies", { Quantity: "1 Dozen" }], ["gluten", "Gluten Free Cookies", { "Gift Wrap": "No" }], ["gluten", "Gluten Free Burger", { Bun: "No Bun" }], ["dairy", "Vegan Burger", { Cheese: "No Cheese" }], ["dairy", "Vegan Burger", { Onion: "No" }], ["gluten", "Gluten Free Meal", { "Spice Level": "Mild" }],
      ["dairy", "Vegan Protein Powder", { "Protein Type": "Pea", Flavor: "Vanilla" }], ["dairy", "Vegan Mac and Cheese", { Size: "Family Pack" }], ["dairy", "Vegan Ice Cream", { Flavor: "Salted Caramel" }], ["gluten", "Gluten Free Pasta", { Shape: "Penne", Size: "12 oz" }], ["gluten", "Cookies", { Type: "Gluten Free" }], ["gluten", "Pizza", { "Select Type": "Gluten Free" }], ["dairy", "Birthday Cake", { Diet: "Vegan", Size: "6 inch" }]]);
  });
});

describe("a food on their Avoid list", () => {
  it("is found in an option, in a list and in each of its kinds", async () => {
    for (const [name, title, text, options] of [["pickles", "Smash Burger", "", { Pickles: "Extra" }], ["cheese", "Smash Burger", "", { "Add Cheese": "1" }], ["pretzels", "Snack Box", "<ul><li>Nuts</li><li>Pretzels</li></ul>", {}], ["cheese", "Turkey Sandwich", "With swiss and mustard.", {}], ["bread", "Soup Box", "Comes with a baguette.", {}], ["pasta", "Dinner Kit", "Rigatoni in tomato sauce.", {}], ["nuts", "Oat Bar", "Oats, honey and cashews.", {}], ["mayo", "Club Sandwich", "Chicken, bacon, mayo.", {}], ["nuts", "Trail Mix", "Raisins and peanuts.", {}], ["peanut butter", "Protein Bar", "", { Flavor: "Peanut Butter" }], ["mushrooms", "Beef Chili", "No onions, mushrooms and beef.", {}], ["onion", "Smash Burger", "", { "Hold the Onion": "No" }]] as const) expect(await shown(avoids(name), title, text, options), `${name}: ${title} ${text}`).toBe(false);
  });
  it("is not there when the shop leaves it out", async () => {
    for (const [name, title, text, options] of [["pickles", "Smash Burger", "", { Pickles: "No Pickles" }], ["cheese", "Smash Burger", "", { Cheese: "None" }], ["onion", "Smash Burger", "", { Onion: "Without Onions" }], ["onion", "Smash Burger", "", { Style: "No Onions" }], ["onion", "Smash Burger", "Made without onions.", {}], ["mushrooms", "Beef Chili", "Beef and beans. No mushrooms.", {}], ["cheese", "Oat Bar", "Oats, honey and cashews.", {}]] as const) expect(await shown(avoids(name), title, text, options), `${name}: ${title} ${text}`).toBe(true);
  });
  it("reads a long list in one way only, so that no shop can hold up the search", () => {
    const longs: [string, string, string][] = [["Our facility handles ", "sesame seeds ", "daily."], ["We also process nuts, ", "milk, sesame seeds, ", "and more."], ["Free from: fish, ", "meat, ", "x"], ["Free of dairy, ", "added sugar, ", "x"], ["No gluten, ", "palm oil, ", "x"], ["Great with raisins ", "thyme ", "x"],
      ["Gluten free ", "cake flour ", "cakey"], ["Vegan ", "crab sticks ", "crabby"], ["Dairy free ", "dark chocolate chip ", "x"], ["Tastes like jasmine, ", "two swiss, ", "x"], ["Perfect on ", "grilled cheese sandwiches, ", "x"], ["Vegan ", "milk cream cheesecakes ", "x"], ["With ", "mahi mahi broth ", "x"], ["Snickers ", "bread crumbs ", "x"],
      ["Free of ", "milk, ", "x"], ["Free of ", "soy, ", "x"], ["Great on ", "cookies and cream and ", "x"], ["Free of ", "palm oil, ", "ten sentences."]];
    for (const [start, again, end] of longs) for (const times of [30, 200]) {
      const text = start + again.repeat(times) + end, title = `Gluten Free, Vegan ${again.repeat(12)}`.trim(), at = performance.now(), promises = promisedBy(title, []);
      ofItsKind(title, promises); contentsOf(ofItsKindIn(text, ["crackers"], "Gluten Free, Vegan", "Gluten Free Vegan Crackers")); openIn({ said: [title], query: "crackers", about: [text], promises }); onPage(title, [again.repeat(12)], [text]);
      expect(performance.now() - at, `${start}${again}x ${times}`).toBeLessThan(1500);
    }
  });
  it("stops reading a product that takes too long, and goes on with the next one", () => {
    const inTime = timeLimit(50, 120), slow = () => /^(?:a+)+$/.test(`${"a".repeat(60)}!`), at = performance.now();
    expect([inTime(() => "read"), inTime(slow), inTime(() => "next"), inTime(slow), inTime(slow), inTime(() => "none is left")]).toEqual(["read", null, "next", null, null, null]);
    expect(performance.now() - at).toBeLessThan(1000);
    expect(() => timeLimit(50, 50)(() => { throw new Error("its own"); })).toThrow("its own");
  });
});
