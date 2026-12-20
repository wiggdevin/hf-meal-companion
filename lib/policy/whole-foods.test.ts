import { describe, expect, it } from "vitest";
import { classifyWholeFood as wf } from "@/lib/policy/whole-foods";

const PREPARED = ["Breaded chicken", "Chicken nuggets", "Teriyaki salmon", "Chicken sausage",
  "Chicken and rice", "Beef with gravy", "Protein powder, whey based"];
const BAD_COMMA = ["Rice, white, with pasta, cooked", "Chicken, breast, fried, batter",
  "Beef, ground, 85% lean, patty, cooked", "Tuna, light, canned in water"];
const NON_PLAIN = ["Fish, fish sticks, frozen, prepared", "Chicken, rotisserie", "Fish, sticks", "Beans, refried"];
const LEADING_COOK = ["Baked beans", "Roasted chicken breast", "Grilled cheese"];

describe("classifyWholeFood", () => {
  it.each<[string, Array<[string, string, string[]?]>]>([
    ["plain fish", [["Ahi tuna, cooked", "fish", ["fish"]], ["Salmon", "fish", ["fish"]]]],
    ["poultry, red meat, veg, fruit, grain", [["Chicken breast", "poultry"], ["Ground beef", "red meat"],
      ["Broccoli", "vegetables"], ["Apple", "fruit"], ["White rice", "grain"]]],
    ["shellfish", [["Shrimp", "shellfish", ["shellfish", "crustacean"]]]],
    ["oats unless gluten-free", [["Oats", "oats", ["gluten", "wheat"]], ["Oats, gluten-free", "oats"]]],
    ["wheat-family grains", [["Barley", "grain", ["gluten", "wheat"]]]],
    ["nuts, peanuts, sesame, soy, legumes", [["Almonds", "tree nuts", ["tree-nut"]], ["Peanuts", "peanuts", ["peanut"]],
      ["Sesame seeds", "sesame", ["sesame"]], ["Tofu", "soy", ["soy"]], ["Black beans", "legume"]]],
    ["catalog comma names", [["Rice, white, long-grain, regular, enriched, cooked", "grain"],
      ["Fish, tuna, yellowfin, fresh, cooked", "fish", ["fish"]],
      ["Chicken, broilers or fryers, breast, meat only, cooked, roasted", "poultry"], ["Jasmine rice, cooked", "grain"]]],
    ["comma cooking words", [["Potato, baked", "potato"], ["Salmon, baked", "fish", ["fish"]]]],
    ["extended descriptors (F4)", [
      ["Ground beef 90/10, cooked", "red meat"], ["Salmon, wild sockeye, cooked", "fish", ["fish"]],
      ["Salmon, Atlantic farmed, cooked", "fish", ["fish"]], ["Fish, salmon, Atlantic, farmed, cooked, dry heat", "fish", ["fish"]],
      ["Potato, baked, with skin", "potato"], ["Apple, with skin", "fruit"],
      ["Broccoli, cooked, boiled, drained, without salt", "vegetables"],
      ["Chicken, ground, raw", "poultry"], ["Egg, hard-boiled", "egg", ["egg"]], ["Tofu, firm", "soy", ["soy"]]]],
  ])("clears %s", (_n, cases) => {
    for (const [foodName, label, intrinsic = []] of cases) expect(wf({ foodName }), foodName).toEqual({ label, intrinsic });
  });
  it.each<[string, string[]]>([
    ["prepared or compound", PREPARED], ["non-plain comma descriptors", NON_PLAIN],
    ["leading cooking-state dish", LEADING_COOK], ["tempeh", ["Tempeh"]],
    ["previous null cases (F4)", [...NON_PLAIN, ...PREPARED, ...LEADING_COOK, ...BAD_COMMA]],
    ["meat and skin", ["Chicken, meat and skin, cooked, roasted"]],
    ["beans/apples baked (F5)", ["Beans, baked", "Apples, baked", "Bean, baked", "Apple, baked"]],
  ])("rejects %s", (_n, names) => { for (const foodName of names) expect(wf({ foodName }), foodName).toBeNull(); });
  it.each<[string, () => void]>([
    ["packaged without brand", () => expect(wf({ foodName: "Chicken breast", packaged: true })).toBeNull()],
    ["multi-item ingredients", () => expect(wf({ foodName: "Chicken breast", ingredientsText: "Chicken, water, salt" })).toBeNull()],
    ["single-item matching food", () => expect(wf({ foodName: "Broccoli", ingredientsText: "Broccoli" }))
      .toEqual({ label: "vegetables", intrinsic: [] })],
    ["branded, unknown, null or empty", () => {
      expect(wf({ foodName: "Chicken breast", brand: "Perdue" })).toBeNull();
      for (const foodName of ["Unicorn jerky", null, ""]) expect(wf({ foodName })).toBeNull();
    }],
    ["catalog comma names by head food", () => {
      for (const n of ["Rice, white, long-grain, regular, enriched, cooked", "Jasmine rice, cooked",
        "Rice, brown, medium-grain, cooked", "Fish, tuna, yellowfin, fresh, cooked",
        "Chicken, broilers or fryers, breast, meat only, cooked, roasted"]) expect(wf({ foodName: n }), n).not.toBeNull();
      expect(wf({ foodName: "Fish, tuna, yellowfin, fresh, cooked" })?.intrinsic).toEqual(["fish"]);
      for (const n of BAD_COMMA) expect(wf({ foodName: n }), n).toBeNull();
    }],
    ["steak cuts are plain beef", () => {
      for (const n of ["Sirloin steak, cooked", "Ribeye steak, grilled", "Flank steak"]) {
        expect(wf({ foodName: n })?.label, n).toBe("red meat");
      }
    }],
    ["single ingredient naming something else", () => {
      for (const ing of ["Soy sauce", "Breadcrumbs"]) expect(wf({ foodName: "Chicken breast", ingredientsText: ing })).toBeNull();
    }],
    ["potatoes and corn named as themselves", () => expect([wf({ foodName: "Sweet potato, baked" })?.label,
      wf({ foodName: "Potatoes, baked" })?.label, wf({ foodName: "Corn" })?.label]).toEqual(["potato", "potato", "corn"])],
    ["coconut intrinsic to tree-nut (F6)", () => {
      expect([wf({ foodName: "Coconut" }), wf({ foodName: "Apple" })])
        .toEqual([{ label: "fruit", intrinsic: ["tree-nut"] }, { label: "fruit", intrinsic: [] }]);
      expect(wf({ foodName: "Coconuts" })?.intrinsic).toContain("tree-nut");
    }],
  ])("%s", (_n, fn) => fn());
});
