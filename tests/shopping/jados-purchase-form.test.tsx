// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ShoppingLineCard from "@/components/ShoppingLineCard";
import ShoppingPreview from "@/components/ShoppingPreview";
import ShoppingRow, { rowMeta } from "@/components/ShoppingRow";
import { pilotRecipes } from "@/lib/recipe-catalog/pilot";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { aggregateShopping, type RecipeUse } from "@/lib/shopping/aggregate";
import { buildCandidates } from "@/lib/shopping/build-candidates";
import { ingredientIdentity } from "@/lib/shopping/ingredient-identity";
import { pickSources } from "@/lib/shopping/pick-sources";
import { planShoppingPeriod } from "@/lib/shopping/planner";
import { purchaseLineName } from "@/lib/shopping/purchase-form";
import { listAsText, parseListText } from "@/lib/shopping/quick-add";
import { shoppingRuleMark } from "@/lib/shopping/rule-marks";
import {
  syntheticCandidate, syntheticIdentity, syntheticIngredient, syntheticLine, syntheticManualLine,
  syntheticPeriod, syntheticRecipe,
} from "../fixtures/jados-shopping/basket-fixture";

afterEach(cleanup);

describe("JD-012: plain tap water never becomes a purchase line", () => {
  it("omits plain tap and cooking water variants while keeping purchased waters and water-named foods", () => {
    const tapNames = [
      "water", "Water", "  tap water ", "cold water", "warm water", "hot water",
      "boiling water", "filtered water", "ice water", "room-temperature water",
      "water, tap", "water, municipal", "water, plain", "water (warm)",
    ];
    const boughtNames = [
      "bottled water", "Sparkling water", "mineral water", "spring water",
      "coconut water", "seltzer water", "tonic water", "distilled water",
      "rose water", "watermelon", "watercress", "water chestnuts",
      "drained canned light tuna", "tuna, canned in water",
    ];
    const recipe = syntheticRecipe({
      ingredients: [...tapNames, ...boughtNames].map((name, i) =>
        syntheticIngredient({
          seq: i + 1,
          name,
          foodRefId: `ref-item-${i + 1}`,
          state: "as_purchased",
          purchaseGrams: 200,
        }),
      ),
    });
    const manualBottled = syntheticManualLine({ id: "m-bottled", name: "Bottled water" });
    const use: RecipeUse = { recipe, localDate: "2026-12-14", slotId: "meal-3", servingsConsumed: 2, batchId: "b1" };

    const result = aggregateShopping(syntheticPeriod(), [use], {
      identityFor: ingredientIdentity,
      existingLines: [manualBottled],
    });

    const names = result.lines.map((l) => l.name);
    for (const tap of tapNames) {
      expect(names, `tap water "${tap}" must be omitted`).not.toContain(tap.trim());
    }
    for (const bought of boughtNames) {
      expect(names, `purchased item "${bought}" must be kept`).toContain(bought);
    }
    expect(result.lines.find((l) => l.id === "m-bottled")).toMatchObject({
      origin: "manual",
      name: "Bottled water",
    });
  });

  it("does not fail locked basket/pantry planning because a recipe uses plain tap water", () => {
    const stew = syntheticCandidate({
      ingredients: [
        syntheticIngredient({ seq: 1, name: "Carrots", foodRefId: "ref-carrots", purchaseGrams: 200 }),
        syntheticIngredient({ seq: 2, name: "water", foodRefId: "ref-water", foodDbId: "water", state: "as_purchased", purchaseGrams: 250 }),
      ],
    });
    const plan = planShoppingPeriod({
      period: syntheticPeriod({ lockMode: "ingredients" }),
      slots: [{ localDate: "2026-12-14", slotId: "meal-3", targetKcal: 500 }],
      candidates: [stew],
      basket: [syntheticIdentity("ref-carrots")],
      pins: [],
      aggregate: { identityFor: ingredientIdentity },
    });
    expect(plan.unfilledSlots).toEqual([]);
    expect(plan.choices).toHaveLength(1);
    expect(plan.shopping.lines.map((l) => l.name)).toEqual(["Carrots"]);
  });

  it("omits plain tap water from Pick from your foods and Build deck while keeping sparkling water", () => {
    const picked = pickSources({
      foods: {},
      starred: () => false,
      starredRows: [{ name: "Water" }, { name: "Sparkling water" }],
      taste: [{ key: "water", name: "Water", days180: 20 }, { key: "bottled", name: "Bottled water", days180: 5 }],
      view: undefined,
      lines: [],
    });
    expect(picked.favorites.map((i) => i.name)).toEqual(["Sparkling water"]);
    expect(picked.often.map((i) => i.name)).toEqual(["Bottled water"]);

    const deck = buildCandidates({
      sources: [
        { name: "Water", source: "eaten" },
        { name: "Tap water", source: "recipe" },
        { name: "Sparkling water", source: "favored" },
      ],
      avoid: [],
      pantry: [],
      listed: [],
    });
    expect(deck.candidates.map((c) => c.name)).toEqual(["Sparkling water"]);
  });
});

describe("JD-012: cooked foods convert only with known raw weight, otherwise label honestly", () => {
  it("converts a cooked ingredient with known raw purchaseGrams to raw form and raw weight", () => {
    const riceKnown = syntheticIngredient({
      seq: 1,
      name: "Rice, cooked",
      foodRefId: "ref-rice",
      state: "cooked",
      grams: 450,
      purchaseGrams: 180,
      purchaseConversionStatus: "known",
    });
    const chickenKnown = syntheticIngredient({
      seq: 2,
      name: "roasted chicken breast",
      foodRefId: "ref-chicken",
      state: "cooked",
      grams: 300,
      purchaseGrams: 400,
      purchaseConversionStatus: "known",
    });
    const steakKnown = syntheticIngredient({
      seq: 3,
      name: "Sirloin steak, broiled",
      foodRefId: "ref-steak",
      state: "cooked",
      grams: 393,
      purchaseGrams: 532,
      purchaseConversionStatus: "known",
    });

    expect(ingredientIdentity(riceKnown)?.purchaseState).toBe("raw");
    expect(ingredientIdentity(chickenKnown)?.purchaseState).toBe("raw");

    const dish = syntheticRecipe({ servings: 2, ingredients: [riceKnown, chickenKnown, steakKnown] });
    const result = aggregateShopping(syntheticPeriod(), [{
      recipe: dish, localDate: "2026-12-14", slotId: "meal-3", servingsConsumed: 4, batchId: "b1",
    }], { identityFor: ingredientIdentity });

    const rice = result.lines.find((l) => l.name === "Rice")!;
    const chicken = result.lines.find((l) => l.name === "chicken breast")!;
    const steak = result.lines.find((l) => l.name === "Sirloin steak")!;
    expect(rice).toMatchObject({ needGrams: 360, purchaseConversionStatus: "known" });
    expect(rice.identity?.purchaseState).toBe("raw");
    expect(chicken).toMatchObject({ needGrams: 800, purchaseConversionStatus: "known" });
    expect(chicken.identity?.purchaseState).toBe("raw");
    expect(steak).toMatchObject({ needGrams: 1064, purchaseConversionStatus: "known" });
    expect(steak.identity?.purchaseState).toBe("raw");
  });

  it("keeps cooked foods without known raw weight with null grams and honest labels (never invents a factor)", () => {
    const pilotStew = pilotRecipes().find((r) => r.recipeId === "beef-tomato-vegetable-stew")!;
    const result = aggregateShopping(syntheticPeriod(), [{
      recipe: pilotStew, localDate: "2026-12-14", slotId: "meal-3", servingsConsumed: 4, batchId: "b1",
    }], { identityFor: ingredientIdentity });

    // Plain tap water omitted; beef kept under its own name with null needGrams.
    expect(result.lines.some((l) => l.name.toLowerCase() === "water")).toBe(false);
    const beef = result.lines.find((l) => l.identity?.foodDbId === "ground-beef-90-10-cooked")!;
    expect(beef.name).toBe("lean ground beef");
    expect(beef.needGrams).toBeNull();
    expect(beef.buyGrams).toBeNull();
    expect(beef.confirmedStockGrams).toBeNull();
    expect(beef.purchaseConversionStatus).toBe("unknown");
    expect(beef.identity?.purchaseState).toBe("cooked");

    // Ready-to-eat cooked items stay ready-to-eat without stripping the prefix.
    const rteDish = syntheticRecipe({
      ingredients: [syntheticIngredient({
        seq: 1,
        name: "ready-to-eat cooked rice",
        foodRefId: "ref-rte-rice",
        state: "cooked",
        purchaseGrams: null,
        purchaseConversionStatus: "unknown",
      })],
    });
    const rteResult = aggregateShopping(syntheticPeriod(), [{
      recipe: rteDish, localDate: "2026-12-14", slotId: "meal-3", servingsConsumed: 2, batchId: "b1",
    }], { identityFor: ingredientIdentity });
    expect(rteResult.lines[0].name).toBe("ready-to-eat cooked rice");
    expect(rteResult.lines[0].identity?.purchaseState).toBe("cooked");
    expect(rteResult.lines[0].needGrams).toBeNull();
  });

  it("labels unknown-raw cooked lines honestly across ShoppingRow, ShoppingLineCard and ShoppingPreview", () => {
    const cookedRice = syntheticLine({
      id: "l-rice",
      name: "Rice",
      identity: syntheticIdentity("ref-rice", { purchaseState: "cooked", variantKey: "cooked" }),
      needGrams: null,
      confirmedStockGrams: null,
      buyGrams: null,
      purchaseConversionStatus: "unknown",
      sources: [{
        localDate: "2026-12-14", slotId: "meal-3", recipeId: "r1",
        recipeRevisionId: "r1-v1", ingredientSeq: 1, batchId: "b1", requiredGrams: null,
      }],
    });

    expect(rowMeta(cookedRice)).toContain("Raw weight unknown");

    const { unmount } = render(
      <ul><ShoppingRow line={cookedRice} checked={false} onToggle={vi.fn()} /></ul>,
    );
    expect(screen.getByText("Rice")).toBeTruthy();
    expect(screen.getByText(/Raw weight unknown/)).toBeTruthy();
    unmount();

    const card = render(<ShoppingLineCard line={cookedRice} />);
    expect(screen.getByText(/Listed from a cooked recipe amount; raw purchase weight is not converted/)).toBeTruthy();
    card.unmount();

    const preview = render(
      <ShoppingPreview
        current={[]}
        preview={{
          period: syntheticPeriod(),
          lines: [cookedRice],
          issues: [],
          unmetPins: [],
          accept: vi.fn(async () => {}),
        }}
        onAccepted={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText(/raw weight unknown \(cooked in recipe\)/)).toBeTruthy();
    preview.unmount();
  });

  it("names an unknown-raw cooked line as the food alone, so Avoid still marks it, and shares the missing weight", () => {
    const name = purchaseLineName({ name: "cooked broccoli", state: "cooked" });
    expect(name).toBe("broccoli");
    const mark = shoppingRuleMark({ name, identity: syntheticIdentity("ref-broccoli") }, {
      profile: EMPTY_PROFILE, evidence: { status: "ready", preferenceFlags: [], facts: new Map() },
      avoid: { refIds: new Set(), names: new Set(["broccoli"]), foodDbIds: new Set() },
    });
    expect(mark?.verdict).toBe("blocked");

    const line = syntheticLine({
      id: "l-broccoli", name, needGrams: null, buyGrams: null, purchaseConversionStatus: "unknown",
      identity: syntheticIdentity("ref-broccoli", { purchaseState: "cooked", variantKey: "cooked" }),
    });
    const text = listAsText("Shopping list", [line]);
    expect(text).toContain("☐ broccoli — raw weight unknown");
    expect(parseListText(text).items).toEqual([expect.objectContaining({ name: "broccoli", grams: null })]);
  });
});
