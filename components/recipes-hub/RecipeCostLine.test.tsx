// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import RecipeCostLine from "@/components/recipes-hub/RecipeCostLine";
import type { RecipeCostWire } from "@/lib/shopping/recipe-cost-wire";
const cost = (over: Partial<RecipeCostWire>): RecipeCostWire => ({
  status: "unknown", perServing: null, wholePackages: null, pricedIngredients: 0, requiredIngredients: 5, currency: "USD", ...over,
});
describe("RecipeCostLine", () => {
  afterEach(cleanup);
  it.each([
    ["priced USD", cost({ status: "priced", perServing: 2.5, wholePackages: 12, pricedIngredients: 5 }),
      ["$2.50 per serving", "$12.00 to buy whole packages for one batch"]],
    ["priced EUR", cost({ status: "priced", perServing: 2.5, wholePackages: 12, currency: "EUR" }), ["€2.50 per serving"]],
    ["partial", cost({ status: "partial", pricedIngredients: 4 }), ["Partial: 4 of 5 priced"]],
    ["unknown", cost({}), ["Price unknown"]],
  ])("renders %s", (_label, value, texts) => {
    render(<RecipeCostLine cost={value} />);
    for (const t of texts) expect(screen.getByText(t)).toBeTruthy();
    if (value.status === "partial") expect(screen.queryByText(/\$/)).toBeNull();
  });
  it("draws nothing without a cost", () => expect(render(<RecipeCostLine />).container.innerHTML).toBe(""));
});
