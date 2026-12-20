// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import RecipeDraftList from "./RecipeDraftList";
import { attr, btn, qs, qsa } from "@/tests/helpers/coloc/components/_helpers-b";
import type { RecipeDraft } from "@/lib/recipes/recipe-sheet-state";
import type { RecipeStrip } from "@/lib/recipes/use-recipe-sheet";

afterEach(cleanup);
const RICE: RecipeDraft = { seq: 1, foodRefId: "ref-rice", name: "Jasmine rice, cooked", qty: 1,
  unit: "g", grams: 180, state: "cooked", foodRevisionId: 11 };
const renderList = (items: RecipeDraft[], strip: RecipeStrip | null = null) => {
  const props = { onGrams: vi.fn(), onRemove: vi.fn(), onAddIngredient: vi.fn() };
  render(<RecipeDraftList items={items} totalGrams={180} servings={2} yieldGrams={null}
    strip={strip} stripError={null} {...props} />);
  return props;
};

describe("RecipeDraftList", () => {
  it.each([
    [{ kcal: 210, coverage: 1, nutritionComplete: true }, "210 calories", "kcal a serving · 90 g", /at least/],
    [{ kcal: 210, coverage: 0.5, nutritionComplete: false }, "at least210 calories", "kcal a serving · 90 g", /unmeasured/],
    [{ kcal: null, coverage: 0, nutritionComplete: false }, "90 g a serving", "90 g a serving", /kcal|—/],
  ] as const)("renders strip for %o", (strip, start, part, absent) => {
    renderList([RICE], strip);
    const text = qs("[data-serving-strip]")?.textContent ?? "";
    expect([text.startsWith(start), text.includes(part), absent.test(text)]).toEqual([true, true, false]);
  });

  it("ends rows with a muted Add ingredient control, works empty, and leaves draft untouched on click", () => {
    const props = renderList([RICE]);
    const add = btn("Add ingredient"), rows = add.closest("[data-ingredient-rows]");
    const edges = qsa("[data-edge]", add);
    expect([Boolean(rows?.lastElementChild?.contains(add)), rows?.firstElementChild?.textContent?.includes("Jasmine rice, cooked"),
      add.textContent?.includes("Add ingredient"), edges.map((n) => attr(n, "data-edge")),
      edges.every((n) => attr(n, "aria-hidden") === "true"), add.className.includes("min-h-11")])
      .toEqual([true, true, true, ["minus", "plus"], true, true]);
    fireEvent.click(add);
    expect([props.onAddIngredient.mock.calls.length, props.onGrams.mock.calls.length, props.onRemove.mock.calls.length,
      Boolean(screen.getByText("1 items · 180 g"))]).toEqual([1, 0, 0, true]);
    cleanup(); renderList([]); expect(btn("Add ingredient")).toBeTruthy();
  });
});
