/** What a list costs at the stores nearby, from the person's own receipts and from what others share. */
import { describe, expect, it } from "vitest";
import { compareStores, type OwnPrice, type SharedPrice } from "@/lib/shopping/receipt/compare";

const own = (store: string, chain: string | null, ratios: Record<string, number>): OwnPrice[] => Object.entries(ratios).map(([key, ratio]) => ({ store, chain, region: "IL", key, ratio }));
const shared = (scope: "state" | "us", chain: string, ratios: Record<string, number>, people = 3): SharedPrice[] =>
  Object.entries(ratios).map(([food, ratio]) => ({ scope, chain, food: food === "all" ? null : food, ratio, people, month: "2026-12" }));
const LIST = [{ key: "a", usd: 10 }, { key: "b", usd: 20 }, { key: "z", usd: 10 }];
const compare = (over: Partial<Parameters<typeof compareStores>[0]> = {}) => compareStores({ stores: ["Aldi", "Target"], foods: LIST, own: [], shared: [], state: "IL", levels: { IL: 100, HI: 110 }, ...over });

describe("what a list costs at a store", () => {
  it("leaves out a store that receipts say nothing or too little about", () => {
    expect(compare()).toEqual([]);
    expect(compare({ own: own("Aldi", "Aldi", { a: 0.8, b: 0.8 }), shared: shared("us", "Target", { a: 0.9 }) }), "two foods, and a food without a level").toEqual([]);
  });
  it("takes the person's own receipts, and the store's level for the rest of the list", () => {
    expect(compare({ own: own("Aldi", "Aldi", { a: 0.5, b: 1, c: 2 }) })).toEqual([{ store: "Aldi", percent: 0, total: 5 + 20 + 10, known: 2, from: "own", people: null, month: null }]);
  });
  it("counts a food once, however often it was bought", () => {
    const rows = [...own("Aldi", "Aldi", { a: 0.8, b: 0.8, c: 0.8 }), ...own("Aldi", "Aldi", { a: 0.8 }), ...own("Aldi", "Aldi", { a: 0.8 })];
    expect(compare({ own: rows })[0]).toMatchObject({ percent: -20, total: 32 });
  });
  it("takes what others share when there is no own receipt, the state before the country", () => {
    const answer = compare({ shared: [...shared("us", "Aldi", { all: 0.9, a: 0.9, b: 0.5 }, 25), ...shared("state", "Aldi", { all: 0.8, a: 0.7 }, 5)] });
    expect(answer).toEqual([{ store: "Aldi", percent: -20, total: 7 + 10 + 8, known: 2, from: "shared", people: 5, month: "2026-12" }]);
    const old = { ...shared("state", "Aldi", { a: 0.7 }, 3)[0], month: "2026-07" };
    expect(compare({ shared: [...shared("us", "Aldi", { all: 0.9 }, 25), old] })[0], "the fewest people and the oldest month of what was used").toMatchObject({ people: 3, month: "2026-07" });
  });
  it("puts the own price of a food before the shared one, and says that both are in it", () => {
    const [aldi] = compare({ own: own("Aldi", "Aldi", { a: 0.5 }), shared: shared("state", "Aldi", { all: 0.9, a: 1, b: 1 }) });
    expect(aldi).toMatchObject({ percent: -10, total: 5 + 20 + 9, known: 2, from: "both", people: 3 });
  });
  it("moves a level of the whole country to the price level of the state", () => {
    expect(compare({ state: "HI", shared: shared("us", "Aldi", { all: 1 }) })[0]).toMatchObject({ percent: 10, total: 44 });
    expect(compare({ state: "HI", shared: shared("state", "Aldi", { all: 1 }) })[0], "the state's own prices have it in them").toMatchObject({ percent: 0 });
    expect(compare({ state: null, shared: shared("us", "Aldi", { all: 1 }) })[0]).toMatchObject({ percent: 0 });
  });
  it("moves an own price from another state too, when both states are known", () => {
    const rows = own("Aldi", "Aldi", { a: 1.1, b: 1.1, c: 1.1 }).map((row) => ({ ...row, region: "HI" })), at = (state: string | null, region: string | null) => compare({ state, own: rows.map((row) => ({ ...row, region })) })[0].percent;
    expect([at("HI", "HI"), at("IL", "HI"), at(null, "HI"), at("IL", null)]).toEqual([10, 0, 10, 10]);
  });
  it("says that others are in it as soon as one food is from them", () => {
    const [aldi] = compare({ own: own("Aldi", "Aldi", { a: 1, c: 1, d: 1 }), shared: [...shared("state", "Aldi", { b: 0.5 }, 3), ...shared("state", "Aldi", { all: 0.5 }, 25)] });
    expect(aldi).toEqual({ store: "Aldi", percent: 0, total: 10 + 10 + 10, known: 2, from: "both", people: 3, month: "2026-12" });
  });
  it("knows a chain by any of its names, and a shop of its own only by its name", () => {
    const rows = [...own("Walmart", "Walmart", { a: 0.9, b: 0.9, c: 0.9 }), ...own("Corner Market", null, { a: 1.2, b: 1.2, c: 1.2 })];
    expect(compare({ stores: ["Walmart Supercenter", "corner  market", "Other Market"], own: rows }).map((s) => [s.store, s.percent])).toEqual([["Walmart Supercenter", -10], ["corner  market", 20]]);
  });
  it("gives a level and no total without a list, or when no food of it has an average", () => {
    const rows = own("Aldi", "Aldi", { a: 0.8, b: 0.8, c: 0.8 });
    expect([compare({ own: rows, foods: null })[0], compare({ own: rows, foods: [] })[0]].map((s) => [s.percent, s.total])).toEqual([[-20, null], [-20, null]]);
  });
});
