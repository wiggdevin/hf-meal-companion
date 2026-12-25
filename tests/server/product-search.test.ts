import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { UNAVAILABLE_CONTEXT, withShoppingRuleMarks, type MarkableItem, type ShoppingRuleContext } from "@/lib/shopping/rule-marks";
import { HttpError } from "@/lib/server/auth";
import { setRateLimitStore } from "@/lib/server/ratelimit";
import { productQuerySchema, type ProductQuery } from "@/lib/shopping/products";
import { expectJson, jsonReq } from "./_helpers";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ auth: vi.fn(), marks: vi.fn() }));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<object>()), requireUser: mocks.auth }));
vi.mock("@/lib/server/shopping-rule-marks", () => ({ markShoppingItems: mocks.marks }));
const { findProducts, SHOP_ORIGIN } = await import("@/lib/server/product-search");
const { POST } = await import("@/app/api/shopping/products/route");

const NO_RULES: ShoppingRuleContext = { profile: EMPTY_PROFILE, avoid: { refIds: new Set(), names: new Set(), foodDbIds: new Set() }, evidence: { status: "ready", preferenceFlags: [], facts: new Map() } };
const PEANUT = { ...NO_RULES, profile: { ...EMPTY_PROFILE, avoid_allergens: ["peanut"] } } as ShoppingRuleContext;
const rules = (of: Record<string, ShoppingRuleContext>) => mocks.marks.mockImplementation(async (_client: unknown, userId: string, items: MarkableItem[]) => withShoppingRuleMarks(items, of[userId] ?? NO_RULES));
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

beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => undefined); mocks.auth.mockReset(); mocks.marks.mockReset(); rules({}); setRateLimitStore({ hit: free }); });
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
    const fetcher = shops(answer([])); await find({ max: usd(3000, "JPY") }, fetcher); expect(sent(fetcher).arguments.catalog.filters.price).toEqual({ max: 3000 });
  });
  it("names no country when none is set", async () => {
    for (const none of [null, "usa", 5]) {
      const fetcher = shops(answer([])); expect((await find({}, fetcher, "u1", none)).country).toBeNull();
      expect(sent(fetcher).arguments.catalog).toEqual({ query: "creatine", pagination: { limit: 20 }, filters: { available: true } });
    }
  });
  it("is not asked for medicines, weight-loss pills, alcohol or tobacco", async () => {
    for (const query of ["Ozempic pen", "fat burner capsules", "weight-loss pills", "red wine", "SARMs", "nicotine gum", "laxative tea"]) {
      const fetcher = shops(answer([])); await expect(find({ query }, fetcher), query).rejects.toMatchObject({ status: 422, code: "not_looked_for" }); expect(fetcher).not.toHaveBeenCalled();
    }
    for (const query of ["creatine", "magnesium glycinate tablets", "red wine vinegar", "ginger beer", "alcohol-free beer", "vitamin D capsules", "extra virgin olive oil", "collagen peptides"]) {
      const fetcher = shops(answer([])); await find({ query }, fetcher); expect(fetcher, query).toHaveBeenCalledTimes(1);
    }
  });
});

describe("the products", () => {
  it("come with the price, the shop and the link as the shops gave them", async () => {
    expect(await find({}, shops(answer([product("Pure Creatine", 2999)])))).toEqual({ country: "US", leftOut: 0, warnings: [], products: [{ id: "v-Pure Creatine", title: "Pure Creatine", shop: "Pure Creatine Shop", host: "purecreatine.example",
      url: "https://www.purecreatine.example/products/p?variant=1&utm_source=shopify", price: usd(2999), image: "https://cdn.shopify.com/s/files/a.jpg" }] });
  });
  it("are left out when they are no real offer", async () => {
    const bad = [product("Script", 100, { url: "javascript:alert(1)" }), product("Plain", 100, { url: "http://a.example/p" }), product("Login", 100, { url: "https://bank.example@evil.example/" }), product("Local", 100, { url: "https://localhost/p" }),
      product("Gone", 100, { availability: { available: false } }), product("Free", 0), product("Odd", 9.5), product("Words", 100, { price: { amount: "100", currency: "USD" } }), product("Coin", 100, { price: usd(100, "usd") }),
      product("Advert", 100, { placement: { type: "affiliate" } }), product("Ozempic", 100), product(" \u0000 ", 100), { title: "No variants" }, null, "text"];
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
    expect(await prices({ sort: "price" }, [product("X", 500), product("Y", 100, { price: usd(100, "CAD") })])).toEqual([500, 100]);
  });
  it("cost no more than what they said, in the currency they said", async () => {
    const list = [product("Dear", 3001), product("Fits", 3000), product("Other", 100, { price: usd(100, "CAD") })];
    expect((await find({ max: usd(30) }, shops(answer(list)))).products.map((p) => p.title)).toEqual(["Fits"]);
  });
  it("carry the warnings of the search", async () => {
    const messages = [{ type: "warning", content: " Not for\nchildren. " }, { type: "info", content: "Hello" }, { odd: true }, { type: "warning", content: "" }];
    expect((await find({}, shops(answer([], { messages })))).warnings).toEqual(["Not for children."]);
  });
});

describe("the food rules", () => {
  it("take out what a name shows to be against them, for this person only", async () => {
    rules({ u1: PEANUT }); const list = () => shops(answer([product("Peanut Protein Bar", 300), product("Oat Bar", 300)]));
    const mine = await find({ query: "protein bar" }, list(), "u1"), other = await find({ query: "protein bar" }, list(), "u2");
    expect([mine.products.map((p) => p.title), mine.leftOut, mine.rule]).toEqual([["Oat Bar"], 1, undefined]); expect([other.products.length, other.leftOut]).toEqual([2, 0]);
  });
  it("show nothing when what they ask for is itself against them", async () => {
    rules({ u1: PEANUT }); const found = await find({ query: "peanut butter" }, shops(answer([product("Creamy Spread", 300)])));
    expect(found).toMatchObject({ products: [], leftOut: 1 }); expect(found.rule).toMatch(/peanut/i);
  });
  it("show nothing when they cannot be read", async () => {
    rules({ u1: UNAVAILABLE_CONTEXT }); await expect(find({}, shops(answer([product("Oat Bar", 300)])))).rejects.toMatchObject({ status: 503, code: "rules_unavailable" });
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
