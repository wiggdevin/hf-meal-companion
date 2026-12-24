/** W022 (B197): tahini ('sesame butter') and USDA coconut-milk head never falsely list dairy/tree-nut. */
import { describe, expect, it } from "vitest";
import { allergenFinding as af, deriveEvidence as de, evidenceFromInputs, labelFindings, looksLikeCompleteList, textNames } from "@/lib/policy/allergens";
import { catalogWarmFood } from "@/lib/foods/catalog-ingredients";
import { evaluatePolicy } from "@/lib/policy/constraints";
import { recordAllergenEvidence } from "@/lib/server/allergen-evidence";
import { mergeScannedAllergenFacts } from "@/lib/server/barcode-policy";
import { readSwapFoods } from "@/lib/server/swap-evidence";
import { fakeDb } from "@/tests/helpers/occasion-fake-db";
import { avoiding, mockDb, policyEv, universeItem } from "./_helpers";

const TAHINI = "Seeds, sesame butter, tahini, from roasted and toasted kernels (most common type)";
const COCO = "Nuts, coconut milk, canned (liquid expressed from grated meat and water)";
const byName = (k: string, foodName: string) => de(k, { ingredientsText: null, labelComplete: false, foodName }).level;

describe("allergen name false positives", () => {
  it("keeps tahini and USDA coconut products unverified while keeping real listings and stored rows", async () => {
    expect(byName("dairy", TAHINI)).toBe("no_evidence");
    expect(textNames("dairy", "sesame butter")).toBe(false);
    expect(byName("sesame", TAHINI)).toBe("listed");
    expect(textNames("dairy", "sesame seeds, butter, salt")).toBe(true);
    expect(textNames("dairy", "sesame butter, whey, salt")).toBe(true);
    expect(universeItem("tahini").allergens).toMatchObject({ dairy: "unknown", sesame: "listed" });
    expect(af("dairy", { foodName: TAHINI })).toMatchObject({ outcome: "unknown", checkable: true });
    expect(evaluatePolicy(avoiding("dairy"), policyEv({ category: [], foodName: TAHINI })).verdict).toBe("unverified");

    for (const n of [COCO, "Nuts, coconut meat, raw", "nuts, coconut cream, canned"]) {
      expect(byName("tree-nut", n), n).toBe("no_evidence");
    }
    for (const n of [
      "Nuts, almonds", "Nuts, mixed nuts, dry roasted, with peanuts", "Nuts, chestnuts, european, roasted",
      "Coconut milk with cashews", "Trail mix, nuts, coconut, raisins",
      "Nuts, coconut, raisins", "Nuts, coconut and cashew mix", "nuts, coconut bites",
    ]) expect(byName("tree-nut", n), n).toBe("listed");
    expect(de("tree-nut", { ingredientsText: "Coconut, raisins, sugar.", labelComplete: true,
      foodName: "Nuts, coconut, raisins" }).level).toBe("listed");
    for (const t of ["Nuts, coconut, raisins", "Contains: milk, tree nuts, coconut"]) {
      expect(de("tree-nut", { ingredientsText: t, labelComplete: true }).level, t).toBe("listed");
    }
    expect(universeItem("coconut-milk-canned").allergens["tree-nut"]).toBe("unknown");
    expect(af("tree-nut", { foodName: COCO })).toMatchObject({ outcome: "unknown", checkable: true });
    expect(af("tree-nut", { foodName: "Coconut" })).toMatchObject({ outcome: "unknown" });
    expect(evaluatePolicy(avoiding("tree-nut"), policyEv({ category: [], foodName: COCO })).verdict).toBe("unverified");

    const { client, rows } = mockDb({ defaultRows: [
      { food_key: "catalog_revision:1", allergen: "dairy", level: "listed", label_complete: false, source: "ingredients" },
      { food_key: "catalog_revision:2", allergen: "tree-nut", level: "listed", label_complete: false, source: "ingredients" },
    ] });
    await recordAllergenEvidence(client, [
      { foodKey: "catalog_revision:1", userId: null, ingredientsText: null, labelComplete: false, foodName: TAHINI },
      { foodKey: "catalog_revision:2", userId: null, ingredientsText: null, labelComplete: false, foodName: COCO },
    ]);
    expect(rows.find((r) => r.food_key === "catalog_revision:1" && r.allergen === "dairy")).toMatchObject({ level: "listed" });
    expect(rows.find((r) => r.food_key === "catalog_revision:2" && r.allergen === "tree-nut"))
      .toMatchObject({ level: "listed" });
    expect(af("dairy", { foodName: TAHINI, stored: { level: "listed", labelComplete: false } }))
      .toMatchObject({ outcome: "present" });
    expect(af("tree-nut", { foodName: COCO, stored: { level: "listed", labelComplete: false } }))
      .toMatchObject({ outcome: "present" });
  });
});

describe("goat milk is dairy, though it contains the letters of oat milk", () => {
  it.each([
    ["Goat milk", true], ["Goat milk panna cotta", true], ["water, goat milk, salt", true], ["goat milk, oat milk", true],
    ["Oat milk", false], ["water, oat milk, salt", false], ["Vanilla-oat milk", false], ["oat milk oat milk", false],
    ["Hazelnut butter", false], ["Coconut milk", false],
  ])("%s names dairy: %s", (text, expected) => expect(textNames("dairy", text)).toBe(expected));
  it("blocks it for a dairy allergy, also after a label check", () => {
    for (const checkedAllergens of [[], ["dairy"]]) {
      expect(evaluatePolicy(avoiding("dairy"), policyEv({ category: [], foodName: "Goat milk", checkedAllergens })).verdict).toBe("blocked");
    }
    expect(evaluatePolicy(avoiding("dairy"), policyEv({ category: [], foodName: "Oat milk" })).verdict).toBe("unverified");
  });
});

describe("a complete label's allergen statement names milk, not a plant milk", () => {
  const none = { checks: new Map(), stored: new Map() }, dairy = avoiding("dairy");
  const base = (over: Parameters<typeof policyEv>[0]) => policyEv({ category: [], foodName: "Synthetic bar", packaged: true, ...over });
  const scanned = (text: string, whole = true) => evaluatePolicy(dairy, base(mergeScannedAllergenFacts(dairy, 1, text, [], none, whole))).verdict;
  it.each(["Sugar, rice, salt. Contains soy milk egg", "Sugar, rice, salt. Contains: Egg Soy Milk.", "Sugar, rice, salt.\nCONTAINS\nSOY MILK",
    "Rice, sugar, salt. May  contain soy milk", "Rice, natural flavor [contains soy milk], salt.",
    "Sugar, rice, salt. Contains: almonds, coconut milk.", "Sugar, rice, salt. Contains (soy milk).", "Sugar, rice, salt. Contains: almonds (soy milk egg).",
    "Sugar, rice, salt. Contains soy milk (may contain egg)."])("a scan is blocked: %s", (text) => {
    expect(scanned(text)).toBe("blocked");
    expect(labelFindings(["dairy"], text)[0].outcome).toBe("present");
  });
  it("only adds to what the label names", () => {
    for (const text of ["Water, sugar, salt. Contains: cream of rice milk thistle extract.", "Sugar, rice, salt. Contains: almonds (goat milk)."]) expect(scanned(text)).toBe("blocked");
  });
  it.each(["Water, coconut milk, salt.", "Water, natural flavor (contains soy), coconut milk, sugar.", "WATER, NATURAL FLAVOR (CONTAINS: SOY), OAT MILK, SALT.",
    "Water, sugar, salt. Contains milk thistle.", "Water, sugar, cocoa. Contains oat milk (water, oats).", "Water, sugar, cocoa. Contains: Almonds (almond milk).",
    "Water, sugar, cocoa. Contains: almonds (almond milk, almond flour).", "Water, sugar, cocoa. Contains: coconut milk powder.",
  ])("a scan is allowed: %s", (text) => expect(scanned(text)).toBe("allowed"));
  it.each(["Rice, sugar, salt CONTAINS SOY MILK EGG", "Contains: almonds. Ingredients: water, almond milk.",
    "Water, sugar, contains <2% of: salt, coconut milk powder."])("an incomplete label is still to be checked: %s", (text) => expect(scanned(text)).toBe("unverified"));
  it.each([["Water, coconut milk, salt. Contains nuts", "coconut milk", "salt. Contains nuts"], ["Water, oat milk, salt. Contains gluten", "oat milk", "salt. Contains gluten"]])(
    "a joined catalog text names no milk in a scan, a recipe, a swap or a stored row: %s", async (label, ...parts) => {
      const row = { id: 1, catalog_food_id: 5, is_active: true, description: "Synthetic drink", brand: null, category: null, prep_state: null, catalog_portions: [],
        catalog_ingredients: [{ seq: 1, name: "Water", raw_text: label }, ...parts.map((name, i) => ({ seq: i + 2, name }))], catalog_foods: { source: "off", source_id: "1" } };
      const food = catalogWarmFood(row), text = food.ingredientsText ?? "";
      expect([food.labelComplete, looksLikeCompleteList(text)]).toEqual([true, true]);
      expect(scanned(text, false)).toBe("unverified");
      expect(evaluatePolicy(dairy, base({ ingredientsText: text, ingredientsTextIsLabel: true })).verdict).toBe("allowed"); // as recipe-candidates passes it
      expect(evidenceFromInputs({ ingredientsText: text, labelComplete: true }).dairy.level).toBe("not_listed");
      const client = fakeDb({ catalog_food_revisions: [row], food_allergen_evidence: [], food_refs: [] }).client;
      const { refs } = await readSwapFoods(client, [], [{ kind: "catalog", refId: "ref-1", name: "Synthetic drink", catalogRevisionId: 1, catalogFoodId: 5 } as never]);
      expect(refs.get("ref-1")?.plate.dairy).toBe("absent");
    });
  it("leaves a custom allergen on coconut milk alone", () => expect(textNames("coconut milk", "Contains coconut milk.")).toBe(true));
});
