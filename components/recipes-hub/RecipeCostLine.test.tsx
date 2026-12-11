// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import RecipeCostLine from "@/components/recipes-hub/RecipeCostLine";
import type { RecipeCostWire } from "@/lib/shopping/recipe-cost-wire";

const cost = (over: Partial<RecipeCostWire>): RecipeCostWire => ({ status: "unknown", perServing: null,
  wholePackages: null, pricedIngredients: 0, requiredIngredients: 5, currency: "USD", ...over });

describe("RecipeCostLine", () => {
  afterEach(cleanup);
  it("shows the per-serving price and the whole-package batch cost apart when priced", () => {
    render(<RecipeCostLine cost={cost({ status: "priced", perServing: 2.5, wholePackages: 12,
      pricedIngredients: 5 })} />);
    expect(screen.getByText("$2.50 per serving")).toBeTruthy();
    expect(screen.getByText("$12.00 to buy whole packages for one batch")).toBeTruthy();
  });
  it("formats in the given currency", () => {
    render(<RecipeCostLine cost={cost({ status: "priced", perServing: 2.5, wholePackages: 12,
      currency: "EUR" })} />);
    expect(screen.getByText(/€2\.50 per serving/)).toBeTruthy();
  });
  it("shows Partial: n of m priced, with no money", () => {
    render(<RecipeCostLine cost={cost({ status: "partial", pricedIngredients: 4 })} />);
    expect(screen.getByText("Partial: 4 of 5 priced")).toBeTruthy();
    expect(screen.queryByText(/\$/)).toBeNull();
  });
  it("shows Price unknown", () => {
    render(<RecipeCostLine cost={cost({})} />);
    expect(screen.getByText("Price unknown")).toBeTruthy();
  });
  it("draws nothing without a cost", () => {
    const { container } = render(<RecipeCostLine />);
    expect(container.innerHTML).toBe("");
  });
});
