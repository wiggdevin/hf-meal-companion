/** The Kroger routes with a pretend Kroger: what is asked, what is left out, and what the sign-in may do. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import type { ShoppingRuleContext } from "@/lib/shopping/rule-marks";
import { jsonReq, PERIOD_ID, ruleCtx } from "./_s3_routes";

const m = vi.hoisted(() => ({ signedIn: true, session: "u1" as string | null, snapshot: null as unknown, context: null as unknown }));
vi.mock("@/lib/server/list-people", () => ({ listRole: async () => ({ host: null, sharedSince: null }) }));
vi.mock("@/lib/server/recipe-access", () => ({ requireRecipeUser: async () => {
  if (!m.signedIn) throw new HttpError(401, "unauthorized", "Sign in."); return { client: {}, userId: "u1" }; } }));
vi.mock("@/lib/shopping/repository", async (orig) => ({ ...(await orig<object>()), getPeriod: async () => m.snapshot }));
vi.mock("@/lib/server/shopping-rule-marks", () => ({ loadShoppingRuleContext: async () => m.context }));
vi.mock("@/lib/supabase/server", async (orig) => ({ ...(await orig<object>()),
  createRequestClient: () => ({ auth: { getClaims: async () => ({ data: m.session ? { claims: { sub: m.session } } : null, error: null }) } }) }));
import { POST as BASKET } from "@/app/api/shopping/kroger/basket/route";
import { GET as CALLBACK } from "@/app/api/shopping/kroger/callback/route";
import { POST as START } from "@/app/api/shopping/kroger/start/route";
import { forgetAppToken, krogerConfig } from "@/lib/server/kroger";
import { openCart, rememberFor, sealCart } from "@/lib/server/kroger-state";
import { productJudge } from "@/lib/server/kroger-basket";
import { resetRateLimits } from "@/lib/server/ratelimit";

/** Grams, from the app's food table. */
const CUP_OF_KALE = 21;
const SECRET = "test-secret", SPOT = { lat: 39.7401, lon: -104.985 }, AT = { periodId: PERIOD_ID, ...SPOT };
const line = (name: string, over: object = {}) => ({ id: name, periodId: PERIOD_ID, name, origin: "manual", identity: null, category: "manual", needGrams: null,
  confirmedStockGrams: null, buyGrams: null, packageGrams: null, sources: [], pinned: false, checked: false, note: null, revision: 1, storePlaceId: null, ...over });
const list = (lines: object[], over: object = {}) => ({ period: { id: PERIOD_ID, startDate: "2026-12-21", endDate: "2026-12-27", timezone: "UTC" },
  lines, purchaseWindows: [], readComplete: true, ...over });
const product = (upc: string, description: string, regular: number, over: object = {}) =>
  ({ upc, description, brand: "Kroger", categories: ["Produce"], items: [{ size: "1 lb", price: { regular, promo: 0 }, inventory: { stockLevel: "HIGH" } }], ...over });
type Call = { path: string; method: string; body: string | null; auth: string | null };
/** The shelf by search word. */
let shelf: Record<string, object[]> = {}, stores: object[] = [], calls: Call[] = [];
let answer: (path: string) => Response | null = () => null;
const kroger = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(String(input)); expect(url.origin).toBe("https://api.kroger.com");
  const path = url.pathname.replace("/v1", "");
  calls = [...calls, { path: path + url.search, method: init.method ?? "GET", body: (init.body as string | undefined) ?? null, auth: new Headers(init.headers).get("authorization") }];
  const own = answer(path); if (own) return own;
  if (path === "/connect/oauth2/token") return Response.json({ access_token: String(init.body).includes("client_credentials") ? "app-token" : "person-token", expires_in: 1800 });
  if (path === "/locations") return Response.json({ data: stores });
  if (path === "/products") return Response.json({ data: shelf[url.searchParams.get("filter.term") ?? ""] ?? [] });
  if (path === "/cart/add") return new Response(null, { status: 204 });
  throw new Error(`not expected: ${path}`);
});
const ask = async (body: unknown = AT) => { const res = await BASKET(jsonReq(body)); return [res.status, await res.json()] as const; };
const asked = (path: string) => calls.filter((c) => c.path.startsWith(path));
const context = (over: Parameters<typeof ruleCtx>[0] = {}, more: Parameters<typeof ruleCtx>[1] = {}): ShoppingRuleContext => ruleCtx(over, more);

beforeEach(() => {
  vi.unstubAllEnvs(); vi.stubEnv("KROGER_CLIENT_ID", "app"); vi.stubEnv("KROGER_CLIENT_SECRET", SECRET);
  vi.stubEnv("KROGER_REDIRECT_URI", "https://app.test/api/shopping/kroger/callback");
  vi.stubGlobal("fetch", kroger); vi.spyOn(console, "warn").mockImplementation(() => undefined); forgetAppToken(); resetRateLimits();
  calls = []; answer = () => null; m.signedIn = true; m.session = "u1"; m.context = context();
  stores = [{ locationId: "far", geolocation: { latitude: 39.75, longitude: -104.985 } }, { locationId: "near", geolocation: { latitude: 39.7403, longitude: -104.985 } }];
  shelf = { kale: [product("0000000000011", "Kale Bunch", 2)], bananas: [product("0000000000022", "Fresh Banana", 0.5)] };
  m.snapshot = list([line("Kale"), line("Bananas"), line("Dragon fruit"), line("Milk", { checked: true })]);
});

describe("the basket", () => {
  it("finds the open foods at the store on that spot, and says what is not there", async () => {
    expect(await ask()).toEqual([200, { leftOut: [], missing: ["Dragon fruit"], notAsked: [], items: [
      { food: "Kale", upc: "0000000000011", product: "Kale Bunch", size: "1 lb", regular: 2, sale: null, quantity: 1, guess: false, check: false },
      { food: "Bananas", upc: "0000000000022", product: "Fresh Banana", size: "1 lb", regular: 0.5, sale: null, quantity: 1, guess: false, check: false }] }]);
    expect(asked("/products").map((c) => new URLSearchParams(c.path.split("?")[1]).get("filter.locationId"))).toEqual(["near", "near", "near"]);
    expect(calls.some((c) => /milk/i.test(c.path))).toBe(false);
    await ask(); expect(asked("/connect")).toHaveLength(1);
  });
  it("buys enough for amounts in cups, and nothing of what the kitchen holds", async () => {
    m.snapshot = list([line("Kale", { note: "About 14 cups · 7 meals" }), line("Bananas", { needGrams: 500, confirmedStockGrams: 600, buyGrams: 0 })]); shelf.kale = [product("0000000000011", "Kale", 2, { items: [{ size: "4 oz", price: { regular: 2, promo: 0 }, inventory: { stockLevel: "HIGH" } }] })];
    const [, body] = await ask(); expect(body).toMatchObject({ missing: [], items: [{ food: "Kale", quantity: Math.ceil(14 * CUP_OF_KALE / 113.4 - 0.05), guess: false }] }); expect(body.items).toHaveLength(1);
    expect(calls.some((c) => /banana/i.test(c.path))).toBe(false);
  });
  it("reads an amount that stands in the food's name, and shows the name as the person wrote it", async () => {
    m.snapshot = list([line("2 lbs kale"), line("6 bananas")]); const [, body] = await ask();
    expect(body.items.map((i: { food: string; quantity: number; guess: boolean }) => [i.food, i.quantity])).toEqual([["2 lbs kale", 2], ["6 bananas", 2]]);
    expect(calls.filter((c) => c.path.includes("/products")).map((c) => new URLSearchParams(c.path.split("?")[1]).get("filter.term"))).toEqual(["Kale", "Bananas"].map((t) => t.toLowerCase()));
  });
  it("is off without its keys, and never asks Kroger then", async () => {
    vi.stubEnv("KROGER_CLIENT_SECRET", ""); const [status, body] = await ask();
    expect([status, body.error, krogerConfig(), calls]).toEqual([404, "kroger_off", null, []]);
  });
  it("needs a signed-in person, a whole list and readable food rules", async () => {
    m.signedIn = false; expect((await ask())[0]).toBe(401); m.signedIn = true;
    m.snapshot = list([line("Kale")], { readComplete: false }); expect((await ask())[1].error).toBe("shopping_incomplete_read");
    m.snapshot = list([line("Kale")]);
    for (const unread of [{ ...ruleCtx({}), profile: null }, { ...ruleCtx({}), avoid: null }, ruleCtx({}, { evidenceStatus: "unavailable" })]) {
      m.context = unread; const [status, body] = await ask(); expect([status, body.error]).toEqual([503, "rules_unavailable"]);
    }
    expect(calls).toEqual([]);
  });
  it("leaves out what the person avoids, on the list and on the shelf", async () => {
    m.context = context({}, { avoidNames: ["shrimp"] });
    m.snapshot = list([line("Shrimp"), line("Rice")]);
    shelf = { shrimp: [product("0000000000033", "Raw Shrimp", 9)], rice: [product("0000000000044", "White Rice With Shrimp", 1), product("0000000000055", "White Rice", 3)] };
    const [, body] = await ask();
    expect([body.leftOut, body.items.map((i: { product: string }) => i.product), body.missing]).toEqual([["Shrimp"], ["White Rice"], []]);
    expect(calls.some((c) => /shrimp/.test(c.path))).toBe(false);
  });
  it("marks a packaged product for a person with an allergy, and never picks one that names it", async () => {
    m.context = context({ avoid_allergens: ["milk"] }); m.snapshot = list([line("Granola")]);
    shelf = { granola: [product("0000000000066", "Granola Honey Milk", 1), product("0000000000077", "Granola Clusters", 4)] };
    const [, body] = await ask(); expect(body.items.map((i: { product: string; check: boolean }) => [i.product, i.check])).toEqual([["Granola Clusters", true]]);
  });
  it("leaves out an avoided food in every way a label writes it", async () => {
    const read = context({}, { avoidNames: ["peaches", "nuts"] }); m.context = { ...read, avoid: { ...read.avoid!, said: ["Peaches", "Nuts, almonds"] } };
    m.snapshot = list([line("Yogurt, Greek"), line("Granola")]);
    shelf = { "greek yogurt": [product("0000000000033", "Chobani Greek Yogurt Peach", 1), product("0000000000034", "Plain Greek Yogurt", 3)], granola: [product("0000000000035", "Kroger Almond Granola", 1)] };
    const [, body] = await ask(); expect([body.items.map((i: { product: string }) => i.product), body.missing, body.leftOut]).toEqual([["Plain Greek Yogurt"], [], ["Granola"]]);
  });
  it("clears a loose food from the produce shelf for a person with an allergy, and nothing in a pack", async () => {
    m.context = context({ avoid_allergens: ["milk"] }); m.snapshot = list([line("Kale"), line("Bananas"), line("Rice")]);
    shelf = { ...shelf, bananas: [product("0000000000022", "Fresh Banana", 0.5, { categories: ["Snacks"] })], rice: [product("0000000000044", "White Rice", 1, { categories: ["Pasta, Sauces, Grain"] })] };
    const [, body] = await ask(); expect(body.items.map((i: { product: string; check: boolean }) => [i.product, i.check])).toEqual([["Kale Bunch", false], ["Fresh Banana", true], ["White Rice", true]]);
  });
  it("lets an allergic person look first at everything that is more than the plain fruit", async () => {
    m.context = context({ avoid_allergens: ["milk"] }); m.snapshot = list([line("Apples"), line("Carrots, with ranch dip"), line("Kale")]);
    shelf = { ...shelf, apples: [product("0000000000045", "Apples (with Caramel Dip)", 1), product("0000000000046", "Gala Apples", 3)], "with ranch dip carrots": [], "ranch dip carrots": [product("0000000000047", "Carrots with Ranch Dip", 2)] };
    const [, body] = await ask(); expect(body.items.map((i: { product: string; check: boolean }) => [i.product, i.check])).toEqual([["Gala Apples", false], ["Carrots with Ranch Dip", true], ["Kale Bunch", false]]);
  });
  it("takes the gluten free one when the shelf has it, and what usually holds gluten only when nothing else is there", async () => {
    const groceries = { categories: ["Pasta, Sauces, Grain"] }; m.context = context({ avoid_allergens: ["gluten"] }); m.snapshot = list([line("Pasta"), line("Soy sauce"), line("Rice cakes")]);
    shelf = { pasta: [product("0000000000081", "Kroger Spaghetti Pasta", 1.25, groceries), product("0000000000082", "Barilla Gluten Free Spaghetti Pasta", 2.99, groceries)],
      "soy sauce": [product("0000000000083", "Kikkoman Soy Sauce", 2, groceries)], "rice cakes": [product("0000000000084", "Quaker Lightly Salted Rice Cakes", 2, groceries)] };
    const seen = async () => { const [, body] = await ask(); return [body.items.map((i: { product: string; check: boolean }) => [i.product, i.check]), body.leftOut, body.missing]; };
    expect(await seen()).toEqual([[["Barilla Gluten Free Spaghetti Pasta", true], ["Kikkoman Soy Sauce", true], ["Quaker Lightly Salted Rice Cakes", true]], [], []]);
    // A flour with a name the app does not know is still flour.
    m.snapshot = list([line("Flour")]); shelf = { flour: [product("0000000000085", "Kroger All Purpose Flour", 2, groceries), product("0000000000086", "Caputo 00 Flour", 6, groceries), product("0000000000087", "King Arthur Gluten Free Measure for Measure Flour", 9, groceries)] };
    expect((await seen())[0]).toEqual([["King Arthur Gluten Free Measure for Measure Flour", true]]);
    // Also when no other flour is there, with a wish that no label has, and with a second allergy.
    const [plain, ...others] = shelf.flour;
    for (const allergens of [["gluten"], ["gluten", "milk"], ["gluten", "eggs"]]) for (const name of ["Flour", "Organic flour"]) for (const flours of [others, [plain, ...others]]) {
      resetRateLimits(); m.context = context({ avoid_allergens: allergens }); m.snapshot = list([line(name)]); shelf = { flour: flours, "organic flour": flours };
      expect((await seen())[0], `${allergens} ${name} ${flours.length}`).toEqual([["King Arthur Gluten Free Measure for Measure Flour", true]]);
    }
    m.context = { ...context(), evidence: { status: "ready", preferenceFlags: ["low_fodmap"], facts: new Map() } }; m.snapshot = list([line("Chili")]);
    shelf = { chili: [product("0000000000088", "Kroger Chili No Beans", 2, groceries), product("0000000000089", "Stagg Classic Chili with Beans", 1.5, groceries), product("0000000000090", "Chunky Chili", 3, groceries)] };
    expect((await seen())[0]).toEqual([["Kroger Chili No Beans", true]]);
    const milk = context({ avoid_allergens: ["gluten"], conditions: [] }, { avoidNames: ["milk"] }); m.context = { ...milk, avoid: { ...milk.avoid!, said: ["Milk, whole"] } }; m.snapshot = list([line("Almond milk")]);
    shelf = { "almond milk": [product("0000000000093", "Unsweetened Almond Milk", 2.5, { categories: ["Dairy"] }), product("0000000000094", "Original Almondmilk", 4, { categories: ["Dairy"] })] };
    expect((await seen())[0]).toEqual([["Unsweetened Almond Milk", true]]);
  });
  it("does not take non-dairy for dairy free on a label: such a creamer can hold casein", async () => {
    const at = { categories: ["Dairy"] }, creamer = async (name: string, ...labels: object[]) => { m.snapshot = list([line(name)]); shelf = { "dairy free creamer": labels }; const [, body] = await ask(); return [body.items.map((i: { product: string }) => i.product), body.notAsked]; };
    const non = product("0000000000091", "Original Non-Dairy Creamer", 2, at), free = product("0000000000092", "Dairy Free Creamer", 5, at);
    expect([await creamer("Dairy free creamer", non, free), await creamer("Non-dairy creamer", non, free), await creamer("Dairy free creamer", non)])
      .toEqual([[["Dairy Free Creamer"], []], [["Dairy Free Creamer"], []], [[], ["Dairy free creamer"]]]);
  });
  it("checks plain fruit and vegetables against the Avoid list too when there is an allergy, and the brand of every product", () => {
    const judged = (avoidNames: string[], over: object, loose: boolean, allergens = ["milk"]) => { const read = context({ avoid_allergens: allergens, conditions: [] }, { avoidNames });
      return productJudge({ ...read, avoid: { ...read.avoid!, said: avoidNames } })("Kale")({ upc: "1", name: "Kale Bunch", brand: null, size: "1 lb", categories: ["Produce"], regular: 1, sale: null, inStock: true, ...over }, loose); };
    expect([judged([], {}, true), judged(["Shrimp"], {}, true), judged(["Lectins"], {}, true), judged(["Leafy greens"], {}, true)]).toEqual(["allowed", "allowed", "unverified", expect.not.stringMatching("allowed")]);
    expect([judged(["Fairlife"], { name: "Ultra Filtered Milk", brand: "Fairlife", categories: ["Dairy"] }, false, []), judged(["Mushrooms"], { name: "Gala Apples", brand: "Mushroom Farms" }, true)]).toEqual(["blocked", "blocked"]);
  });
  it("weighs dry beans dry when two lines end at one bag", async () => {
    m.snapshot = list([line("Lentils", { note: "About 2 lb cooked · 5 meals" }), line("Lentils, cooked", { note: "About 2 lb cooked · 5 meals" })]);
    shelf = { lentils: [product("0000000000048", "Kroger Dry Lentils", 2, { categories: ["Pasta, Sauces, Grain"] })] };
    const [, body] = await ask(); expect(body.items.map((i: { quantity: number; guess: boolean }) => [i.quantity, i.guess])).toEqual([[2, false]]);
  });
  it("puts one product in the cart once, with enough of it for both foods", async () => {
    m.snapshot = list([line("Kale", { needGrams: 907, buyGrams: 907 }), line("Kale, raw", { needGrams: 907, buyGrams: 907 })]);
    const [, body] = await ask(); expect([body.items.map((i: { food: string; quantity: number; guess: boolean }) => [i.food, i.quantity, i.guess]), body.missing]).toEqual([[["Kale + Kale, raw", 4, false]], []]);
  });
  it("adds up two lines that count the same food in two ways", async () => {
    const bananas = (lines: object[]) => { m.snapshot = list(lines); return ask().then(([, body]) => body.items.map((i: { quantity: number; guess: boolean }) => [i.quantity, i.guess])); };
    shelf.banana = shelf.bananas; expect(await bananas([line("6 bananas")])).toEqual([[2, true]]); expect(await bananas([line("6 bananas"), line("Banana", { note: "About 7 · 7 meals" })])).toEqual([[4, true]]);
    shelf["pasta"] = [product("0000000000049", "Penne Pasta", 1, { categories: ["Pasta, Sauces, Grain"] })];
    expect(await bananas([line("2 boxes pasta"), line("Pasta", { needGrams: 900, buyGrams: 900 })])).toEqual([[4, true]]);
  });
  it("leaves to the person what only the person can read, and asks Kroger nothing about it", async () => {
    m.snapshot = list([line("Granola (nut allergy)"), line("Paper towels"), line("Kale", { note: "not the curly one" }), line("Oreos"), line("Potatoes"), line("Dragon fruit")]);
    shelf = { ...shelf, oreos: [product("0000000000061", "Oreo Chocolate Sandwich Cookies", 4)], potatoes: [product("0000000000062", "Potato Chips", 4)] };
    const [, body] = await ask(); expect([body.items, body.notAsked, body.missing]).toEqual([[], ["Granola (nut allergy)", "Paper towels", "Kale", "Oreos"], ["Potatoes", "Dragon fruit"]]);
    expect(asked("/products").map((c) => new URLSearchParams(c.path.split("?")[1]).get("filter.term"))).toEqual(["oreos", "potatoes", "dragon fruit"]);
  });
  it("asks Kroger nothing about the person, and does not look for alcohol or medicines", async () => {
    const terms = () => asked("/products").map((c) => new URLSearchParams(c.path.split("?")[1]).get("filter.term"));
    const kept = ["Vitamins, I have kidney disease", "Milk, call +31 6 1234 5678", "Cookies sam@mail.example", "Coffee 12 Main Street", "Red wine", "Laxative tea"];
    m.snapshot = list([...kept.map((name) => line(name)), line("Milk", { note: "deliver to 12 Main Street" }), line("Eggs", { note: "I need this for my kidney" })]);
    expect([(await ask())[1], calls]).toEqual([{ items: [], missing: [], notAsked: [...kept, "Milk", "Eggs"], leftOut: [] }, []]);
    m.snapshot = list([line("Milk", { note: "lactose free, for Anna" }), line("Oats for my coffee"), line("Silk almond milk")]);
    await ask(); expect(terms().join(" | ")).not.toMatch(/anna|coffee|\bmy\b/); expect(terms()).toEqual(expect.arrayContaining(["lactose free milk", "oats", "silk almond milk"]));
  });
  it("does not block every fish for one fish, and lets the person look when only they can tell", async () => {
    const read = context({ conditions: [] }, { avoidNames: ["fish", "olives"] }); m.context = { ...read, avoid: { ...read.avoid!, said: ["Fish, cod, Atlantic, cooked, dry heat", "Olives, black"] } };
    m.snapshot = list([line("Salmon"), line("Cod fillet"), line("Olive oil"), line("Whole wheat bread")]); const as = (upc: string, name: string, category: string) => product(upc, name, 4, { categories: [category] });
    shelf = { salmon: [as("0000000000071", "Atlantic Salmon Fillet", "Meat & Seafood")], "cod fillet": [as("0000000000072", "Cod Fillets", "Meat & Seafood")], "olive oil": [as("0000000000073", "Extra Virgin Olive Oil", "Baking Goods")], "whole wheat bread": [as("0000000000074", "100% Whole Wheat Bread", "Bakery")] };
    const [, body] = await ask(); expect([body.items.map((i: { product: string; check: boolean }) => [i.product, i.check]), body.leftOut, body.missing])
      .toEqual([[["Atlantic Salmon Fillet", false], ["Extra Virgin Olive Oil", true], ["100% Whole Wheat Bread", false]], ["Cod fillet"], []]);
  });
  it("never says that there is no match for a food it did not look for", async () => {
    m.snapshot = list([line("V8"), ...Array.from({ length: 52 }, (_, i) => line("Kale", { id: `k${i}` })), line("Bananas")]);
    const [, body] = await ask(); expect([body.missing, body.notAsked, asked("/products").length]).toEqual([[], ["V8", "Kale", "Kale", "Bananas"], 50]);
    calls = []; m.context = context({}, { avoidNames: ["kale"] }); m.snapshot = list([line("Kale")]);
    expect([(await ask())[1], calls]).toEqual([{ items: [], missing: [], notAsked: [], leftOut: ["Kale"] }, []]);
  });
  it("tries the plain name when the whole one finds nothing, and flags an amount it cannot compare", async () => {
    m.snapshot = list([line("Milk, whole", { note: "About 3 cups · 2 meals" })]); shelf = { milk: [product("0000000000088", "Kroger Vitamin D Whole Milk", 3, { categories: ["Dairy"] })] };
    const [, body] = await ask(); expect(body.items.map((i: { product: string; guess: boolean }) => [i.product, i.guess])).toEqual([["Kroger Vitamin D Whole Milk", true]]);
    expect(asked("/products").map((c) => new URLSearchParams(c.path.split("?")[1]).get("filter.term"))).toEqual(["whole milk", "milk"]);
  });
  it("gets a new token after Kroger refused one, and lets no one person use up the day", async () => {
    answer = (path) => (path === "/products" ? new Response(null, { status: 401 }) : null); expect((await ask())[0]).toBe(503);
    answer = () => null; expect((await ask())[0]).toBe(200); expect(asked("/connect")).toHaveLength(2);
    vi.useFakeTimers({ toFake: ["Date"] }); let seen: number[] = [];
    for (let i = 0; i < 20; i++) { vi.setSystemTime(Date.now() + 11 * 60_000); seen = [...seen, (await ask())[0]]; }
    vi.useRealTimers(); expect([seen.slice(0, 18).every((s) => s === 200), seen.slice(18)]).toEqual([true, [429, 429]]);
  });
  it("says when Kroger has no store there, and when it does not answer", async () => {
    stores = [stores[0]]; expect((await ask())[1].error).toBe("kroger_no_store");
    stores = [{ locationId: "near", geolocation: { latitude: SPOT.lat, longitude: SPOT.lon } }];
    answer = (path) => (path === "/products" ? new Response("secret detail", { status: 500 }) : null);
    const [status, body] = await ask(); expect([status, body.error, JSON.stringify(body)]).toEqual([503, "kroger_unavailable", expect.not.stringContaining("secret")]);
  });
  it("asks once more when one search is lost, and never calls that food missing", async () => {
    let lost = 0; answer = (path) => (path === "/products" && lost++ === 0 ? new Response(null, { status: 502 }) : null);
    const [status, body] = await ask(); expect([status, body.items.length, body.missing]).toEqual([200, 2, ["Dragon fruit"]]);
  });
  it("buys this week's part of a monthly list", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-09T12:00:00Z"), toFake: ["Date"] });
    const week = (id: string, from: string, to: string, checked = false) => ({ id, periodId: PERIOD_ID, lineId: "Kale", windowStartDate: from, windowEndDate: to,
      needGrams: 900, confirmedStockGrams: 0, buyGrams: 900, checked, revision: 1 });
    m.snapshot = list([line("Kale", { origin: "plan", needGrams: 4000, buyGrams: 4000 })], { period: { id: PERIOD_ID, startDate: "2026-12-01", endDate: "2026-12-31", timezone: "UTC" },
      purchaseWindows: [week("a", "2026-12-01", "2026-12-07", true), week("b", "2026-12-08", "2026-12-14")] });
    const [, body] = await ask(); vi.useRealTimers(); expect(body.items.map((i: { quantity: number }) => i.quantity)).toEqual([2]);
  });
});

describe("the sign-in", () => {
  const items = [{ upc: "0000000000011", quantity: 2 }];
  const begin = async () => {
    const res = await START(jsonReq({ items }, "POST", "https://app.test/api/shopping/kroger/start")), url = new URL((await res.json()).url);
    const setCookie = res.headers.get("set-cookie")!;
    return { url, state: url.searchParams.get("state")!, setCookie, cookie: setCookie.split(";")[0] };
  };
  const back = async (query: string, cookie = "") => {
    const res = await CALLBACK(new Request(`https://app.test/api/shopping/kroger/callback?${query}`, { headers: { cookie, "x-real-ip": "203.0.113.9" } }));
    return { status: res.status, to: res.headers.get("location"), cookie: res.headers.get("set-cookie") };
  };
  it("asks Kroger only for the right to add to a cart, and keeps the list in a sealed cookie", async () => {
    const { url, setCookie } = await begin();
    expect([url.origin + url.pathname, url.searchParams.get("scope"), url.searchParams.get("redirect_uri")])
      .toEqual(["https://api.kroger.com/v1/connect/oauth2/authorize", "cart.basic:write", "https://app.test/api/shopping/kroger/callback"]);
    expect(setCookie).toMatch(/HttpOnly; SameSite=Lax; Secure$/); expect(setCookie, "gone when the browser closes").not.toMatch(/max-age|expires/i); expect(setCookie + String(url)).not.toMatch(/0000000000011|test-secret/); expect(calls).toEqual([]);
  });
  it("adds the products once, with the person's own token, and says how many", async () => {
    const { state, cookie } = await begin();
    expect(await back(`code=abc&state=${state}`, cookie)).toEqual({ status: 303, to: "https://app.test/shop?kroger=added&count=1", cookie: expect.stringContaining("Max-Age=0") });
    expect(asked("/cart/add")).toEqual([{ path: "/cart/add", method: "PUT", body: JSON.stringify({ items }), auth: "Bearer person-token" }]);
  });
  it("adds nothing for another browser, a changed state, an old cookie or a refused sign-in", async () => {
    const { state, cookie } = await begin();
    expect((await back(`code=abc&state=${state}`)).to).toContain("kroger=expired");
    expect((await back(`code=abc&state=${"x".repeat(32)}`, cookie)).to).toContain("kroger=expired");
    expect((await back(`code=abc&state=${state}`, `${cookie.slice(0, -6)}AAAAAA`)).to).toContain("kroger=expired");
    expect((await back(`error=access_denied&state=${state}`, cookie)).to).toContain("kroger=denied");
    m.session = "u2"; expect((await back(`code=abc&state=${state}`, cookie)).to).toContain("kroger=expired");
    m.session = null; expect((await back(`code=abc&state=${state}`, cookie)).to).toContain("kroger=expired");
    expect(calls).toEqual([]);
    const sealed = sealCart("u1", items, SECRET, 1_000);
    expect([openCart(sealed.value, sealed.state, SECRET, 2_000), openCart(sealed.value, sealed.state, SECRET, 1_000 + 600_000),
      openCart(sealed.value, sealed.state, "other", 2_000)]).toEqual([{ user: "u1", until: 601_000, items }, null, null]);
  });
  it("sends one cart once, also when a second press at Kroger brings a second code", async () => {
    const { state, cookie } = await begin();
    const ends = await Promise.all(["a", "b"].map((code) => back(`code=${code}&state=${state}`, cookie)));
    expect(ends.map((e) => e.to).sort()).toEqual(["https://app.test/shop?kroger=added&count=1", "https://app.test/shop?kroger=failed"]); expect(asked("/cart/add")).toHaveLength(1);
    // Then nobody can say that nothing was added.
    expect((await back(`error=invalid_request&state=${state}`, cookie)).to).toBe("https://app.test/shop?kroger=failed");
  });
  it("remembers a used sign-in for all of its ten minutes, whatever the hour", () => {
    for (let until = Date.UTC(2026, 11, 26); until < Date.UTC(2028, 11, 26); until += 60_000) { const window = rememberFor(until) * 1000; if (Math.floor(until / window) !== Math.floor((until - 600_000) / window)) throw new Error(new Date(until).toISOString()); }
  });
  it("does not say that foods were added when Kroger did not", async () => {
    const { state, cookie } = await begin(); answer = (path) => (path === "/cart/add" ? new Response(null, { status: 401 }) : null);
    expect((await back(`code=abc&state=${state}`, cookie)).to).toBe("https://app.test/shop?kroger=failed");
  });
  it("takes real product numbers and small amounts only", async () => {
    const send = async (rows: unknown) => (await START(jsonReq({ items: rows }))).status;
    expect([await send([]), await send([{ upc: "../x", quantity: 1 }]), await send([{ upc: "0000000000011", quantity: 99 }]),
      await send(Array.from({ length: 51 }, () => items[0]))]).toEqual([400, 400, 400, 400]);
    m.signedIn = false; expect(await send(items)).toBe(401);
  });
});
