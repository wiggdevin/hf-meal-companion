// @vitest-environment jsdom
/** What the stores nearby cost, from receipts: said where the person picks a store, and left out where nothing is known. */
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/dynamic", () => ({ default: () => () => null }));
import { useStorePrices } from "@/components/shopping/flow/useStorePrices";
import WeekFlow, { type WeekFlowProps } from "@/components/shopping/flow/WeekFlow";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { AverageAnswer } from "@/lib/shopping/average/client";
import { defaultShoppingDraft, type PlaceStore } from "@/lib/shopping/contracts";
import type { StorePrice, StorePrices } from "@/lib/shopping/receipt/compare";
import { readStorePrices, type StorePricesAsk } from "@/lib/shopping/receipt/prices-client";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { WeekKnown } from "@/lib/shopping/week/load";
import { cheaperStore, forText, isLowest, knownText, leftText, lowestCost, priceText, sourceText } from "@/lib/shopping/week/store-prices";
import { pickTrip } from "@/lib/shopping/week/trip";
import { shopLine } from "./_s2_plan";

const TODAY = "2026-12-31", HERE = { lat: 39.74, lon: -104.98 };
const at = (id: string, name: string, metres: number, full = true): PlaceStore => ({ id, name, lat: HERE.lat + metres / 111_195, lon: HERE.lon, distanceM: metres, full });
const [ALDI, KING, CLUB, SHOP] = [at("n/1", "Aldi", 2400), at("n/2", "King Soopers", 500), at("n/3", "Costco Wholesale", 900), at("n/4", "Corner Deli", 100, false)], ALL = [ALDI, KING, CLUB, SHOP];
const price = (store: string, percent: number, total: number | null = null, over: Partial<StorePrice> = {}): StorePrice => ({ store, percent, total, known: total === null ? 0 : 4, from: "shared", people: 5, month: "2026-11", ...over });
/** What the server says: a total is for some or all foods of the list. */
const says = (stores: StorePrice[], list: StorePrices["list"] = stores.some((s) => s.total !== null) ? { priced: 4, foods: 4 } : null): StorePrices => ({ stores, list });
const by = (...rows: StorePrice[]) => new Map(rows.map((row) => [row.store, row]));
const settle = () => act(async () => { await new Promise((r) => { setTimeout(r, 0); }); });
const ME: SavedStore = { placeId: KING.id, name: KING.name, lat: KING.lat, lon: KING.lon, aisleOrder: null, suggestedOrder: null, suggestedAt: null, rev: 1 };
const AVERAGE: AverageAnswer = { total: 90, priced: 2, foods: 2, unpriced: [], single: [], state: "Colorado", month: "2026-11", produceYear: null, levelYear: 2025, readOn: "2026-12-25" };
async function mount(rows: StorePrice[] | StorePrices | null, over: Partial<WeekFlowProps> = {}) {
  const prices = vi.fn<typeof readStorePrices>(async () => (Array.isArray(rows) ? says(rows) : rows)), onReceipts = vi.fn(), onStoreForLines = vi.fn<WeekFlowProps["onStoreForLines"]>(async () => []);
  render(<WeekFlow account={bindAccount("u1")} country="US" today={TODAY} start="store" periodId="list-7" draft={defaultShoppingDraft(TODAY, "UTC")}
    lines={[shopLine({ name: "Kale" }), shopLine({ name: "Eggs" })]} store={ME} stores={[ME]} average={async () => AVERAGE} prices={prices} onReceipts={onReceipts}
    places={{ geocode: vi.fn(), locate: vi.fn(async () => HERE), stores: vi.fn(async () => ({ status: "ok" as const, stores: ALL })) }}
    onRecheck={async () => true} onSaved={vi.fn()} onStoreForLines={onStoreForLines} onClose={vi.fn()} {...over} />);
  await settle();
  return { prices, onReceipts, onStoreForLines, asked: () => prices.mock.calls.map(([, ask]) => ask) };
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const tap = async (name: string | RegExp) => { fireEvent.click(button(name)); await settle(); };
const main = () => document.querySelector(".week-store")!.textContent;
beforeEach(() => { window.localStorage.clear(); });
afterEach(() => { cleanup(); unbindAccount(); });

describe("the words", () => {
  it("says dollars for a list, and else how far the store is from the average", () => {
    expect([price("Aldi", -12, 71), price("Aldi", -12), price("Aldi", 8), price("Aldi", 0)].map(priceText)).toEqual(["About $71", "About 12% below average", "About 8% above average", "About average prices"]);
  });
  it("names another store only when it is clearly cheaper, and a members-only one only to a member", () => {
    const trip = pickTrip(ALL, new Set([KING.id]))!, none = new Set<string>();
    const found = (rows: StorePrice[], saved = none) => { const best = cheaperStore(trip, by(...rows), saved); return best && [best.store.name, best.less]; };
    expect(found([price("King Soopers", 0, 84), price("Aldi", -15, 71)])).toEqual(["Aldi", "about $13 less"]);
    expect(found([price("King Soopers", 5), price("Aldi", -16)])).toEqual(["Aldi", "about 20% less"]);
    expect(found([price("King Soopers", 0, 84), price("Aldi", -2, 82)])).toBeNull();
    expect(found([price("Aldi", -15, 71)])).toBeNull(); expect(found([price("King Soopers", 0, 84)])).toBeNull();
    const club = [price("King Soopers", 0, 84), price("Costco Wholesale", -30, 59)];
    expect([found(club), found(club, new Set([CLUB.id]))]).toEqual([null, ["Costco Wholesale", "about $25 less"]]);
  });
  it("calls a price the lowest only next to a higher one", () => {
    const low = price("Aldi", -15, 71), high = price("King Soopers", 0, 84);
    expect([lowestCost(ALL, by(low)), lowestCost(ALL, by(low, price("King Soopers", -15, 71))), lowestCost(ALL, by(low, high))]).toEqual([null, null, 71]);
    expect([isLowest(low, 71), isLowest(high, 71), isLowest(null, 71), isLowest(low, null)]).toEqual([true, false, false, false]);
  });
  it("says who paid these prices, and how many foods have a real one", () => {
    const own = price("Aldi", -12, 71, { from: "own", people: null, month: null, known: 1 }), both = price("Aldi", -12, 71, { from: "both", people: 3 });
    expect(sourceText([own])).toBe("These prices are worked out from your own receipts.");
    expect(sourceText([price("Aldi", 0), both])).toBe("These prices are worked out from your own receipts and receipts of people who share theirs, at least 3 for each store, the newest from November 2026 or later.");
    expect(sourceText([price("Aldi", 0)])).toBe("These prices are worked out from receipts of people who share theirs, at least 5 for each store, the newest from November 2026 or later.");
    expect([own, { ...own, known: 2 }, { ...own, known: 4 }, { ...own, known: 0 }, price("Aldi", 0)].map((p) => knownText(p, 4))).toEqual(["1 of the 4 foods in the total has a price from Aldi. The others follow its usual prices.",
      "2 of the 4 foods in the total have prices from Aldi. The others follow its usual prices.", "Each food in the total has a price from Aldi.",
      "None of the foods in the total has a receipt from Aldi yet, so it follows its usual prices.", null]);
  });
  it("says when a total is not for the whole list", () => {
    const [all, one, some] = [{ priced: 4, foods: 4 }, { priced: 3, foods: 4 }, { priced: 2, foods: 4 }];
    expect([all, one, null].map(forText)).toEqual(["for your list", "for 3 of your 4 foods", "for your list"]);
    expect([all, one, some, null].map(leftText)).toEqual([null, "1 food on your list has no published average price, and is in none of these totals.", "2 foods on your list have no published average price, and are in none of these totals.", null]);
  });
});

describe("where the person picks a store", () => {
  it("shows what the list costs at each one, marks the lowest, and moves there with one tap", async () => {
    const { asked, onStoreForLines } = await mount([price("King Soopers", 0, 84), price("Aldi", -15, 71)]);
    expect(asked()).toEqual([{ periodId: "list-7", at: { lat: expect.closeTo(39.74, 1), lon: expect.closeTo(-104.98, 1) }, stores: ["Aldi", "King Soopers", "Costco Wholesale", "Corner Deli"] }]);
    expect(main()).toBe("1King SoopersOne of your stores · 0.3 miAbout $84 for your list");
    await tap(/^Other stores/); expect(button(/^Aldi.*Lowest price/).textContent).toBe("AldiFull grocery store · About $71Lowest price1.5 mi");
    expect(button(/^Corner Deli/).textContent).toBe("Corner DeliSmaller shop0.1 mi");
    await tap(/^Aldi is about \$13 less/);
    expect(main()).toBe("1AldiFull grocery store · 1.5 miAbout $71 for your listLowest price"); expect(asked().length).toBe(1);
    await tap("Where these prices come from"); expect(screen.getByText(/They are estimates before tax, for 2 of the 4 stores here\./)).toBeTruthy();
    expect(onStoreForLines).not.toHaveBeenCalled(); expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });
  it("never calls a total for some of the foods the price of the list", async () => {
    await mount(says([price("King Soopers", 0, 3, { known: 1 })], { priced: 2, foods: 4 }));
    expect(main()).toBe("1King SoopersOne of your stores · 0.3 miAbout $3 for 2 of your 4 foods");
    await tap(/^Other stores/); expect(screen.getByText("Prices for 2 of your 4 foods.")).toBeTruthy();
    await tap("Where these prices come from");
    expect(screen.getByText("1 of the 2 foods in the total has a price from King Soopers. The others follow its usual prices. 2 foods on your list have no published average price, and are in none of these totals.")).toBeTruthy();
  });
  it("compares only the level of the stores while the foods are not on a list, and keeps the person here", async () => {
    const week: WeekKnown = { today: TODAY, eaten: new Set<string>(), sure: true, stamp: () => "read", metric: false, avoid: [], pantry: [], holds: async () => true, propose: async () => null, liked: [{ name: "Avocado", why: "starred", role: null, mark: null }],
      parts: async () => [{ mealKey: "m", name: "Broccoli", qty: 2, unit: "cup", role: null, mark: null }] };
    const { asked } = await mount([price("King Soopers", 4), price("Aldi", -10)], { start: "foods", read: async () => week });
    expect(asked()).toEqual([]); await tap("Next: your store");
    expect(asked().map((ask) => ask.periodId)).toEqual([null]); expect(main()).toContain("About 4% above average");
    await tap("Where these prices come from"); expect(screen.queryByRole("button", { name: "Add a receipt" })).toBeNull();
  });
  it("offers a receipt when there is no price yet, in place of this sheet", async () => {
    const { onReceipts } = await mount([]);
    expect(main()).toBe("1King SoopersOne of your stores · 0.3 mi"); expect(screen.getByText(/No store prices here yet\./)).toBeTruthy();
    await tap("Add a receipt"); expect(onReceipts).toHaveBeenCalledOnce();
  });
  it("says nothing about prices when they did not come: a receipt would not change that", async () => {
    const { asked } = await mount(null);
    expect([asked().length, main(), screen.queryByText(/No store prices here yet/), screen.queryByRole("button", { name: "Add a receipt" })]).toEqual([1, "1King SoopersOne of your stores · 0.3 mi", null, null]);
  });
  it("goes by the place when the settings name no country", async () => {
    const near = (at: { lat: number; lon: number }): Partial<WeekFlowProps> => ({ country: null, store: null, stores: [],
      places: { geocode: vi.fn(), locate: vi.fn(async () => at), stores: vi.fn(async () => ({ status: "ok" as const, stores: ALL })) } });
    const { asked } = await mount([price("King Soopers", 0, 84)], near(HERE));
    expect([asked().length, main()]).toEqual([1, "1King SoopersClosest full grocery store · 500 mAbout $84 for your list"]); cleanup(); unbindAccount();
    expect((await mount([], near({ lat: 52.5, lon: 13.4 }))).asked()).toEqual([]);
  });
  it("asks nothing and says nothing outside the US, or where receipts cannot be read", async () => {
    for (const over of [{ country: "CA" }, { onReceipts: undefined }]) {
      const { asked } = await mount([price("Aldi", -15, 71)], over);
      expect([asked(), screen.queryByText(/store prices|About \$/)]).toEqual([[], null]); cleanup(); unbindAccount();
    }
  });
});

describe("the last step", () => {
  const card = () => screen.getByRole("region", { name: "About what it costs" }).textContent;
  it("says what the list costs at the picked store, next to the average", async () => {
    const { asked } = await mount([price("King Soopers", -7, 84, { from: "own", people: null, month: null })], { start: "ready" });
    expect(asked().map((ask) => [ask.periodId, ask.stores])).toEqual([["list-7", ["King Soopers"]]]);
    expect(card()).toContain("Estimated cost at King SoopersAbout $84For all 2 foods. This is an estimate from receipts. The average in Colorado is about $90.");
    await tap("How we estimate this"); expect(card()).toContain("These prices are worked out from your own receipts. Each food in the total has a price from King Soopers.");
  });
  it("keeps the average when receipts say nothing about the store", async () => {
    await mount([], { start: "ready" }); expect(card()).toContain("Estimated cost in ColoradoAbout $90");
  });
  it("shows no number that changes a moment later", async () => {
    let send: (answer: StorePrices | null) => void = () => {};
    await mount([], { start: "ready", prices: () => new Promise((resolve) => { send = resolve; }) });
    expect(screen.queryByRole("region", { name: "About what it costs" })).toBeNull();
    await act(async () => { send(says([price("King Soopers", -7, 84)])); }); expect(card()).toContain("About $84");
  });
});

describe("the phone's side", () => {
  const ask: StorePricesAsk = { periodId: null, stores: ["Aldi"], at: null };
  const read = (body: unknown, status = 200) => readStorePrices(bindAccount("u1"), ask, { fetchImpl: vi.fn(async () => Response.json(body, { status })) as unknown as typeof fetch });
  it("takes the rows that make sense, and keeps a failure apart from no prices", async () => {
    const good = price("Aldi", -12, 71), own = price("Target", 3, null, { from: "own", people: null, month: null });
    const list = { priced: 2, foods: 3 }; expect(await read({ stores: [good, own], list })).toEqual({ stores: [good, own], list }); expect(await read({ stores: [], list: null })).toEqual({ stores: [], list: null });
    // A total that does not say what it is for is no total.
    for (const wrong of [null, undefined, { priced: 3, foods: 2 }, { priced: 0, foods: 2 }]) expect(await read({ stores: [good, own], list: wrong })).toEqual({ stores: [own], list: null });
    expect(await read({ stores: [{ ...good, total: "71" }, { ...good, total: 0 }, { ...good, percent: -100 }, { ...good, percent: null }, { ...good, month: "May" }, { ...good, from: "kroger" }, { ...good, store: null }, null], list })).toEqual({ stores: [], list });
    for (const [body, status] of [[{ error: "average_us_only" }, 404], [{ stores: "none" }, 200], [null, 200], ["busy", 503]] as const) expect(await read(body, status)).toBeNull();
  });
  it("never shows the answer for another list or place, however late it comes", async () => {
    const sent: ((answer: StorePrices | null) => void)[] = [], account = bindAccount("u1");
    const port = vi.fn<typeof readStorePrices>(() => new Promise((resolve) => { sent.push(resolve); }));
    const { result, rerender } = renderHook(({ to, list }: { to: StorePricesAsk | null; list: string }) => useStorePrices(account, to, list, port),
      { initialProps: { to: { ...ask, periodId: "a" } as StorePricesAsk | null, list: "Kale" } });
    rerender({ to: { ...ask, periodId: "a" }, list: "Kale, Eggs" });
    await act(async () => { sent[1](says([price("Aldi", 0, 20)])); sent[0](says([price("Aldi", 0, 5)])); });
    expect([result.current.waiting, result.current.prices.get("Aldi")?.total]).toEqual([false, 20]);
    rerender({ to: { ...ask, periodId: "a", at: HERE }, list: "Kale, Eggs" }); expect([result.current.waiting, result.current.prices.size]).toEqual([true, 0]);
    // Without a list the foods make no difference, so nothing is asked again.
    rerender({ to: ask, list: "Kale" }); rerender({ to: ask, list: "Eggs" }); expect(port).toHaveBeenCalledTimes(4);
    rerender({ to: null, list: "" }); expect([result.current.waiting, result.current.prices.size]).toEqual([false, 0]);
  });
});
