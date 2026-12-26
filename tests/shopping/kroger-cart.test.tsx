// @vitest-environment jsdom
/** The last step at a Kroger store: what the list costs there, what was picked, and one button to the person's own cart. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WeekFlow, { type WeekFlowProps } from "@/components/shopping/flow/WeekFlow";
import type { CartPort } from "@/components/shopping/flow/useKrogerCart";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { defaultShoppingDraft, type PlaceStore } from "@/lib/shopping/contracts";
import { KROGER_DOWN, readBasket, startCart, TOO_OFTEN, type BasketAnswer } from "@/lib/shopping/kroger/client";
import type { BasketItem } from "@/lib/shopping/kroger/contract";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { noteFoodRulesChanged } from "@/lib/foods/rules-epoch";
import { shopLine } from "./_s2_plan";

const TODAY = "2026-12-14", SIGN_IN = "https://api.kroger.com/v1/connect/oauth2/authorize?state=x";
const storeOf = (name: string, over: Partial<SavedStore> = {}): SavedStore =>
  ({ placeId: "n/2", name, lat: 39.74, lon: -104.98, aisleOrder: null, suggestedOrder: null, suggestedAt: null, rev: 1, ...over });
const item = (food: string, upc: string, regular: number, over: Partial<BasketItem> = {}): BasketItem =>
  ({ food, upc, product: `Kroger ${food}`, size: "1 lb", regular, sale: null, quantity: 1, guess: false, check: false, ...over });
const KALE = item("Kale", "0000000000011", 2.5, { sale: 2 }), EGGS = item("Eggs", "0000000000022", 3.5, { quantity: 2, size: "12 ct" }),
  OATS = item("Oats", "0000000000033", 4, { check: true });
const basket = (items: BasketItem[], over: object = {}): BasketAnswer => ({ status: "ok", basket: { items, missing: [], notAsked: [], leftOut: [], ...over } });
const settle = () => act(async () => { await new Promise((r) => { setTimeout(r, 0); }); });
async function mount(answer: BasketAnswer | Promise<BasketAnswer>, over: Partial<WeekFlowProps> = {}) {
  const port = { read: vi.fn<CartPort["read"]>(async () => answer), start: vi.fn<CartPort["start"]>(async () => SIGN_IN), leave: vi.fn<CartPort["leave"]>() }, onClose = vi.fn();
  const account = bindAccount("u1"), store = over.store === undefined ? storeOf("King Soopers") : over.store;
  const flow = (more: Partial<WeekFlowProps> = {}) => <WeekFlow account={account} country="US" today={TODAY} start="ready" periodId="list-7" draft={defaultShoppingDraft(TODAY, "UTC")}
    lines={[shopLine({ name: "Kale" }), shopLine({ name: "Eggs" }), shopLine({ name: "Oats" })]} stores={[]} kroger cartPort={port}
    onSaved={vi.fn()} onStoreForLines={async () => []} onRecheck={async () => true} onClose={onClose} {...over} {...more} store={store} />, view = render(flow());
  await settle();
  return { ...port, onClose, again: (more: Partial<WeekFlowProps>) => view.rerender(flow(more)) };
}
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const tap = async (name: string | RegExp) => { fireEvent.click(button(name)); await settle(); };
const text = () => screen.getByRole("dialog").textContent ?? "";

beforeEach(() => { window.localStorage.clear(); });
afterEach(() => { cleanup(); unbindAccount(); vi.useRealTimers(); });

describe("a list at a Kroger store", () => {
  it("shows the price of the list, and one button takes the ticked foods to Kroger's sign-in", async () => {
    const m = await mount(basket([KALE, EGGS, OATS], { missing: ["Dragon fruit"], leftOut: ["Satay"] }));
    expect(m.read.mock.calls.map(([, at]) => at)).toEqual([{ periodId: "list-7", lat: 39.74, lon: -104.98 }]);
    expect(screen.getByText("About $9.00")).toBeTruthy(); expect(screen.getByText("About $9.00 for 2 foods at King Soopers.").getAttribute("role")).toBe("status");
    for (const said of ["Check the label of 1 product, then tick it. Kroger does not send us ingredients.", "No match at King Soopers: Dragon fruit.", "Left out because of your food rules: Satay.", "Nothing is ordered before that."])
      expect(text()).toContain(said);
    await tap("Add 2 foods to my cart");
    expect(m.start.mock.calls.map(([, items]) => items)).toEqual([[{ upc: KALE.upc, quantity: 1 }, { upc: EGGS.upc, quantity: 2 }]]);
    expect([m.leave.mock.calls, screen.getAllByRole("dialog").length]).toEqual([[[SIGN_IN]], 1]);
  });
  it("lets the person untick a product, and tick one the app could not check", async () => {
    const m = await mount(basket([KALE, EGGS, OATS])); await tap(/^See what we picked/);
    const box = (name: string) => screen.getByRole("checkbox", { name: new RegExp(`^Kroger ${name}`) });
    expect(["Kale", "Eggs", "Oats"].map((n) => [box(n).getAttribute("aria-label"), box(n).getAttribute("aria-checked")])).toEqual([
      ["Kroger Kale, For Kale · 1 lb · on sale, was $2.50, $2.00", "true"], ["Kroger Eggs, For Eggs · 12 ct · 2 × $3.50, $7.00", "true"],
      ["Kroger Oats, For Oats · 1 lb, $4.00, Check the label", "false"]]);
    fireEvent.click(box("Eggs")); fireEvent.click(box("Oats")); expect(screen.getByText("About $6.00")).toBeTruthy();
    m.start.mockRejectedValueOnce(new Error(KROGER_DOWN)); await tap("Add 2 foods to my cart"); expect(m.start.mock.calls[0][1].map((i) => i.upc)).toEqual([KALE.upc, OATS.upc]);
    for (const n of ["Kale", "Oats"]) fireEvent.click(box(n));
    await tap("Start shopping"); expect(m.onClose).toHaveBeenCalledOnce();
  });
  it("waits for the prices before its button works, and the person can go to the store at any time", async () => {
    let answer: (a: BasketAnswer) => void = () => {}; const m = await mount(new Promise<BasketAnswer>((r) => { answer = r; }));
    expect([button("Add to my cart").disabled, text().includes("Finding your foods at King Soopers…")]).toEqual([true, true]);
    await tap("I'll go to the store"); expect(m.onClose).toHaveBeenCalledOnce();
    await act(async () => { answer(basket([KALE])); }); await settle(); expect(button("Add 1 food to my cart").disabled).toBe(false);
  });
  it("puts the other services away, and keeps them within reach", async () => {
    await mount(basket([KALE])); expect(button(/^Other delivery services/).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("link", { name: "King Soopers" })).toBeNull(); expect(screen.getByRole("link", { name: /Directions to King Soopers/ })).toBeTruthy();
  });
  it("says when Kroger does not answer, and asks again", async () => {
    const m = await mount({ status: "failed", message: KROGER_DOWN }); expect(screen.getByRole("alert").textContent).toContain(KROGER_DOWN);
    expect(button("Start shopping")).toBeTruthy(); m.read.mockResolvedValue(basket([KALE])); await tap("Try again"); expect(button("Add 1 food to my cart")).toBeTruthy();
  });
  it("offers no second try when the person has asked too often", async () => {
    await mount({ status: "failed", message: TOO_OFTEN, wait: true }); expect(screen.getByRole("alert").textContent).toBe(TOO_OFTEN); expect([screen.queryByRole("button", { name: "Try again" }), !!button("Start shopping")]).toEqual([null, true]);
    // With no cart to fill, the store's own site is still a way to get it.
    await tap(/^Other delivery services/); expect(screen.getByRole("link", { name: "King Soopers" }).getAttribute("href")).toBe("https://www.kingsoopers.com/");
  });
  it("says when nothing was found, and when the sign-in did not start", async () => {
    await mount(basket([], { missing: ["Kale", "Eggs", "Oats"] })); expect(text()).toContain("We found no product for these foods at King Soopers."); expect(button("Start shopping")).toBeTruthy(); await tap(/^Other delivery services/); expect(screen.getByRole("link", { name: "King Soopers" })).toBeTruthy(); cleanup();
    const m = await mount(basket([KALE])); m.start.mockRejectedValue(new Error(KROGER_DOWN)); await tap("Add 1 food to my cart");
    expect([screen.getByRole("alert").textContent, m.leave.mock.calls, button("Add 1 food to my cart").disabled]).toEqual([KROGER_DOWN, [], false]);
  });
  it("works again for a person who comes back without signing in", async () => {
    await mount(basket([KALE])); vi.useFakeTimers(); await act(async () => { fireEvent.click(button("Add 1 food to my cart")); }); expect(button(/to my cart/).disabled).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); }); expect(button("Add 1 food to my cart").disabled).toBe(false);
  });
});

describe("a cart that stood open", () => {
  const leaveApp = () => { const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden"); fireEvent(document, new Event("visibilitychange")); state.mockReturnValue("visible"); fireEvent(document, new Event("visibilitychange")); state.mockRestore(); };
  it("is read again at once when a food rule changes, and forgets what was ticked under the old rules", async () => {
    const m = await mount(basket([KALE, OATS])); await tap(/^See what we picked/); fireEvent.click(screen.getByRole("checkbox", { name: /^Kroger Oats/ })); expect(button("Add 2 foods to my cart")).toBeTruthy();
    m.read.mockResolvedValue(basket([{ ...KALE, check: true }, OATS])); await act(async () => { noteFoodRulesChanged(); }); await settle();
    expect([m.read.mock.calls.length, screen.queryByRole("button", { name: /^Add/ }), text().includes("2 foods to check")]).toEqual([2, null, true]);
  });
  it("keeps out what the person took out when a food rule changes", async () => {
    await mount(basket([KALE, EGGS])); await tap(/^See what we picked/); fireEvent.click(screen.getByRole("checkbox", { name: /^Kroger Eggs/ })); expect(button("Add 1 food to my cart")).toBeTruthy();
    await act(async () => { noteFoodRulesChanged(); }); await settle(); expect(button("Add 1 food to my cart")).toBeTruthy();
  });
  it("is sent after a pause only when it is still the same", async () => {
    const m = await mount(basket([KALE, EGGS, OATS])); await tap(/^See what we picked/); fireEvent.click(screen.getByRole("checkbox", { name: /^Kroger Oats/ })); await act(async () => { leaveApp(); }); await settle();
    m.read.mockResolvedValue(basket([KALE, { ...EGGS, upc: "0000000000099" }, OATS])); await tap("Add 3 foods to my cart");
    expect([m.start.mock.calls, screen.getByRole("alert").textContent, screen.getByRole("checkbox", { name: /^Kroger Oats/ }).getAttribute("aria-checked")]).toEqual([[], "Your cart changed. Look at it again.", "true"]);
    await tap("Add 3 foods to my cart"); expect([m.start.mock.calls.map(([, items]) => items.map((i) => i.upc)), m.read.mock.calls.length]).toEqual([[[KALE.upc, "0000000000099", OATS.upc]], 2]);
  });
  it("keeps out what the person took out, also at a new price, and is not sent when any other product changed", async () => {
    const m = await mount(basket([KALE, EGGS])); await tap(/^See what we picked/); fireEvent.click(screen.getByRole("checkbox", { name: /^Kroger Eggs/ })); await act(async () => { leaveApp(); });
    m.read.mockResolvedValue(basket([KALE, { ...EGGS, regular: 9 }])); await tap("Add 1 food to my cart");
    expect([m.start.mock.calls, screen.getByRole("alert").textContent, screen.getByRole("checkbox", { name: /^Kroger Eggs/ }).getAttribute("aria-checked")]).toEqual([[], "Your cart changed. Look at it again.", "false"]);
    await act(async () => { leaveApp(); }); m.read.mockResolvedValue(basket([KALE])); await tap("Add 1 food to my cart"); expect(m.start).not.toHaveBeenCalled(); await tap("Add 1 food to my cart"); expect(m.start).toHaveBeenCalledOnce();
  });
  it("is not sent when it cannot be read again", async () => {
    const m = await mount(basket([KALE])); await act(async () => { leaveApp(); }); m.read.mockResolvedValue({ status: "failed", message: KROGER_DOWN }); await tap("Add 1 food to my cart");
    expect([m.start.mock.calls, screen.getByRole("alert").textContent]).toEqual([[], KROGER_DOWN]);
    m.read.mockResolvedValue(basket([KALE])); await tap("Add 1 food to my cart"); expect(m.start).toHaveBeenCalledOnce();
  });
  it("is read again when the amount of a food changes, and not when only the order does", async () => {
    const kale = shopLine({ name: "Kale" }), eggs = shopLine({ name: "Eggs" }), m = await mount(basket([KALE, EGGS]), { lines: [kale, eggs] }), reads = async (lines: (typeof kale)[]) => { m.again({ lines }); await settle(); return m.read.mock.calls.length; };
    expect([await reads([eggs, kale]), await reads([{ ...eggs, note: "3 dozen" }, kale]), await reads([{ ...eggs, note: "3 dozen", buyGrams: 5000 }, kale]), await reads([kale, { ...eggs, note: "3 dozen", buyGrams: 5000 }])]).toEqual([1, 2, 3, 3]);
  });
  it("is read again when the answer came while the app was away", async () => {
    let answer: (a: BasketAnswer) => void = () => {}; const m = await mount(new Promise<BasketAnswer>((r) => { answer = r; })), state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange")); await act(async () => { answer(basket([KALE])); }); await settle(); state.mockRestore();
    m.read.mockResolvedValue(basket([KALE])); await tap("Add 1 food to my cart"); expect([m.read.mock.calls.length, m.start.mock.calls.length]).toEqual([2, 1]);
  });
  it("is read again after ten minutes", async () => {
    const m = await mount(basket([KALE])), now = Date.now(); vi.spyOn(Date, "now").mockReturnValue(now + 11 * 60_000); await tap("Add 1 food to my cart"); vi.restoreAllMocks();
    expect([m.read.mock.calls.length, m.start.mock.calls.length]).toEqual([2, 1]);
  });
});

describe("what the person must look at", () => {
  it("opens the picks when none is ticked, and names no price of nothing", async () => {
    await mount(basket([{ ...KALE, check: true }, OATS])); expect(text()).toContain("2 foods to check at King Soopers"); expect([text().includes("Pick what goes in your cart"), text().includes("$0.00"), button(/^See what we picked/).getAttribute("aria-expanded")]).toEqual([true, false, "true"]);
    fireEvent.click(screen.getByRole("checkbox", { name: /^Kroger Oats/ })); expect([screen.getByText("About $4.00"), button("Add 1 food to my cart")]).toBeTruthy();
  });
  it("tells no match, not looked for, left out and an unclear amount apart", async () => {
    await mount(basket([{ ...KALE, guess: true }], { missing: ["Tofu"], notAsked: ["OJ"], leftOut: ["Satay", "Milk"] })); await tap(/^See what we picked/);
    for (const said of ["No match at King Soopers: Tofu.", "Look for these yourself: OJ.", "Left out because of your food rules: Satay, Milk.", "check the amount"]) expect(text()).toContain(said);
    cleanup(); await mount(basket([], { leftOut: ["Satay", "Milk"] })); expect([text().includes("Your food rules leave out every food on this list."), text().includes("We found no product")]).toEqual([true, false]);
  });
  it("starts one sign-in however slow it is, and sends nobody away who chose another store meanwhile", async () => {
    let go: (url: string) => void = () => {}; const m = await mount(basket([KALE])); m.start.mockImplementation(() => new Promise<string>((r) => { go = r; }));
    vi.useFakeTimers(); fireEvent.click(button("Add 1 food to my cart")); await act(async () => { await vi.advanceTimersByTimeAsync(9_000); });
    expect(button(/to my cart/).disabled).toBe(true); vi.useRealTimers(); fireEvent.click(button(/Change store/)); await settle();
    await act(async () => { go(SIGN_IN); }); expect([m.start.mock.calls.length, m.leave.mock.calls]).toEqual([1, []]);
  });
  it("cannot be changed while it is on its way", async () => {
    let go: (url: string) => void = () => {}; const m = await mount(basket([KALE, EGGS])); m.start.mockImplementation(() => new Promise<string>((r) => { go = r; })); await tap(/^See what we picked/); await tap("Add 2 foods to my cart");
    const eggs = screen.getByRole("checkbox", { name: /^Kroger Eggs/ }) as HTMLButtonElement; fireEvent.click(eggs); expect([eggs.disabled, eggs.getAttribute("aria-checked")]).toEqual([true, "true"]);
    await act(async () => { go(SIGN_IN); }); expect(m.leave).toHaveBeenCalledOnce();
  });
  it("starts anew when the list changes, and an answer for the old list sends nobody away", async () => {
    let go: (url: string) => void = () => {}; const m = await mount(basket([KALE, EGGS])); m.start.mockImplementation(() => new Promise<string>((r) => { go = r; })); await tap("Add 2 foods to my cart");
    m.read.mockResolvedValue(basket([KALE])); m.again({ lines: [shopLine({ name: "Kale" })] }); await settle(); await act(async () => { go(SIGN_IN); });
    expect([m.read.mock.calls.length, m.leave.mock.calls, button("Add 1 food to my cart").disabled]).toEqual([2, [], false]);
  });
  it("forgets what was ticked for another list or store, and keeps out what was taken out", async () => {
    const ticked = (food: string) => screen.getByRole("checkbox", { name: new RegExp(`^Kroger ${food}`) }).getAttribute("aria-checked"), m = await mount(basket([KALE, EGGS, OATS])); await tap(/^See what we picked/);
    for (const food of ["Eggs", "Oats"]) fireEvent.click(screen.getByRole("checkbox", { name: new RegExp(`^Kroger ${food}`) })); expect([ticked("Kale"), ticked("Eggs"), ticked("Oats")]).toEqual(["true", "false", "true"]);
    m.again({ lines: [shopLine({ name: "Kale" }), shopLine({ name: "Eggs" }), shopLine({ name: "Oats", note: "2 lb" })] }); await settle();
    if (button(/^See what we picked/).getAttribute("aria-expanded") === "false") await tap(/^See what we picked/); expect([ticked("Kale"), ticked("Eggs"), ticked("Oats")]).toEqual(["true", "false", "false"]);
  });
  it("forgets a problem and a sign-in when the person goes back to the store step and comes again", async () => {
    let go: (url: string) => void = () => {}; const at = { lat: 39.74, lon: -104.98 }, near: PlaceStore = { id: "n/2", name: "King Soopers", ...at, distanceM: 0, full: true }, home = storeOf("King Soopers");
    const m = await mount(basket([KALE]), { stores: [home], places: { geocode: async () => ({ status: "ok", place: { ...at, label: "Denver" } }), stores: async () => ({ status: "ok", stores: [near] }), locate: async () => at } });
    m.start.mockRejectedValueOnce(new Error(KROGER_DOWN)); await tap("Add 1 food to my cart"); expect(text()).toContain(KROGER_DOWN);
    m.start.mockImplementation(() => new Promise<string>((r) => { go = r; })); await tap("Add 1 food to my cart"); await tap(/Change store/); expect(text()).not.toContain(KROGER_DOWN);
    await tap("Shop here"); await act(async () => { go(SIGN_IN); }); expect([m.read.mock.calls.length, m.leave.mock.calls, button("Add 1 food to my cart").disabled]).toEqual([2, [], false]);
  });
});

describe("every other store", () => {
  it("asks Kroger nothing, and shows the services as before", async () => {
    for (const over of [{ store: storeOf("Safeway") }, { store: storeOf("King Soopers", { lat: null, lon: null }) }, { store: null }, { kroger: false }]) {
      const m = await mount(basket([KALE]), over); expect(m.read).not.toHaveBeenCalled();
      expect([button("Start shopping"), screen.getByRole("link", { name: "Instacart" })].length, JSON.stringify(over)).toBe(2); cleanup();
    }
    const none = await mount(basket([KALE]), { lines: [] }); expect([none.read.mock.calls, button("Start shopping")]).toEqual([[], expect.anything()]); cleanup();
    await mount({ status: "none" }); expect([button("Start shopping"), screen.getByRole("link", { name: "King Soopers" }).getAttribute("href")]).toEqual([expect.anything(), "https://www.kingsoopers.com/"]);
  });
});

describe("the phone and the server", () => {
  const at = { periodId: "list-7", lat: 1, lon: 2 }, say = (status: number, body: unknown) => ({ fetchImpl: vi.fn(async () => Response.json(body, { status })) as unknown as typeof fetch });
  it("tells no store, no rules and no answer apart", async () => {
    const account = bindAccount("u1"), read = (status: number, body: unknown) => readBasket(account, at, say(status, body));
    expect([await read(404, { error: "kroger_off" }), await read(404, { error: "kroger_no_store" })]).toEqual([{ status: "none" }, { status: "none" }]);
    expect(await read(503, { error: "rules_unavailable" })).toEqual({ status: "failed", message: "Your food rules could not be read, so nothing was picked." });
    for (const [status, body] of [[503, { error: "kroger_unavailable" }], [200, { items: [{ upc: 1 }], missing: [], notAsked: [], leftOut: 0 }], [200, null]] as const)
      expect(await read(status, body)).toEqual({ status: "failed", message: KROGER_DOWN });
    expect(await read(429, { error: "rate_limited" })).toEqual({ status: "failed", message: TOO_OFTEN, wait: true });
    expect(await read(200, { items: [KALE], missing: ["Tofu"], notAsked: [], leftOut: ["Milk"] })).toEqual(basket([KALE], { missing: ["Tofu"], leftOut: ["Milk"] }));
  });
  it("only ever leaves for Kroger's own address", async () => {
    const account = bindAccount("u1"), items = [{ upc: KALE.upc, quantity: 1 }];
    expect(await startCart(account, items, say(200, { url: SIGN_IN }))).toBe(SIGN_IN);
    for (const url of ["https://api.kroger.com.evil.test/", "http://api.kroger.com/", "javascript:alert(1)", null])
      await expect(startCart(account, items, say(200, { url }))).rejects.toThrow(KROGER_DOWN);
    await expect(startCart(account, items, say(429, { url: SIGN_IN }))).rejects.toThrow(TOO_OFTEN); await expect(startCart(account, items, say(503, { url: SIGN_IN }))).rejects.toThrow(KROGER_DOWN);
  });
});
