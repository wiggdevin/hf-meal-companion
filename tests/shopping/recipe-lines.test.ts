/** A recipe as rows of the shopping list, and what a row that is there already says once the recipe is on it too. */
import { describe, expect, it } from "vitest";
import { saidAmount } from "@/lib/shopping/kroger/amounts";
import { matchOf, recipeNeeds, withNeed, type RecipeItem } from "@/lib/shopping/recipe-lines";
import type { ShoppingSource } from "@/lib/shopping/types";
import { noteOf, type HomeStock } from "@/lib/shopping/week/foods";

let seq = 0;
const item = (name: string, quantity: number, unit: string, over: Partial<RecipeItem> = {}): RecipeItem => ({ seq: ++seq, name, quantity, unit, grams: unit === "g" ? quantity : null, state: "raw",
  purchaseGrams: unit === "g" ? quantity : null, purchaseConversionStatus: unit === "g" ? "known" : "unknown", ...over });
const cooked = (name: string, grams: number, over: Partial<RecipeItem> = {}) => item(name, grams, "g", { state: "cooked", purchaseGrams: null, purchaseConversionStatus: "unknown", ...over });
const SOUP = { recipeId: "soup", revisionId: "soup-1" }, STEW = { recipeId: "stew", revisionId: "stew-1" }, DAY = "2026-12-07";
const needsOf = (items: RecipeItem[], share = 1, pantry: HomeStock[] = [], metric = false, recipe = SOUP) => recipeNeeds(recipe, items, share, pantry, metric, DAY);
const notes = (...args: Parameters<typeof needsOf>) => needsOf(...args).map((need) => [need.name, need.note]);

describe("a recipe as rows", () => {
  it("gives each food one row with the amount to buy, and leaves plain water out", () => {
    expect(notes([item("onion, diced", 180, "g"), item("ground beef", 450, "g"), item("water", 300, "g"), item("onion, sliced", 60, "g")]))
      .toEqual([["Onion", "About 9 oz · 1 meal"], ["Ground beef", "About 1 lb · 1 meal"]]);
  });
  it("counts what people count, and never says the grams of three eggs", () => {
    expect(notes([item("eggs", 3, "whole", { grams: 150, purchaseGrams: 150, purchaseConversionStatus: "known" }), item("black beans", 2, "cans", { purchaseGrams: 480, purchaseConversionStatus: "estimated" }), item("olive oil", 2, "tablespoons")]))
      .toEqual([["Eggs", "About 3 · 1 meal"], ["Black beans", "About 2 cans · 1 meal"], ["Olive oil", "About 2 tbsp · 1 meal"]]);
  });
  it("says the raw weight where the recipe knows it, and else that the amount is cooked", () => {
    expect(notes([cooked("cooked rice", 600, { purchaseGrams: 200, purchaseConversionStatus: "estimated" }), cooked("roasted chicken breast", 450)]))
      .toEqual([["Chicken breast", "About 1 lb cooked · 1 meal"], ["Rice", "About 8 oz · 1 meal"]]);
  });
  it("follows the servings, in the person's own units", () => {
    const beef = [item("ground beef", 450, "g"), item("eggs", 3, "whole")];
    expect(notes(beef, 2)).toEqual([["Ground beef", "About 2 lb · 1 meal"], ["Eggs", "About 6 · 1 meal"]]);
    expect(notes(beef, 0.5, [], true)).toEqual([["Ground beef", "About 230 g · 1 meal"], ["Eggs", "About 2 · 1 meal"]]);
  });
  it("knows what is at home, and buys what is surely too little", () => {
    const home = (name: string, grams: number | null): HomeStock => ({ name, grams, fresh: true, cooked: false });
    const needs = needsOf([item("rice", 400, "g"), item("onion", 200, "g"), item("salt", 5, "g")], 1, [home("Rice", 1000), home("Onions", 50), home("Salt", null)]);
    expect(needs.map((need) => [need.name, need.inKitchen])).toEqual([["Onion", false], ["Rice", true], ["Salt", true]]);
  });
  it("keeps the food's record and every ingredient it stands for", () => {
    const [need] = needsOf([item("carrots, diced", 100, "g", { foodRefId: "ref", foodDbId: "carrot-raw" }), item("carrots, grated", 50, "g")]);
    expect([need.identity.foodRefId, need.identity.foodDbId, need.sources.map((i) => i.ingredientName)]).toEqual(["ref", "carrot-raw", ["carrots, diced", "carrots, grated"]]);
  });
});

type Row = Parameters<typeof withNeed>[0];
const row = (over: Partial<Row> = {}): Row => ({ origin: "manual", name: "Onion", note: null, needGrams: null, buyGrams: null, sources: [], ...over });
/** The row that the app makes for the only food of these ingredients. */
const made = (items: RecipeItem[], share = 1, recipe = SOUP, metric = false) => { const [need] = needsOf(items, share, [], metric, recipe); return row({ name: need.name, note: need.note, sources: need.sources }); };
const grow = (held: Row, items: RecipeItem[], share = 1, recipe = STEW, metric = false) => { const [need] = needsOf(items, share, [], metric, recipe); return withNeed(held, need, metric); };
const meal = (date: string, slotId: string, qty: number, unit = "oz"): ShoppingSource => ({ localDate: date, slotId, recipeId: null, recipeRevisionId: null, ingredientSeq: 1, batchId: null, requiredGrams: null, amount: { qty, unit } });

describe("a row that is there already", () => {
  const onion = (qty: number, unit = "g", over: Partial<RecipeItem> = {}) => [item("onion", qty, unit, over)];
  it("adds the exact amounts up, and counts another recipe as another meal", () => {
    expect(grow(made(onion(450)), onion(230))?.note).toBe("About 1.5 lb · 2 meals");
    expect(grow(made(onion(3, "whole")), onion(2, "whole"))?.note).toBe("About 5 · 2 meals");
    expect(grow(made(onion(1, "cup")), onion(1.5, "cup"))?.note).toBe("About 2.5 cups · 2 meals");
    expect(grow(made(onion(500), 1, SOUP, true), onion(700), 1, STEW, true)?.note).toBe("About 1.2 kg · 2 meals");
    expect(grow(made([cooked("onion", 450)]), onion(450))?.note).toBe("About 1 lb cooked + 1 lb · 2 meals");
  });
  it("adds to what the week's own meals need", () => {
    const sources = [meal("2026-12-08", "meal-2", 8), meal("2026-12-09", "meal-2", 8)], note = noteOf(sources, false);
    expect([note, grow(row({ note, sources }), onion(230))?.note]).toEqual(["About 1 lb · 2 meals", "About 1.6 lb · 3 meals"]);
  });
  it("rounds the sum, not every step: a quarter of a can four times is one can", () => {
    for (const [amount, unit, said] of [[1, "can", "About 1 can · 1 meal"], [1, "whole", "About 1 · 1 meal"], [5, "g", "About 1 oz · 1 meal"]] as const) {
      const quarter = onion(amount, unit, { purchaseGrams: null, purchaseConversionStatus: "unknown", seq: 7 });
      let now = made(quarter, 0.25);
      for (let i = 0; i < 3; i++) now = { ...now, ...grow(now, quarter, 0.25, SOUP)! };
      expect([now.note, now.sources.length]).toEqual([said, 1]);
    }
  });
  it("writes what the store prices and the cart can read", () => expect(saidAmount(grow(made(onion(450)), onion(230))!.note)).toMatchObject({ kind: "g", n: expect.closeTo(680.4, 0) }));
  it("takes the amount on a row that says none, also when the food's own name reads like one", () => {
    expect([grow(row(), onion(450))?.note, grow(row({ name: "Onions", note: " " }), onion(3, "whole"))?.note]).toEqual(["About 1 lb · 1 meal", "About 3 · 1 meal"]);
    for (const name of ["Half and half", "Five spice powder", "Milk, 2%", "Ground beef 90/10"]) expect(grow(made([item(name, 100, "g")]), [item(name, 100, "g")])?.note, name).toBe("About 8 oz · 2 meals");
  });
  it("follows a change from pounds to kilos", () => expect(grow(made(onion(450)), onion(230), 1, STEW, true)?.note).toBe("About 680 g · 2 meals"));
  it("never changes an amount of the person's own, or of a plan", () => {
    for (const note of ["on sale", "2 lb please", "About 2 lb", "About 3 big ones", "About 1 lb · 1 meal"]) expect(grow(row({ note }), onion(100)), note).toBeNull();
    for (const over of [{ name: "2 lb onions" }, { name: "a bag of onions" }, { needGrams: 300 }, { buyGrams: 300 }, { origin: "plan" as const }]) expect(grow(row(over), onion(100)), JSON.stringify(over)).toBeNull();
    const own = made(onion(450));
    // They wrote on the app's row, or took its note away.
    for (const note of ["About 3 lb · 1 meal", `${own.note}, red`, null]) expect(grow({ ...own, note }, onion(100)), String(note)).toBeNull();
    // Rows of an older version do not say how much each recipe asked for.
    expect(grow({ ...own, sources: own.sources.map(({ amount: _, ...s }) => s) }, onion(100))).toBeNull();
    expect(grow({ ...own, note: null, sources: own.sources.map(({ amount: _, ...s }) => s) }, onion(100))).toBeNull();
  });
});

it("tells the food itself from its family", () => {
  const of = (name: string) => needsOf([item(name, 1, "cup")])[0];
  const said = (held: string, name: string) => matchOf(held, of(name));
  expect([said("onions", "onion, diced"), said("2 lb onions", "onion"), said("Half and half", "half and half"), said("Milk, oat", "milk, oat")]).toEqual(["food", "food", "food", "food"]);
  expect([said("Milk", "milk, oat"), said("Milk, oat", "milk"), said("2 cartons milk", "milk, oat")]).toEqual(["family", "family", "family"]);
  expect([said("Milk, whole", "milk, oat"), said("Leeks", "onion")]).toEqual([null, null]);
});
