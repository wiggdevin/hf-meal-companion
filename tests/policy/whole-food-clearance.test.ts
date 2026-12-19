/** Owner decision 2026-10-02 + audits: plain whole-food clearance, name escalation, and preferences. */
import { describe, expect, it } from "vitest";
import { allergenFinding as af } from "@/lib/policy/allergens";
import { EMPTY_PROFILE, evaluatePolicy, loadProfile } from "@/lib/policy/constraints";
import { policyEv } from "./_helpers";

describe("whole-food clearance & escalation by name", () => {
  it("clears plain foods, escalates intrinsic/allergen names, handles plant milks, oats and stored rows", () => {
    for (const foodName of [
      "Ahi tuna, cooked", "Chicken breast", "White rice", "Broccoli", "Apple", "Broccoli, frozen",
      "Apricots, dried", "Mango, raw", "Cherries, frozen", "Avocados, raw", "Avocado", "Olive oil",
      "Extra virgin olive oil", "Avocado oil", "Chicken breast, grilled without sauce, skin eaten",
      "Chicken breast, grilled without sauce, skin not eaten", "Chicken thigh, grilled without sauce, skin not eaten",
      "Avocado, Hass, peeled, raw", "Scallops, bay, Patagonian, frozen, wild caught",
      "Scallops, sea, frozen, wild caught", "Melon (cantaloupe)", "Melons, cantaloupe, raw", "Melons, honeydew, raw",
    ]) {
      expect(af("gluten", { foodName }), foodName).toMatchObject({ outcome: "absent" });
      expect(af("dairy", { foodName }), foodName).toMatchObject({ outcome: "absent" });
    }
    expect(af("tree-nut", { foodName: "Melon (cantaloupe)" })).toMatchObject({ outcome: "absent" });
    for (const [k, foodName, extra] of [
      ["fish", "Ahi tuna, cooked", { text: "Contains fish" }], ["shellfish", "Shrimp", {}],
      ["crustacean", "Shrimp", {}], ["soy", "Tempeh", {}], ["gluten", "Cream of wheat", {}],
      ["dairy", "Beverages, Protein powder whey based", { text: "Contains dairy" }],
      ["dairy", "Beverages, Whey protein powder isolate", { text: "Contains dairy" }],
      ["egg", "Egg white protein powder", {}], ["peanut", "Peanut butter powder", {}],
      ["soy", "Soy protein isolate", {}], ["shellfish", "Shrimp flavor seasoning mix", {}],
      ["shellfish", "Scallops, bay, Patagonian, frozen, wild caught", {}],
    ] as const) expect(af(k, { foodName }), `${k}:${foodName}`).toMatchObject({ outcome: "present", ...extra });
    for (const n of ["Cream of wheat", "Oat milk", "Almond milk", "Coconut milk"]) {
      expect(af("dairy", { foodName: n }).outcome, n).not.toBe("present");
    }
    expect(af("dairy", { foodName: "Rice, white, long-grain, regular, enriched, cooked" }).outcome).toBe("absent");
    expect(af("gluten", { foodName: "Oats" })).toMatchObject({ outcome: "unknown", checkable: true });
    for (const k of ["gluten", "wheat"]) expect(af(k, { foodName: "Oats, gluten-free" })).toMatchObject({ outcome: "absent" });
    for (const n of ["Rolled oats", "Oatmeal", "Steel-cut oats"]) expect(af("wheat", { foodName: n }).outcome).not.toBe("absent");
    expect(af("gluten", { foodName: "Apple", stored: { level: "listed", labelComplete: true } }))
      .toMatchObject({ outcome: "present" });
    expect(af("dairy", { foodName: "Broccoli", stored: { level: "not_listed", labelComplete: true } }))
      .toMatchObject({ outcome: "absent", text: "No dairy listed on the label" });
  });

  it("refuses clearance for processed, branded, packaged, nut-oil, cooked-fruit and parenthetical names", () => {
    for (const [k, foodName, extra] of [
      ["dairy", "Breaded chicken", {}], ["dairy", "Chicken nuggets", {}], ["dairy", "Teriyaki salmon", {}],
      ["dairy", "Chicken sausage", {}], ["dairy", "Chicken breast", { brand: "Perdue" }],
      ["dairy", "Chicken breast", { packaged: true }], ["dairy", "Olive oil", { packaged: true }],
      ["gluten", "Tempeh", {}], ["dairy", "Vanilla extract", {}],
      ["dairy", "Chicken breast", { ingredientsText: "Chicken, water, salt" }],
      ["tree-nut", "Apples, coconut, raw", {}], ["dairy", "Cucumbers, sea", {}],
      ["dairy", "Chicken, bay", {}], ["dairy", "Scallops, hass", {}],
    ] as const) expect(af(k, { foodName, ...extra }), `${k}:${foodName}`).toMatchObject({ outcome: "unknown" });
    for (const n of ["Peanut oil", "Sesame oil", "Soybean oil", "Walnut oil", "Garlic oil",
      "Yogurt, frozen", "Yogurt frozen", "Frozen yogurt"]) expect(af("gluten", { foodName: n }).outcome).not.toBe("absent");
    for (const n of ["Beef, dried", "Chicken, dried", "Dried beef"]) {
      expect(af("soy", { foodName: n }).outcome).not.toBe("absent");
      expect(af("wheat", { foodName: n }).outcome).not.toBe("absent");
    }
    for (const n of [
      "Chicken breast, with sauce", "Chicken breast, grilled with sauce, skin eaten",
      "Chicken breast, grilled without sauce, breaded", "Chicken breast, grilled without sauce, with gravy",
      "Chicken breast without sauce, teriyaki", "Chicken, in sauce", "Scallops, bay, breaded, fried",
      "Scallops, bay, in sauce", "Melon (in syrup)", "Melon (cantaloupe soup)", "Avocado, Hass, guacamole",
      "Soup, beef", "Chicken broth", "Broth, chicken, without sauce", "Beef jerky", "Prosciutto", "Ham, cured",
      "Fat, beef tallow", "Sweet potato, candied", "Avocado, for use on a sandwich", "Banana, baked", "Bananas, baked",
      "Pears, baked", "Peaches, baked", "Apricots, baked", "Cherries, baked", "Figs, roasted",
      "Mango, grilled", "Pears, poached",
    ]) {
      expect(af("gluten", { foodName: n }).outcome, n).not.toBe("absent");
      expect(af("dairy", { foodName: n }).outcome, n).not.toBe("absent");
    }
    for (const n of ["Apples (coconut, raw)", "Melon (peanut)", "Avocado (with walnuts)",
      "Scallops (breaded)", "Melon (coconut)", "Avocado (coconut)"]) {
      for (const a of ["tree-nut", "peanut", "gluten", "dairy"]) expect(af(a, { foodName: n }).outcome).not.toBe("absent");
    }
  });
});

describe("banned categories and diet preferences for whole foods", () => {
  it("scopes name categories to banned_categories and resolves diet preferences ignoring Jev", () => {
    const profile = { ...EMPTY_PROFILE, avoid_allergens: ["gluten", "dairy"],
      banned_categories: ["beans", "onion_garlic", "simple_sugars"] };
    const judge = (foodName: string, category: readonly string[] | null = null) =>
      evaluatePolicy(profile, policyEv({ allergenTags: [], foodName, category: category ? [...category] : null, onEatsList: true })).verdict;
    for (const [n, c, exp] of [["Black beans", null, "blocked"], ["Garlic", null, "blocked"],
      ["Banana, medium", null, "allowed"], ["Black beans", [], "allowed"]] as const) expect(judge(n, c)).toBe(exp);
    expect(evaluatePolicy(EMPTY_PROFILE, policyEv({
      allergenTags: [], foodName: "Meatballs", onEatsList: true, preferenceFlags: ["low_fodmap"],
    })).verdict).toBe("unverified");

    const v = (foodName: string, flags: string[], facets = {}) =>
      evaluatePolicy(loadProfile({}), policyEv({ onEatsList: true, foodName, preferenceFlags: flags as never, facets })).verdict;
    for (const f of ["Banana, raw", "Jasmine rice, cooked", "Broccoli, steamed", "Almonds"]) {
      for (const fl of ["no_pork", "vegetarian", "vegan"]) expect(v(f, [fl]), `${f}:${fl}`).toBe("allowed");
    }
    for (const [f, fl, exp] of [
      ["Chicken breast, cooked", "no_pork", "allowed"], ["Ahi tuna, cooked", "no_beef", "allowed"],
      ["Baked beans", "no_pork", "unverified"], ["Sirloin steak, cooked", "no_pork", "allowed"],
      ["Pork chop", "no_beef", "allowed"], ["Pork chop", "no_pork", "blocked"], ["Ground bison", "no_beef", "unverified"],
    ] as const) expect(v(f, [fl]), `${f}:${fl}`).toBe(exp);
    expect(v("Chicken breast, cooked", ["vegetarian"])).not.toBe("allowed");
    expect(v("Banana, raw", ["no_pork"], { pork: { p: 0.99, rubricVersion: 1, judgedAt: "2026-09-20T00:00:00Z" } }))
      .toBe("allowed");
  });
});
