import { describe, expect, it } from "vitest";
import { boughtName, listAsText, parseListText, parseQuickAdd, planQuickAdd, quickAddParts } from "@/lib/shopping/quick-add";
import type { ShoppingLine } from "@/lib/shopping/types";

const line = (over: Partial<ShoppingLine> & { name: string }): ShoppingLine => ({
  id: over.name, periodId: "p", origin: "manual", identity: null, category: "manual", needGrams: null,
  confirmedStockGrams: null, buyGrams: null, packageGrams: null, purchaseConversionStatus: "unknown",
  sources: [], pinned: false, checked: false, note: null, revision: 1, ...over,
});

describe("parseQuickAdd", () => {
  it("splits commas, semicolons and new lines into items, keeping each item's own words", () => {
    expect(parseQuickAdd("2 avocados, eggs; oat milk\nmac and cheese")).toEqual(
      ["2 avocados", "eggs", "oat milk", "mac and cheese"]);
  });

  it("drops blanks, trims, and keeps one of each item whatever its case", () => {
    expect(parseQuickAdd(" eggs ,, Eggs , ,bread ")).toEqual(["eggs", "bread"]);
  });

  it("skips an item already on the list", () => {
    expect(parseQuickAdd("eggs, milk", [line({ name: "Eggs" })])).toEqual(["milk"]);
  });

  it("caps one add at twenty items of at most 160 characters", () => {
    const many = Array.from({ length: 30 }, (_, i) => `item ${i}`).join(",");
    expect(parseQuickAdd(many)).toHaveLength(20);
    expect(parseQuickAdd("x".repeat(200))[0]).toHaveLength(160);
  });

  it("reads a line copied out of a list as the food alone, so its Avoid mark still matches", () => {
    const rows = ["☐ broccoli — raw weight unknown", "☐ Rice, white, cooked — 360 g (2 × 180 g pack)",
      "☑ Tofu (Off your rules: Tofu has soy, which your rules exclude.)"];
    const names = ["broccoli", "Rice, white, cooked", "Tofu"];
    expect(parseQuickAdd(rows.join("\n"))).toEqual(names);
    // A one-row box drops or replaces the line breaks of a paste.
    expect(parseQuickAdd(rows.join(" "))).toEqual(names);
    expect(parseQuickAdd(rows.join(""))).toEqual(names);
    expect(parseQuickAdd("broccoli — raw weight unknown, eggs")).toEqual(["broccoli", "eggs"]);
    expect(parseQuickAdd(rows.join("\n"), [line({ name: "Broccoli" })])).toEqual(names.slice(1));
  });

  it("keeps a copied name with commas whole while it waits in the box", () => {
    const many = Array.from({ length: 22 }, (_, i) => `☐ Rice, kind ${i}`).join("\n");
    const { items, rest } = planQuickAdd(many);
    expect(items).toHaveLength(20);
    expect(quickAddParts(rest).map((part) => part.name)).toEqual(["Rice, kind 20", "Rice, kind 21"]);
  });
});

describe("boughtName", () => {
  it("names what you buy, not how it is cooked", () => {
    expect(["Sirloin steak, cooked", "Canned salmon, drained", "Banana, medium", "Fat, beef tallow",
      "Avocado, Hass, peeled, raw", "Sweet potato, peeled & cooked"].map(boughtName))
      .toEqual(["Sirloin steak", "Canned salmon", "Banana", "Fat, beef tallow", "Avocado, Hass", "Sweet potato"]);
  });
});

describe("listAsText", () => {
  it("lists what is still to buy first, with amounts, then what is in the cart", () => {
    const text = listAsText("Shopping 2 Oct – 8 Oct", [
      line({ name: "Rice", origin: "plan", category: "core", buyGrams: 400 }),
      line({ name: "Eggs", checked: true }),
      line({ name: "Oat milk" }),
    ]);
    expect(text).toBe("Shopping 2 Oct – 8 Oct\n\n☐ Rice — 400 g\n☐ Oat milk\n\nIn cart\n☑ Eggs");
  });

  it("JD-011 groups by store, keeps pack/gram units and checked quantities, and round-trips", () => {
    const stores = [
      { placeId: "s-harbor", name: "Harbor Market" },
      { placeId: "s-cedar", name: "Cedar Grocer" },
    ];
    const text = listAsText("Week 1", [
      line({ name: "Chickpeas", origin: "plan", category: "core", buyGrams: 1000, packageGrams: 500, storePlaceId: "s-harbor" }),
      line({ name: "Olive oil", origin: "plan", category: "core", buyGrams: 500, checked: true, storePlaceId: "s-harbor" }),
      line({ name: "Carrots", origin: "plan", category: "core", buyGrams: 250, storePlaceId: "s-cedar" }),
      line({ name: "Dish soap" }),
    ], { stores });
    expect(text).toBe([
      "Week 1",
      "",
      "Cedar Grocer",
      "☐ Carrots — 250 g",
      "",
      "Harbor Market",
      "☐ Chickpeas — 1000 g (2 × 500 g packs)",
      "☑ Olive oil — 500 g",
      "",
      "No store",
      "☐ Dish soap",
    ].join("\n"));
    expect(parseListText(text)).toEqual({
      title: "Week 1",
      items: [
        { name: "Carrots", checked: false, grams: 250, unit: "g", packs: null, packageGrams: null, store: "Cedar Grocer" },
        { name: "Chickpeas", checked: false, grams: 1000, unit: "g", packs: 2, packageGrams: 500, store: "Harbor Market" },
        { name: "Olive oil", checked: true, grams: 500, unit: "g", packs: null, packageGrams: null, store: "Harbor Market" },
        { name: "Dish soap", checked: false, grams: null, unit: null, packs: null, packageGrams: null, store: null },
      ],
    });
  });

  it("never prints a raw store id: no saved stores keeps the flat list, an unknown id goes to No store", () => {
    const lines = [
      line({ name: "Chickpeas", buyGrams: 500, storePlaceId: "ChIJ-raw-place-id" }),
      line({ name: "Dish soap" }),
    ];
    expect(listAsText("Week 1", lines)).toBe("Week 1\n\n☐ Chickpeas — 500 g\n☐ Dish soap");
    expect(listAsText("Week 1", lines, { stores: [] })).toBe("Week 1\n\n☐ Chickpeas — 500 g\n☐ Dish soap");
    const grouped = listAsText("Week 1", lines, { stores: [{ placeId: "s-other", name: "Other" }] });
    expect(grouped).not.toContain("ChIJ");
    expect(grouped).toBe("Week 1\n\nNo store\n☐ Chickpeas — 500 g\n☐ Dish soap");
  });
});
