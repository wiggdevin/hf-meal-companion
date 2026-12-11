import { describe, expect, it } from "vitest";
import { AISLES, type Aisle } from "@/lib/foods/aisle";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { fullOrder, moveSection, noteSection, orderToSuggest, suggestionToOffer, SUGGEST_MIN_SECTIONS } from "@/lib/shopping/walk-order";

const store = (over: Partial<SavedStore>): SavedStore => ({ placeId: "a", name: "A", lat: null, lon: null,
  aisleOrder: null, suggestedOrder: null, suggestedAt: null, rev: 1, ...over });

describe("walk order rules", () => {
  it("notes only the first tick of a section", () => {
    const ticks: Aisle[] = ["frozen", "produce", "frozen", "dairy_eggs", "produce"];
    const noted = ticks.reduce<readonly Aisle[]>((so, aisle) => noteSection(so, aisle), []);
    expect(noted).toEqual(["frozen", "produce", "dairy_eggs"]);
  });

  it("suggests from three sections up and not below", () => {
    expect(SUGGEST_MIN_SECTIONS).toBe(3);
    expect(orderToSuggest(["frozen", "produce"])).toBeNull();
    expect(orderToSuggest(["frozen", "produce", "drinks"])).toEqual(["frozen", "produce", "drinks"]);
  });

  it("offers a stored suggestion only when it differs from the order in use, as whole orders", () => {
    const offered = store({ suggestedOrder: ["frozen", "produce"], suggestedAt: "2026-12-09T10:00:00.000Z" });
    expect(suggestionToOffer(offered, null)).toEqual({ order: ["frozen", "produce"], suggestedAt: "2026-12-09T10:00:00.000Z" });
    // The same walk written in full is the same order.
    expect(suggestionToOffer(offered, fullOrder(["frozen", "produce"]))).toBeNull();
    expect(suggestionToOffer(store({}), null)).toBeNull();
    expect(suggestionToOffer(null, null)).toBeNull();
    // The default order already starts with produce, so naming it alone changes nothing.
    expect(suggestionToOffer(store({ suggestedOrder: ["produce"], suggestedAt: "2026-12-09T10:00:00.000Z" }), null)).toBeNull();
  });

  it("completes an order with every section once", () => {
    expect(fullOrder(null)).toEqual(AISLES.map((row) => row.id));
    expect(fullOrder(["drinks"])[0]).toBe("drinks");
    expect(fullOrder(["drinks"])).toHaveLength(AISLES.length);
  });

  it("moves a section one place and stops at the edges", () => {
    const order = fullOrder(null);
    expect(moveSection(order, 1, -1).slice(0, 2)).toEqual([order[1], order[0]]);
    expect(moveSection(order, 0, -1)).toEqual(order);
    expect(moveSection(order, order.length - 1, 1)).toEqual(order);
    expect(moveSection(order, 99, 1)).toEqual(order);
  });
});
