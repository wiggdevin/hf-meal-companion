import { describe, expect, it } from "vitest";
import { AISLES, aisleLabel, aisleOf, aisleRank, groupByAisle, walkSections, type Aisle } from "@/lib/foods/aisle";

describe("AISLES", () => {
  it("lists every aisle once, in the fixed shop order, each with a label", () => {
    expect(AISLES.map((row) => row.id)).toEqual(
      ["produce", "bakery", "protein", "dairy_eggs", "grains", "pantry", "spices_condiments", "snacks",
        "drinks", "frozen", "household", "other"]);
    expect(aisleLabel("protein")).toBe("Meat and seafood");
    expect(aisleLabel("grains")).toBe("Grains, pasta and cereal");
    for (const row of AISLES) expect(row.label.length).toBeGreaterThan(0);
    expect(aisleLabel("dairy_eggs")).toBe("Dairy and eggs");
    expect(aisleRank("produce")).toBeLessThan(aisleRank("other"));
  });
});

describe("aisleOf", () => {
  it("takes a bundled row's category by id", () => {
    const cases: [string, Aisle][] = [
      ["butternut-squash-baked", "produce"], ["apple-with-skin", "produce"],
      ["chicken-breast-roasted", "protein"], ["whole-milk", "dairy_eggs"],
      ["almond-milk-unsweetened", "dairy_eggs"], ["white-rice-cooked", "grains"],
      ["butter", "dairy_eggs"], ["ketchup", "spices_condiments"], ["ice-cream-vanilla", "frozen"],
      ["white-bread", "bakery"], ["potato-chips", "snacks"], ["pizza-cheese", "frozen"],
      ["coffee-black", "drinks"], ["lasagna", "frozen"], ["cheeseburger-fast-food", "other"],
    ];
    for (const [bundledId, aisle] of cases) expect(aisleOf({ name: "x", bundledId })).toBe(aisle);
  });

  it("takes a row's category by exact name, ignoring case and spacing", () => {
    expect(aisleOf({ name: "Whole milk" })).toBe("dairy_eggs");
    expect(aisleOf({ name: "  apple,   WITH skin " })).toBe("produce");
    expect(aisleOf({ name: "Espresso", role: "fat" })).toBe("drinks");
  });

  it("prefers the bundled id over the name", () => {
    expect(aisleOf({ name: "Whole milk", bundledId: "ketchup" })).toBe("spices_condiments");
  });

  it("falls back to an unknown id's name", () => {
    expect(aisleOf({ name: "Whole milk", bundledId: "no-such-id" })).toBe("dairy_eggs");
  });

  it("reads a curated meal family through its own section when the database has no row", () => {
    expect(aisleOf({ name: "Grilled tofu skewers" })).toBe("produce");
    expect(aisleOf({ name: "Smoked salmon bagel", role: "carb" })).toBe("protein");
    expect(aisleOf({ name: "Spicy masoor dal mix" })).toBe("pantry");
  });

  it("puts a typed household line in household", () => {
    expect(aisleOf({ name: "Paper towels" })).toBe("household");
    expect(aisleOf({ name: "dish soap", role: "fat" })).toBe("household");
  });

  it("then uses the stored role, then other", () => {
    expect(aisleOf({ name: "Mystery grain blend", role: "carb" })).toBe("grains");
    expect(aisleOf({ name: "Mystery spread", role: "fat" })).toBe("pantry");
    expect(aisleOf({ name: "Mystery bar", role: "protein" })).toBe("other");
    expect(aisleOf({ name: "Mystery thing" })).toBe("other");
    expect(aisleOf({ name: "Mystery thing", role: "unknown" })).toBe("other");
    expect(aisleOf({ name: "" })).toBe("other");
  });
});

describe("aisleOf overrides", () => {
  it("wins over the table, by normalized full name", () => {
    const overrides = new Map<string, Aisle>([["whole milk", "drinks"]]);
    expect(aisleOf({ name: "  Whole   MILK " }, overrides)).toBe("drinks");
    expect(aisleOf({ name: "Whole milk", bundledId: "whole-milk" }, overrides)).toBe("drinks");
    expect(aisleOf({ name: "2% milk" }, overrides)).toBe("dairy_eggs");
  });
});

describe("groupByAisle", () => {
  it("groups in AISLES order, keeps item order inside a group and drops empty aisles", () => {
    const names = ["Coffee, black", "Whole milk", "Apple, with skin", "2% milk", "Butternut squash, baked"];
    const groups = groupByAisle(names, (name) => aisleOf({ name }));
    expect(groups.map((group) => group.aisle)).toEqual(["produce", "dairy_eggs", "drinks"]);
    expect(groups[0].items).toEqual(["Apple, with skin", "Butternut squash, baked"]);
    expect(groups[1]).toEqual({ aisle: "dairy_eggs", label: "Dairy and eggs", items: ["Whole milk", "2% milk"] });
  });
});

describe("groupByAisle with a store's walk order", () => {
  const names = ["Coffee, black", "Whole milk", "Apple, with skin", "2% milk", "Butternut squash, baked", "Frozen peas"];
  const aisleFor = (name: string): Aisle => name === "Frozen peas" ? "frozen" : aisleOf({ name });

  it("is byte-identical to today's output with no order, a null order or an empty one", () => {
    const today = JSON.stringify(groupByAisle(names, aisleFor));
    expect(JSON.stringify(groupByAisle(names, aisleFor, undefined))).toBe(today);
    expect(JSON.stringify(groupByAisle(names, aisleFor, null))).toBe(today);
    expect(JSON.stringify(groupByAisle(names, aisleFor, []))).toBe(today);
    expect(walkSections()).toBe(AISLES);
  });

  it("pins the output of the grouping from before walk orders existed, byte for byte", () => {
    // Taken from groupByAisle as it stood at f98d30e (no third parameter); the two outputs matched.
    const before = '[{"aisle":"produce","label":"Produce","items":["Apple, with skin","Butternut squash, baked"]},'
      + '{"aisle":"dairy_eggs","label":"Dairy and eggs","items":["Whole milk","2% milk"]},'
      + '{"aisle":"drinks","label":"Drinks","items":["Coffee, black"]},'
      + '{"aisle":"frozen","label":"Frozen","items":["Frozen peas"]}]';
    expect(JSON.stringify(groupByAisle(names, aisleFor))).toBe(before);
    expect(JSON.stringify(groupByAisle(names, aisleFor, null))).toBe(before);
  });

  it("puts the named sections first in the store's order, then the rest in the default order", () => {
    const groups = groupByAisle(names, aisleFor, ["frozen", "dairy_eggs"]);
    expect(groups.map((group) => group.aisle)).toEqual(["frozen", "dairy_eggs", "produce", "drinks"]);
    expect(groups[1].items).toEqual(["Whole milk", "2% milk"]);
  });

  it("names a section with no items without adding an empty group, and ignores a repeat or an unknown id", () => {
    const groups = groupByAisle(names, aisleFor, ["household", "drinks", "drinks", "deli" as Aisle]);
    expect(groups.map((group) => group.aisle)).toEqual(["drinks", "produce", "dairy_eggs", "frozen"]);
    expect(walkSections(["drinks", "drinks", "deli" as Aisle]).map((row) => row.id))
      .toEqual(["drinks", ...AISLES.map((row) => row.id).filter((id) => id !== "drinks")]);
  });

  it("keeps every section once whatever the order", () => {
    const all = AISLES.map((row) => row.id);
    for (const order of [[...all].reverse(), all.slice(5), ["other" as Aisle]]) {
      expect([...walkSections(order).map((row) => row.id)].sort()).toEqual([...all].sort());
    }
  });
});
