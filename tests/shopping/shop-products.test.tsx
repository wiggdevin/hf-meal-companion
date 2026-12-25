// @vitest-environment jsdom
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ShopProducts from "@/components/shopping/ShopProducts";
import { FRESH_MS, type ProductsBlockV1 } from "@/lib/coach/blocks/products";
import { AccountChanged, accountHandle, bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { askShops } from "@/lib/shopping/products-client";
import type { ProductAnswer, ProductHit, ProductQuery } from "@/lib/shopping/products";
import { OTHER_USER, USER } from "./_s3_ui";

let n = 0;
const block = (searches: ProductQuery[] = [{ query: "creatine" }], over: Partial<ProductsBlockV1> = {}): ProductsBlockV1 => ({ kind: "products", v: 1, id: `card-${n += 1}`, at: new Date().toISOString(), searches, ...over });
const hit = (title: string, amount = 2999, over: Partial<ProductHit> = {}): ProductHit => ({ id: title, title, kind: null, shop: "Good Shop", host: "good.example", url: `https://good.example/p/${title.replaceAll(" ", "-")}?ref=shopify`, price: { amount, currency: "USD" }, image: "https://cdn.shopify.com/a.jpg", ...over });
const answer = (products: ProductHit[], over: Partial<ProductAnswer> = {}): ProductAnswer => ({ products, leftOut: 0, country: "US", warnings: [], ...over });
type Reply = Response | Error | Promise<Response>;
/** The shops: one answer for each question, in order. */
function shops(...replies: (() => Reply)[]) {
  const asked: ProductQuery[] = [], spy = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    expect(String(url)).toBe("/api/shopping/products"); expect(init?.method).toBe("POST"); asked[asked.length] = JSON.parse(String(init!.body));
    const got = await replies[asked.length - 1]?.(); if (!got) throw new Error("nobody expected this question"); if (got instanceof Error) throw got; return got;
  });
  vi.stubGlobal("fetch", spy); return { asked, spy };
}
const ok = (a: ProductAnswer) => () => Response.json(a), refused = (status: number, message: string) => () => Response.json({ error: "no", message }, { status });
const show = async (b: ProductsBlockV1) => { let view!: ReturnType<typeof render>; await act(async () => { view = render(<ShopProducts block={b} />); }); return view; };
const tap = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole("button", { name })); }); };
const links = () => screen.queryAllByRole("link").map((a) => a.getAttribute("href"));
const inGroup = (name: string) => within(screen.getByRole("region", { name }));

beforeEach(() => { markAccountReady(bindAccount(USER)); });
afterEach(() => { cleanup(); unbindAccount(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("products from shops on the coach's card", () => {
  it("asks nobody by itself when the clock of the phone is behind", async () => {
    const { asked } = shops(ok(answer([hit("Creatine 300 g")])));
    await show(block([{ query: "creatine" }], { at: new Date(Date.now() + FRESH_MS + 60_000).toISOString() })); expect(asked).toEqual([]);
    await tap("See what shops have now"); expect(asked).toHaveLength(1);
  });
  it("says that it failed when the answer has another shape", async () => {
    for (const bad of [{ products: [{ id: "x" }], leftOut: 0, country: null, warnings: [] }, { products: [], leftOut: 0, country: null }, { products: [{ ...hit("A"), price: "5" }], leftOut: 0, country: null, warnings: [] }, { products: [null], warnings: [] }]) { shops(() => Response.json(bad)); await expect(askShops(accountHandle(), { query: "creatine" })).rejects.toThrow("Shops cannot be searched right now"); }
  });
  it("shows the price of now, the shop and where the link goes, and opens the page as the shop gave it", async () => {
    const { asked } = shops(ok(answer([hit("Creatine 300 g"), hit("Creatine 500 g", 3000, { price: { amount: 3000, currency: "JPY" }, shop: "", host: "www2.shop.example", image: null })])));
    await show(block([{ query: "creatine", max: { amount: 30, currency: "USD" }, sort: "price" }]));
    expect(asked).toEqual([{ query: "creatine", max: { amount: 30, currency: "USD" }, sort: "price" }]);
    const first = screen.getByRole("link", { name: /Creatine 300 g/ }); expect(first.getAttribute("href")).toBe("https://good.example/p/Creatine-300-g?ref=shopify");
    expect(first.getAttribute("target")).toBe("_blank"); expect(first.getAttribute("rel")).toBe("noopener noreferrer"); expect(first.textContent).toContain("$29.99"); expect(first.textContent).toContain("good.example, Good Shop"); expect(first.className).toContain("min-h-11");
    expect(screen.getByRole("link", { name: /Creatine 500 g/ }).textContent).toContain("¥3,000"); expect(first.textContent).not.toContain("null");
    expect(screen.getByText(/up to \$30\.00, cheapest first/)).toBeTruthy(); expect(screen.getByText(/You buy and pay at the shop/)).toBeTruthy(); expect(screen.queryByText(/country is not set/)).toBeNull();
  });
  it("shows the flavour or size that the link opens, and prices as the shops count them", async () => {
    shops(ok(answer([hit("Whey", 4999, { kind: "Vanilla / 1 kg" }), hit("Fehérje", 1299000, { price: { amount: 1299000, currency: "HUF" } }), hit("Salt", 1250, { price: { amount: 1250, currency: "KWD" } })]))); await show(block([{ query: "whey", max: { amount: 20000, currency: "HUF" } }]));
    const text = (name: RegExp) => screen.getByRole("link", { name }).textContent!.replace(/\s/g, " ");
    expect(text(/Whey/)).toContain("$49.99, Vanilla / 1 kg"); expect(text(/Fehérje/)).toContain("HUF 12,990.00"); expect(text(/Salt/)).toContain("KWD 1.250"); expect(screen.getByText(/up to HUF\s20,000\.00/)).toBeTruthy();
  });
  it("sends the shop nothing about this page, and hides a picture that does not load", async () => {
    shops(ok(answer([hit("Creatine")]))); const { container } = await show(block());
    const img = container.querySelector("img")!; expect([img.getAttribute("referrerpolicy"), img.getAttribute("alt"), img.getAttribute("loading")]).toEqual(["no-referrer", "", "lazy"]);
    fireEvent.error(img); expect(container.querySelector("img")).toBeNull(); expect(screen.queryByRole("button")).toBeNull(); expect(screen.queryByText(/left out/)).toBeNull(); expect(screen.getByRole("link", { name: /Creatine/ })).toBeTruthy();
  });
  it("shows three, and the rest after a tap", async () => {
    shops(ok(answer(["A1", "A2", "A3", "A4", "A5"].map((t) => hit(t))))); await show(block());
    expect(links()).toHaveLength(3); await tap("Show 2 more"); expect(links()).toHaveLength(5); expect(screen.queryByRole("button", { name: /more/ })).toBeNull();
  });
  it("asks for one product after the other, and one that fails does not stop the next", async () => {
    let first!: (r: Response) => void;
    const { asked } = shops(() => new Promise<Response>((done) => { first = done; }), refused(503, "Shops cannot be searched right now. Try again in a moment."), ok(answer([hit("Oats")])), ok(answer([hit("Whey")])));
    await show(block([{ query: "creatine" }, { query: "whey" }, { query: "oats" }]));
    expect(asked).toHaveLength(1); expect(screen.getAllByText("Looking in shops…")).toHaveLength(3);
    await act(async () => { first(Response.json(answer([hit("Creatine")]))); });
    expect(asked.map((q) => q.query)).toEqual(["creatine", "whey", "oats"]); expect(inGroup("creatine").getByRole("link", { name: /Creatine/ })).toBeTruthy(); expect(inGroup("oats").getByRole("link", { name: /Oats/ })).toBeTruthy();
    expect(inGroup("whey").getByText("Shops cannot be searched right now. Try again in a moment.")).toBeTruthy();
    await tap("Try again"); expect(asked.map((q) => q.query)).toEqual(["creatine", "whey", "oats", "whey"]); expect(inGroup("whey").getByRole("link", { name: /Whey/ })).toBeTruthy(); expect(inGroup("creatine").getByRole("link", { name: /Creatine/ })).toBeTruthy();
  });
  it("says why there is nothing", async () => {
    shops(ok(answer([], { rule: "Contains peanut", country: null })), ok(answer([], { leftOut: 3 })), ok(answer([])), () => new TypeError("offline"));
    await show(block([{ query: "peanut bar" }, { query: "protein bar" }, { query: "zzyx", max: { amount: 5, currency: "USD" } }, { query: "salt" }]));
    expect(inGroup("peanut bar").getByText("Not looked for. Contains peanut")).toBeTruthy(); expect(screen.queryByText(/left out|country is not set/)).toBeNull(); expect(inGroup("peanut bar").queryByText(/No shop has this/)).toBeNull(); expect(inGroup("protein bar").getByText("Nothing here fits your food rules.")).toBeTruthy(); expect(inGroup("zzyx").getByText("No shop has this now. Try other words, or a higher price.")).toBeTruthy();
    expect(inGroup("salt").getByText("Shops cannot be searched right now. Check your connection and try again.")).toBeTruthy(); expect(screen.queryByText(/You buy and pay at the shop/)).toBeNull();
    cleanup(); vi.unstubAllGlobals(); shops(() => Response.json({})); await show(block()); expect(screen.getByText(/Shops cannot be searched right now/)).toBeTruthy();
    cleanup(); vi.unstubAllGlobals(); const warned = "2 not shown: the price is in EUR, so your limit in USD says nothing about it."; shops(ok(answer([], { warnings: [warned] })), refused(422, "The app does not look for medicines, weight-loss pills, alcohol or tobacco."));
    await show(block()); expect(screen.getByText("Nothing to show.")).toBeTruthy(); expect(screen.getByText(warned)).toBeTruthy(); expect(screen.queryByText(/No shop has this/)).toBeNull();
    cleanup(); await show(block([{ query: "ozempic" }])); expect(screen.getByText(/does not look for medicines/)).toBeTruthy();
  });
  it("says to somebody with an allergy what the shops do not say, and how to look for one that does", async () => {
    const some = (count: number, ...foods: string[]) => ({ unsaid: { count, foods } });
    shops(ok(answer([], some(9, "gluten"))), ok(answer([], { ...some(3, "milk", "egg"), leftOut: 2 })), ok(answer([], some(1, "nuts"))), ok(answer([hit("Rice")], some(1, "gluten"))));
    await show(block([{ query: "bread" }, { query: "pizza" }, { query: "nut free bar" }, { query: "rice" }]));
    expect(inGroup("bread").getByText("No product here says in its name that it is free of gluten. Try “gluten free bread”.")).toBeTruthy(); expect(inGroup("pizza").getByText("No product here says in its name that it is free of milk or egg.")).toBeTruthy(); expect(inGroup("pizza").getByText("2 left out: against your food rules.")).toBeTruthy();
    expect(inGroup("nut free bar").getByText("No product here says in its name that it is free of nuts.")).toBeTruthy(); expect(inGroup("rice").getByText("1 not shown: its name does not say “free of gluten”.")).toBeTruthy(); expect(screen.queryByText(/No shop has this|Nothing here fits/)).toBeNull();
    cleanup(); vi.unstubAllGlobals(); shops(ok(answer([hit("Rice")], some(4, "gluten", "milk", "egg"))), ok(answer([], { unsaid: { count: 2 } } as never)), ok(answer([hit("Oats")])));
    await show(block([{ query: "rice" }, { query: "salt" }, { query: "oats" }])); expect(inGroup("rice").getByText("4 not shown: their names do not say “free of gluten, milk, or egg”.")).toBeTruthy(); expect(inGroup("salt").getByText(/No shop has this now/)).toBeTruthy(); expect(inGroup("oats").queryByText(/not shown/)).toBeNull();
  });
  it("says what it left out, what the shops warn of, and that no country is set", async () => {
    shops(ok(answer([hit("Bar")], { leftOut: 2, country: null, warnings: ["Contains caffeine."] }))); await show(block());
    expect(screen.getByText("2 left out: against your food rules.")).toBeTruthy(); expect(screen.getByText("Contains caffeine.")).toBeTruthy(); expect(screen.getByRole("link", { name: "Set your country" }).getAttribute("href")).toBe("/settings");
  });
});

describe("a card from an old chat", () => {
  it("asks the shops only after a tap", async () => {
    const { asked } = shops(ok(answer([hit("Creatine")])), ok(answer([hit("Whey")])));
    await show(block([{ query: "creatine" }, { query: "whey" }], { at: new Date(Date.now() - FRESH_MS - 1000).toISOString() }));
    expect(asked).toHaveLength(0); expect(screen.getByText("creatine, whey")).toBeTruthy();
    await tap("See what shops have now"); expect(asked).toHaveLength(2); expect(links()).toHaveLength(2);
  });
  it("does not ask again when the chat is opened again", async () => {
    const { asked } = shops(ok(answer([hit("Creatine")])), ok(answer([hit("Creatine new")]))), card = block();
    await show(card); expect(asked).toHaveLength(1); cleanup(); await show(card); expect(asked).toHaveLength(1);
    await tap("See what shops have now"); expect(screen.getByRole("link", { name: /Creatine new/ })).toBeTruthy();
  });
  it("asks once, also when React mounts the card twice", async () => {
    const { asked } = shops(ok(answer([hit("Creatine")])));
    await act(async () => { render(<StrictMode><ShopProducts block={block()} /></StrictMode>); }); expect(asked).toHaveLength(1); expect(links()).toHaveLength(1);
  });
  it("stops with the next product when the chat is closed", async () => {
    let first!: (r: Response) => void;
    const { asked } = shops(() => new Promise<Response>((done) => { first = done; }), ok(answer([])));
    const view = await show(block([{ query: "creatine" }, { query: "whey" }])); view.unmount(); await act(async () => { first(Response.json(answer([]))); }); expect(asked).toHaveLength(1);
  });
});

describe("another account on the same phone", () => {
  it("never sees or asks what the first one looked for", async () => {
    let first!: (r: Response) => void;
    const { asked } = shops(() => new Promise<Response>((done) => { first = done; }), ok(answer([hit("Second")])), ok(answer([])));
    const card = block([{ query: "creatine" }, { query: "whey" }]); await show(card);
    await act(async () => { unbindAccount(); markAccountReady(bindAccount(OTHER_USER)); first(Response.json(answer([hit("First")]))); });
    expect(links()).toEqual([]); expect(asked).toHaveLength(1); expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    cleanup(); await show(card); expect(asked).toHaveLength(3); expect(links()).toHaveLength(1);
  });
  it("tells who asks that the account changed, and does not call it a failed search", async () => {
    const mine = accountHandle(); shops(); unbindAccount(); markAccountReady(bindAccount(OTHER_USER)); await expect(askShops(mine, { query: "creatine" })).rejects.toBeInstanceOf(AccountChanged);
  });
});
