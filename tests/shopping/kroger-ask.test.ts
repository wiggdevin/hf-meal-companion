/** What of a line on the list a store may be asked. */
import { describe, expect, it } from "vitest";
import { FOOD_DB } from "@/lib/food-db";
import { mayAsk } from "@/lib/shopping/kroger/ask";
import { readLine } from "@/lib/shopping/kroger/line";
import { searchTerms } from "@/lib/shopping/kroger/words";

const may = (name: string, note: string | null = null) => mayAsk({ name, note });
const term = (name: string, note: string | null = null) => searchTerms(readLine({ name, note }, false)?.name ?? "")[0];

describe("what a store is asked", () => {
  it.each(["Cranberry juice (UTI)", "Ginger tea (chemo nausea)", "Low sodium soup, kidney disease", "Bananas (IBS)", "Vitamins HIV", "Rice, gout diet", "Oats, high cholesterol", "Soup, sick kid", "Prunes (constipation)",
    "Milk Anna 555-0199", "Coffee 12 Main St", "Coffee, 1200 E Colfax Ave", "Bread, 88 Elm Rd, apt 4", "Milk, call 303-555-0100", "Eggs sam@mail.example", "I need bread", "Red wine", "Beer", "Light beer", "Vodka", "Ibuprofen", "Nicotine gum"])(
    "never: %s", (name) => { expect(may(name)).toBe(false); if (!/wine|beer|vodka|ibu|nico/i.test(name)) expect(may("Milk", name)).toBe(false); });
  it.each(["Kidney beans", "Blood oranges", "Hearts of palm", "Artichoke hearts", "Chicken livers", "Heart healthy oats", "Digestive biscuits", "Sleepytime tea", "Low cholesterol eggs", "Pain au chocolat", "Macadamia nuts", "1 gallon milk",
    "Dr Pepper", "3 Milky Way", "2 packs street taco tortillas", "Our Daily bread", "My/Mochi ice cream", "7-10 bananas", "2 boxes pasta 12 ct", "Cooking wine", "Rice wine", "Red wine vinegar", "Beer battered fish", "Beer brats", "Penne alla vodka", "Vodka sauce",
    "Bourbon chicken", "Champagne mangoes", "Port wine cheese", "Beer nuts", "Root beer", "Cheese for wine night", "Limes for tequila shots", "Vitamin D 5000 IU", "Vegan cheese", "Keto bread", "Hot sauce"])(
    "is asked: %s", (name) => expect(may(name)).toBe(true));
  it("asks for every food of the app itself, but for the drinks with alcohol", () =>
    expect(FOOD_DB.filter((f) => !may(f.name)).map((f) => f.name)).toEqual(["Beer", "Light beer", "Red wine", "White wine", "Vodka / spirits, 80 proof"]));
  it("sends the wish in a note, and never whom it is for", () => {
    expect([term("Milk", "lactose free"), term("Cheddar cheese", "dairy free"), term("Coffee", "decaf"), term("Cheese", "pepper jack"), term("Milk", "2%, for Anna"), term("Bread (for my lunch)"), term("Milk", "for my kidney")])
      .toEqual(["lactose free milk", "dairy free cheddar cheese", "decaf coffee", "pepper jack cheese", "2% milk", "bread", "milk"]);
  });
});
