import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { UNAVAILABLE_CONTEXT, type ShoppingRuleContext } from "@/lib/shopping/rule-marks";
import { HttpError } from "@/lib/server/auth";
import { setRateLimitStore } from "@/lib/server/ratelimit";
import { ofItsKind, ofItsKindIn, promisedBy } from "@/lib/shopping/name-claims";
import { contentsOf, refused } from "@/lib/shopping/product-words";
import { openIn } from "@/lib/shopping/unsaid-contents";
import { productQuerySchema, type ProductQuery } from "@/lib/shopping/products";
import { expectJson, jsonReq } from "./_helpers";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ auth: vi.fn(), rules: vi.fn() }));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<object>()), requireUser: mocks.auth }));
vi.mock("@/lib/server/shopping-rule-marks", () => ({ loadShoppingRuleContext: mocks.rules }));
const { findProducts, SHOP_ORIGIN } = await import("@/lib/server/product-search");
const { POST } = await import("@/app/api/shopping/products/route");

const NO_RULES: ShoppingRuleContext = { profile: EMPTY_PROFILE, avoid: { refIds: new Set(), names: new Set(), foodDbIds: new Set() }, evidence: { status: "ready", preferenceFlags: [], facts: new Map() } };
const PEANUT = { ...NO_RULES, profile: { ...EMPTY_PROFILE, avoid_allergens: ["peanut"] } } as ShoppingRuleContext;
const AVOID = (...names: string[]): ShoppingRuleContext => ({ ...NO_RULES, avoid: { refIds: new Set(), names: new Set(names), foodDbIds: new Set() } });
const allergic = (...avoid_allergens: string[]) => ({ ...NO_RULES, profile: { ...EMPTY_PROFILE, avoid_allergens } }) as ShoppingRuleContext;
const VEGAN = { ...NO_RULES, evidence: { status: "ready", preferenceFlags: ["vegan"], facts: new Map() } } as unknown as ShoppingRuleContext;
const rules = (of: Record<string, ShoppingRuleContext>) => mocks.rules.mockImplementation(async (_client: unknown, userId: string) => of[userId] ?? NO_RULES);
const usd = (amount: number, currency = "USD") => ({ amount, currency });
const product = (title: string, amount: number, over: object = {}, more: object = {}) => ({ id: `gid://shopify/p/${title}`, title, media: [{ type: "image", url: "https://cdn.shopify.com/s/files/a.jpg" }], ...more,
  variants: [{ id: `v-${title}`, price: usd(amount), availability: { available: true }, url: `https://www.${title.toLowerCase().replace(/\W/g, "")}.example/products/p?variant=1&utm_source=shopify`, seller: { name: `${title} Shop`, domain: "x.myshopify.com" }, ...over }] });
const answer = (products: unknown[], more: object = {}) => ({ jsonrpc: "2.0", id: 1, result: { structuredContent: { products, ...more } } });
const shops = (body: unknown, init: ResponseInit = {}) => vi.fn<typeof fetch>(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), init));
const db = (country: unknown, error: unknown = null) => {
  const eq = vi.fn(() => ({ maybeSingle: async () => ({ data: error ? null : { country_code: country }, error }) }));
  return { client: { from: vi.fn(() => ({ select: vi.fn(() => ({ eq })) })) } as never, eq };
};
const find = (query: Partial<ProductQuery> = {}, fetcher = shops(answer([])), user = "u1", country: unknown = "US") => findProducts(db(country).client, user, { query: "creatine", ...query }, fetcher);
const sent = (fetcher: ReturnType<typeof shops>) => JSON.parse(String(fetcher.mock.calls[0][1]!.body)).params;
const free = async () => ({ allowed: true, remaining: 1, resetAt: Date.now() + 1000 });

beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => undefined); mocks.auth.mockReset(); mocks.rules.mockReset(); rules({}); setRateLimitStore({ hit: free }); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); setRateLimitStore(null); });

describe("the question to the shops", () => {
  it("holds the words, the price and the country, and nothing about who asks", async () => {
    const fetcher = shops(answer([])), { client, eq } = db("NL");
    await findProducts(client, "user-with-an-id", { query: "creatine monohydrate", max: usd(30, "EUR") }, fetcher);
    expect(eq).toHaveBeenCalledWith("user_id", "user-with-an-id");
    const [url, init] = fetcher.mock.calls[0]; expect(url).toBe(SHOP_ORIGIN);
    expect(init).toMatchObject({ method: "POST", redirect: "error", cache: "no-store", headers: { "mcp-method": "tools/call", "mcp-name": "search_catalog", "mcp-protocol-version": "2026-07-28" } });
    expect(sent(fetcher).name).toBe("search_catalog"); expect(sent(fetcher)._meta["io.modelcontextprotocol/protocolVersion"]).toBe("2026-07-28");
    expect(sent(fetcher).arguments).toEqual({ catalog: { query: "creatine monohydrate", pagination: { limit: 20 }, context: { address_country: "NL", currency: "EUR" }, filters: { available: true, ships_to: { country: "NL" }, price: { max: 3000 } } } });
    expect(JSON.stringify([url, init])).not.toContain("user-with-an-id");
  });
  it("counts money in the smallest unit of the currency", async () => {
    for (const [currency, max] of [["USD", 300000], ["JPY", 3000], ["COP", 300000], ["HUF", 300000], ["KWD", 3000000]] as const) {
      const fetcher = shops(answer([])); await find({ max: usd(3000, currency) }, fetcher); expect(sent(fetcher).arguments.catalog.filters.price, currency).toEqual({ max });
    }
  });
  it("is not asked for more than the name of a product", async () => {
    for (const query of ["creatine for sam@mail.example", "I am 34 weeks pregnant, vitamins", "vitamins, i have kidney disease", "creatine, call +31 6 1234 5678", "vitamins (555) 123-4567", "creatine 5550100222", "whey 06 12 34 56 78", "whey +31612345678", "creatine for my kidney disease", "vitamins, 34 weeks pregnant", "im tired vitamins", "protein for our daughter", "jane at example dot com", "coffee 12 Main Street"]) { const fetcher = shops(answer([])); await expect(find({ query }, fetcher), query).rejects.toMatchObject({ status: 422, code: "not_looked_for" }); expect(fetcher).not.toHaveBeenCalled(); }
    for (const query of ["Vitamin I", "prenatal vitamins", "0123456789012 whey", "whey 2.5 kg 5000 g", "dumbbells 5-10-15-20-25 lb", "My Protein whey", "pregnancy pillow"]) { const fetcher = shops(answer([])); await find({ query }, fetcher); expect(fetcher, query).toHaveBeenCalledTimes(1); }
  });
  it("names no country when none is set", async () => {
    for (const none of [null, "usa", 5]) {
      const fetcher = shops(answer([])); expect((await find({}, fetcher, "u1", none)).country).toBeNull();
      expect(sent(fetcher).arguments.catalog).toEqual({ query: "creatine", pagination: { limit: 20 }, filters: { available: true } });
    }
  });
  it("is not asked for medicines, weight-loss pills, alcohol or tobacco", async () => {
    for (const query of ["Ozempic pen", "fat burner capsules", "weight-loss pills", "red wine", "SARMs", "nicotine gum", "laxative tea", "ephedra extract", "fat burner with green tea extract", "weight loss gummies", "weight loss support tea", "slimming tea", "phentermine", "orlistat", "Saxenda", "HGH", "MK-677", "ibuprofen",
      "champagne", "cigars", "kratom", "THC gummies", "beers", "GLP-1 patches", "bourbon", "mezcal", "keto pills", "yohimbine", "colon cleanse", "clen", "insulin", "hcg drops", "codeine", "sleeping pills", "Viagra", "Red Wine 750ml + Free Glass", "vodka and cup set", "bourbon gift set with glasses"]) {
      const fetcher = shops(answer([])); await expect(find({ query }, fetcher), query).rejects.toMatchObject({ status: 422, code: "not_looked_for" }); expect(fetcher).not.toHaveBeenCalled();
    }
    for (const query of ["creatine", "magnesium glycinate tablets", "red wine vinegar", "ginger beer", "alcohol-free beer", "vitamin D capsules", "extra virgin olive oil", "collagen peptides", "rum cake", "steroid-free chicken", "beer bread mix", "apple cider", "wine glasses", "wine rack", "sake cups", "insulin cooler bag", "HCG pregnancy test", "scotch bonnet chili", "bourbon vanilla", "scotch tape", "glasses for red wine", "rum and raisin bar", "non-alcoholic wine"]) {
      const fetcher = shops(answer([])); await find({ query }, fetcher); expect(fetcher, query).toHaveBeenCalledTimes(1);
    }
  });
});

describe("the products", () => {
  it("come with the price, the shop and the link as the shops gave them", async () => {
    expect(await find({}, shops(answer([product("Pure Creatine", 2999)])))).toEqual({ country: "US", leftOut: 0, warnings: [], products: [{ id: "v-Pure Creatine", title: "Pure Creatine", kind: null, shop: "Pure Creatine Shop", host: "purecreatine.example",
      url: "https://www.purecreatine.example/products/p?variant=1&utm_source=shopify", price: usd(2999), image: "https://cdn.shopify.com/s/files/a.jpg" }] });
  });
  it("are left out when they are no real offer", async () => {
    const bad = [product("Script", 100, { url: "javascript:alert(1)" }), product("Plain", 100, { url: "http://a.example/p" }), product("Login", 100, { url: "https://bank.example@evil.example/" }), ...["localhost", "192.168.1.1", "127.0.0.1", "[::1]", "printer.local", "shop.internal"].map((host) => product("Local", 100, { url: `https://${host}/p` })), product("Advert", 100, {}, { placement: { type: "affiliate" } }),
      product("Gone", 100, { availability: { available: false } }), product("Free", 0), product("Odd", 9.5), product("Words", 100, { price: { amount: "100", currency: "USD" } }), product("Coin", 100, { price: usd(100, "usd") }),
      product("Advert", 100, { placement: { type: "affiliate" } }), product("Ozempic", 100), product("Long", 100, {}, { title: `${"x".repeat(150)} Ozempic` }), product("Flavour", 100, { title: "Nicotine" }), product(" \u0000 ", 100, { url: "https://a.example/p" }), { title: "No variants" }, null, "text"];
    expect((await find({}, shops(answer([...bad, product("Real", 100)])))).products.map((p) => p.title)).toEqual(["Real"]);
  });
  it("show a picture only from the picture server of the shops, and the name of the site when the shop has none", async () => {
    const { products } = await find({}, shops(answer([product("A", 100, { seller: undefined }, { media: [{ type: "image", url: "https://track.example/a.gif" }] }), product("B", 100, { media: [{ type: "image", url: "https://cdn.shopify.com/b.jpg" }] }),
      product("C", 100, {}, { media: [{ type: "video", url: "https://cdn.shopify.com/c.mp4" }] }), product("D", 100, {}, { media: "none" })])));
    expect(products.map((p) => [p.image, p.shop])).toEqual([[null, "a.example"], ["https://cdn.shopify.com/b.jpg", "B Shop"], [null, "C Shop"], [null, "D Shop"]]);
  });
  it("have a title and a shop in one line, cut to a length that fits", async () => {
    const [hit] = (await find({}, shops(answer([product("x", 100, { seller: { name: `A\n\u200bshop ${"y".repeat(80)}` } }, { title: `Creatine\n  \u202e${"z".repeat(200)}` })])))).products;
    expect(hit.title).toMatch(/^Creatine z+$/); expect([hit.title.length, hit.shop.length]).toEqual([140, 60]); expect(hit.shop).toMatch(/^A shop y+$/);
  });
  it("are the first six, or the cheapest six when they ask for that and the prices are in one currency", async () => {
    const all = [900, 300, 800, 200, 700, 100, 600, 500].map((n) => product(`P${n}`, n));
    const prices = async (query: Partial<ProductQuery>, list = all) => (await find(query, shops(answer(list)))).products.map((p) => p.price.amount);
    expect(await prices({})).toEqual([900, 300, 800, 200, 700, 100]); expect(await prices({ sort: "price" })).toEqual([100, 200, 300, 500, 600, 700]);
    const mixed = [product("X", 500), product("Y", 100, { price: usd(100, "CAD") })]; expect(await prices({ sort: "price" }, mixed)).toEqual([500, 100]);
    expect((await find({ sort: "price" }, shops(answer(mixed)))).warnings).toEqual(["These prices are in more than one currency, so the cheapest is not always first."]); expect((await find({}, shops(answer(mixed)))).warnings).toEqual([]);
  });
  it("cost no more than what they said, in the currency they said", async () => {
    const list = [product("Dear", 3001), product("Fits", 3000), product("Other", 100, { price: usd(100, "CAD") })];
    const found = await find({ max: usd(30) }, shops(answer(list))); expect(found.products.map((p) => p.title)).toEqual(["Fits"]);
    expect([found.leftOut, found.warnings]).toEqual([0, ["1 not shown: the price is in CAD, so your limit in USD says nothing about it."]]); expect((await find({ max: usd(30) }, shops(answer([product("Fits", 3000)])))).warnings).toEqual([]);
  });
  it("are the size that costs no more than they said, when the shop sells more sizes", async () => {
    const size = (name: string, amount: number) => ({ id: name, title: name, price: usd(amount), url: `https://a.example/p?variant=${name}`, availability: { available: true } }), sizes = { ...product("Creatine", 1), variants: [size("1kg", 6000), size("300g", 2500), size("100g", 1000)] };
    const kinds = async (query: Partial<ProductQuery>) => (await find(query, shops(answer([sizes])))).products.map((p) => [p.kind, p.url]);
    expect(await kinds({ max: usd(30) })).toEqual([["300g", "https://a.example/p?variant=300g"]]); expect(await kinds({})).toEqual([["1kg", "https://a.example/p?variant=1kg"]]); expect(await kinds({ max: usd(5) })).toEqual([]);
    expect(await kinds({ sort: "price" })).toEqual([["100g", "https://a.example/p?variant=100g"]]); expect((await find({ sort: "price" }, shops(answer([{ ...sizes, variants: [size("1kg", 6000), { ...size("Taster", 100), price: usd(100, "CAD") }] }])))).products.map((p) => p.kind)).toEqual(["1kg"]);
    const abroad = { ...product("Creatine", 1), variants: [{ ...size("100g", 1000), price: usd(1000, "CAD") }, size("300g", 2500)] }; expect((await find({ max: usd(30) }, shops(answer([abroad])))).products.map((p) => p.kind)).toEqual(["300g"]);
  });
  it("say which flavour or size the link opens", async () => {
    const kind = async (over: object) => (await find({}, shops(answer([product("Whey", 100, over)])))).products[0].kind;
    expect(await kind({ title: "Vanilla / 2 lb", options: [{ name: "Flavor", label: "Vanilla" }] })).toBe("Vanilla / 2 lb"); expect(await kind({ options: [{ name: "Flavor", label: "Vanilla" }, { name: "Size", label: "2 lb" }] })).toBe("Vanilla / 2 lb");
    expect(await kind({ options: [{ name: "Size" }, "odd", { name: "Flavor", label: "Vanilla" }, { name: "Form", value: "Powder" }] })).toBe("Vanilla / Powder");
    for (const none of [{}, { title: "Default Title", options: [{ name: "Title", label: "Default Title" }] }, { title: "Whey" }, { title: 5, options: "none" }]) expect(await kind(none)).toBeNull();
  });
  it("carry the warnings of the search", async () => {
    const messages = [{ type: "warning", content: " Not for\nchildren. " }, { type: "info", content: "Hello" }, { odd: true }, { type: "warning", content: "" }];
    expect((await find({}, shops(answer([], { messages })))).warnings).toEqual(["From the shop search: Not for children."]);
  });
});

describe("the food rules", () => {
  it("take out what a name shows to be against them, for this person only", async () => {
    rules({ u1: PEANUT }); const list = () => shops(answer([product("Peanut Protein Bar", 300), product("Oat Bar", 300)]));
    const mine = await find({ query: "protein bar" }, shops(answer([product("Peanut Protein Bar", 300), product("Oat Bar", 300), product("Peanut-Free Bar", 300)])), "u1"), other = await find({ query: "protein bar" }, list(), "u2");
    expect([mine.products.map((p) => p.title), mine.leftOut, mine.unsaid, mine.rule]).toEqual([["Peanut-Free Bar"], 1, { count: 1, foods: ["peanuts"] }, undefined]); expect(other.unsaid).toBeUndefined(); expect([other.products.length, other.leftOut]).toEqual([2, 0]);
  });
  it("read the flavour, the options and what the shop says is in it", async () => {
    rules({ u1: PEANUT }); const left = async (over: object, more: object = {}) => (await find({ query: "protein" }, shops(answer([product("Whey 2 lb", 300, over, more)])))).leftOut;
    for (const over of [{ title: "Peanut Butter / 2 lb" }, { options: [{ name: "Flavor", label: "Peanut Butter" }] }, { description: { plain: "Rich taste. Contains peanuts." } }, { description: { html: "<p>Ingredients: whey 80.5%; <b>peanut flour</b></p>" } }, { description: "Contains peanuts." }, { description: { plain: "", html: "Contains peanuts." } }, { options: [{ name: "Size" }, { name: "Flavor", value: "Peanut Butter" }] },
      ...["Ingredients: whey conc. (milk), cocoa, peanut", "Ingredients: Vit. C, peanut", "Ingredients: Oats. Peanuts. Salt.", "Packed with roasted peanuts.", "Flavor: Peanut Butter", "Rich peanut butter flavour.", "Allergy advice: peanut.", "Ingredients: Oats. Cocoa powder. Peanuts.", "Made in a facility with peanuts.", "Our kitchen also handles peanuts.", "May have traces of peanuts.",
        "Not suitable for people with a peanut allergy.", "Peanut allergen warning.", "Ingredients. Oats, peanuts, salt.", "Ingredients (per bar). Oats, peanuts.", "What are the ingredients? Oats, peanuts, salt.", "INGREDIENTS! Oats, peanuts", "Ingredients: 100% natural. Oats, peanuts, salt.", "Ingredients: Oats. Dry Roasted Peanuts. Salt.", "Ingredients: Oats. Cocoa Butter. Sea Salt. Dates. Organic Peanut Butter.", "Made of peanuts and dates.", "Contents: peanut, salt", "Contents: 100% peanut.", "Composition: peanut.", "Not suitable for peanut allergic people.", "Composition: oats, peanut", "Whole peanuts in each bite.", "With crunchy peanuts.", "Dates, peanuts and sea salt. That is all.",
        `${"All natural ingredients. It tastes good. ".repeat(13)}Ingredients: oats, peanuts.`, `${"It tastes good. ".repeat(1500)}Contains peanuts.`].map((plain) => ({ description: { plain } }))]) expect(await left(over), JSON.stringify(over)).toBe(1);
    expect(await left({}, { description: { markdown: "Made in a place that also processes peanuts." } })).toBe(1);
    for (const plain of ["Contains no peanuts.", "Contains whey. Free from gluten, soy and peanuts.", "Made in a peanut-free facility.", "Contains no soy, eggs or peanuts.", "Does not contain gluten, soy or peanuts.", "Contains creatine monohydrate. Mix it with milk or peanut milk."]) expect(await left({ description: { plain } }), plain).toBe(0);
    expect(await left({ description: { html: "<p>Contains no <b>peanuts</b></p>" } })).toBe(0); expect(await left({ description: { html: "<tr><td>Peanut-free</td><td>No</td></tr>" } })).toBe(1);
    const dairy = async (title: string, plain = "") => { rules({ u1: { ...PEANUT, profile: { ...PEANUT.profile, avoid_allergens: ["dairy", "egg", "sesame"] } } as ShoppingRuleContext }); return (await find({ query: "snack" }, shops(answer([product(title, 300, { description: { plain } })])))).leftOut; };
    for (const title of ["Cheesy Puffs", "Buttery Biscuits", "Milky Hot Chocolate", "Eggy Bread Mix", "Halva Bites", "Halloumi Snack", "Skyr Powder", "Aioli"]) expect(await dairy(title), title).toBe(1);
    for (const plain of ["Perfect with its milk chocolate coating.", "Good with egg white protein.", "Mix with water, milk protein blend.", "Great with fruit, yoghurt coated and crisp.", "Great with milk.", "Ready to drink with milk and cocoa.", "To enjoy with milk and vanilla.", "Enjoy cold with milk and cocoa inside.", "Enjoy with milk and oats, all in one.", "Ingredients: oats, shake with milk.", "Shake with ice, milk and cocoa are already there.", "Mix of dates with milk and cocoa.", "Serve cold with milk and oats in one pot.", "Just add hot water, no milk needed.", "Found in our bar: milk.", "Found in fish and in our milk shake.", "An alternative to meat with eggs and cheese.", "Instead of water we use whole milk.", "Instead of oil: butter.", "As much protein as two eggs because we use three egg whites.", "Dairy free No Nut free Yes", "A drink mix with milk."]) expect(await dairy("Snack Bar", plain), plain).toBe(1);
    for (const plain of ["Mix with water, milk or juice.", "Mix 5 g with water or milk.", "Stir into a cup of warm milk before bed.", "Best mixed with cold milk.", "Boil in milk or water.", "It has as much calcium as milk.", "Creatine is found in fish, eggs, milk and red meat.", "It occurs naturally in fish and eggs.", "Unlike whey, it dissolves in seconds.", "Replaces 2 eggs.", "As much protein as three real eggs."]) expect(await dairy("Creatine", plain), plain).toBe(0);
    expect(await dairy("Buttery Soft Leggings")).toBe(0); rules({ u1: PEANUT });
    for (const plain of ["This bar has peanuts.", "Includes peanuts.", "A blend of peanuts and oats.", "Enriched with peanut flour.", "Fried in peanut oil.", "Filling: peanut cream", "Warning: peanuts.", "No gluten. Peanuts and dates.", "Ingredients: oats, dates. This bar has peanuts.", "Oats mixed with peanuts.", "Which is mixed with peanuts.", "Enjoy peanuts with sea salt.", "Try our peanut bar on the go.", "Found in our bar: peanuts.", "Enriched with peanuts, great with milk.",
      "Perfect on the go, with peanuts and dates.", "Great in smoothies, with peanut protein or soy.", "Great in yoghurt, peanuts and dates.", "Enjoy on the go, peanut or almond.", "Mix with water, peanuts and dates inside.", "Mix with milk, plus peanuts or dates.", "Peanut-free: No. Gluten-free: Yes.", "Peanut free? No", "Peanut-free - not.", "Peanut-free | No", "Peanut free No Gluten free Yes", "Peanut-free: Unknown", "Peanut free: only the vanilla one.",
      "Try it on toast with peanut butter.", "Goes well with bananas, peanuts and jam.", "Lovely with a peanut core.", "Tasty with peanut butter in the middle.", "Great with coffee, peanuts, dates and cocoa in one bar.", "Enjoy it with crunchy peanuts baked in.", "Mix peanuts into water.", "Oats blended with peanut milk.", "Mix with peanut milk chocolate.", "Stir into oats, a peanutty taste.", "Foods like peanuts and dates make this bar.", "As much peanut as chocolate.", "Hardly peanut free.", "PB2 Powder", "A satay sauce.", "Contains protein from foods like peanuts."])
      expect(await left({ description: { plain } }), plain).toBe(1);
    for (const plain of ["Suggested use: Mix 1 scoop with 8 oz of peanut milk.", "An alternative to peanut butter.", "Contains no milk, egg or peanuts.",
      "Mix with water, milk or peanut milk.", "Can be mixed with cold peanut milk.", "It blends well with a glass of peanut milk for more taste.", "Peanut-free: Yes.", "Peanut-free: none added."]) expect(await left({ description: { plain } }), plain).toBe(0);
  });
  it("keep every food after \"instead of\", and take no half promise for a promise", async () => {
    const out = async (allergen: string, plain: string) => { rules({ u1: allergic(allergen) }); return (await find({ query: "snack" }, shops(answer([product("Snack Bar", 100, { description: { plain } })])))).leftOut; };
    for (const [allergen, plain] of [["peanut", "Instead of sugar we use peanuts and dates."], ["peanut", "As much protein as a steak thanks to peanuts."], ["tree_nut", "Instead of flour this brownie uses ground almonds."], ["fish", "An alternative to beef jerky from dried tuna."], ["soy", "The alternative to meat based on soy."], ["dairy", "With quark for a soft crumb."],
      ["peanut", "Available with or without peanuts."], ["peanut", "Comes with/without peanuts."], ["peanut", "Also available without peanuts."], ["peanut", "Our other bar is peanut free."], ["peanut", "No longer peanut free."], ["peanut", "Used to be peanut free."], ["dairy", "Almost dairy free."], ["dairy", "99% dairy free."], ["peanut", "Looking for peanut free? Try our oat bar."], ["peanut", "Peanut-free: nope."], ["peanut", "Peanut-free: sorry, no."], ["peanut", "Peanut-free: soon!"], ["peanut", "Peanut free alternative also available."], ["egg", "Liquid egg substitute."], ["gluten", "Glazed in teriyaki."], ["dairy", "Vegan soy blend, milk alternative with casein."]] as const) expect(await out(allergen, plain), plain).toBe(1);
    for (const [allergen, plain] of [["peanut", "100% peanut free."], ["dairy", "Dairy free, and as good as you remember."], ["soy", "Instead of soy, peas."], ["peanut", "A peanut-free alternative to peanut spread."], ["egg", "Vegan egg replacer."], ["egg", "Vegan baking egg replacer."], ["dairy", "Vegan soy milk alternative."]] as const) expect(await out(allergen, plain), plain).toBe(0);
  });
  it("leave out what a shop does not say is free of it, for somebody with an allergy or a diet", async () => {
    const out = async (allergen: string, title: string, plain = "", over: object = {}, query = "snack") => { rules({ u1: allergic(allergen) }); const { products, leftOut, unsaid } = await find({ query }, shops(answer([product(title, 100, over, { description: { plain } })]))); return products.length ? "shown" : leftOut ? "against" : unsaid!.foods.join(); };
    for (const title of ["White Bread", "Cookie Tin", "Brownie Box", "Croissants Box of 6", "Banana Bread", "Corn Muffins", "Potato Gnocchi", "Seed Crackers", "Stroopwafels", "Banana Stroopwafels", "Pan Dulce 6 Pack", "Stroopwafel Sleeve", "Maker's Stroopwafels", "Rice Pudding Pots", "Protein Blend 1 kg", "Creatine Cookies", "Creatine Gummies", "Porridge with Magnesium 200 mg", "Multivitamin Gummies", "Stroopwafels + Free Shaker", "Protein Bites and Shaker", "Waffle Mix for Waffle Maker", "Waffle Maker Waffles", "Iron Rich Stroopwafels", "Cookie Cutter & Cookie Mix"]) for (const [allergen, called] of [["gluten", "gluten"], ["dairy", "milk"], ["tree_nut", "nuts"], ["sesame", "sesame"]] as const) expect(await out(allergen, title), `${allergen}: ${title}`).toBe(called);
    for (const [allergen, title, plain, called] of [["dairy", "Croissants", "Vegan: No", "milk"], ["dairy", "Croissants", "Vegan | No", "milk"], ["dairy", "Croissants", "This is not a vegan product.", "milk"], ["dairy", "Cookies", "Vegan options available.", "milk"], ["dairy", "Hot Cocoa", "Serve with vegan marshmallows.", "milk"], ["egg", "Brownies", "Try our vegan brownies too.", "egg"], ["egg", "Mayo", "Looking for vegan? See our other mayo.", "against"], ["gluten", "White Bread", "Also try our gluten free bread.", "gluten"], ["gluten", "Pasta", "Gluten free pasta is sold separately.", "gluten"], ["gluten", "Cookies", "Grain free? No, they have oats.", "gluten"], ["gluten", "Cookies", "Made with gluten free oats.", "gluten"], ["gluten", "Cookies", "Vegan ✗ Gluten free ❌", "gluten"], ["egg", "Brownies", "Our vegan friends love them.", "egg"],
      ["tree_nut", "Peanut Free Trail Mix", "", "nuts"], ["peanut", "Tree Nut Free Trail Mix", "", "peanuts"], ["fish", "Rice Rolls", "Shellfish free.", "fish"], ["gluten", "Wheat Free Crackers", "", "gluten"], ["gluten", "Bagels, Gluten Free & Regular", "", "gluten"], ["egg", "Dairy Free Quiche", "", "egg"], ["dairy", "Lactose Free Pudding", "", "milk"], ["dairy", "Gold Whey Free Shaker Set", "", "against"], ["soy", "Whey Isolate Vanilla 2 lb", "", "soy"], ["soy", "Vitamin D3 Softgels 5000 IU", "", "soy"], ["soy", "Creatine Chocolate", "", "soy"], ["dairy", "Probiotic 60 Capsules", "", "milk"], ["shellfish", "Glucosamine 1500 mg", "", "shellfish"], ["fish", "Collagen Peptides", "", "fish"], ["gluten", "Rolled Oats", "", "gluten"]] as const) expect(await out(allergen, title, plain), `${title} ${plain}`).toBe(called);
    for (const [allergen, title] of [["gluten", "Gluten-Free Bagels"], ["gluten", "GF Pancake Mix"], ["dairy", "Vegan Croissants"], ["egg", "Egg-Free Mayo"], ["tree_nut", "Nut Free Pesto"], ["gluten", "Schar Gluten Free White Bread 400 g"], ["gluten", "Gluten Free Pretzels"], ["peanut", "Peanut & Tree Nut Free Cookies"],
      ["gluten", "Brown Rice 5 lb"], ["egg", "Organic Chia Seeds, 1 kg"], ["gluten", "Long Grain White Rice"], ["gluten", "Red Lentils 1 kg"], ["dairy", "Raw Chicken Breast 5 lb"], ["soy", "Ground Beef, Raw, 1 lb"], ["gluten", "Gluten-Free Quinoa"],
      ["dairy", "Micronized Creatine Monohydrate Powder, Unflavored, 300 g"], ["gluten", "Magnesium Glycinate 120 Capsules"], ["peanut", "Thorne Creatine"], ["peanut", "Creatine Fruit Punch"], ["soy", "LMNT Electrolytes Citrus Salt"], ["gluten", "Psyllium Husk Powder"], ["dairy", "NOW Vitamin D3 5000 IU, 240 Softgels"], ["dairy", "Vitamin C 1000 mg Capsules"], ["dairy", "Collagen Peptides Powder"],
      ["gluten", "Pizza Cutter"], ["gluten", "Bread Knife, 8 inch"], ["gluten", "Wrist Wraps"], ["dairy", "Muffin Baking Tin"], ["dairy", "Protein Shaker 600 ml"], ["egg", "Kettlebell 16 kg"], ["dairy", "Buttery Soft Leggings"], ["gluten", "Pull Up Bar"], ["gluten", "Rice Cooker 10 Cup"], ["gluten", "Glass Meal Prep Containers with Lids"], ["dairy", "Protein Shaker Bottle with Mixing Ball"], ["gluten", "Speed Jump Rope for Crossfit"], ["gluten", "Non-Slip Yoga Mat with Carrying Strap"], ["gluten", "Stainless Steel Water Bottle, 750 ml, Black"], ["gluten", "Ninja Air Fryer 5.5 L"], ["gluten", "Weight Lifting Belt"], ["gluten", "Bento Box, Stainless Steel"], ["gluten", "Insulated Lunch Box"]] as const) expect(await out(allergen, title), title).toBe("shown");
    expect(await out("gluten", "Nike Pegasus 41", "Responsive cushioning for every run.", { options: [{ label: "Black / 10" }] }, "running shoes")).toBe("shown"); expect(await out("gluten", "Twix 41", "", {}, "running shoes"), "nothing says that it is a shoe").toBe("gluten"); expect(await out("gluten", "Nike Pegasus 41")).toBe("gluten"); expect(await out("gluten", "Cookie Tin", "", {}, "cake stand")).toBe("gluten"); expect(await out("gluten", "Brown Rice", "", { title: "Lemon Style" })).toBe("gluten"); expect(await out("gluten", "Brown Rice", "", { title: "5 lb" })).toBe("shown"); expect(await out("gluten", "Brown Rice", "", { title: "Brown Rice" })).toBe("shown");
    // What the description promises can be about anything, so only the name counts.
    for (const plain of ["Gluten free.", "These cookies are gluten free.", "Try our oat cookies. 100% gluten free!", "<ul><li>Gluten free*</li></ul><p>* on request</p>"]) expect(await out("gluten", "Cookies", plain), plain).toBe("gluten");
    for (const name of ["Type", "Flavor", "Style", "Diet", "Title"]) expect(await out("gluten", "Cookies", "", { title: "Gluten Free", options: [{ name, label: "Gluten Free" }] }), name).toBe("shown");
    expect(await out("gluten", "Cookies", "", { options: [{ name: "Type", label: "Gluten Free Topping" }] })).toBe("gluten"); expect(await out("gluten", "Gluten Free Cookies", "", { options: [{ label: "Regular" }] })).toBe("gluten");
    // An option speaks of the whole product only when its name says so.
    for (const [allergen, title, label, ...names] of [["dairy", "Birthday Cake", "Vegan", "Frosting", "Icing"], ["egg", "Breakfast Burrito", "Vegan", "Cheese", "Protein"], ["gluten", "Fried Chicken Sandwich", "Gluten Free", "Bun", "Bread Type", undefined]] as const) for (const name of names) expect(await out(allergen, title, "", { title: `8 inch / ${label}`, options: [{ name: "Size", label: "8 inch" }, { name, label }] }), `${title}, ${name}: ${label}`).not.toBe("shown");
    // The shop warns them itself, whatever the name says.
    for (const [allergen, title, ...warnings] of [["gluten", "Gluten Free Pizza", "Not suitable for coeliacs.", "Not recommended for people with celiac disease.", "This pizza is not celiac safe.", "If you have celiac disease, please do not order.", "Cross contamination is possible.", "Not safe for those with Celiac Disease due to cross contact.", "We try to avoid cross-contamination.", "Baked in a shared kitchen.", "Our kitchen handles all major allergens.", "Classic pizza. Choose gluten free at checkout.", "Ours is not a nut free facility.", "Coeliacs should avoid this.", "Celiac safe? No.", "Our kitchen handles flour, eggs and dairy.", "Prepared where we also make regular pizza.", "Baked alongside our regular pizzas.", "Fried in shared oil.", "Made in a non-gluten free bakery."], ["egg", "Vegan Brownies", "Not suitable for allergy sufferers.", "If you have allergies, contact us before you order.", "We can't guarantee that any item is allergen free.", "May contain allergens."]] as const) for (const plain of warnings) expect(await out(allergen, title, plain), plain).toBe("against");
    for (const plain of ["Safe for celiacs.", "Contains no gluten and is suitable for coeliacs.", "Does not contain gluten, so it is safe for coeliacs.", "Baked in a dedicated kitchen to avoid cross contamination.", "Not only for coeliacs.", "Free from the top 9 allergens.", "Does not contain any major allergens.", "We use a rice flour blend."]) expect(await out("gluten", "Gluten Free Pizza", plain), plain).toBe("shown");
    expect(await out("dairy", "Dairy Free Pizza", "Not suitable for coeliacs.")).toBe("shown");
    rules({ u1: allergic("gluten", "dairy") }); expect((await find({ query: "snack" }, shops(answer([product("Gluten-Free Bar", 100)])))).unsaid).toEqual({ count: 1, foods: ["milk"] });
    for (const [title, query] of [["Raw Almonds 16 oz", "almonds"], ["Extra Virgin Olive Oil 500 ml", "olive oil"], ["Himalayan Pink Salt", "salt"], ["Bananas 1 kg", "bananas"], ["Frozen Blueberries", "blueberries"], ["Green Tea", "organic green tea"], ["Honey", "raw honey"]] as const) expect(await out("dairy", title, "", {}, query), title).toBe("shown");
  });
  it("take a product for a thing, a plain food or a supplement only when every word of its name is known", async () => {
    const shown = async (title: string, query = "snack", over: object = {}) => { rules({ u1: allergic("sesame") }); return (await find({ query }, shops(answer([product(title, 100, over)])))).products.length > 0; };
    for (const title of ["Rainbow Sour Belts", "Sour Power Belts Strawberry 150 ct", "Sour Straps 100 g", "Cookies Lunch Box 12 Pack", "Oreo Lunch Box", "Everything Bagel Seasoning Shaker", "Shichimi Togarashi Shaker", "Furikake Shaker", "Dukkah Shaker", "Baklava Storage Box", "Danish Cookies Reusable Tin", "Brownie Bites Container", "Japanese Snack Bento Box", "Bento Box", "Kettle Corn", "Cinnamon Roll Baking Pan", "Lunch Box", "Air Fryer Family Pack 2 kg", "Skillet, Frozen, 600 g", "Truffle Golf Balls", "Golf Balls 1 lb", "Loaded Jacket Potatoes",
      "Similac Advance Infant Formula Powder with Iron", "Enfamil Infant Formula Powder with Iron", "PediaSure Vanilla Powder with Vitamin D", "Powder with Vitamin D and Iron", "Vanilla Protein Powder with BCAAs", "Protein Shake with BCAAs", "Weight Gainer with Creatine", "Mass Gainer Vanilla + Creatine", "Whey Isolate 2 lb", "Omega-3 Trail Mix", "Probiotic Trail Mix", "Probiotic Strawberry 500 ml", "Collagen Protein Balls", "Ashwagandha Dark Chocolate", "Ovaltine Malt Powder with Vitamin D", "Probiotic Kimchi", "Greens Superfood Powder, Vitamin C, Iron", "Super Greens Powder with Ashwagandha", "Probiotic Sourdough Loaf", "Collagen Scones", "Collagen Latte Vanilla", "Psyllium Fiber Thins",
      "Mango", "Honey", "Sea Salt", "Green Tea", "Coconut & Sugar", "Black Beans & Rice", "Natural Turkey", "Lundberg Rice"]) expect(await shown(title), title).toBe(false);
    for (const [title, shop] of [["Siggi's Banana", "Siggi's"], ["Noosa Honey", "Noosa"], ["Halo Top Strawberries", "Halo Top"], ["RXBAR Mango", "RXBAR"], ["Mary's Gone Crackers Black Pepper", "Mary's Gone Crackers"], ["Crumbl Cookies Brown Sugar", "Crumbl Cookies"]]) expect(await shown(title, "snack", { seller: { name: shop } }), title).toBe(false);
    for (const [title, query] of [["Oreo Original 12 Pack", "lunch box"], ["Goldfish 30 Pack", "lunch box"], ["Gyoza 20 ct", "bento box"], ["Huel Black Edition", "shaker"], ["Live Sourdough Starter", "bread maker"], ["Royal Icing White", "cookie cutters"], ["Eclairs", "cake stand"], ["Churros", "air fryer"], ["Clif Builders 12 Pack", "gym bag"], ["Beer Sticks", "water bottle"], ["Choco Yoga Bites", "yoga mat"], ["Kombucha", "yoga mat and kombucha"], ["Barebells Creamy Crisp", "barbells"], ["Serious Mass 6 lb", "weight plates"], ["Gym Lover Hamper", "gym gloves"], ["Filled Jacket Potatoes 2 pack", "jacket potatoes"], ["Kinder Bueno 43 g", "kinder shoes"], ["Frozen Potatoes", "potatoes"], ["Frozen Chicken", "chicken"], ["Turkey 8 oz", "turkey"], ["Coconut & Sugar", "coconut sugar"]]) for (const over of [{}, { description: { plain: "In a non-slip bag." } }]) expect(await shown(title, query, over), title).toBe(false);
    for (const [title, query] of [["Manduka PRO Mat 6 mm, Natural Rubber", "yoga mat"], ["Raw Ground Turkey 1 lb", "turkey"], ["Broccoli 1 kg", "broccoli"]]) expect(await shown(title, query), title).toBe(true);
    expect(await shown("Brooks Ghost 16", "running shoes", { description: { plain: "A cream upper, and a soft sole that rolls with you." } })).toBe(true); expect(await shown("Backpacker's Pantry Pad Thai", "backpack", { description: { plain: "Rice noodles in a tangy sauce. Non-slip pouch." } })).toBe(false); expect(await shown("Backpacker's Pantry Fettuccini Alfredo", "backpack", { description: { plain: "Freeze dried, in a non-slip pouch." } })).toBe(false); expect(await shown("GU Roctane", "running belt", { description: { plain: "Energy gel loved by runners, in a non-slip pack." } })).toBe(false); expect(await shown("Yoga Mat 6 mm", "yoga mat", { description: { plain: "Not suitable for people with a latex allergy." } })).toBe(true);
    expect(await shown("Protein Shaker 600 ml", "shaker", { options: [{ label: "Furikake" }] })).toBe(false); expect(await shown("Protein Shaker 600 ml", "shaker", { options: [{ label: "Black" }] })).toBe(true); expect(await shown("Creatine 300 g", "creatine", { options: [{ label: "Vanilla Cream" }] })).toBe(false); expect(await shown("Creatine 300 g", "creatine", { options: [{ label: "Lemon Lime" }] })).toBe(true);
  });
  it("take a name for a promise only when it is about one thing, and all of it", () => {
    for (const [name, ...options] of [["Birthday Cake (Gluten Free on Request)"], ["Pizza Dough (GF Opt.)"], ["Cake, Can Be Vegan"], ["Probiotic 60 Vegan Capsules"], ["Glucosamine 120 Vegan V-Caps"], ["Cupcakes Vegan Frosting"], ["Butter Cookies + Vegan Muffin"], ["Croissants & Gluten Free Muffins"], ["Breakfast Box: Croissants, Gluten Free Muffins"], ["Gluten Free Pasta & Sourdough Loaf"], ["6 Glazed & 6 Vegan Donuts"], ["Dozen Bagels, 6 Gluten Free"], ["Half Gluten Free Cookie Box"], ["Vegan & Non-Vegan Treats"], ["Vegetarian/Vegan Ravioli"], ["Non\u2011Vegan Brownies"],
      ["Bread Rolls: White, Seeded, Gluten Free"], ["Birthday Cake - Vanilla/Chocolate/Vegan"], ["Vegan Sausage Breakfast Sandwich"], ["Vegan Pepperoni Pizza"], ["Shortbread Dipped in Vegan Chocolate"], ["Caesar Salad w/ Vegan Dressing"], ["Gluten Free Soup with Croutons"], ["Cookie Dough Dairy Free Chocolate Chips"], ["Vegan & Butter Croissants"], ["Real Dairy & Gluten Free Fudge"], ["Vital Gluten & Dairy Free Buns"], ["Gluten and Gluten Free Pizza Bases"],
      ["Pine Nut Free Pesto"], ["Goat Formula (Cow's Milk Free)"], ["Raw Egg Free Cookie Dough"], ["Vegan Tears BBQ Rub"], ["Southwest Breakfast Hash Vegan Chorizo"], ["Turkey Meatball Gluten Free Pasta"], ["Buffalo Cauliflower Vegan Ranch"], ["Poke Bowl Vegan Mayo"], ["Vegan Egg Breakfast Wrap"], ["Gluten Free Broth Ramen"], ["Gluten Free Breadcrumbs Chicken Schnitzel"], ["Gluten Free(ish) Brownies"], ["Vegan-Style Brownie"], ["GF Beef Meatballs"], ["Cookie Tin for GF"], ["Croissant SKU GF-102"], ["Grain Free Beef Meatballs"], ["Grain Free Sausages"], ["Soy Free Eggs"], ["Happy Birthday GF Cupcakes"], ["Vegan Probiotic Capsules"], ["Vanilla & Vegan Cupcakes"], ["Hilltop Dairy & Gluten Free Fudge"], ["Corn & Soy Free Sausages"], ["Animal-Free Protein Powder, Vegan"], ["Bread Flour High Gluten Free Local Pickup"], ["Gluten Free ❌ Bagels"], ["Vegan? Brownies"], ["Vegan* Brownies"],
      ["Waffle Mix, No Eggs or Milk Needed"], ["Oat Crackers No Added Gluten"], ["Ramen Kit, No Soy Sauce"], ["Vegan Cupcakes", "Non-Vegan"], ["Gluten Free Pizza Base", "Sourdough Base"], ["Chocolate Cake", "Vegan Buttercream"], ["Donut Box", "Vegan"], ["Brownies", "Vegan Available"], ["Brownies", "GF & Non GF"]]) expect(promisedBy(name, options), [name, ...options].join(" | ")).toBe("");
    for (const [name, promise, ...options] of [["Gluten Free Bread", "Gluten Free"], ["GF Crackers", "GF"], ["Vegan Butter 250 g", "Vegan"], ["Cookies (Dairy-Free)", "Dairy-Free"], ["Schar Gluten Free Ciabatta", "Gluten Free"], ["White Bread, Gluten Free", "Gluten Free"], ["Crackers with Sea Salt - Gluten Free", "Gluten Free"], ["Vegan & Gluten Free Brownie Mix", "Vegan, Gluten Free"], ["Gluten & Dairy Free Cookies", "Gluten & Dairy Free"], ["Keto Granola, Gluten Free, 12 oz", "Gluten Free"], ["Gluten Free Mac & Cheese", "Gluten Free"], ["Gluten\u2011Free Bread", "Gluten-Free"], ["Tree-Nut Free Bars", "tree Nut Free"], ["Gluten Free Multivitamin Tablets", "Gluten Free"],
      ["Brownies", "Vegan", "Vegan"], ["Brownies", "Gluten Free", "Gluten Free / 6 pack"], ["Vegan Cupcakes", "Vegan", "12 pack"]]) expect(promisedBy(name, options), name).toBe(promise);
    // "Tree nut free" is no word about peanuts.
    expect(openIn({ said: ["Tree-Nut Free Bars"], query: "bars", about: [], promises: promisedBy("Tree-Nut Free Bars", []) }).open).toContain("peanut");
  });
  it("read in the description what comes with a thing, what was done to a plain food, and what a supplement warns of", () => {
    const open = (name: string, about: string, query = name) => openIn({ said: [name], query, about: [about], promises: "" }).open.length > 0;
    for (const [name, about] of [["Shaker Bottle 700 ml", "Comes with a protein cookie."], ["Stainless Steel Shaker Bottle", "Free protein sample pack included"], ["Protein Shaker Cup 12 pack", "Pre-filled shaker cups. Just add water."], ["Yoga Mat", "Bundle with 12 energy bars."], ["Pizza Stone Set", "With flour, yeast and tomato sauce."], ["Bamboo Bento Box", "Teriyaki tofu, rice and gyoza."],
      ["Chicken Breast 2 lb", "Hand breaded and ready for the pan."], ["Strawberries 1 lb", "Dipped in chocolate."], ["Red Lentils 500 g", "Not suitable for coeliacs."], ["Red Lentils 500 g", "✅ Vegan ❌ Gluten free"], ["Basmati Rice 5 kg", "Allergy advice: packed in a mill that also packs flour."], ["Red Lentils 500 g", "Ingredients: red lentils, sunflower oil."],
      ["Creatine Monohydrate Powder", "Ingredients: creatine monohydrate, emulsifier."], ["Magnesium Citrate Capsules", "We cannot guarantee this."], ["Creatine Powder", "Kann Spuren von Milch enthalten."], ["Creatine Powder", "Peut contenir du lait."],
      ["Chicken Breast 1 lb", "Boneless and skinless."], ["Raw Chicken Breast 1 lb", "Fully cooked, sliced and ready to heat."], ["Raw Chicken Thighs", "Korean BBQ, sticky and sweet."], ["Raw Beef Brisket", "Slow braised in stout."], ["Raw Ground Turkey", "Meatballs, 24 per bag."], ["Salmon Fillets", "With a miso crust."], ["Raw Chicken Thighs", "Tossed in gochujang."], ["Red Potatoes 2 lb", "Au gratin, serves 4."], ["Frozen Spinach", "Creamed."], ["Quinoa", "Protein crisps."], ["Creatine Monohydrate", "Crunchy bites with 5 g creatine each."],
      ["Creatine Monohydrate Powder", "5 g creatine and 20 g protein per serving."], ["Magnesium Powder", "Malted hot cocoa for better sleep."], ["Creatine Powder", "Tastes like a vanilla milkshake."]]) expect(open(name, about), `${name}: ${about}`).toBe(true);
    for (const [name, about] of [["Shaker Bottle 600 ml", "For protein shakes, pre workout and smoothies."], ["Air Fryer 5 L", "Crispy fries, chicken wings, fish and cakes."], ["Kitchen Scale", "Weigh flour, sugar and more."], ["Brown Rice 5 lb", "Lovely with fish curry."], ["Red Lentils 1 kg", "Perfect for soups and curry. High in protein and fiber."], ["Chicken Breast 1 lb", "Raw, boneless and skinless."], ["Creatine Powder", "Supports protein synthesis. 5 g creatine per serving."], ["Magnesium Glycinate 120 Capsules", "Ingredients: magnesium glycinate, vegetable cellulose, rice flour."], ["Creatine Powder", "Third party tested. Made in a GMP certified facility."]]) expect(open(name, about), `${name}: ${about}`).toBe(false);
    const foods = (name: string) => openIn({ said: [name], query: name, about: [], promises: "" }).open;
    // Pressed pills are often filled with milk sugar, oil in soft ones is of soy or peanut, and some of it is of fish, oysters or egg shells.
    expect([foods("Folic Acid 400 mcg"), foods("Folic Acid 400 mcg Capsules"), foods("Magnesium Softgels"), foods("Vitamin D3 Capsules"), foods("Calcium Powder"), foods("BCAA Powder"), foods("Collagen Peptides"), foods("Collagen Type I II III Powder"), foods("Creatine Monohydrate")])
      .toEqual([["milk"], [], ["fish", "peanut", "soy"], ["fish", "peanut", "soy"], ["shrimp"], ["soy"], ["fish"], ["egg", "fish"], []]);
  });
  it("know the words of a label that name a food in another way", () => {
    for (const [said, food] of [["May contain traces of cereals.", "wheat"], ["With NEM natural eggshell membrane.", "egg"], ["Contains lecithin (E322).", "soy"], ["May contain molluscs.", "mussels"], ["Oystershell calcium.", "oyster"], ["Ferrous bisglycinate, lactoferrin.", "milk"], ["Made with BLG protein.", "milk"], ["Ingredients: enriched flour, sugar.", "wheat"]]) expect(contentsOf(said).join(" "), said).toContain(food);
    expect(contentsOf("Contains sunflower lecithin.").join(" ")).not.toContain("soy"); expect(contentsOf("Does not contain milk, eggs, fish, crustacean shellfish, tree nuts, peanuts, wheat, or soybeans. No wheat, no barley, no rye.").join(" ")).not.toMatch(/milk|egg|fish|nut|wheat|soy|barley|rye/i);
  });
  it("find the kind of a food that is free of it: vegan cheese is no milk", async () => {
    const vegan = { ...NO_RULES, evidence: { status: "ready", preferenceFlags: ["vegan"], facts: new Map() } } as unknown as ShoppingRuleContext;
    const out = async (who: ShoppingRuleContext, title: string, plain = "", query = title) => { rules({ u1: who }); const { products, leftOut, unsaid, rule } = await find({ query }, shops(answer([product(title, 100, {}, { description: { plain } })]))); return rule ? "query" : products.length ? "shown" : leftOut ? "against" : unsaid!.foods.join(); };
    for (const [who, title, plain, query] of [["dairy", "Dairy Free Ice Cream", "The creamiest ice cream, made with coconut milk."], ["dairy", "Vegan Butter 250 g", "Spreads like butter."], ["dairy", "Vegan Cheddar Cheese Shreds", "", "vegan cheese"], ["dairy", "Vegan Cream Cheese", "", "dairy free cream cheese"], ["dairy", "Vegan Mac & Cheese"], ["dairy", "Vegan Milk Chocolate Bar"], ["egg", "Vegan Mayonnaise", "Creamy mayo without the egg."], ["gluten", "Gluten Free Soy Sauce", "Our soy sauce is brewed without wheat."], ["gluten", "Gluten & Dairy Free Pretzels", "Crunchy pretzels."], ["gluten", "Gluten Free Pancake & Waffle Mix"], ["fish", "Vegan Tuna"]]) expect(await out(allergic(who), title, plain, query), title).toBe("shown");
    for (const title of ["Vegan Cheese", "Vegan Chicken Nuggets", "Vegan Beef Jerky", "Vegan Honey"]) expect(await out(vegan, title), title).toBe("shown");
    // Only the words of its own kind go. Milk itself in the description stays a warning, and so does all that the name does not promise.
    for (const [who, title, plain] of [["dairy", "Vegan Cheese", "May contain traces of milk."], ["dairy", "Vegan Cheese", "Tastes of real cheese."], ["dairy", "Vegan Cheese", "With a little butter."], ["dairy", "Dairy Free Ice Cream", "Made with animal-free milk protein."], ["egg", "Vegan Eggs", "May contain egg."], ["gluten", "Gluten Free Pretzels", "Contains wheat starch."], ["fish", "Vegan Tuna", "Processed next to fish."],
      ["dairy", "Dairy Free Peanut Butter Cookies", "May contain traces of butter."], ["dairy", "Vegan Butter", "Made in a facility that uses butter and eggs."], ["dairy", "Vegan Cheese", "Ingredients: cashews, cheese cultures."], ["dairy", "Vegan Yogurt Muffins", "Topped with yogurt."], ["gluten", "Gluten Free Pretzels", "From a bakery that also makes regular pretzels."], ["dairy", "Dairy Free Cheese", "Naturally lactose free aged cheese."], ["egg", "Vegan Mayo", "We sell regular mayo too."]]) expect(await out(allergic(who), title, plain), `${title}: ${plain}`).toBe("against");
    expect(await out(allergic("dairy"), "Vegan Cookies", "Soft baked with vegan butter and dairy-free chocolate chips.")).toBe("shown"); expect(await out(allergic("dairy"), "Vegan Cookies", "Not vegan cheese.")).toBe("against");
    expect(await out(allergic("dairy"), "Vegan Cookies", "Free from the major allergens: milk, eggs, nuts and soy.")).toBe("shown");
    // A food behind a word that nobody here knows is a food: the pesto is vegan, and the salmon is salmon.
    for (const [who, title] of [["fish", "Vegan Pesto Salmon Bowl"], ["shellfish", "Vegan Alfredo Shrimp Pasta"], ["egg", "Vegan Chorizo Egg Burrito"], ["dairy", "Vegan Granola Yogurt Parfait"], ["dairy", "Vegan Butternut Butter Ravioli"]]) expect(await out(allergic(who), title, "", "dinner"), title).toBe("against");
    expect(await out(vegan, "Vegan Ranch Chicken Wrap", "", "dinner")).toBe("against"); expect(await out(allergic("egg"), "Vegan Chorizo Breakfast Burrito")).toBe("egg");
    // An option is judged by itself. Only the flavour of a vegan cheese is one too.
    const kind = async (who: string, title: string, options: Record<string, string>) => { rules({ u1: allergic(who) }); return (await find({ query: "dinner" }, shops(answer([product(title, 100, { title: Object.values(options).join(" / "), options: Object.entries(options).map(([name, label]) => ({ name, label })) })])))).products.length > 0; };
    for (const [who, title, options] of [["fish", "Vegan Poke Bowl", { Protein: "Salmon" }], ["egg", "Vegan Ramen", { "Add On": "Egg" }], ["dairy", "Vegan Burger", { Cheese: "Cheddar" }], ["dairy", "Vegan Burger", { Style: "Cheddar" }], ["dairy", "Birthday Cake", { Diet: "Vegan", Frosting: "Cream Cheese" }], ["gluten", "Gluten Free Rice Bowl", { Sauce: "Teriyaki" }], ["egg", "Birthday Cake", { Type: "Vegan", Filling: "Lemon Curd" }], ["dairy", "Real Cheese Dairy Free", {}], ["dairy", "Vegan Cheese Slices", { "Comes With": "Cheddar" }]] as const) expect(await kind(who, title, options), `${title} ${Object.values(options)}`).toBe(false);
    for (const [who, title, options] of [["dairy", "Vegan Cheese Slices", { Flavor: "Cheddar", Size: "8 oz" }], ["dairy", "Vegan Pizza Slices", { Topping: "Vegan Cheddar" }], ["dairy", "Vegan Ice Cream", { Size: "1 pint" }], ["dairy", "Vegan Pizza", { Crust: "Thin" }], ["egg", "Birthday Cake", { Diet: "Vegan", Frosting: "Vanilla" }]] as const) expect(await kind(who, title, options), title).toBe(true);
    for (const [who, title] of [["dairy", "Lactose Free Cheese"], ["dairy", "Goat Cheese Dairy Free"], ["dairy", "Dairy Free Ghee"], ["dairy", "Non-Dairy Creamer"], ["dairy", "Vegan Sausage Cheese Pizza"], ["dairy", "Vegan Whey Protein"], ["dairy", "Gluten Free Cheese Crackers"], ["soy", "Gluten Free Soy Sauce"], ["peanut", "Vegan Peanut Butter Cups"], ["tree_nut", "Vegan Almond Milk"], ["gluten", "Vegan Pretzels"]]) expect(await out(allergic(who), title), title).toBe("query");
    expect(await out(vegan, "Beef Jerky")).toBe("query"); expect(await out(AVOID("cheese"), "Vegan Cheese", "", "vegan slices"), "they do not want cheese at all").toBe("against"); expect(await out(AVOID("peanuts"), "Peanut & Tree Nut Free Cookies", "", "cookies")).toBe("shown");
  });
  it("do not ask that for a food that is only on Avoid, and of fish only for an allergy", async () => {
    rules({ u1: AVOID("eggs") }); expect((await find({ query: "snack" }, shops(answer([product("Oat Cookies", 100)])))).products).toHaveLength(1);
    rules({ u1: { ...NO_RULES, evidence: { status: "ready", preferenceFlags: ["vegetarian"], facts: new Map() } } as unknown as ShoppingRuleContext }); const found = await find({ query: "snack" }, shops(answer([product("Fresh Pasta", 100), product("Sushi Box", 100), product("Cuttlefish Rings", 100), product("Beef Jerky", 100)])));
    expect([found.products.map((p) => p.title), found.leftOut, found.unsaid]).toEqual([["Fresh Pasta"], 3, undefined]);
  });
  it("are read in a moment, also when the words of a shop are long and odd", () => {
    for (const bit of ["egg free ", "egg free vegan ", "gluten and ", "no egg, soy and ", "mix with a, ", "goes with a, b and ", "mix with milk ", "mix it well with a cup of cold ", "great with milk, ", "it one two ", "peanut free: ", "<", "<b", "A b. ", "instead of a ", "found in fish, ", "vegan ", "not ", "5 l ", "1.5 oz ", "pack of 6 ", "cake pan ", "5-5x", "black/white ", "cake stand & ", "whey 5 g | ", " ", "\n", "with a ", "includes one ", "ingredients: ", "dairy, ", "gluten free ", "with salt and ", "ice cream ", "vegan cheese ", "no cross ", "avoid a b ", "not a nut free ", "all other ", "20 g of a "]) { const text = bit.repeat(Math.ceil(50_000 / bit.length)), start = performance.now(); contentsOf(text); refused(text); ofItsKindIn(text, ["cheese", "pretzels", "ice cream"], "Vegan, Gluten Free"); ofItsKind(text, "Vegan"); ofItsKind(`Vegan ${text.slice(0, 190)}`, "Vegan"); const promises = promisedBy(text.slice(0, 200), [text]); openIn({ said: [text], query: text.slice(0, 80), about: [text], promises }); expect(performance.now() - start, bit).toBeLessThan(400); }
  });
  it("find a food of their Avoid list inside a longer name", async () => {
    rules({ u1: AVOID("salmon", "tuna", "whey protein", "egg", "mani", "!!") }); const names = ["Smoked Salmon", "Tuna Pouches", "Tunas in Water", "Gold Whey-Protein Isolate 5 lb", "Eggplant Chips", "Eggs, powdered", "Salmonberry Jam", "Crema de Maní", "Baker's Oat Bar"];
    const found = await find({ query: "snack" }, shops(answer(names.map((n) => product(n, 100))))); expect(found.products.map((p) => p.title)).toEqual(["Eggplant Chips", "Salmonberry Jam", "Baker's Oat Bar"]); expect(found.leftOut).toBe(6);
    expect((await find({ query: "snack" }, shops(answer([product("Sea Bar", 100, { description: { plain: "It is smoky. Ingredients: tuna, salt." } }), product("Sea Mix", 100, { description: { plain: "An alternative to tuna." } })])))).products.map((p) => p.title)).toEqual(["Sea Mix"]);
    expect((await find({ query: "snack" }, shops(answer([product("Jerky", 100, { title: "Smoked Salmon / 3 oz" })])))).leftOut).toBe(1);
    const asked = shops(answer([product("Wild Jerky", 100)])); expect((await find({ query: "salmon jerky" }, asked)).rule).toContain("salmon jerky"); expect(asked).not.toHaveBeenCalled();
  });
  it("find it as one and as many", async () => {
    for (const [avoid, title] of [["eggs", "Egg White Protein"], ["almonds", "Almond Butter"], ["tomatoes", "Tomato Sauce"], ["tomato", "Sun-Dried Tomatoes"], ["mushrooms", "Mushroom Coffee"], ["blueberry", "Dried Blueberries"], ["cherries", "Cherry Bar"], ["peaches", "Peach Rings"], ["cheese", "Two Cheeses Dip"], ["cookie", "Oat Cookies"], ["chicken breast", "Grilled Chicken Breasts"], ["sea bass", "Sea Basses, smoked"], ["jalapeno", "Jalapeño Chips"], ["bay leaves", "Bay Leaf Tea"], ["bay leaf", "Dried Bay Leaves"], ["chilli", "Mixed Chillies"], ["chilies", "Chili Sauce"], ["chili", "Chilli Sauce"], ["greek yogurt", "Greek Yoghurt Bar"], ["olives", "Olive Spread"], ["beef", "Beef Bites"]] as const) {
      rules({ u1: AVOID(avoid) }); expect((await find({ query: "snack" }, shops(answer([product(title, 100)])))).leftOut, `${avoid}: ${title}`).toBe(1);
    }
    for (const [avoid, title] of [["egg", "Eggplant Dip"], ["oats", "Goat Milk"], ["bass", "Basil Dip"], ["apples", "Pineapple Rings"]] as const) { rules({ u1: AVOID(avoid) }); expect((await find({ query: "snack" }, shops(answer([product(title, 100)])))).leftOut, `${avoid}: ${title}`).toBe(0); }
  });
  it("take \"free from\" for what it says, in the search and in a name", async () => {
    rules({ u1: allergic("peanut", "gluten", "dairy") });
    for (const query of ["peanut-free snacks", "gluten free oats", "dairy free protein powder", "crackers without gluten", "gluten and dairy free cookies", "peanut and dairy free cookies", "chocolate, no dairy"]) expect((await find({ query }, shops(answer([product("Creatine Powder", 100)])))).products, query).toHaveLength(1);
    const names = ["Peanut-Free Snack Bar", "Bar, Free From Gluten, Milk and Peanuts", "Gluten & Dairy-Free Crackers", "Free From Milk or Peanuts, 12 pack", "Free From Gluten, Milk and Peanuts Bar", "Oat Bar", "Vegan Gluten-Free Bar", "Sugar-Free Peanut Butter", "Peanut Butter, Free Shipping", "Gluten Free Peanut Cookies", "Bar with no added sugar, peanut taste"];
    expect((await find({ query: "bar" }, shops(answer(names.map((n) => product(n, 100)))))).products.map((p) => p.title)).toEqual([names[1]]);
  });
  it("take \"not peanut free\" for what it says, in a name and in a description", async () => {
    const out = async (allergen: string, title: string, plain = "") => { rules({ u1: allergic(allergen) }); return (await find({ query: "snack" }, shops(answer([product(title, 100, { description: { plain } })])))).leftOut; };
    for (const [allergen, plain] of [["peanut", "This product is not made in a peanut-free facility."], ["peanut", "Our kitchen is not peanut free."], ["peanut", "We cannot guarantee that our products are peanut free."], ["peanut", "We can't promise, however, that it is free from peanuts."], ["tree_nut", "We are not a nut-free facility."], ["dairy", "Not dairy free."], ["gluten", "These oats are not certified gluten-free."], ["egg", "Not egg free."], ["soy", "Not soy free."], ["sesame", "Not sesame free."]] as const) expect(await out(allergen, "Oat Bar", plain), plain).toBe(1);
    for (const title of ["Oat Bar - Not Peanut Free", "Oat Bar (not peanut free)"]) expect(await out("peanut", title), title).toBe(1);
    for (const plain of ["Not only gluten free, but tasty.", "Not fried, gluten free.", "Non-GMO, gluten free.", "Does not contain nuts and is gluten free.", "Not from a big factory. Gluten free."]) expect(await out("gluten", "Corn Bar", plain), plain).toBe(0);
  });
  it("keep a product out when \"free\" or \"no\" is about another word than the food", async () => {
    for (const [allergen, title] of [["fish", "Smoked Salmon Free Shipping"], ["fish", "Smoked Salmon Free 2-Day Shipping"], ["fish", "Smoked Salmon Free Fast UK Delivery"], ["shellfish", "Dried Shrimp - Free Delivery"], ["egg", "Organic Egg Free Range"], ["egg", "Eggs Free-Range"], ["egg", "Egg Free Roaming Farm"], ["dairy", "Whey Free Shaker"], ["dairy", "Whey Free Steel Shaker"], ["peanut", "Peanut Free Sample"], ["peanut", "Peanut Free From Gluten Bar"], ["peanut", "Peanut Free with Every Order"],
      ["peanut", "Protein Bar Peanut / Gluten Free"], ["peanut", "Peanut & Gluten-Free Granola"], ["tree_nut", "Almond and Sugar Free Cookies"], ["gluten", "Wheat & Dairy Free Bread"], ["peanut", "No sugar and peanut pieces"], ["dairy", "Zero Sugar/Milk Chocolate Bar"], ["dairy", "No Sugar & Milk Chocolate"], ["soy", "Without artificial colours, soy protein"], ["peanut", "No Bake Peanut Cookies"], ["dairy", "Zero Lactose Milk"],
      ["peanut", "Free from gluten, peanut butter flavour"], ["peanut", "Free of gluten and peanut butter flavour"], ["peanut", "Free from gluten, soy and egg, peanut taste"], ["dairy", "Dairy-free? No, whey protein"],
      ["fish", "Smoked Salmon Free Dispatch"], ["shellfish", "Dried Shrimp Free Next Day UK Courier"], ["peanut", "Peanut Free P&P"], ["peanut", "Peanut Free Next Day UK Courier"], ["peanut", "Peanut Free Organic Tote"], ["tree_nut", "Walnuts Free Dispatch"], ["dairy", "Whey Free Gym Towel"], ["dairy", "Whey Free Creatine"], ["dairy", "Cheese Free Knife"], ["egg", "Egg Free-Ranging"], ["egg", "Egg Free Grazing"], ["peanut", "Free from Gluten, Peanut & Caramel"], ["peanut", "Free From Gluten, Chocolate & Peanuts"], ["dairy", "Free from soy, caramel and milk."], ["peanut", "Can't Live Without Peanut Butter"], ["peanut", "There Is No Peanut Like It"], ["peanut", "There Are No Peanuts Like It"], ["dairy", "Pure Lactose Free Shipping"]] as const) {
      rules({ u1: allergic(allergen) }); expect((await find({ query: "snack" }, shops(answer([product(title, 100)])))).products, title).toEqual([]);
    }
    for (const [allergen, title] of [["gluten", "Gluten Free Oat Bars with Honey"], ["gluten", "Gluten-Free Crackers 200 g"], ["dairy", "Dairy Free Chocolate"], ["tree_nut", "Oat Bar free from soy, tree nuts and egg"], ["dairy", "Oat Drink, Dairy Free"],
      ["peanut", "Peanut Free School Snack Bars"], ["peanut", "Peanut-Free & Vegan Granola"], ["egg", "Egg Free Noodles"], ["egg", "Egg-Free Organic Mayo"], ["tree_nut", "Nut Free, Gluten Free Cookies"], ["peanut", "Trail Mix, Peanut Free"], ["soy", "Soy Free Vegan Protein Powder"], ["fish", "Fish-Free Omega-3"]] as const) { rules({ u1: allergic(allergen) }); expect((await find({ query: "snack" }, shops(answer([product(title, 100)])))).products, title).toHaveLength(1); }
  });
  it("show nothing when what they ask for is itself against them, and do not ask the shops", async () => {
    rules({ u1: PEANUT }); const fetcher = shops(answer([product("Creamy Spread", 300)])), found = await find({ query: "peanut butter" }, fetcher);
    expect(found).toMatchObject({ products: [], leftOut: 0 }); expect(found.rule).toMatch(/peanut/i); expect(fetcher).not.toHaveBeenCalled();
  });
  it("count for how a person eats too", async () => {
    rules({ u1: VEGAN }); const found = await find({ query: "snack box" }, shops(answer([product("Beef Jerky", 500), product("Oat Bar", 300), product("Vegan Oat Bar", 300)]))); expect([found.products.map((p) => p.title), found.leftOut, found.unsaid]).toEqual([["Vegan Oat Bar"], 1, { count: 1, foods: ["milk", "egg"] }]);
  });
  it("show nothing when a part of them cannot be read, and do not ask the shops", async () => {
    for (const context of [UNAVAILABLE_CONTEXT, { ...NO_RULES, profile: null }, { ...NO_RULES, avoid: null }, { ...NO_RULES, evidence: { status: "unavailable" as const } }]) {
      rules({ u1: context }); const fetcher = shops(answer([product("Oat Bar", 300)])); await expect(find({}, fetcher)).rejects.toMatchObject({ status: 503, code: "rules_unavailable" }); expect(fetcher).not.toHaveBeenCalled();
    }
  });
});

describe("when shops do not answer", () => {
  it("says so, in one way", async () => {
    const error = { status: 503, code: "products_unavailable" }, lost = vi.fn<typeof fetch>(async () => { throw new TypeError("network"); });
    for (const fetcher of [shops("busy", { status: 429 }), shops(answer([product("Old", 100)]), { status: 500 }), shops("<html>"), shops({ jsonrpc: "2.0", error: { code: -32602, message: "no" } }), shops({ result: { ...answer([]).result, isError: true } }), shops({ result: { structuredContent: { products: "none" } } }), lost])
      await expect(find({}, fetcher)).rejects.toMatchObject(error);
    await expect(findProducts(db(null, { message: "down" }).client, "u1", { query: "creatine" }, shops(answer([])))).rejects.toMatchObject(error);
  });
  it("asks at most five times a second for everybody together", async () => {
    const hit = vi.fn(async () => ({ allowed: false, remaining: 0, resetAt: Date.now() + 900 })), fetcher = shops(answer([])); setRateLimitStore({ hit });
    await expect(find({}, fetcher)).rejects.toMatchObject({ status: 429 }); expect(hit).toHaveBeenCalledWith("products:shops", 5, 1); expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("POST /api/shopping/products", () => {
  const ask = (body: unknown) => POST(jsonReq("http://test/api/shopping/products", body, { method: "POST" }));
  it("needs a signed-in person and a query that it knows, and lets each ask 20 times in ten minutes", async () => {
    const fetcher = shops(answer([product("Pure Creatine", 2999)])), hit = vi.fn(free); vi.stubGlobal("fetch", fetcher); setRateLimitStore({ hit });
    mocks.auth.mockRejectedValueOnce(new HttpError(401, "unauthorized", "Sign in.")); expect((await ask({ query: "creatine" })).status).toBe(401); expect(hit).not.toHaveBeenCalled();
    mocks.auth.mockResolvedValue({ userId: "u1", client: db("US").client });
    for (const body of [{}, { query: "a" }, { query: "x".repeat(81) }, { query: "cre\u0000atine" }, { query: "creatine", country: "US" }, { query: "creatine", max: usd(-1) }, { query: "creatine", max: usd(5, "$") }, { query: "creatine", sort: "best" }])
      expect((await ask(body)).status, JSON.stringify(body)).toBe(400);
    expect(fetcher).not.toHaveBeenCalled(); const res = await ask({ query: " creatine " }); expect(res.headers.get("cache-control")).toBe("no-store"); expect((await expectJson(res, 200)).products).toHaveLength(1);
    expect(hit.mock.calls[0]).toEqual(["products:u1", 20, 600]); expect(sent(fetcher).arguments.catalog.query).toBe("creatine");
  });
  it("takes a price and an order", () => { expect(productQuerySchema.safeParse({ query: "creatine", max: usd(30), sort: "price" }).success).toBe(true); });
});
