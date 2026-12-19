// @vitest-environment jsdom
/** Marking a barcode label checked drops checkable findings while keeping already-listed allergens. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AllergenCheck from "@/components/coach/editors/AllergenCheck";
import type { BarcodeMatch } from "@/lib/barcode/client";

vi.mock("@/lib/foods/allergen-check-client", () => ({ markAllergenChecked: vi.fn(async () => true) }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const checkable = { allergen: "gluten", outcome: "unknown" as const, checkable: true,
  text: "No gluten listed, but labels need not declare it. Check with the maker and mark this product checked" };
const match = (policy: BarcodeMatch["policy"]): BarcodeMatch => ({
  foodRefId: "ref-1", catalogFoodId: 7, revisionId: 70, description: "Trail mix", brand: null,
  source: "off", qualityClass: "crowd", qualityFlags: [], per100g: {}, portions: [],
  ingredientsText: null, allergenTags: [], attribution: null, policy,
});

describe("AllergenCheck", () => {
  it.each([
    [false, { verdict: "unverified" as const, allergens: [checkable] }],
    [true, { verdict: "blocked" as const, reason: "allergen:sesame", allergens: [
      { allergen: "sesame", outcome: "present" as const, checkable: false, text: "Contains sesame" }, checkable,
    ] }],
  ])("drops checkable finding after marking checked (hasListed=%s)", async (hasListed, policy) => {
    render(<AllergenCheck match={match(policy)} />);
    if (!hasListed) expect(screen.getByText(/Check the label for gluten|Check with the maker/)).toBeTruthy();
    fireEvent.click(screen.getByText("I checked the label"));
    await screen.findByText("Marked checked for this product.");
    expect(screen.queryByText(/Check with the maker/)).toBeNull();
    if (hasListed) expect(screen.getByText("Contains sesame")).toBeTruthy();
  });
});
