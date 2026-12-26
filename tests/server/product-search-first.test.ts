import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { setRateLimitStore } from "@/lib/server/ratelimit";

/** Every test file starts its own process, so the first test here is the first product that a new server reads. Keep it the first. */
vi.mock("server-only", () => ({}));
const late = vi.hoisted(() => ({ times: 0 }));
vi.mock("@/lib/server/time-limit", async (real) => {
  const { timeLimit } = await real<typeof import("@/lib/server/time-limit")>();
  return { timeLimit: (each: number, all: number) => { const run = timeLimit(each, all); return <T>(work: () => T) => late.times-- > 0 ? null : run(work); } };
});
vi.mock("@/lib/server/shopping-rule-marks", () => ({ loadShoppingRuleContext: async () => ({ profile: { ...EMPTY_PROFILE, avoid_allergens: ["gluten", "dairy"], conditions: ["lupin allergy"] }, avoid: { refIds: new Set(), names: new Set(), foodDbIds: new Set() }, evidence: { status: "ready", preferenceFlags: ["halal"], facts: new Map() } }) }));
const { findProducts } = await import("@/lib/server/product-search");

const client = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { country_code: "US" }, error: null }) }) }) }) } as never;
const TEXT = "<p>Gluten free and dairy free. Great on toast, bagels and in smoothies. A swap 1:1 for butter.</p><ul><li>Ingredients: olive oil, sea salt</li></ul>";
const product = (id: string, title: string) => ({ id, title, description: { html: TEXT }, variants: [{ id: `v${id}`, title: "8 oz", options: [{ name: "Size", label: "8 oz" }], price: { amount: 900, currency: "USD" }, availability: { available: true }, url: `https://www.shop.example/products/${id}`, seller: { name: "Corner Shop", domain: "corner.example" } }] });
const search = async () => { const { products, leftOut } = await findProducts(client, "u1", { query: "spread" }, async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { structuredContent: { products: [product("a", "Olive Oil Spread"), product("b", "Whipped Olive Spread")] } } }))); return { titles: products.map(({ title }) => title), leftOut }; };

beforeEach(() => { late.times = 0; setRateLimitStore({ hit: async () => ({ allowed: true, remaining: 1, resetAt: Date.now() + 1000 }) }); });
afterEach(() => { setRateLimitStore(null); });

describe("the first search on a new server", () => {
  it("reads its first product in time: a pattern that is slow to build would leave it out without a word", async () => {
    const start = performance.now();
    expect(await search()).toEqual({ titles: ["Olive Oil Spread", "Whipped Olive Spread"], leftOut: 0 });
    // It took 3 seconds when one pattern held the list of foods three times.
    expect(performance.now() - start).toBeLessThan(2_000);
  });
  it("gives the first product a second try, and a slow text no third", async () => {
    late.times = 1; expect(await search()).toEqual({ titles: ["Olive Oil Spread", "Whipped Olive Spread"], leftOut: 0 });
    late.times = 2; expect(await search()).toEqual({ titles: ["Whipped Olive Spread"], leftOut: 1 });
  });
});
