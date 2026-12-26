/** What of a line on the list a store may be asked. */
import { describe, expect, it } from "vitest";
import { FOOD_DB } from "@/lib/food-db";
import { ALLERGEN_RULES } from "@/lib/policy/allergen-rules";
import { mayAsk } from "@/lib/shopping/kroger/ask";
import { readLine } from "@/lib/shopping/kroger/line";
import { searchTerms } from "@/lib/shopping/kroger/words";

const may = (name: string, note: string | null = null) => mayAsk({ name, note });
const term = (name: string, note: string | null = null) => searchTerms(readLine({ name, note }, false)?.name ?? "")[0];

describe("what a store is asked", () => {
  it.each(["Cranberry juice (UTI)", "Ginger tea (chemo nausea)", "Low sodium soup, kidney disease", "Bananas (IBS)", "Vitamins HIV", "Rice, gout diet", "Oats, high cholesterol", "Soup, sick kid", "Prunes (constipation)",
    "Milk Anna 555-0199", "Coffee 12 Main St", "Coffee, 1200 E Colfax Ave", "Bread, 88 Elm Rd, apt 4", "Milk, call 303-555-0100", "Eggs sam@mail.example", "I need bread", "Milk Anna 555 0199", "Milk 1450 Pearl St Denver CO 80202", "Milk, 200 5th Ave", "Milk, 88 Oak Dr", "Milk 88 Elm Way", "Milk, 7 Elm Ct", "Spinach (anaemia)", "Beef liver, iron deficiency", "Oats, high LDL", "Broth (sore throat)", "Crackers (stomach bug)", "Oats T2D", "Milk, metformin", "Milk 12 Main St Denver", "Milk, deliver to 12 Main St", "Milk 1450 Pearl Dr Boulder CO", "Milk 12 Martin Luther King Jr Blvd", "Milk 1234 Broadway", "Milk, Denver CO 80202", "Milk, PO Box 123", "Milk 12 St. John's Rd", "Eggs, ask Anna Smith", "Milk, call me", "Bread (leave it at the door)", "Kale, levothyroxine", "Oats, sertraline", "Beef, low iron", "Red wine", "Beer", "Light beer", "Vodka", "Ibuprofen", "Nicotine gum"])(
    "never: %s", (name) => { expect(may(name)).toBe(false); if (!/wine|beer|vodka|ibu|nico/i.test(name)) expect(may("Milk", name)).toBe(false); });
  it("never a medicine in a note, and a drink in a note is no wish for one", () => expect([may("Kale", "warfarin"), may("Crackers", "Ozempic"), may("Cheese", "to go with wine")]).toEqual([false, false, true]));
  it.each(["Kidney beans", "Blood oranges", "Hearts of palm", "Artichoke hearts", "Chicken livers", "Heart healthy oats", "Digestive biscuits", "Sleepytime tea", "Low cholesterol eggs", "Pain au chocolat", "Macadamia nuts", "1 gallon milk",
    "Dr Pepper", "3 Milky Way", "2 packs street taco tortillas", "Our Daily bread", "My/Mochi ice cream", "7-10 bananas", "2 boxes pasta 12 ct", "Cooking wine", "Rice wine", "Red wine vinegar", "Beer battered fish", "Beer brats", "Penne alla vodka", "Vodka sauce",
    "Bourbon chicken", "Champagne mangoes", "Port wine cheese", "Beer nuts", "Root beer", "Cheese for wine night", "Limes for tequila shots", "Vitamin D 5000 IU", "1 pint Rocky Road", "Lamb kidneys", "RX bars", "Birch beer", "Bourbon maple syrup", "Beer can chicken", "2 liters Dr Pepper", "3 boxes pasta 12 ct", "Crackers (sick of the other brand)", "Fever-Tree tonic water", "2 bottles Nature's Way", "1 med onion", "2 racks St Louis ribs", "1 jar St. Dalfour jam", "2 boxes Dr. Praeger's burgers", "Vegan cheese", "Keto bread", "Hot sauce"])(
    "is asked: %s", (name) => expect(may(name)).toBe(true));
  it("asks for every food of the app itself, but for the drinks with alcohol", () =>
    expect(FOOD_DB.filter((f) => !may(f.name)).map((f) => f.name)).toEqual(["Beer", "Light beer", "Red wine", "White wine", "Vodka / spirits, 80 proof"]));
  it("sends the wish in a note, and never whom it is for", () => {
    expect([term("Milk", "lactose free"), term("Cheddar cheese", "dairy free"), term("Coffee", "decaf"), term("Cheese", "pepper jack"), term("Milk", "2%, for Anna"), term("Bread (for my lunch)"), term("Milk", "for my kidney")])
      .toEqual(["lactose free milk", "dairy free cheddar cheese", "decaf coffee", "pepper jack cheese", "2% milk", "bread", "milk"]);
  });
});

describe("a line that only the person can read", () => {
  const read = (name: string) => readLine({ name, note: null }, false)?.name ?? null;
  it.each(["Granola (peanuts, gluten free)", "Granola, peanuts, gluten free", "Granola (gluten free, almonds)", "Crackers, gluten free, sesame", "Noodles (gluten free, egg)", "Bars, tree nuts, dairy free", "Rye bread (no seeds)", "Bagels without seeds", "Crackers, no seeds", "Jam, no seeds", "Granola (peanuts, GF)", "Granola (gluten free/peanuts)", "Granola (gluten free, raw almonds)", "Noodles (egg, GF)", "Granola, coconut, gluten free", "Milk (almond, nut free)"])(
    "%s", (name) => expect(read(name)).toBeNull());
  it("every food of the app's own allergy rules, next to a claim", () => {
    const foods = Object.values(ALLERGEN_RULES).flatMap(({ keywords }) => keywords), seen = (food: string) => [`Mix (${food}, gluten free)`, `Mix (gluten free, ${food})`, `Mix, ${food}, dairy free`, `Mix (${food}, GF)`].filter((line) => read(line) !== null);
    expect(foods.length).toBeGreaterThan(150); expect(foods.flatMap(seen)).toEqual([]);
    expect(["Crackers (soybeans, gluten free)", "Mix (macadamia, gluten free)", "Mix (macadamia nuts, gluten free)", "Mix (brazil nuts, dairy free)", "Noodles (lobster, gluten free)", "Crackers (peanut butter, gluten free)", "Bars (sesame seeds, dairy free)"].map(read)).toEqual(Array(7).fill(null));
  });
  it("still reads a claim next to the kind of the food", () => {
    expect([read("Cheese (cheddar, lactose free)"), read("Fish, salmon, gluten free"), read("Mixed nuts (almonds, gluten free)"), read("Soup (chicken, gluten free)")])
      .toEqual(["cheese (cheddar, lactose free)", "fish, salmon, gluten free", "mixed nuts (almonds, gluten free)", "soup (chicken, gluten free)"]);
  });
  it("still reads one claim, and seedless fruit", () => {
    expect([read("Milk, lactose free"), read("Almond milk, gluten free"), read("Granola (gluten free, vanilla)"), read("Watermelon (no seeds)"), read("Grapes, no seeds"), read("Watermelon no seeds"), read("Dates, no pits"), read("Milk (oat, GF)"), read("Milk, almond, dairy free"), read("Tortillas, corn, gluten free")])
      .toEqual(["milk, lactose free", "almond milk, gluten free", "granola (gluten free, vanilla)", "watermelon (seedless)", "grapes, seedless", "watermelon seedless", "dates, pitted", "milk (oat, gluten free)", "milk, almond, dairy free", "tortillas, corn, gluten free"]);
  });
});
