/** 2026-10-03 recipe coverage: line clearance reads catalog description, escalation reads joined name. */
import { describe, expect, it } from "vitest";
import { allergenFinding } from "@/lib/policy/allergens";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { classifyWholeFood } from "@/lib/policy/whole-foods";
import { recipeEligibility, wholeFoodNameFor } from "@/lib/recipes/eligibility";
import { recipeLine, singleRecipe } from "./_helpers";

const SALMON = "Fish, salmon, Atlantic, farmed, cooked, dry heat";
const CHICKEN = "Chicken, broilers or fryers, breast, meat only, cooked, roasted";
const EGG = "Egg, whole, cooked, hard-boiled";
const OIL = "Oil, olive, salad or cooking";
const WATER = "Water, bottled, generic";
const LEMON = "Lemons, raw, without peel";
const TOMATO = "Tomatoes, red, ripe, raw, year round average";
const SIRLOIN = 'Beef, top sirloin, steak, separable lean only, trimmed to 0" fat, choice, cooked, broiled';
const RICE = "Rice, white, long-grain, regular, cooked, unenriched, with salt";
const QUINOA = "Quinoa, cooked";
const statusOn = (avoid: string[], name: string, description: string, extra: Record<string, unknown> = {}) =>
  recipeEligibility(singleRecipe([recipeLine(1, name)]), {
    profile: { ...EMPTY_PROFILE, avoid_allergens: avoid },
    evidenceBySeq: { 1: { foodName: description, category: [], ...extra } } as never,
  }).status;
const status = (n: string, d: string, facets?: Record<string, { p: number }>) =>
  statusOn(["gluten", "dairy"], n, d, facets ? { facets } : {});

describe("whole-food classes and recipe line clearance", () => {
  it("classifies plain USDA rows and rejects blends, infusions, sauces and cured beef", () => {
    for (const [n, label] of [
      [OIL, "plant oil"], ["Oil, avocado", "plant oil"], ["OIL, OLIVE, SALAD OR COOKING", "plant oil"],
      [WATER, "water"], ["Water", "water"], [LEMON, "fruit"], [TOMATO, "vegetables"], ["Tomato", "vegetables"],
    ] as const) expect(classifyWholeFood({ foodName: n })?.label, n).toBe(label);
    expect(classifyWholeFood({ foodName: SIRLOIN })).toEqual({ label: "red meat", intrinsic: [] });
    for (const n of [
      "Flavored water", "Water, bottled, flavored", "Tonic water", "Coconut water", "Sparkling water, lemon",
      "Water, with corn syrup, fruit flavored", "Water, bottled, PERRIER", "Oil, olive and canola blend",
      "Olive oil spray", "Oil, garlic-infused olive", "Oil, olive, salad or cooking, with garlic", "Oil",
      "Oil, soybean, salad or cooking", "Salad, olive oil", "Oil, olive and canola, salad or cooking",
      "Oil,  olive, salad or cooking blend", "Oil, olive, salad or cooking, blend", "Oil, olive blend, salad or cooking",
      "Oil, canola, salad or cooking", "Oil, olive,  salad  or  cooking, with garlic", "Lemon curd",
      "Lemon juice, bottled", "Lemonade", "Tomato sauce", "Sauce, tomato", "Ketchup", "Catsup", "Tomatoes, canned",
      "Tomatoes, sun-dried", "Tomato products, canned, paste", "Tomatoes, red, ripe, canned, packed in tomato juice",
      "Beef, cured, corned beef, brisket, cooked", "Beef jerky",
      "Beef, ground, 90% lean meat / 10% fat, patty, cooked, broiled",
      "Beef, top sirloin, steak, marinated, cooked", "Beef, top sirloin, steak, breaded",
    ]) expect(classifyWholeFood({ foodName: n }), n).toBeNull();
  });

  it("clears matching plain wording, refuses prepared/composite/mismatched items, and keeps escalations", () => {
    for (const [n, d] of [
      ["cooked salmon", SALMON], ["roasted chicken breast", CHICKEN], ["hard-boiled eggs", EGG],
      ["olive oil", OIL], ["water", WATER], ["lemon", LEMON], ["sirloin steak, sliced", SIRLOIN],
      ["cooked quinoa", QUINOA],
    ] as const) expect(wholeFoodNameFor(recipeLine(1, n), d), n).toBe(d);
    for (const [n, d] of [
      ["cooked salmon", SALMON], ["roasted chicken breast", CHICKEN], ["olive oil", OIL], ["water", WATER],
      ["lemon", LEMON], ["tomato, diced", TOMATO], ["sirloin steak, sliced", SIRLOIN],
    ] as const) expect(status(n, d), n).toBe("eligible");
    expect(statusOn(["gluten"], "cooked quinoa", QUINOA)).toBe("eligible");
    expect(statusOn(["gluten"], "roasted chicken breast", CHICKEN)).toBe("eligible");

    for (const [n, d] of [
      ["breaded chicken breast", CHICKEN], ["soy-sauce salmon", SALMON], ["teriyaki salmon", SALMON],
      ["egg noodles", EGG], ["lemon juice and segments", LEMON], ["ready-to-eat roasted chicken breast", CHICKEN],
      ["rotisserie chicken", CHICKEN], ["marinated sirloin steak", SIRLOIN], ["tomato sauce", TOMATO],
      ["lemon curd", LEMON], ["flavored water", WATER],
    ] as const) {
      expect(wholeFoodNameFor(recipeLine(1, n), d), n).toBeNull();
      expect(status(n, d), n).not.toBe("eligible");
    }
    for (const [n, d] of [
      ["olive oil blend", OIL], ["couscous", QUINOA], ["coconut", LEMON], ["crispy chicken breast", CHICKEN],
      ["chicken breast strips", CHICKEN], ["spicy salmon", SALMON], ["quinoa salad", QUINOA],
      ["quinoa, toasted", QUINOA], ["baby spinach", CHICKEN],
    ] as const) expect(wholeFoodNameFor(recipeLine(1, n), d), n).toBeNull();
    for (const w of ["breaded", "battered", "marinated", "seasoned", "glazed", "smoked",
      "cured", "candied", "sweetened", "flavored", "infused"]) {
      const n = `${w} chicken breast`;
      expect(wholeFoodNameFor(recipeLine(1, n), CHICKEN), n).toBeNull();
      expect(statusOn(["gluten"], n, CHICKEN), n).not.toBe("eligible");
    }
    for (const [avoid, n, d] of [
      ["gluten", "grilled cheese", "Cheese, cheddar"], ["gluten", "grilled cheese", "Cheese"],
      ["gluten", "baked beans", "Beans, black, mature seeds, cooked, boiled, without salt"],
      ["gluten", "baked beans", "Beans"], ["gluten", "chicken sandwich", CHICKEN], ["gluten", "salmon toast", SALMON],
      ["gluten", "chicken pie", CHICKEN], ["gluten", "egg toast", EGG], ["gluten", "couscous", QUINOA],
      ["gluten", "cooked bulgur", QUINOA], ["tree-nut", "coconut", LEMON],
      ["gluten", "cooked cod", SALMON], ["gluten", "garlic", TOMATO],
    ] as const) expect(statusOn([avoid], n, d), n).not.toBe("eligible");

    expect(status("breaded chicken breast", CHICKEN)).toBe("unknown");
    expect(status("rice crackers with wheat", RICE)).toBe("blocked");
    expect(status("cheese", "Cheese, cheddar")).toBe("blocked");
    expect(status("butter", "Butter, salted")).toBe("blocked");
    expect(status("egg noodles", "Noodles, egg, cooked, enriched")).not.toBe("eligible");
    expect(statusOn(["gluten", "dairy"], "cooked salmon", SALMON,
      { allergenEvidence: { gluten: { level: "listed", labelComplete: false } } })).toBe("blocked");
    expect(status("hard-boiled eggs", EGG, { contains_dairy: { p: 0.11 } })).toBe("eligible");
    expect(status("ready-to-eat hard-boiled eggs", EGG, { contains_dairy: { p: 0.11 } })).toBe("unknown");
    expect(allergenFinding("gluten", { foodName: "Chicken breast" })).toMatchObject({ outcome: "absent" });
    expect(allergenFinding("gluten", { foodName: "Chicken breast", wholeFoodName: null }))
      .toMatchObject({ outcome: "unknown" });
    expect(allergenFinding("dairy", { foodName: "cheese plate", wholeFoodName: "Chicken breast" }))
      .toMatchObject({ outcome: "present" });
  });
});
