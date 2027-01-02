// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import MealPreparation from "@/components/health-week/MealPreparation";
import { quickMeals } from "@/lib/shopping/week/quick-meals";

afterEach(cleanup);
const meal = (main: string, side: string) => quickMeals([main, side].map((name, i) => ({
  name, mealKey: "a", mark: null, role: i ? "carb" : "protein", unit: "g", qty: 75,
  of: { localDate: "2027-01-05", slotId: "meal-2", ingredientSeq: i, recipeId: null, recipeRevisionId: null },
})))[0];

it.each([["Pollo crudo", "Arroz"], ["Chicken", "Rice"], ["生の鶏肉", "米"]])(
  "shows only portions and label guidance for %s until the person confirms preparation", (main, side) => {
    const view = render(<MealPreparation meal={meal(main, side)} />);
    expect(screen.getByText("75 g · " + main)).toBeTruthy();
    expect(screen.getByText(/Check each label/)).toBeTruthy();
    expect(screen.queryByText(/min to assemble/)).toBeNull();
    expect(view.container.querySelector("ol")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(screen.getByText(/min to assemble/)).toBeTruthy();
    expect(view.container.querySelector("ol")?.textContent).not.toMatch(/crudo|生の鶏肉/);
    view.rerender(<MealPreparation meal={meal(main, "Pan")} />);
    expect(screen.queryByText(/min to assemble/)).toBeNull();
  });
